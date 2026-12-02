import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { enumerateConsequence } from '../src/games/faisca/proof/consequence';
import { solveReplay } from '../src/games/faisca/proof/solve';

const started = performance.now();
const controller = new AbortController();
const interrupt = () => controller.abort();
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

try {
  const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: {
    ply: { type: 'string' }, 'max-ms': { type: 'string' }, 'max-states': { type: 'string' },
    'phase-ms': { type: 'string' }, 'memory-mib': { type: 'string' }, consequence: { type: 'boolean' },
  } });
  if (positionals.length !== 1) throw new Error('Usage: bun scripts/faisca-proof.ts <replay.json> [--ply N] [--max-ms N] [--max-states N] [--phase-ms N] [--memory-mib N] [--consequence]');
  function number(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error('Invalid numeric budget or ply');
    return Number(value);
  }
  const ply = number(values.ply);
  const maxTimeMs = number(values['max-ms']);
  const maxStates = number(values['max-states']);
  const memoryMiB = number(values['memory-mib']);
  const phaseMs = number(values['phase-ms']);
  const remaining = () => phaseMs === undefined ? undefined : Math.max(0, phaseMs - (performance.now() - started));
  const source = await Bun.file(positionals[0]!).text();
  const input: unknown = JSON.parse(source);
  const sourceSha256 = createHash('sha256').update(source).digest('hex');
  const result = values.consequence
    ? { status: 'verified-consequence' as const, certificate: enumerateConsequence(input, ply) }
    : await solveReplay(input, { ply, maxTimeMs, maxStates, phaseRemainingMs: remaining(),
      maxMemoryBytes: memoryMiB === undefined ? undefined : memoryMiB * 1024 * 1024, signal: controller.signal });
  let report: object = result;
  if ('certificate' in result) {
    const timeLeft = remaining();
    if (controller.signal.aborted || timeLeft === 0) {
      report = { status: 'unknown', reason: controller.signal.aborted ? 'interrupted' : 'phase-limit' };
    } else {
      const verifier = fileURLToPath(new URL('./faisca-proof-verify.ts', import.meta.url));
      const child = Bun.spawn([process.execPath, verifier, '-', '--replay', positionals[0]!,
        ...(ply === undefined ? [] : ['--ply', String(ply)])], {
        stdin: new Blob([JSON.stringify(result.certificate)]), stdout: 'pipe', stderr: 'pipe',
      });
      const stop = () => child.kill();
      controller.signal.addEventListener('abort', stop, { once: true });
      const timeout = setTimeout(stop, Math.min(timeLeft ?? 30_000, 30_000));
      let verification: Record<string, unknown>;
      try {
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
        ]);
        verification = code === 0 ? JSON.parse(stdout) : { valid: false, error: stderr || stdout || 'Verifier interrupted' };
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener('abort', stop);
      }
      report = verification.valid === true && !controller.signal.aborted && remaining() !== 0
        ? { ...result, verification }
        : { status: 'unknown', reason: controller.signal.aborted ? 'interrupted' : 'verification-incomplete',
          verification, ...('stats' in result ? { stats: result.stats } : {}) };
    }
  }
  console.log(JSON.stringify({ ...report, source_sha256: sourceSha256, pid: process.pid,
    total_ms: performance.now() - started,
    scope: 'Apenas a posição do replay indicado. Unknown não estabelece vitória ou derrota; uma consequência finita não resolve a posição, uma família ou a abertura.',
  }, null, 2));
} catch (error) {
  console.log(JSON.stringify({ status: 'rejected', error: String(error), total_ms: performance.now() - started }));
  process.exitCode = 1;
} finally {
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
