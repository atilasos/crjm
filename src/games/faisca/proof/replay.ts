/** Replay decoding and effective positions; no search or learned evaluation. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { colocarPeca, criarEstadoInicial, getJogadasValidas, isJogadaValida } from '../logic';
import type { FaiscaState, Jogada } from '../types';

const directions = ['cima', 'direita', 'baixo', 'esquerda'] as const;

export function decodeAction(id: unknown): Jogada {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= 360) {
    throw new Error('Invalid action: expected an integer in [0, 360)');
  }
  return {
    casa: { linha: Math.floor(id / 72), coluna: Math.floor(id / 12) % 6 },
    distancia: ([1, 2, 3] as const)[Math.floor(id / 4) % 3]!, direcao: directions[id % 4]!,
  };
}

export function encodeAction(move: Jogada): number {
  return (move.casa.linha * 6 + move.casa.coluna) * 12
    + (move.distancia - 1) * 4 + directions.indexOf(move.direcao);
}

export function snapshot(state: FaiscaState) {
  return {
    board: state.tabuleiro.flat().map(piece => piece ? 1 : 0),
    reserves: [state.reservas.jogador1, state.reservas.jogador2].map(r => [r[1], r[2], r[3]]),
    to_play: state.jogadorAtual === 'jogador1' ? 0 : 1,
    target: state.casaObrigatoria ? state.casaObrigatoria.linha * 6 + state.casaObrigatoria.coluna : -1,
    status: state.estado,
  };
}
export type Position = ReturnType<typeof snapshot>;

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  return value as Record<string, unknown>;
}

export function assertSnapshot(value: unknown, state: FaiscaState, complete = false): void {
  const supplied = object(value);
  const expected = snapshot(state);
  for (const key of ['board', 'reserves', 'to_play', 'target', 'status'] as const) {
    if (key === 'status' && !complete && !(key in supplied)) continue;
    if (!isDeepStrictEqual(supplied[key], expected[key])) throw new Error(`Incompatible ${key}`);
  }
  if ('legal' in supplied) assertLegal(supplied.legal, state);
}

function assertLegal(value: unknown, state: FaiscaState): void {
  const expected = getJogadasValidas(state).map(encodeAction).sort((a, b) => a - b);
  if (!Array.isArray(value) || value.some(v => typeof v !== 'number')
    || !isDeepStrictEqual([...value].sort((a, b) => a - b), expected)) {
    throw new Error('Incompatible legal actions');
  }
}

export interface Origin { actions: number[]; ply: number; replay_sha256: string }

export function origin(actions: number[], ply: number): Origin {
  return { actions: [...actions], ply,
    replay_sha256: createHash('sha256').update(JSON.stringify(actions)).digest('hex') };
}

/** Validate all supplied positions, including the suffix after the selected root. */
export function readReplay(input: unknown, ply?: number) {
  const data = object(input);
  if (data.format_version !== 1) throw new Error('Unsupported replay format_version');
  let rows: unknown[];
  const canonical = data.kind === 'faisca-replay';
  if (canonical && Array.isArray(data.actions)) rows = data.actions;
  else if (data.kind === 'pilot-evaluation' && Array.isArray(data.moves)) rows = data.moves;
  else if (data.kind === 'pilot-selfplay' && Array.isArray(data.positions)) rows = data.positions;
  else throw new Error('Unsupported replay kind or actions');
  if (rows.length > 29) throw new Error('Replay exceeds the board capacity');
  const selectedPly = ply ?? rows.length;
  if (!Number.isInteger(selectedPly) || selectedPly < 0 || selectedPly > rows.length) {
    throw new Error('Invalid selected ply');
  }
  let state = criarEstadoInicial();
  let selected = state;
  const actions: number[] = [];
  for (const [index, entry] of rows.entries()) {
    const row = canonical ? { action: entry } : object(entry);
    if (!canonical) {
      assertSnapshot(row.state, state);
      if ('legal' in row) assertLegal(row.legal, state);
    }
    const move = decodeAction(row.action);
    if (!isJogadaValida(state, move)) throw new Error(`Illegal replay action at ply ${index}`);
    actions.push(encodeAction(move));
    state = colocarPeca(state, move);
    if (index + 1 === selectedPly) selected = state;
  }
  for (const key of ['final_state', 'last_state']) {
    if (key in data) assertSnapshot(data[key], state);
  }
  if ('winner' in data) {
    const winner = state.estado === 'vitoria-jogador1' ? 0 : state.estado === 'vitoria-jogador2' ? 1 : null;
    if (winner === null || data.winner !== winner) throw new Error('Incompatible winner or false terminal');
    if (!canonical) for (const [index, entry] of rows.entries()) {
      const row = object(entry);
      if ('z' in row && row.z !== (index % 2 === winner ? 1 : -1)) throw new Error('Incompatible terminal z');
    }
  }
  return { state: selected, actions, origin: origin(actions, selectedPly) };
}

export function readOrigin(input: unknown) {
  const supplied = object(input);
  if (typeof supplied.ply !== 'number') throw new Error('Missing origin ply');
  const replay = readReplay({ format_version: 1, kind: 'faisca-replay', actions: supplied.actions }, supplied.ply);
  if (supplied.replay_sha256 !== replay.origin.replay_sha256) throw new Error('Incompatible replay digest');
  return replay;
}
