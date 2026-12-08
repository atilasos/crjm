import { runCheck, runHardeningPhase } from './lib/arena-runner';

runHardeningPhase('F3.2', [
  runCheck('dominorio-v1-adapter-tests', 'bun', ['test', 'src/games/dominorio/ai/v1-adapter.test.ts']),
  runCheck('atari-go-v1-adapter-tests', 'bun', ['test', 'src/games/atari-go/ai/v1-adapter.test.ts']),
  runCheck('dominorio-baseline-lite', 'bun', ['run', 'baseline:dominorio'], {
    DOMINORIO_GAMES_PER_MIRROR: process.env.DOMINORIO_GAMES_PER_MIRROR ?? '10',
    DOMINORIO_BUDGET_SCALE: '0.2',
    DOMINORIO_T4_PROBE_EVERY_PLY: '12',
    DOMINORIO_MAX_PLIES: '48',
    DOMINORIO_SEED: process.env.DOMINORIO_SEED ?? '20260321',
  }),
  runCheck('atari-go-baseline-lite', 'bun', ['run', 'baseline:atari-go'], {
    ATARIGO_GAMES_PER_MIRROR: process.env.ATARIGO_GAMES_PER_MIRROR ?? '10',
    ATARIGO_BUDGET_SCALE: '0.05',
    ATARIGO_MAX_PLIES: '48',
    ATARIGO_SEED: process.env.ATARIGO_SEED ?? '20260321',
  }),
], true).catch(e => { console.error('[hardening-f3.2] fatal', e); process.exit(1); });
