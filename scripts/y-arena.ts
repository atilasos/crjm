import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { aplicarJogada, criarEstadoInicial } from '../src/games/y/logic';
import type { Cor, YState } from '../src/games/y/types';
import type { DifficultyLevel } from '../src/ai-core/types';
import { actionCode, adjacent, automorphisms, canonical, decodeAction, emptyPairs, ids, indices, isReserved, json, openingClass, openingClasses,
  pairSeeds, replay, sha256, sideMasks, strata, stratifiedPairs, stream, type Pair } from './y-arena-data';
import { categories, tacticsPerCategory, validateTactic, type TacticalCase } from './y-arena-oracle';
import { arenaHash, decide, engineHash, host, latencySummary, levels, normalWorkLimits, pairedIntervals, parseConfig, profiles,
  publicationPhase, readManifest, readReserved, workerHash, writeFreeze, type Config, type Decision } from './y-arena-runtime';
import { assertVerdictSample, runUnderBenchmarkLock } from './benchmark-gate';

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
    smoke: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

const command = positionals[0] ?? 'play';
const help = `Development: bun scripts/y-arena.ts --smoke --higher 3 --lower 2 --pairs 10 --seed dev --config /tmp/config.json
Empty board: add --mode empty (default is stratified).
First-piece responses: add --mode swap.
Freeze: bun scripts/y-arena.ts freeze --attempt n5-a1 --private-dir DIRECTORY --mobile-evidence N4_REPORT --mobile-evidence N5_REPORT --reduced-config FILE --out FREEZE
Reserved: bun scripts/y-arena.ts --lot ID --private-dir DIRECTORY --freeze FREEZE [--profile reduced] --out REPORT
Replay: bun scripts/y-arena.ts replay --input REPORT [--freeze FREEZE]
Tactical proofs: bun scripts/y-arena.ts prove --input CASES
Development tactics: bun scripts/y-arena.ts --mode tactics --input CASES --higher 4 --out REPORT
Public commitments: bun scripts/y-arena.ts commitments --attempt n5-a1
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

// Compare the public transition after each move with a separate connectivity model.
function ruleChecker() {
  const stones: Array<Cor | undefined> = Array(ids.length);
  const parents = ids.map((_, index) => index);
  const sides = [...sideMasks];
  const colors: YState['cores'] = { jogador1: 'azul', jogador2: 'vermelho' };
  let seat: YState['jogadorAtual'] = 'jogador1';
  let placements = 0;
  let canSwap = false;
  let result: YState['estado'] = 'a-jogar';
  function root(index: number) {
    while (parents[index] !== index) index = parents[index]!;
    return index;
  }
  return (action: string, publicState: YState) => {
    if (result !== 'a-jogar') throw new Error('Action after a finished game');
    if (action === 'swap') {
      if (!canSwap || seat !== 'jogador2' || placements !== 1) throw new Error('Illegal recorded swap');
      [colors.jogador1, colors.jogador2] = [colors.jogador2, colors.jogador1];
      canSwap = false;
    } else {
      const index = indices.get(action);
      if (index === undefined || stones[index]) throw new Error('Illegal recorded placement');
      const color = colors[seat];
      stones[index] = color;
      for (const neighbor of adjacent[index]!) {
        if (stones[neighbor] !== color) continue;
        const component = root(neighbor);
        if (component === index) continue;
        parents[component] = index;
        sides[index] = sides[index]! | sides[component]!;
      }
      if (sides[index] === 7) result = `vitoria-${seat}`;
      canSwap = ++placements === 1;
    }
    seat = seat === 'jogador1' ? 'jogador2' : 'jogador1';
    if (publicState.estado !== result || publicState.jogadorAtual !== seat || publicState.podeTrocar !== canSwap ||
      publicState.colocacoes !== placements || publicState.cores.jogador1 !== colors.jogador1 ||
      publicState.cores.jogador2 !== colors.jogador2 ||
      ids.some((id, index) => publicState.tabuleiro[id] !== (stones[index] ?? null))) {
      throw new Error('Independent replay differs from public rules');
    }
  };
}

function verifyAction(state: YState, action: string, check: ReturnType<typeof ruleChecker>) {
  const next = aplicarJogada(state, decodeAction(action));
  if (next === state) throw new Error('Illegal recorded action');
  check(action, next);
  return next;
}

function compareRecorded(value: unknown, expected: unknown, label: string) {
  if (json(value) !== json(expected)) throw new Error(`Invalid recorded ${label}`);
}

function phaseValue(profile: unknown, phase: string) {
  return record(profile)?.[phase];
}

function verifyN5Telemetry(decision: Record<string, unknown>, level: DifficultyLevel, state: YState,
  report: Record<string, unknown>) {
  const phase = publicationPhase(state.colocacoes);
  const profile = record(record(report.profiles)?.[level]);
  const config = record(record(report.config)?.[level]);
  const defaults = record(report.publicWorkLimits)?.[level];
  const requested = config?.timeBudgetMs ?? profile?.timeBudgetMs;
  const numeric = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const { engineMs, latencyMs, nodes, workLimit } = decision;
  if (level < 3 || !numeric(requested) || !numeric(profile?.timeBudgetMs) ||
    !numeric(engineMs) || !numeric(latencyMs) || !numeric(nodes) || !Number.isSafeInteger(nodes) ||
    !numeric(workLimit) || !Number.isSafeInteger(workLimit) || nodes > workLimit ||
    typeof decision.deadlineReached !== 'boolean') throw new Error('Invalid N5 arena telemetry');
  const budget = Math.min(requested, level === 5 ? 800 : profile.timeBudgetMs);
  if (decision.phase !== phase || decision.requestedTimeBudgetMs !== requested || decision.timeBudgetMs !== budget ||
    workLimit !== (phaseValue(config?.workLimits, phase) ?? phaseValue(defaults, phase)) ||
    decision.variant !== (config?.variant ?? 'default') || decision.deadlineInferred !== false ||
    decision.workLimitReached !== (nodes === workLimit) || decision.timeout !== (Math.max(latencyMs, engineMs) > budget + 100)) {
    throw new Error('N5 arena telemetry differs from the declared profile');
  }
  return decision.timeout === false;
}

const strengthThreshold = (higher: DifficultyLevel) => higher === 3 ? 0.75 : 0.6;
const strengthPassed = (empty: boolean, seats: { jogador1: number; jogador2: number }, count: number,
  winRate: number, threshold: number, intervals: ReturnType<typeof pairedIntervals>) =>
  empty ? seats.jogador1 > count / 2 && seats.jogador2 > count / 2 : winRate >= threshold && intervals.ci9834[0]! > .5;

function verifyReplayReport(value: unknown) {
  const report = record(value);
  const reservationId = record(report?.reservation)?.id;
  const n5Release = typeof reservationId === 'string' && reservationId.startsWith('n5-');
  let time = true;
  if (report?.mode === 'tactics' && Array.isArray(report.results) && report.results.length) {
    const level = levelAt(String(report.level), false);
    const verified = verifiedTactics(report.results, Boolean(report.reservation));
    for (const [index, { test, state }] of verified.entries()) {
      const result = record(report.results[index]);
      const decision = record(result?.decision);
      const move = decodeAction(decision?.action);
      const check = ruleChecker();
      const initialState = test.actions.reduce((state, action) => verifyAction(state, action, check), criarEstadoInicial());
      verifyAction(initialState, actionCode(move), check);
      if (decision?.seed !== test.seed || decision.level !== level ||
        decision.seat !== state.jogadorAtual || decision.placements !== state.colocacoes ||
        result?.passed !== test.correct.includes(actionCode(move))) throw new Error('Invalid tactical result');
      if (n5Release) time = verifyN5Telemetry(decision, level, state, report) && time;
    }
    if (n5Release) {
      const covered = Object.fromEntries(categories.map(category => [category, verified.filter(({ test }) => test.category === category).length]));
      const criteria = { accuracy: report.results.every(result => record(result)?.passed === true),
        coverage: Object.values(covered).every(count => count === tacticsPerCategory), time };
      compareRecorded(report.covered, covered, 'tactical coverage');
      compareRecorded(report.criteria, criteria, 'tactical criteria');
      compareRecorded(report.passed, Object.values(criteria).every(Boolean), 'tactical decision');
    }
    return { replayed: verified.length };
  }
  if (!Array.isArray(report?.results) || !Array.isArray(report?.starts) || !report.results.length) {
    throw new Error('Expected a paired arena report');
  }
  const starts = report.starts.map(readPair);
  const higher = levelAt(String(report.higher), false);
  const lower = levelAt(String(report.lower), false);
  const empty = report.mode === 'empty';
  if (higher <= lower || starts.length !== report.results.length) throw new Error('Invalid comparison');
  verifyPairs(starts, empty, Boolean(report.reservation));
  const seats = { jogador1: 0, jogador2: 0 };
  const winsPerPair = [];
  for (const [index, rawGames] of report.results.entries()) {
    if (!Array.isArray(rawGames) || rawGames.length !== 2) throw new Error('An incomplete pair');
    const start = starts[index]!;
    let wins = 0;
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
      const check = ruleChecker();
      let state = start.prefix.reduce((state, action) => verifyAction(state, action, check), criarEstadoInicial());
      const seeds = stream(String(start.seed), 'decisions');
      for (const [index, action] of moves.slice(start.prefix.length).entries()) {
        const observed = record(logs[index]);
        const level = state.jogadorAtual === 'jogador1' ? first : second;
        if (observed?.action !== action || observed.level !== level || observed.seat !== state.jogadorAtual ||
          observed.placements !== state.colocacoes || observed.seed !== seeds()) throw new Error('Invalid decision log');
        if (n5Release) time = verifyN5Telemetry(observed, level, state, report) && time;
        state = verifyAction(state, action, check);
      }
      const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1' : state.estado === 'vitoria-jogador2' ? 'jogador2' : null;
      if (!winnerSeat || game.winnerSeat !== winnerSeat || game.winnerLevel !== (winnerSeat === 'jogador1' ? first : second)) {
        throw new Error('Recorded winner differs from public rules');
      }
      if (game.winnerLevel === higher) { seats[winnerSeat]++; wins++; }
    }
    winsPerPair.push(wins);
  }
  if (n5Release) {
    const games = starts.length * 2;
    const winRate = (seats.jogador1 + seats.jogador2) / games;
    const intervals = pairedIntervals(winsPerPair, seedAt(report.bootstrapSeed));
    const threshold = strengthThreshold(higher);
    const criteria = { strength: strengthPassed(empty, seats, starts.length, winRate, threshold, intervals), time };
    for (const [label, expected] of Object.entries({ games, pairs: starts.length, winRate, seats, intervals,
      threshold: empty ? null : threshold, criteria, passed: report.verdictEligible !== false && criteria.strength && criteria.time })) {
      compareRecorded(report[label], expected, label);
    }
  }
  return { replayed: starts.length * 2 };
}

async function verifyReplayReceipt(value: unknown) {
  const report = record(value);
  const reservation = record(report?.reservation);
  if (!reservation) return;
  const { id, lotSha256 } = reservation;
  if (typeof id === 'string' && id.startsWith('n3-') && lotSha256 === undefined) return; // N3 predates the inline receipt.
  if (typeof id !== 'string' || typeof lotSha256 !== 'string') throw new Error('Invalid lot receipt');
  const { manifest } = await readManifest();
  const receipt = manifest.lots[id];
  const n5Lot = /^(n5-a[1-3])-(tactics|n5-n4-(empty|normal|reduced))$/.exec(id);
  if (id.startsWith('n5-') && (!n5Lot || report?.mode !== (n5Lot[3] ?? 'tactics') ||
    (n5Lot[3] ? report?.higher !== 5 || report?.lower !== 4 ||
      reservation.profile !== (n5Lot[3] === 'reduced' ? 'reduced' : 'normal') :
      report?.level !== 5 || (reservation.profile !== 'normal' && reservation.profile !== 'reduced')))) {
    throw new Error('N5 report mode or levels differ from the committed lot');
  }
  const raw = report?.mode === 'tactics' ? report.results : report?.starts;
  if (!Array.isArray(raw) || !receipt || receipt.sha256 !== lotSha256 || receipt.length !== raw.length) {
    throw new Error('Report does not match the published lot receipt');
  }
  const data = report?.mode === 'tactics' ? raw.map(readTactic) : raw.map(readPair);
  if (sha256(json({ id, bootstrapSeed: seedAt(report?.bootstrapSeed), data })) !== lotSha256) {
    throw new Error('Reported data or bootstrap seed differs from the committed lot');
  }
  if (values.freeze) {
    const bytes = await readFile(values.freeze, 'utf8');
    const frozen = record(JSON.parse(bytes));
    const profile = reservation.profile === 'reduced' ? 'reduced' : 'normal';
    const expected = record(record(frozen?.lots)?.[id]);
    if (!frozen || !id.startsWith(String(frozen.attempt) + '-') || reservation.freezeSha256 !== sha256(bytes) ||
      expected?.sha256 !== lotSha256 || expected.length !== raw.length || report?.engineSha256 !== frozen.engineSha256 ||
      report?.arenaSha256 !== frozen.arenaSha256 || (n5Lot && !frozen.external)) throw new Error('Report does not match the saved freeze');
    compareRecorded(report?.config, frozen[profile], 'freeze profile');
    if (n5Lot) {
      const byLevel = record(frozen.mobileByLevel);
      const work = (level: number) => {
        const calibration = record(record(byLevel?.[level])?.calibration);
        return Object.fromEntries(['opening', 'midgame', 'endgame'].map(phase => [phase, record(calibration?.[phase])?.normal]));
      };
      compareRecorded(report?.publicWorkLimits, { 4: work(4), 5: work(5) }, 'normal work limits');
    }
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
  const publicWorkLimits = lotId?.startsWith('n5-') ? { 4: normalWorkLimits(4), 5: normalWorkLimits(5) } : undefined;
  const base = { schema: 1, startTime, engineSha256: fingerprint, arenaSha256: evaluatorFingerprint, bootstrapSeed, publicWorkLimits,
    gitHead: Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim(),
    host: host(), profiles, config, automorphisms: automorphisms.length, openingTieTolerance: 0,
    reservation: reservation ? { id: lotId, profile: values.profile ?? (mode === 'reduced' ? 'reduced' : 'normal'),
      freezeSha256: reservation.freezeSha256, lotSha256: reservation.lotSha256 } : null,
    developmentMaster: reservation ? undefined : master };
  const positionSample = { games: 0, seed: bootstrapSeed, verdictEligible: false };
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
      coverage: !reservation || Object.values(covered).every(n => n === tacticsPerCategory),
      time: Object.values(latency).every(stats => stats.withinBudgetPlus100 && !stats.timeouts) };
    const passed = Object.values(criteria).every(Boolean);
    const report = { mode, ...positionSample, level, covered, results, passed, criteria, latency, inputSha256: input ? sha256(input) : undefined };
    verifyReplayReport({ ...base, ...report });
    await save(report);
    console.log(json({ mode, ...positionSample, level, covered, passed, latency, output }));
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
    await save({ mode, ...positionSample, higher, summaries, results });
    console.log(json({ mode, ...positionSample, higher, summaries, output }));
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
  const { verdictEligible } = assertVerdictSample({ games: starts.length * 2, seed: bootstrapSeed, argv: values.smoke ? ['--smoke'] : [] });
  const results = starts.map(pair => play(pair, higher, lower, config));
  const games = results.flat();
  const winsPerPair = results.map(pair => pair.filter(game => game.winnerLevel === higher).length);
  const seats = {
    jogador1: games.filter(game => game.first === higher && game.winnerLevel === higher).length,
    jogador2: games.filter(game => game.second === higher && game.winnerLevel === higher).length,
  };
  const winRate = (seats.jogador1 + seats.jogador2) / games.length;
  const intervals = pairedIntervals(winsPerPair, bootstrapSeed);
  const threshold = strengthThreshold(higher);
  const latency = latencySummary(games.flatMap(game => game.decisions));
  const uniqueCanonicalPrefixes = new Set(games.flatMap(game => game.canonicalPrefix ?? [])).size;
  const swaps = games.filter(game => game.swapped).length;
  const swapDecisions = games.flatMap(game => game.decisions.filter(decision => decision.placements === 1 && decision.seat === 'jogador2'));
  const openingCoverage = empty ? null : Object.fromEntries(openingClasses.map(kind =>
    [kind, starts.filter(pair => openingClass(pair.prefix[0]!) === kind).length]));
  const criteria = {
    strength: strengthPassed(empty, seats, starts.length, winRate, threshold, intervals),
    time: Object.values(latency).every(stats => stats.withinBudgetPlus100 && !stats.timeouts),
  };
  const summary = { higher, lower, pairs: starts.length, games: games.length, seed: bootstrapSeed, verdictEligible, seats, winRate,
    intervals, threshold: empty ? null : threshold, openingCoverage, uniqueCanonicalPrefixes, swaps,
    observedSwapDecisions: swapDecisions.length, latency, criteria, passed: verdictEligible && criteria.strength && criteria.time };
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
    requireValue(values.out, 'out'), values['private-dir']);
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
  if (!(await runUnderBenchmarkLock())) await runLocked();
} else throw new Error(help);
