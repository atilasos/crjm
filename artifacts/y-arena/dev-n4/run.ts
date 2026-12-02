import { readFile, writeFile } from 'node:fs/promises';
import { canonical, isReserved, openingClass, pairSeeds, replay, sha256, stratifiedPairs, stream } from '../../../scripts/y-arena-data';
import { decide, engineHash, host, latencySummary, normalWorkLimits, pairedIntervals, type Config, type Decision } from '../../../scripts/y-arena-runtime';

type Game = { prefix: string[]; seed: number; first: number; winner: number; decisions: Decision[] };
const [name, variant, mode, countText, master, workText, targetText] = process.argv.slice(2);
const artifact = (name: string) => new URL('./' + name, import.meta.url).pathname;

if (name === 'replay') {
  if (!variant || !/^[a-z0-9-]+$/.test(variant)) throw new Error('Expected: replay NAME');
  const summary: { logSha256: string; includedPairs: number; seats: number[] } =
    JSON.parse(await readFile(artifact(variant + '.json'), 'utf8'));
  const packed = await readFile(artifact(variant + '.jsonl.gz'));
  if (sha256(packed) !== summary.logSha256) throw new Error('Log hash mismatch');
  const pairs: Game[][] = Buffer.from(Bun.gunzipSync(packed)).toString().trim().split('\n').filter(Boolean)
    .map(line => JSON.parse(line));
  const seats = [0, 0];
  for (const pair of pairs) {
    if (pair.length !== 2 || pair[0]!.first !== 3 || pair[1]!.first !== 4 ||
      pair[0]!.seed !== pair[1]!.seed || pair[0]!.prefix.join(',') !== pair[1]!.prefix.join(',')) {
      throw new Error('Invalid paired games');
    }
    for (const game of pair) {
      const decisions = game.decisions.map(log => log.action);
      const actions = [...game.prefix, ...decisions];
      let placements = 0;
      const third = actions.findIndex(action => action !== 'swap' && ++placements === 3);
      if (third < 0 || isReserved(canonical(replay(actions.slice(0, third + 1))))) {
        throw new Error('Invalid development opening');
      }
      if (game.seed < 0 || game.seed >= 2 ** 31 || game.decisions.some(log => log.seed < 0 || log.seed >= 2 ** 31)) {
        throw new Error('Not a development seed');
      }
      const final = replay(actions);
      if (final.estado !== `vitoria-jogador${game.winner}`) throw new Error('Invalid recorded winner');
      if (game.winner === (game.first === 4 ? 1 : 2)) seats[game.winner - 1]!++;
    }
  }
  if (pairs.length !== summary.includedPairs || seats.join(',') !== summary.seats.join(',')) throw new Error('Summary mismatch');
  console.log(JSON.stringify({ replayedPairs: pairs.length, seats }));
  process.exit(0);
}

const count = Number(countText);
if (!name || !/^[a-z0-9-]+$/.test(name) || !master || !Number.isInteger(count) || count < 3 ||
    (mode !== 'empty' && mode !== 'stratified') || (variant !== 'bridges' && variant !== 'distance')) {
  throw new Error('Expected: NAME (bridges|distance) (empty|stratified) COUNT MASTER [WORK|default] [TARGET]');
}
const work = workText === undefined || workText === 'default' ? undefined : Number(workText);
const target = targetText === undefined ? count : Number(targetText);
if (!Number.isSafeInteger(target) || target < 1 || target > count) throw new Error('Invalid target pairs');
if (work !== undefined && (!Number.isSafeInteger(work) || work < 0)) throw new Error('Invalid work limit');
const config: Config = { 4: { variant, workLimits: work === undefined ? undefined :
  { opening: work, midgame: work, endgame: work } } };
const starts = mode === 'empty'
  ? pairSeeds(master, count, false, new Set()).map(seed => ({ prefix: [], seed }))
  : stratifiedPairs(master, { corner: Math.ceil(count / 3), edge: Math.ceil((count - 1) / 3), interior: Math.floor(count / 3) },
    false, new Set(), new Set());

const fingerprint = await engineHash();
const excludedPairSeeds: number[] = [];
const games: Game[][] = [];
const openings = new Set<string>();
for (const pair of starts) {
  const openingGames = [3, 4].map(first => {
    const nextSeed = stream(String(pair.seed), 'decisions');
    let state = replay(pair.prefix);
    const decisions: Decision[] = [];
    function step() {
      const seat = state.jogadorAtual;
      const level = seat === 'jogador1' ? first : 7 - first;
      const { next, log } = decide(state, level === 3 ? 3 : 4, nextSeed() & 0x7fff_ffff, config, `${pair.seed}-${first}-${decisions.length}`);
      decisions.push(log);
      state = next;
    }
    while (state.colocacoes < 3) step();
    return { key: canonical(state), finish: () => {
      while (state.estado === 'a-jogar' && decisions.length + pair.prefix.length < 94) step();
      const winner = state.estado === 'vitoria-jogador1' ? 1 : state.estado === 'vitoria-jogador2' ? 2 : 0;
      if (!winner) throw new Error('Incomplete game');
      return { prefix: pair.prefix, seed: pair.seed, first, winner, decisions };
    } };
  });
  if (openingGames.some(game => isReserved(game.key))) {
    excludedPairSeeds.push(pair.seed);
    continue;
  }
  games.push(openingGames.map(game => game.finish()));
  for (const game of openingGames) openings.add(game.key);
  if (games.length === target) break;
}

const win = (game: typeof games[number][number]) => game.winner === (game.first === 4 ? 1 : 2);
const seats = [4, 3].map(first => games.flat().filter(game => game.first === first && win(game)).length);
const latency = latencySummary(games.flat(2).flatMap(game => game.decisions));
const intervals = games.length ? pairedIntervals(games.map(pair => pair.filter(win).length), (stream(master, 'bootstrap')() & 0x7fff_ffff)) : null;
const report = { engineSha256: fingerprint, host: host(), mode, config, master, count, includedPairs: games.length,
  normalWorkLimits: { 3: normalWorkLimits(3), 4: normalWorkLimits(4) },
  excludedPairSeeds, seats, winRate: games.length ? (seats[0]! + seats[1]!) / (2 * games.length) : null,
  intervals, latency, target, uniqueCanonicalPrefixes: openings.size,
  swaps: games.flat().filter(game => game.prefix.includes('swap') || game.decisions.some(log => log.action === 'swap')).length,
  strata: mode === 'empty' ? null : Object.fromEntries(['corner', 'edge', 'interior'].map(kind =>
    [kind, games.filter(pair => openingClass(pair[0]!.prefix[0]!) === kind).length])) };
if (await engineHash() !== fingerprint) throw new Error('Engine changed during benchmark');
const bytes = Bun.gzipSync(Buffer.from(games.map(pair => JSON.stringify(pair)).join('\n') + '\n'));
const prefix = artifact(name);
await writeFile(prefix + '.jsonl.gz', bytes, { flag: 'wx' });
await writeFile(prefix + '.json', JSON.stringify({ ...report, logSha256: sha256(bytes) }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
