import { actionCode, canonical, isReserved, json, replay, sha256 } from '../../../scripts/y-arena-data';
import { engineHash, mobileWork, workerHash } from '../../../scripts/y-arena-runtime';
import { searchLevelFive, Y_LEVEL_FIVE_WORK_LIMITS } from '../../../src/games/y/ai/level-five';
import { searchLevelFour, Y_LEVEL_FOUR_WORK_LIMITS } from '../../../src/games/y/ai/level-four';
import type { YMove } from '../../../src/games/y/types';

type Report = {
  level: 4 | 5; passed: boolean; reservation: null; engineSha256: string; workerSha256: string;
  observations: { count: number; seed: number; actions: string[]; bestMove: YMove;
    stats: { nodes: number; workLimit: number; deadlineReached: boolean; simulations: number } }[];
  calibration: ReturnType<typeof mobileWork>;
};
const [engine, worker] = await Promise.all([engineHash(), workerHash()]);
const paths = process.argv.slice(2);
if (!paths.length) throw new Error('Pass one or more mobile development reports');
const verified = [];
for (const path of paths) {
  const bytes = await Bun.file(path).text();
  const report: Report = JSON.parse(bytes);
  if (!report.passed || report.reservation !== null || report.engineSha256 !== engine || report.workerSha256 !== worker
    || report.observations.length !== 24 || (report.level !== 4 && report.level !== 5)) throw new Error('Mobile fingerprint mismatch');
  const limits = report.level === 4 ? Y_LEVEL_FOUR_WORK_LIMITS : Y_LEVEL_FIVE_WORK_LIMITS;
  if (json(mobileWork(report.observations, limits)) !== json(report.calibration)) throw new Error('Mobile work calibration mismatch');
  const search = report.level === 4 ? searchLevelFour : searchLevelFive;
  for (const { count, seed, actions, bestMove, stats } of report.observations) {
    const state = replay(actions);
    if (state.colocacoes !== count || seed < 0 || seed >= 2 ** 31 || (count > 0 && isReserved(canonical(state)))) {
      throw new Error('Invalid mobile development state');
    }
    const result = search({ state, seed, deadline: Infinity, options: { workLimit: stats.nodes } });
    if (!result.move || actionCode(result.move) !== actionCode(bestMove) || result.stats.nodes !== stats.nodes
      || result.stats.simulations !== stats.simulations) throw new Error('Worker move differs at reported work');
  }
  verified.push({ level: report.level, sha256: sha256(bytes), reproduced: report.observations.length,
    clockCutoffs: report.observations.filter(observation => observation.stats.deadlineReached).length });
}
console.log(json(verified));
