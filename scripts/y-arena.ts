import { mkdir, readFile, readdir, readlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { aplicarJogada } from '../src/games/y/logic';
import type { DifficultyLevel } from '../src/ai-core/types';
import { actionCode, automorphisms, canonical, decodeAction, emptyPairs, ids, isReserved, json, openingClass, openingClasses,
  pairSeeds, replay, sha256, strata, stratifiedPairs, stream, type Pair } from './y-arena-data';
import { categories, validateTactic, type TacticalCase } from './y-arena-oracle';
import { arenaHash, decide, engineHash, host, latencySummary, levels, pairedIntervals, parseConfig, profiles,
  readManifest, readReserved, workerHash, writeFreeze, type Config, type Decision } from './y-arena-runtime';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    mode: { type: 'string' },
    higher: { type: 'string' },
    lower: { type: 'string' },
    pairs: { type: 'string' },
    seed: { type: 'string' },
    config: { type: 'string' },
    'reduced-config': { type: 'string' },
    'mobile-evidence': { type: 'string', multiple: true },
    'worker-sha256': { type: 'string' },
    attempt: { type: 'string' },
    lot: { type: 'string' },
    'private-dir': { type: 'string' },
    freeze: { type: 'string' },
    profile: { type: 'string' },
    input: { type: 'string' },
    out: { type: 'string' },
    help: { type: 'boolean' },
  },
});

const command = positionals[0] ?? 'play';
const help = `Development: bun scripts/y-arena.ts --higher 3 --lower 2 --pairs 10 --seed dev --config /tmp/config.json
Empty board: add --mode empty (default is stratified).
First-piece responses: add --mode swap.
Freeze: bun scripts/y-arena.ts freeze --attempt n4-a1 --mobile-evidence N3_REPORT --mobile-evidence N4_REPORT --reduced-config FILE --out FREEZE
Reserved: bun scripts/y-arena.ts --lot ID --private-dir DIRECTORY --freeze FREEZE [--profile reduced] --out REPORT
Replay: bun scripts/y-arena.ts replay --input REPORT
Tactical proofs: bun scripts/y-arena.ts prove --input CASES
Development tactics: bun scripts/y-arena.ts --mode tactics --input CASES --higher 4 --out REPORT
Public commitments: bun scripts/y-arena.ts commitments --attempt n4-a1
Config maps levels to optional variant, timeBudgetMs, and workLimits (opening, midgame, endgame).`;

function requireValue(value: string | undefined, flag: string) {
  if (!value) throw new Error(`Required: --${flag}`);
  return value;
}

async function configAt(path?: string) {
  return path ? parseConfig(JSON.parse(await readFile(path, 'utf8'))) : {};
}

function levelAt(value: string, requireProfile = true): DifficultyLevel {
  const level = levels.find(item => String(item) === value);
  if (!level || (requireProfile && !profiles[level])) throw new Error(`Unavailable level N${value}`);
  return level;
}

const record = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
function actionsAt(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Expected actions');
  return value.map(value => actionCode(decodeAction(value)));
}

function seedAt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= 2 ** 32) throw new Error('Invalid seed');
  return value;
}

function readPair(value: unknown): Pair {
  const pair = record(value);
  return { prefix: actionsAt(pair?.prefix), seed: seedAt(pair?.seed) };
}

function readTactic(value: unknown): TacticalCase {
  const item = record(value);
  const category = categories.find(category => category === item?.category);
  if (!category) throw new Error('Invalid tactic category');
  return { category, actions: actionsAt(item?.actions), correct: actionsAt(item?.correct), seed: seedAt(item?.seed) };
}

function verifiedTactics(raw: unknown[], reserved: boolean) {
  const seen = new Set<string>();
  const seeds = new Set<number>();
  return raw.map(item => {
    const test = readTactic(item);
    const state = validateTactic(test);
    const key = canonical(state);
    if (seen.has(key) || seeds.has(test.seed) || isReserved(key) !== reserved || (test.seed >= 2 ** 31) !== reserved) {
      throw new Error('Duplicate or improperly partitioned tactical case');
    }
    seen.add(key);
    seeds.add(test.seed);
    return { test, state };
  });
}

