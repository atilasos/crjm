import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright's HTTP/WebSocket client runs on Node. Application servers stay
// on this exact Bun, including when `bun run` prepends node_modules/.bin.
const root = fileURLToPath(new URL('..', import.meta.url));
const [entry, ...args] = process.argv.slice(2);
if (!entry) throw new Error('Expected a browser gate entrypoint');
const node = Bun.which('node');
if (!node) throw new Error('Browser gates require Node on PATH');
const version = Bun.spawnSync([node, '--version']);
if (version.exitCode !== 0) throw new Error('Could not run Node for browser gate');

// One directory below root preserves the scripts' import.meta.url convention.
// Separate directories also allow independent gates without shared bundles.
const directory = await mkdtemp(join(root, '.browser-gate-'));
try {
  const bundle = join(directory, 'gate.mjs');
  const result = await Bun.build({
    entrypoints: [resolve(root, entry)], target: 'node', packages: 'external',
    outdir: directory, naming: 'gate.mjs',
  });
  if (!result.success) throw new AggregateError(result.logs, 'Could not build browser gate');
  console.log(JSON.stringify({
    browserGate: entry,
    client: { executable: node, version: new TextDecoder().decode(version.stdout).trim() },
    server: { executable: process.execPath, version: Bun.version },
  }));
  const child = Bun.spawn([node, bundle, ...args], {
    cwd: root, env: { ...process.env, CRJM_GATE_BUN: process.execPath },
    stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    process.exitCode = await child.exited;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
