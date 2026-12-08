import { runCheck, runHardeningPhase } from './lib/arena-runner';

runHardeningPhase('F3.1', [
  runCheck('dominorio-v1-adapter-tests', 'bun', ['test', 'src/games/dominorio/ai/v1-adapter.test.ts']),
  runCheck('atari-go-v1-adapter-tests', 'bun', ['test', 'src/games/atari-go/ai/v1-adapter.test.ts']),
  runCheck('dominorio-baseline-lite', 'bun', ['run', 'baseline:dominorio'], {
    DOMINORIO_GAMES_PER_MIRROR: '1',
    DOMINORIO_BUDGET_SCALE: '0.05',
    DOMINORIO_T4_PROBE_EVERY_PLY: '12',
    DOMINORIO_MAX_PLIES: '32',
  }),
], false).catch(e => { console.error('[hardening-f3.1] fatal', e); process.exit(1); });