function verifyPairs(pairs: Pair[], empty: boolean, reserved: boolean) {
  const seen = new Set<string>();
  const seeds = new Set<number>();
  for (const { prefix, seed } of pairs) {
    if (seeds.has(seed) || (seed >= 2 ** 31) !== reserved) throw new Error('Invalid pair seed partition');
    seeds.add(seed);
    const state = replay(prefix);
    if (state.estado !== 'a-jogar' || state.colocacoes !== (empty ? 0 : 3)) throw new Error('Invalid starting position');
    if (!empty) {
      const key = canonical(state);
      if (seen.has(key) || isReserved(key) !== reserved) throw new Error('Duplicate prefix or wrong partition');
      seen.add(key);
    }
  }
}

function play(pair: Pair, higher: DifficultyLevel, lower: DifficultyLevel, config: Config) {
  return [higher, lower].map(first => {
    const second = first === higher ? lower : higher;
    let state = replay(pair.prefix);
    const seed = stream(String(pair.seed), 'decisions');
    const decisions: Decision[] = [];
    while (state.estado === 'a-jogar' && pair.prefix.length + decisions.length < 94) {
      const level = state.jogadorAtual === 'jogador1' ? first : second;
      const requestId = `${pair.seed}-${first}-${decisions.length}`;
      const decision = decide(state, level, seed(), config, requestId);
      decisions.push(decision.log);
      state = decision.next;
    }
    const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1' : state.estado === 'vitoria-jogador2' ? 'jogador2' : null;
    if (!winnerSeat) throw new Error('Incomplete game');
    const moves = [...pair.prefix, ...decisions.map(log => log.action)];
    const third = moves.findIndex((_, index) => moves.slice(0, index + 1).filter(move => move !== 'swap').length === 3);
    const canonicalPrefix = third < 0 ? null : canonical(replay(moves.slice(0, third + 1)));
    return {
      pairSeed: pair.seed, first, second, winnerSeat, winnerLevel: winnerSeat === 'jogador1' ? first : second,
      moves, decisions, swapped: moves.includes('swap'), canonicalPrefix,
    };
  });
}

function verifyReplayReport(value: unknown) {
  const report = record(value);
  if (report?.mode === 'tactics' && Array.isArray(report.results) && report.results.length) {
    const level = levelAt(String(report.level), false);
    const verified = verifiedTactics(report.results, Boolean(report.reservation));
    for (const [index, { test, state }] of verified.entries()) {
      const result = record(report.results[index]);
      const decision = record(result?.decision);
      const move = decodeAction(decision?.action);
      if (aplicarJogada(state, move) === state || decision?.seed !== test.seed || decision.level !== level ||
        decision.seat !== state.jogadorAtual || decision.placements !== state.colocacoes ||
        result?.passed !== test.correct.includes(actionCode(move))) throw new Error('Invalid tactical result');
    }
    return { replayed: verified.length };
  }
  if (!Array.isArray(report?.results) || !Array.isArray(report?.starts) || !report.results.length) {
    throw new Error('Expected a paired arena report');
  }
  const starts = report.starts.map(readPair);
  const higher = levelAt(String(report.higher), false);
  const lower = levelAt(String(report.lower), false);
  if (higher <= lower || starts.length !== report.results.length) throw new Error('Invalid comparison');
  verifyPairs(starts, report.mode === 'empty', Boolean(report.reservation));
  for (const [index, rawGames] of report.results.entries()) {
    if (!Array.isArray(rawGames) || rawGames.length !== 2) throw new Error('An incomplete pair');
    const start = starts[index]!;
    for (const [seat, rawGame] of rawGames.entries()) {
      const game = record(rawGame);
      const moves = actionsAt(game?.moves);
      const logs: unknown = game?.decisions;
      const first = seat === 0 ? higher : lower;
      const second = seat === 0 ? lower : higher;
      const startMatches = start.prefix.every((action, index) => action === moves[index]);
      if (!startMatches || game?.pairSeed !== start.seed || game?.first !== first || game?.second !== second ||
        !Array.isArray(logs) || logs.length !== moves.length - start.prefix.length || game.swapped !== moves.includes('swap')) {
        throw new Error('Invalid pair assignment or action log');
      }
      let state = replay(start.prefix);
      const seeds = stream(String(start.seed), 'decisions');
      for (const [index, action] of moves.slice(start.prefix.length).entries()) {
        const observed = record(logs[index]);
        const level = state.jogadorAtual === 'jogador1' ? first : second;
        if (observed?.action !== action || observed.level !== level || observed.seat !== state.jogadorAtual ||
          observed.placements !== state.colocacoes || observed.seed !== seeds()) throw new Error('Invalid decision log');
        const next = aplicarJogada(state, decodeAction(action));
        if (next === state) throw new Error('Illegal recorded action');
        state = next;
      }
      const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1' : state.estado === 'vitoria-jogador2' ? 'jogador2' : null;
      if (!winnerSeat || game.winnerSeat !== winnerSeat || game.winnerLevel !== (winnerSeat === 'jogador1' ? first : second)) {
        throw new Error('Recorded winner differs from public rules');
      }
    }
  }
  return { replayed: starts.length * 2 };
}

