import { expect, test } from 'bun:test';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const temporaryBundles = async () => (await readdir(root)).filter((name) => name.startsWith('.browser-gate-')).sort();

for (const { gate, pid } of [
  { gate: 'learner', pid: 1000459 }, { gate: 'learner', pid: 1000845 },
  { gate: 'classroom', pid: 1000260 }, { gate: 'classroom', pid: 1000261 },
]) {
  test(`browser gate ports allow real health fetch for ${gate} PID ${pid}`, async () => {
    const child = Bun.spawn([process.execPath, 'scripts/run-browser-gate.ts',
      'scripts/fixtures/browser-gate-port.ts', gate, String(pid),
    ], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
    const [code, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    expect(JSON.parse(stdout.trim().split('\n').at(-1) ?? 'null')).toMatchObject({ health: true, gate, pid });
  }, 10000);
}

for (const failure of [false, true]) {
  test(`browser gate upgrades HTTP, pins backend Bun and cleans up after ${failure ? 'failure' : 'success'}`, async () => {
    const before = await temporaryBundles();
    const shadow = await mkdtemp(join(tmpdir(), 'crjm-shadow-bun-'));
    try {
      await writeFile(join(shadow, 'bun'), '#!/bin/sh\necho WRONG_BUN >&2\nexit 91\n');
      await chmod(join(shadow, 'bun'), 0o755);
      const child = Bun.spawn([process.execPath, 'scripts/run-browser-gate.ts',
        'scripts/fixtures/browser-gate-client.ts', ...(failure ? ['--fail'] : []),
      ], {
        cwd: root,
        env: { ...process.env, PATH: `${shadow}${delimiter}${process.env.PATH}` },
        stdout: 'pipe', stderr: 'pipe',
      });
      const [code, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect({ code, stderr }).toEqual({ code: failure ? 17 : 0, stderr: '' });
      const report = JSON.parse(stdout.trim().split('\n').at(-1) ?? 'null');
      expect(report).toMatchObject({
        upgraded: true, clientBun: null, projectRoot: root,
        backend: { executable: process.execPath, bun: Bun.version },
      });
      expect(await temporaryBundles()).toEqual(before);
    } finally {
      await rm(shadow, { recursive: true, force: true });
    }
  }, 10000);
}
