/** Standalone checker/editor: no network, checkpoint, search or N2 imports. */
import { makeExercise } from '../src/games/faisca/proof/exercise';

try {
  const { replay, ply, choices, certificate } = await Bun.stdin.json();
  console.log(JSON.stringify({ ...makeExercise(replay, ply, choices, certificate), pid: process.pid }));
} catch (error) {
  console.log(JSON.stringify({ exercise: null, verification: { valid: false, classification: 'unknown' }, reason: String(error) }));
  process.exitCode = 1;
}