async function verifyReplayReceipt(value: unknown) {
  const report = record(value);
  const reservation = record(report?.reservation);
  if (!reservation || reservation.lotSha256 === undefined) return; // N3 reports predate the inline receipt.
  const { id, lotSha256 } = reservation;
  if (typeof id !== 'string' || typeof lotSha256 !== 'string') throw new Error('Invalid lot receipt');
  const { manifest } = await readManifest();
  const receipt = manifest.lots[id];
  const raw = report?.mode === 'tactics' ? report.results : report?.starts;
  if (!Array.isArray(raw) || !receipt || receipt.sha256 !== lotSha256 || receipt.length !== raw.length) {
    throw new Error('Report does not match the published lot receipt');
  }
  const data = report?.mode === 'tactics' ? raw.map(readTactic) : raw.map(readPair);
  if (sha256(json({ id, bootstrapSeed: seedAt(report?.bootstrapSeed), data })) !== lotSha256) {
    throw new Error('Reported data or bootstrap seed differs from the committed lot');
  }
}

async function runLocked() {
  const startTime = new Date().toISOString();
  const output = requireValue(values.out ?? (values.lot ? undefined : 'artifacts/y-arena/development.json'), 'out');
  if (await Bun.file(output).exists()) throw new Error('Output report already exists');
  const fingerprint = await engineHash();
  const evaluatorFingerprint = await arenaHash();
  const lotId = values.lot;
  if (lotId && (values.config || values.seed || values.pairs || values.mode || values.higher || values.lower || values.input)) {
    throw new Error('Reserved options are selected by the freeze and lot ID');
  }
  if (values.profile && (!lotId?.endsWith('-tactics') || !['normal', 'reduced'].includes(values.profile))) {
    throw new Error('--profile selects a frozen tactical configuration');
  }
  const reservation = lotId ? await readReserved(requireValue(values['private-dir'], 'private-dir'), lotId,
    requireValue(values.freeze, 'freeze'), fingerprint, values.profile === 'reduced' ? 'reduced' : 'normal') : null;
  const config = reservation?.config ?? await configAt(values.config);
  const mode = lotId?.split('-').at(-1) ?? values.mode ?? 'stratified';
  const master = values.seed ?? 'y-dev-v1';
  const bootstrapSeed = reservation?.lot.bootstrapSeed ?? stream(master, 'bootstrap')();
  const base = { schema: 1, startTime, engineSha256: fingerprint, arenaSha256: evaluatorFingerprint, bootstrapSeed,
    gitHead: Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim(),
    host: host(), profiles, config, automorphisms: automorphisms.length, openingTieTolerance: 0,
    reservation: reservation ? { id: lotId, profile: values.profile ?? (mode === 'reduced' ? 'reduced' : 'normal'),
      freezeSha256: reservation.freezeSha256, lotSha256: reservation.lotSha256 } : null,
    developmentMaster: reservation ? undefined : master };
  const save = async (result: object) => {
    if (await engineHash() !== fingerprint || await arenaHash() !== evaluatorFingerprint) throw new Error('Engine or evaluator changed during the timed run');
    const report = { ...base, ...result };
    await mkdir(dirname(resolve(output)), { recursive: true });
    await writeFile(output, json(report), { flag: 'wx' });
    return report;
  };

  if (mode === 'tactics') {
    const level = levelAt(lotId?.[1] ?? values.higher ?? '3');
    const input = reservation ? null : await readFile(requireValue(values.input, 'input'));
    const raw: unknown = input ? JSON.parse(input.toString('utf8')) : reservation?.lot.data;
    const cases = Array.isArray(raw) ? raw : record(raw)?.data;
    if (!Array.isArray(cases) || !cases.length) throw new Error('Expected tactical cases');
    const results = verifiedTactics(cases, Boolean(reservation)).map(({ test, state }) => {
      const { log } = decide(state, level, test.seed, config, `tactics-${test.seed}`);
      return { ...test, decision: log, passed: test.correct.includes(log.action) };
    });
    const covered = Object.fromEntries(categories.map(category => [category, results.filter(test => test.category === category).length]));
    const latency = latencySummary(results.map(result => result.decision));
    const criteria = { accuracy: results.every(test => test.passed),
      coverage: !reservation || Object.values(covered).every(n => n >= 5),
      time: Object.values(latency).every(stats => stats.withinBudgetPlus100 && !stats.timeouts) };
    const passed = Object.values(criteria).every(Boolean);
    await save({ mode, level, covered, results, passed, criteria, latency, inputSha256: input ? sha256(input) : undefined });
    console.log(json({ mode, level, covered, passed, latency, output }));
    if (!passed) process.exitCode = 1;
    return;
  }

  const higher = levelAt(lotId?.[7] ?? values.higher ?? '2');
  const lower = levelAt(lotId?.[10] ?? values.lower ?? String(higher - 1));
  if (higher <= lower || (reservation && higher - lower !== 1)) throw new Error('Invalid level ordering');
  if (mode === 'swap') {
    const starts = openingClasses.flatMap(kind => ids.filter(node => openingClass(node) === kind));
    const seeds = pairSeeds(master, starts.length, false, new Set());
    const results = starts.map((node, index) => {
      const prefix = [node];
      const decision = decide(replay(prefix), higher, seeds[index]!, config, `swap-${node}`).log;
      return { kind: openingClass(node), prefix, decision };
    });
    const summaries = Object.fromEntries(openingClasses.map(kind => {
      const subset = results.filter(result => result.kind === kind);
      return [kind, { swaps: subset.filter(result => result.decision.action === 'swap').length, total: subset.length }];
    }));
    await save({ mode, higher, summaries, results });
    console.log(json({ mode, higher, summaries, output }));
    return;
  }

  if (!['empty', 'stratified', 'normal', 'reduced'].includes(mode)) throw new Error('Invalid arena mode');
  const empty = mode === 'empty';
  const count = Number(values.pairs ?? (empty ? 25 : 50));
  if (!Number.isSafeInteger(count) || count < (empty ? 1 : 3)) throw new Error('Invalid pair count');
  const starts = reservation ? reservation.lot.data.map(readPair)
    : empty ? pairSeeds(master, count, false, new Set()).map(seed => ({ prefix: [], seed }))
      : stratifiedPairs(master, { corner: Math.ceil(count / 3), edge: Math.ceil((count - 1) / 3), interior: Math.floor(count / 3) },
        false, new Set(), new Set());
  verifyPairs(starts, empty, Boolean(reservation));
  if (reservation && (empty ? starts.length !== emptyPairs : openingClasses.some(kind =>
    starts.filter(pair => openingClass(pair.prefix[0]!) === kind).length !== strata[kind]))) {
    throw new Error('Reserved pair count or strata do not match the published design');
  }
  const results = starts.map(pair => play(pair, higher, lower, config));
  const games = results.flat();
  const winsPerPair = results.map(pair => pair.filter(game => game.winnerLevel === higher).length);
  const seats = {
    jogador1: games.filter(game => game.first === higher && game.winnerLevel === higher).length,
    jogador2: games.filter(game => game.second === higher && game.winnerLevel === higher).length,
  };
  const winRate = (seats.jogador1 + seats.jogador2) / games.length;
  const intervals = pairedIntervals(winsPerPair, bootstrapSeed);
  const threshold = higher === 3 ? 0.75 : 0.6;
  const latency = latencySummary(games.flatMap(game => game.decisions));
  const uniqueCanonicalPrefixes = new Set(games.flatMap(game => game.canonicalPrefix ?? [])).size;
  const swaps = games.filter(game => game.swapped).length;
  const swapDecisions = games.flatMap(game => game.decisions.filter(decision => decision.placements === 1 && decision.seat === 'jogador2'));
  const openingCoverage = empty ? null : Object.fromEntries(openingClasses.map(kind =>
    [kind, starts.filter(pair => openingClass(pair.prefix[0]!) === kind).length]));
  const criteria = {
    strength: empty ? seats.jogador1 >= Math.floor(starts.length / 2) + 1 && seats.jogador2 >= Math.floor(starts.length / 2) + 1
      : winRate >= threshold && intervals.ci9834[0]! > .5,
    time: Object.values(latency).every(stats => stats.withinBudgetPlus100 && !stats.timeouts),
  };
  const summary = { higher, lower, pairs: starts.length, games: games.length, seats, winRate,
    intervals, threshold: empty ? null : threshold, openingCoverage, uniqueCanonicalPrefixes, swaps,
    observedSwapDecisions: swapDecisions.length, latency, criteria, passed: criteria.strength && criteria.time };
  const report = { mode, ...summary, starts, results };
  verifyReplayReport({ ...base, ...report });
  await save(report);
  console.log(json({ mode, ...summary, output }));
  if (reservation && !summary.passed) process.exitCode = 1;
}

