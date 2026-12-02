import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { aplicarJogada, criarEstadoInicial } from '../src/games/y/logic';
import { adjacent, decodeAction, ids, sha256, sideMasks } from './y-arena-data';

export const archiveSource = 'https://boardspace.net/y/ygames/';
export const geometrySource = 'https://github.com/ddyer0/boardspace.net/blob/main/client/boardspace-java/boardspace-games/ygame/YConstants.java';
export const archiveRulesSource = 'https://github.com/ddyer0/boardspace.net/blob/main/client/boardspace-java/boardspace-games/ygame/YBoard.java';
export const originalGames = [
  'YY-Stieglitz-aardman-2025-06-05-0338.sgf',
  'YY-aardman-Stieglitz-2025-06-05-0329.sgf',
];

function graphDistances(graph: readonly number[][], start: number) {
  const values = Array<number>(graph.length).fill(-1);
  values[start] = 0;
  const queue = [start];
  for (const vertex of queue) {
    for (const neighbor of graph[vertex]!) {
      if (values[neighbor] !== -1) continue;
      values[neighbor] = values[vertex]! + 1;
      queue.push(neighbor);
    }
  }
  if (queue.length !== graph.length) throw new Error('Disconnected Boardspace mapping graph');
  return values;
}

export function proveMapping(java: string) {
  const neighborTable = java.match(/YNeighbors\[\]\[\]\s*=([\s\S]*?);/)?.[1] ?? '';
  const rowLengths = java.match(/YnInCol\s*=\s*\{([^}]+)\}/)?.[1]?.split(',').map(Number) ?? [];
  const rows = [...neighborTable.matchAll(/\{([\d,\s]+)\},\s*\/\/\s*([A-M]\d+)/g)];
  const names = rows.map(row => row[2]!);
  const graph = rows.map(row => row[1]!.split(',').filter(value => value.trim()).map(Number));
  const size = ids.length;
  const expectedNames = rowLengths.flatMap((length, row) =>
    Array.from({ length }, (_, col) => String.fromCharCode(65 + col) + (row + 1)));
  if (size !== 93 || names.join(',') !== expectedNames.join(',') || new Set(names).size !== size ||
    graph.some((neighbors, i) => new Set(neighbors).size !== neighbors.length ||
      neighbors.some(n => n === i || !graph[n]?.includes(i)))) throw new Error('Invalid Boardspace graph');
  const sourceCorners = ['A1', 'I1', 'A9'];
  const targetCorners = ['A1', 'A9', 'M1'];
  const sourceDistances = sourceCorners.map(name => graphDistances(graph, names.indexOf(name)));
  const targetDistances = targetCorners.map(name => graphDistances(adjacent, ids.indexOf(name)));
  const key = (distances: number[][], i: number) => distances.map(values => values[i]).join(',');
  const byTriple = new Map(ids.map((_, i) => [key(targetDistances, i), i]));
  const mapping = names.map((_, i) => byTriple.get(key(sourceDistances, i)) ?? -1);
  if (byTriple.size !== size || mapping.includes(-1) || new Set(mapping).size !== size) {
    throw new Error('Corner distances did not establish a bijection');
  }
  const edges = graph.flatMap((neighbors, i) => neighbors.filter(n => n > i).map(n => [i, n]));
  const mappedEdges = edges.map(([a, b]) => [mapping[a!]!, mapping[b!]!]);
  if (mappedEdges.length !== 252 || adjacent.reduce((n, neighbors) => n + neighbors.length, 0) !== 504 ||
    mappedEdges.some(([a, b]) => !adjacent[a!]!.includes(b!))) throw new Error('Mapped edges differ from CRJM');
  for (const [i, name] of names.entries()) {
    const row = Number(name.slice(1));
    const col = name.charCodeAt(0) - 65;
    // YBoard.initBoard marks the first row, the first cell of each row, and
    // the last cell of each row except the final row, where it marks A9.
    const expected = (row === 1 ? 1 : 0) | (col === 0 ? 2 : 0) |
      ((row === rowLengths.length ? col === 0 : col === rowLengths[row - 1]! - 1) ? 4 : 0);
    if (expected !== sideMasks[mapping[i]!]) throw new Error('Mapped boundary side differs from CRJM');
  }
  return {
    map: new Map(names.map((name, i) => [name, ids[mapping[i]!]!])),
    nodes: size,
    edges: mappedEdges.length,
    mappingSha256: sha256(JSON.stringify(names.map((name, i) => [name, ids[mapping[i]!]!]))),
    edgeWitnessSha256: sha256(JSON.stringify(mappedEdges)),
    sourceCorners,
    targetCorners,
  };
}

