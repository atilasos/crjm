/** Standalone process: deliberately does not import the solver, N2 or a network. */
import { parseArgs } from 'node:util';
import { readReplay } from '../src/games/faisca/proof/replay';
import { verifyCertificate } from '../src/games/faisca/proof/verify';

try {
  const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true,
    options: { replay: { type: 'string' }, ply: { type: 'string' } } });
  if (positionals.length !== 1 || (values.ply !== undefined && !values.replay)) {
    throw new Error('Usage: bun scripts/faisca-proof-verify.ts <certificate.json|-> [--replay game.json] [--ply N]');
  }
  const input = await (positionals[0] === '-' ? Bun.stdin : Bun.file(positionals[0]!)).json();
  const expected = values.replay ? readReplay(await Bun.file(values.replay).json(),
    values.ply === undefined ? undefined : Number(values.ply)).origin : undefined;
  // Accept either a raw certificate or the complete report from faisca-proof.ts.
  const result = verifyCertificate(input?.certificate ?? input, expected);
  console.log(JSON.stringify({ ...result, pid: process.pid }));
  if (!result.valid) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ valid: false, classification: 'unknown', error: String(error), pid: process.pid }));
  process.exitCode = 1;
}