if (values.help) console.log(help);
else if (positionals.length > 1) throw new Error(help);
else if (command === 'freeze') {
  const frozen = await writeFreeze(requireValue(values.attempt, 'attempt'), await configAt(values.config),
    await configAt(values['reduced-config']), values['mobile-evidence'] ?? [],
    requireValue(values.out, 'out'));
  console.log(json(frozen));
} else if (command === 'commitments') {
  const attempt = requireValue(values.attempt, 'attempt');
  const { manifest, hash } = await readManifest();
  const lots = Object.entries(manifest.lots).filter(([id]) => id.startsWith(`${attempt}-`));
  if (!lots.length) throw new Error('No matching public commitments');
  console.log(json({ manifestSha256: hash, lots: Object.fromEntries(lots.map(([id, receipt]) => [id, receipt.length])) }));
} else if (command === 'mobile-receipt') {
  const id = requireValue(values.lot, 'lot');
  const reservation = await readReserved(requireValue(values['private-dir'], 'private-dir'), id,
    requireValue(values.freeze, 'freeze'), await engineHash(), 'mobile', requireValue(values['worker-sha256'], 'worker-sha256'));
  const tests = verifiedTactics(reservation.lot.data, true).map(({ test }) => test);
  console.log(json({ tests, bootstrapSeed: reservation.lot.bootstrapSeed, freezeSha256: reservation.freezeSha256,
    lotSha256: reservation.lotSha256 }));
} else if (command === 'fingerprints') {
  console.log(json({ engineSha256: await engineHash(), workerSha256: await workerHash(), arenaSha256: await arenaHash() }));
} else if (command === 'replay') {
  const report: unknown = JSON.parse(await readFile(requireValue(values.input, 'input'), 'utf8'));
  await verifyReplayReceipt(report);
  console.log(json(verifyReplayReport(report)));
} else if (command === 'prove') {
  const input: unknown = JSON.parse(await readFile(requireValue(values.input, 'input'), 'utf8'));
  const cases = Array.isArray(input) ? input : record(input)?.data;
  if (!Array.isArray(cases) || !cases.length) throw new Error('Expected tactical cases');
  const compiled = cases.map(readTactic);
  const positions = new Set(compiled.map(test => canonical(validateTactic(test))));
  if (positions.size !== compiled.length) throw new Error('Duplicate canonical tactical positions');
  console.log(json({ proved: compiled.length, categories: Object.fromEntries(categories.map(category =>
    [category, compiled.filter(item => item.category === category).length])) }));
} else if (command === 'play') {
  const lock = '/tmp/crjm-y-benchmark.lock';
  const descriptors = await readdir('/proc/self/fd');
  const paths = await Promise.all(descriptors.map(fd => readlink(`/proc/self/fd/${fd}`).catch(() => '')));
  if (paths.includes(lock)) await runLocked();
  else {
    const child = Bun.spawn(['flock', lock, process.execPath, ...process.argv.slice(1)], {
      stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
    });
    process.exitCode = await child.exited;
  }
} else throw new Error(help);