function convertGame(file: string, raw: string, map: ReadonlyMap<string, string>) {
  const resultText = raw.match(/RE\[([^\]]+)\]/)?.[1];
  const result = resultText?.match(/^(?:Game won by |Partida ganada por |Partie gagnée par )(.+)$/)?.[1] ??
    resultText?.match(/^(.+)获胜$/)?.[1];
  const players = [0, 1].map(seat => raw.match(new RegExp(`P${seat}\\[id "([^"]+)"\\]`))?.[1]);
  if (!result || players.filter(player => player === result).length !== 1 || !raw.includes('GM[Y]')) {
    throw new Error('Missing unambiguous archive winner');
  }
  const actions: string[] = [];
  let state = criarEstadoInicial();
  let started = false;
  let index = 0;
  let pending: string | null = null;
  const states = [state];
  for (const match of raw.matchAll(/;\s*P([01])\[(\d+) ([^\]]+)\]/g)) {
    const [, seat, serial, body] = match;
    if (Number(serial) !== index++) throw new Error('Nonlinear archive move record');
    const command = body!.trim();
    const expectedSeat = state.jogadorAtual === 'jogador1' ? '0' : '1';
    if (seat !== expectedSeat) throw new Error('Archive seat differs from CRJM');
    if (!started) {
      if (command !== 'Start P0') throw new Error('Unsupported archive start');
      started = true;
      continue;
    }
    const drop = command.match(/^Dropb ([A-M]) (\d+)$/);
    if (drop) {
      pending = map.get(drop[1]! + drop[2]!) ?? null;
      if (!pending) throw new Error('Unknown Boardspace cell');
    } else if (command === 'Swap') {
      pending = pending === 'swap' ? null : 'swap';
    } else if (/^Pick [BW]$/.test(command)) {
      continue;
    } else if (/^Pickb [A-M] \d+$/.test(command)) {
      if (!pending) throw new Error('Unexpected archive undo');
      pending = null;
    } else if (command === 'Done' && pending) {
      const next = aplicarJogada(state, decodeAction(pending));
      if (state === next) throw new Error('Illegal archive action');
      actions.push(pending);
      state = next;
      states.push(state);
      pending = null;
    } else {
      throw new Error('Unsupported archive command or missing action');
    }
  }
  if (pending || state.estado !== `vitoria-jogador${players.indexOf(result) + 1}`) {
    throw new Error('Archive game did not end in a matching connection victory');
  }
  return { file, archiveWinner: result, winner: state.estado, placements: state.colocacoes, actions, states, sha256: sha256(raw) };
}

export async function replayArchive(sourceDir: string) {
  const java = await readFile(join(sourceDir, 'YConstants.java'), 'utf8');
  const mapping = proveMapping(java);
  const games: ReturnType<typeof convertGame>[] = [];
  const rejected: { file: string; reason: string }[] = [];
  for (const file of (await readdir(sourceDir)).filter(file => /^YY-[\w.-]+\.sgf$/.test(file)).sort()) {
    const raw = await readFile(join(sourceDir, file), 'utf8');
    try {
      games.push(convertGame(file, raw, mapping.map));
    } catch (error) {
      if (originalGames.includes(file)) throw new Error(`${file}: ${String(error)}`);
      rejected.push({ file, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const originals = originalGames.map(file => games.find(game => game.file === file));
  if (originals.some(game => !game)) throw new Error('Missing the two required archive games');
  const { map, ...graphProof } = mapping;
  return { games, rejected, graph: { ...graphProof, sourceSha256: sha256(java) },
    originals: originals.map(game => ({
      file: game!.file, placements: game!.placements, winner: game!.winner, archiveWinner: game!.archiveWinner, sha256: game!.sha256,
    })),
  };
}
