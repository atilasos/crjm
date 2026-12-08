export type VerificationStatus = 'PROVED' | 'COUNTEREXAMPLE_FOUND';

export interface Counterexample<M = unknown> {
  reason: string;
  state?: unknown;
  move?: M;
  path: M[];
  witness: unknown;
}

export interface VerificationResult<M = unknown> {
  id: string;
  invariant: string;
  status: VerificationStatus;
  method: string;
  statesChecked: number;
  details?: Record<string, unknown>;
  counterexample?: Counterexample<M>;
}

export function proved<M = unknown>(
  id: string,
  invariant: string,
  method: string,
  statesChecked: number,
  details?: Record<string, unknown>,
): VerificationResult<M> {
  return { id, invariant, status: 'PROVED', method, statesChecked, ...(details ? { details } : {}) };
}

export function counterexample<M>(
  id: string,
  invariant: string,
  method: string,
  statesChecked: number,
  finding: Counterexample<M>,
): VerificationResult<M> {
  return { id, invariant, status: 'COUNTEREXAMPLE_FOUND', method, statesChecked, counterexample: finding };
}

export function canonicalHash(value: unknown): string {
  const active = new Set<object>();
  const visit = (input: unknown): string => {
    if (input === null) return 'null';
    if (input === undefined) return 'undefined';
    if (typeof input === 'number') {
      if (Number.isNaN(input)) return 'number:NaN';
      if (Object.is(input, -0)) return 'number:-0';
      return `number:${input}`;
    }
    if (typeof input === 'bigint') return `bigint:${input}`;
    if (typeof input === 'boolean') return `boolean:${input}`;
    if (typeof input === 'string') return `string:${JSON.stringify(input)}`;
    if (typeof input === 'symbol') return `symbol:${String(input.description)}`;
    if (typeof input === 'function') return `function:${input.name}`;
    if (input instanceof Date) return `date:${input.toISOString()}`;
    if (ArrayBuffer.isView(input)) return `${input.constructor.name}:[${Array.from(input as unknown as ArrayLike<number>).join(',')}]`;
    if (typeof input !== 'object') return `${typeof input}:${String(input)}`;
    if (active.has(input)) throw new TypeError('Canonical hashing does not accept cyclic states.');
    active.add(input);
    let result: string;
    if (Array.isArray(input)) {
      result = `[${input.map(visit).join(',')}]`;
    } else if (input instanceof Map) {
      const entries = [...input].map(([key, entry]) => `${visit(key)}=>${visit(entry)}`).sort();
      result = `Map:{${entries.join(',')}}`;
    } else if (input instanceof Set) {
      result = `Set:{${[...input].map(visit).sort().join(',')}}`;
    } else {
      const record = input as Record<string, unknown>;
      result = `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${visit(record[key])}`).join(',')}}`;
    }
    active.delete(input);
    return result;
  };
  return visit(value);
}

export interface ModelCheckOptions<S, M> {
  initial: S;
  legalMoves(state: S): readonly M[];
  step(state: S, move: M): S;
  invariant(state: S): true | string;
  hash?(state: S): string;
  isTerminal?(state: S): boolean;
  maxStates?: number;
  strategy?: 'bfs' | 'dfs';
}

export interface ModelCheckResult<S, M> {
  statesChecked: number;
  transitionsChecked: number;
  terminalStates: number;
  counterexample?: { state: S; move?: M; path: M[]; reason: string };
}

interface Parent<S, M> {
  state: S;
  previous: string | null;
  move?: M;
}

/** Exhaustive finite-state exploration. BFS gives a shortest violating trace. */
export class ModelChecker {
  check<S, M>(options: ModelCheckOptions<S, M>): ModelCheckResult<S, M> {
    const hash = options.hash ?? canonicalHash;
    const initialHash = hash(options.initial);
    const parents = new Map<string, Parent<S, M>>([
      [initialHash, { state: options.initial, previous: null }],
    ]);
    const pending: Array<{ key: string; state: S }> = [{ key: initialHash, state: options.initial }];
    let cursor = 0;
    let transitionsChecked = 0;
    let terminalStates = 0;
    const maxStates = options.maxStates ?? Number.POSITIVE_INFINITY;

    const reconstruct = (key: string): M[] => {
      const path: M[] = [];
      let current: string | null = key;
      while (current) {
        const parent = parents.get(current);
        if (!parent) break;
        if (parent.move !== undefined) path.push(parent.move);
        current = parent.previous;
      }
      return path.reverse();
    };

    while (options.strategy === 'dfs' ? pending.length > 0 : cursor < pending.length) {
      if (parents.size > maxStates) {
        throw new Error(`Model-checking state limit exceeded (${maxStates}).`);
      }
      const current = options.strategy === 'dfs' ? pending.pop()! : pending[cursor++]!;
      const violation = options.invariant(current.state);
      if (violation !== true) {
        return {
          statesChecked: parents.size,
          transitionsChecked,
          terminalStates,
          counterexample: { state: current.state, path: reconstruct(current.key), reason: violation },
        };
      }
      if (options.isTerminal?.(current.state)) {
        terminalStates++;
        continue;
      }
      for (const move of options.legalMoves(current.state)) {
        const next = options.step(current.state, move);
        transitionsChecked++;
        const nextKey = hash(next);
        if (!parents.has(nextKey)) {
          parents.set(nextKey, { state: next, previous: current.key, move });
          pending.push({ key: nextKey, state: next });
        }
        const nextViolation = options.invariant(next);
        if (nextViolation !== true) {
          const path = [...reconstruct(current.key), move];
          return {
            statesChecked: parents.size,
            transitionsChecked,
            terminalStates,
            counterexample: { state: next, move, path, reason: nextViolation },
          };
        }
      }
    }
    return { statesChecked: parents.size, transitionsChecked, terminalStates };
  }
}

export class CnfBuilder {
  readonly clauses: number[][] = [];
  private readonly names = new Map<string, number>();

  variable(name: string): number {
    const existing = this.names.get(name);
    if (existing !== undefined) return existing;
    const variable = this.names.size + 1;
    this.names.set(name, variable);
    return variable;
  }

  clause(...literals: number[]): this {
    if (new Set(literals.map(Math.abs)).size !== new Set(literals).size) {
      throw new TypeError('A variable may occur only once per clause.');
    }
    this.clauses.push([...new Set(literals)]);
    return this;
  }

  atLeastOne(variables: readonly number[]): this {
    return this.clause(...variables);
  }

  implies(antecedent: number, consequent: number): this {
    return this.clause(-antecedent, consequent);
  }

  get variableCount(): number {
    return this.names.size;
  }

  variableEntries(): ReadonlyMap<string, number> {
    return this.names;
  }
}

export interface SatResult {
  satisfiable: boolean;
  model?: ReadonlyMap<string, boolean>;
  decisions: number;
  propagations: number;
}

/** DPLL with unit propagation, pure-literal elimination and occurrence branching. */
export class SatProver {
  solve(builder: CnfBuilder): SatResult {
    const clauses = builder.clauses.map(clause => [...clause]);
    const assignment = new Int8Array(builder.variableCount + 1);
    let decisions = 0;
    let propagations = 0;

    const propagate = (): boolean => {
      let changed = true;
      while (changed) {
        changed = false;
        const polarity = new Uint8Array(builder.variableCount + 1);
        for (const clause of clauses) {
          let satisfied = false;
          let unassigned = 0;
          let last = 0;
          for (const literal of clause) {
            const value = assignment[Math.abs(literal)]!;
            if (value === 0) {
              unassigned++;
              last = literal;
            } else if ((literal > 0 && value === 1) || (literal < 0 && value === -1)) {
              satisfied = true;
              break;
            }
          }
          if (satisfied) continue;
          if (unassigned === 0) return false;
          if (unassigned === 1) {
            const variable = Math.abs(last);
            const value = last > 0 ? 1 : -1;
            if (assignment[variable] !== 0 && assignment[variable] !== value) return false;
            if (assignment[variable] === 0) {
              assignment[variable] = value;
              propagations++;
              changed = true;
            }
          }
          if (assignment[Math.abs(last)] === 0) {
            polarity[Math.abs(last)] = (polarity[Math.abs(last)] ?? 0) | (last > 0 ? 1 : 2);
          }
        }
        if (!changed) {
          for (let variable = 1; variable < polarity.length; variable++) {
            const signs = polarity[variable]!;
            if (assignment[variable] === 0 && (signs === 1 || signs === 2)) {
              assignment[variable] = signs === 1 ? 1 : -1;
              propagations++;
              changed = true;
            }
          }
        }
      }
      return true;
    };

    const search = (): boolean => {
      const snapshot = assignment.slice();
      if (!propagate()) {
        assignment.set(snapshot);
        return false;
      }
      const occurrence = new Uint32Array(builder.variableCount + 1);
      let allSatisfied = true;
      for (const clause of clauses) {
        let satisfied = false;
        for (const literal of clause) {
          const value = assignment[Math.abs(literal)]!;
          if ((literal > 0 && value === 1) || (literal < 0 && value === -1)) {
            satisfied = true;
            break;
          }
        }
        if (!satisfied) {
          allSatisfied = false;
          for (const literal of clause) {
            if (assignment[Math.abs(literal)] === 0) occurrence[Math.abs(literal)]!++;
          }
        }
      }
      if (allSatisfied) return true;
      let branch = 0;
      for (let variable = 1; variable < occurrence.length; variable++) {
        if (assignment[variable] === 0 && occurrence[variable]! > (occurrence[branch] ?? 0)) branch = variable;
      }
      if (branch === 0) return true;
      decisions++;
      for (const value of [1, -1] as const) {
        assignment.set(snapshot);
        assignment[branch] = value;
        if (search()) return true;
      }
      assignment.set(snapshot);
      return false;
    };

    if (!search()) return { satisfiable: false, decisions, propagations };
    const model = new Map<string, boolean>();
    for (const [name, variable] of builder.variableEntries()) {
      model.set(name, assignment[variable] === 1);
    }
    return { satisfiable: true, model, decisions, propagations };
  }

  proveUnsat(builder: CnfBuilder): SatResult & { proved: boolean } {
    const result = this.solve(builder);
    return { ...result, proved: !result.satisfiable };
  }
}

export interface InductiveOptions<S, M> extends Omit<ModelCheckOptions<S, M>, 'strategy'> {
  depth: number;
}

/** Base case plus every legal transition from every state through a finite depth. */
export class InductiveChecker {
  check<S, M>(options: InductiveOptions<S, M>): ModelCheckResult<S, M> {
    const hash = options.hash ?? canonicalHash;
    let frontier = new Map<string, { state: S; path: M[] }>([[hash(options.initial), { state: options.initial, path: [] }]]);
    const visited = new Set(frontier.keys());
    let transitionsChecked = 0;
    let terminalStates = 0;
    const baseViolation = options.invariant(options.initial);
    if (baseViolation !== true) {
      return {
        statesChecked: 1,
        transitionsChecked,
        terminalStates,
        counterexample: { state: options.initial, path: [], reason: `Base case: ${baseViolation}` },
      };
    }

    for (let depth = 0; depth <= options.depth; depth++) {
      const nextFrontier = new Map<string, { state: S; path: M[] }>();
      for (const { state, path } of frontier.values()) {
        if (options.isTerminal?.(state)) {
          terminalStates++;
          continue;
        }
        if (depth === options.depth) continue;
        for (const move of options.legalMoves(state)) {
          const next = options.step(state, move);
          transitionsChecked++;
          const violation = options.invariant(next);
          if (violation !== true) {
            return {
              statesChecked: visited.size + nextFrontier.size,
              transitionsChecked,
              terminalStates,
              counterexample: { state: next, move, path: [...path, move], reason: `Inductive step: ${violation}` },
            };
          }
          const key = hash(next);
          if (!visited.has(key)) {
            visited.add(key);
            nextFrontier.set(key, { state: next, path: [...path, move] });
          }
        }
      }
      frontier = nextFrontier;
    }
    return { statesChecked: visited.size, transitionsChecked, terminalStates };
  }
}
