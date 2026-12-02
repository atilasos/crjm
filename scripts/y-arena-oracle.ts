import { aplicarJogada, criarEstadoInicial, getJogadasValidas } from '../src/games/y/logic';
import type { Cor, YState } from '../src/games/y/types';
import { actionCode, adjacent, canonical, decodeAction, ids, isReserved, replay, sample, sideMasks, stream } from './y-arena-data';

export const categories = ['win', 'block', 'fork', 'bridge', 'corner'] as const;
type Category = typeof categories[number];
export type TacticalCase = { category: Category; actions: string[]; correct: string[]; seed: number };

const opponent = (color: Cor): Cor => color === 'azul' ? 'vermelho' : 'azul';

function connections(board: (Cor | null)[], color: Cor) {
  const component = new Int16Array(ids.length).fill(-1);
  const masks: number[] = [];
  const corners: number[][] = [];
  for (let root = 0; root < ids.length; root++) {
    if (board[root] !== color || component[root] !== -1) continue;
    const label = masks.length;
    const queue = [root];
    const touchedCorners = [];
    let mask = 0;
    component[root] = label;
    for (const index of queue) {
      const sides = sideMasks[index]!;
      mask |= sides;
      if (sides && (sides & (sides - 1))) touchedCorners.push(index);
      for (const next of adjacent[index]!) {
        if (board[next] !== color || component[next] !== -1) continue;
        component[next] = label;
        queue.push(next);
      }
    }
    masks.push(mask);
    corners.push(touchedCorners);
  }
  return { component, masks, corners };
}

function wins(board: (Cor | null)[], color: Cor, groups = connections(board, color)) {
  return ids.flatMap((_, move) => {
    if (board[move] !== null) return [];
    let mask = sideMasks[move]!;
    for (const neighbor of adjacent[move]!) mask |= groups.masks[groups.component[neighbor]!] ?? 0;
    return mask === 7 ? [move] : [];
  });
}

function repairsBridge(board: (Cor | null)[], color: Cor, move: number, groups: ReturnType<typeof connections>) {
  const ends = adjacent[move]!.filter(node => board[node] === color);
  return ends.some(a => ends.some(b => {
    if (groups.component[a] === groups.component[b]) return false;
    const common = adjacent[a]!.filter(node => adjacent[b]!.includes(node));
    return common.length === 2 && common.some(node => board[node] === opponent(color));
  }));
}

export function oracle(state: YState, wanted: readonly Category[]) {
  const found: Partial<Record<Category, string[]>> = {};
  if (state.estado !== 'a-jogar' || state.podeTrocar) return found;
  const board = ids.map(id => state.tabuleiro[id] ?? null);
  const color = state.cores[state.jogadorAtual];
  const groups = connections(board, color);
  const immediate = wins(board, color, groups);
  const enemy = wins(board, opponent(color));
  if (immediate.length) {
    found.win = immediate.map(move => ids[move]!);
    const cornerMoves = immediate.filter(move => adjacent[move]!.some(neighbor =>
      groups.corners[groups.component[neighbor]!]?.some(corner => (sideMasks[move]! & ~sideMasks[corner]!) !== 0)));
    if (cornerMoves.length === immediate.length) found.corner = cornerMoves.map(move => ids[move]!);
    return found;
  }
  if (enemy.length === 1) found.block = [ids[enemy[0]!]!];
  if (enemy.length > 1 || !wanted.some(category => category === 'bridge' || category === 'fork')) return found;
  const forks = ids.flatMap((_, move) => {
    if (board[move] !== null || (enemy.length && enemy[0] !== move)) return [];
    board[move] = color;
    const threats = wins(board, color);
    board[move] = null;
    return threats.length >= 2 ? [move] : [];
  });
  if (forks.length) {
    found.fork = forks.map(move => ids[move]!);
    if (forks.every(move => repairsBridge(board, color, move, groups))) found.bridge = found.fork;
  }
  return found;
}

export function validateTactic(test: TacticalCase) {
  const state = replay(test.actions);
  const proof = oracle(state, [test.category])[test.category];
  if (!proof || proof.join(',') !== test.correct.join(',')) throw new Error('Tactical oracle mismatch');
  const player = state.jogadorAtual;
  const enemy = player === 'jogador1' ? 'jogador2' : 'jogador1';
  const winActions = (position: YState) =>
    getJogadasValidas(position).filter(move => aplicarJogada(position, move).estado === `vitoria-${position.jogadorAtual}`);
  const win = `vitoria-${player}`;
  if (test.category === 'win' || test.category === 'corner') {
    if (winActions(state).map(actionCode).join(',') !== proof.join(',')) {
      throw new Error('Immediate win differs from public rules');
    }
  } else if (test.category === 'block') {
    const safe = getJogadasValidas(state).filter(move => winActions(aplicarJogada(state, move)).length === 0);
    if (winActions(state).length || safe.map(actionCode).join(',') !== proof.join(',')) {
      throw new Error('Unique defense differs from public rules');
    }
  } else {
    if (winActions(state).length) throw new Error('Fork position has a direct win');
    // Check every legal reply for each demonstrated fork using the public rules.
    for (const code of proof) {
      const attack = aplicarJogada(state, decodeAction(code));
      for (const reply of getJogadasValidas(attack)) {
        const after = aplicarJogada(attack, reply);
        if (after.estado === `vitoria-${enemy}` || !getJogadasValidas(after).some(move => aplicarJogada(after, move).estado === win)) {
          throw new Error('A legal reply refutes the demonstrated fork');
        }
      }
    }
  }
  return state;
}

export const tacticsPerCategory = 5;

export function generateTactics(master: string, positions: Set<string>, seeds: Set<number>) {
  const next = stream(master, 'tactics');
  const tests: TacticalCase[] = [];
  const missing = new Map(categories.map(category => [category, tacticsPerCategory]));
  for (let game = 0; game < 20_000 && missing.size; game++) {
    let state = criarEstadoInicial();
    const actions: string[] = [];
    while (state.estado === 'a-jogar') {
      if (state.colocacoes >= 16) {
        const key = canonical(state);
        if (!positions.has(key) && isReserved(key)) {
          const proofs = oracle(state, [...missing.keys()]);
          // Prefer the structural categories when a position also satisfies a general proof.
          const category = [...categories].reverse().find(item => missing.has(item) && proofs[item]);
          const correct = category && proofs[category];
          if (category && correct) {
            let seed: number;
            do seed = next(); while (seeds.has(seed) || seed < 2 ** 31);
            const test = { category, actions: [...actions], correct, seed };
            validateTactic(test);
            seeds.add(seed);
            positions.add(key);
            tests.push(test);
            const remaining = missing.get(category)! - 1;
            if (remaining === 0) missing.delete(category);
            else missing.set(category, remaining);
            break;
          }
        }
      }
      const move = sample(getJogadasValidas(state), next);
      actions.push(actionCode(move));
      state = aplicarJogada(state, move);
    }
  }
  if (missing.size) throw new Error(`Exhausted tactical trajectories: ${JSON.stringify([...missing])}`);
  return tests;
}
