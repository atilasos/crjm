import { createHash } from 'node:crypto';
import { startBunServer } from './lib/browser-smoke';

const PORT = 4300 + (process.pid % 500);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DB_PATH = `/tmp/crjm-classroom-smoke-${process.pid}.sqlite`;
const WORKERS = ['y', 'faisca', 'gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex'].map(g => `${g}/${g}.worker.js`);

async function expectOk(path: string): Promise<Response> {
  const response = await fetch(`${BASE_URL}${path}`);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response;
}

async function checkAtariGoRelease(html: string): Promise<void> {
  const { revision, files } = await (await expectOk('/ai/atari-go/release.json')).json();
  if (!/^[a-f0-9]{64}$/.test(revision)) throw new Error('Invalid Atari Go release manifest');
  for (const name of ['atari-go.worker.js', 'wasm/pkg/atari_go_ai.js', 'wasm/pkg/atari_go_ai_bg.wasm']) {
    const response = await expectOk(`/ai/atari-go/${revision}/${name}`);
    const digest = createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex');
    if (digest !== files[name]) throw new Error(`Atari Go hash mismatch for ${name}`);
  }
  for (const script of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
    const url = new URL(script[1]!, BASE_URL);
    if (url.origin === BASE_URL && (await (await expectOk(url.pathname)).text()).includes(revision)) return;
  }
  throw new Error('The student-facing bundle does not select the verified Atari Go worker');
}

async function main(): Promise<void> {
  const server = await startBunServer({
    script: 'src/index.ts',
    env: { PORT: String(PORT), CRJM_LEARNER_DB_PATH: DB_PATH, CRJM_SESSION_SECRET: 'classroom-smoke-local-only-secret', NODE_ENV: 'production' },
    healthUrl: `${BASE_URL}/api/health`,
    label: 'A app',
    cleanupPaths: [DB_PATH],
  });
  try {
    const html = await (await expectOk('/')).text();
    if (!html.includes('root')) throw new Error('Homepage sem ponto de montagem React.');
    const dashboard = await expectOk('/api/learner/dashboard');
    const payload = await dashboard.json() as { profile?: unknown; gameProgress?: unknown };
    if (!payload.profile || !payload.gameProgress) throw new Error('Dashboard anónimo incompleto.');
    if (!dashboard.headers.get('set-cookie')) throw new Error('Sessão anónima não criou cookie.');
    await expectOk('/runtime-config.js');
    await checkAtariGoRelease(html);
    for (const worker of WORKERS) await expectOk(`/ai/${worker}`);
    console.log(JSON.stringify({
      pass: true, baseUrl: BASE_URL,
      checks: { health: true, homepage: true, anonymousLearnerSession: true, runtimeConfig: true, workerAssets: WORKERS.length },
    }, null, 2));
  } finally {
    await server.stop();
  }
}

void main().catch(e => { console.error('[classroom-smoke]', e); process.exit(1); });
