import { expect, test } from 'bun:test';

const official = 'src/games/faisca/proof/fixtures/official.json';
const pilot = 'artifacts/faisca-pilot/issue41-validated-20260918/evaluation/000.json';

async function run(script: string, args: string[], input?: unknown) {
  const child = Bun.spawn([process.execPath, script, ...args], {
    stdin: input === undefined ? 'ignore' : new Blob([JSON.stringify(input)]), stdout: 'pipe', stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  if (!stdout) throw new Error(stderr);
  return { code, report: JSON.parse(stdout) };
}

test('reads official and pilot replays, proves and verifies in a separate process', async () => {
  for (const input of [official, pilot]) {
    const { code, report } = await run('scripts/faisca-proof.ts', [input, '--ply', '18']);
    expect(code).toBe(0);
    expect(report.status).toBe('certified');
    expect(report.verification.valid).toBe(true);
    expect(report.verification.pid).not.toBe(report.pid);
    expect(report.verification.scope).toContain('abertura');
    expect(report.stats.states).toBeGreaterThan(0);
    const checked = await run('scripts/faisca-proof-verify.ts', ['-', '--replay', input, '--ply', '18'], report.certificate);
    expect(checked.code).toBe(0);
    expect(checked.report.valid).toBe(true);
  }
});

test('CLI exposes unknown on budget exhaustion and never attaches a partial certificate', async () => {
  const { code, report } = await run('scripts/faisca-proof.ts', [official, '--max-states', '1']);
  expect(code).toBe(0);
  expect(report.status).toBe('unknown');
  expect(report).not.toHaveProperty('certificate');
});

test('the independent process rejects a valid certificate bound to a different replay', async () => {
  const { report } = await run('scripts/faisca-proof.ts', [official]);
  const checked = await run('scripts/faisca-proof-verify.ts', ['-', '--replay', pilot], report.certificate);
  expect(checked.code).toBe(1);
  expect(checked.report.valid).toBe(false);
});

test('the CLI keeps finite consequences separate and rejects malformed budgets', async () => {
  const { report } = await run('scripts/faisca-proof.ts', [official, '--consequence']);
  expect(report.status).toBe('verified-consequence');
  expect(report.verification.classification).toBe('verified-consequence');
  expect(report.certificate).not.toHaveProperty('outcome');
  const invalid = await run('scripts/faisca-proof.ts', [official, '--max-ms', 'NaN']);
  expect(invalid.code).toBe(1);
});
