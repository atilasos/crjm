// Bun evaluates this macro when it bundles the HTML served by src/index.ts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function builtAtariGoWorkerPath(): string {
  const manifest = join(process.cwd(), 'dist', 'ai', 'atari-go', 'release.json');
  if (!existsSync(manifest)) return './ai/atari-go/atari-go.worker.js';
  const revision = JSON.parse(readFileSync(manifest, 'utf8')).revision;
  if (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) {
    throw new Error('Invalid Atari Go asset revision');
  }
  return `./ai/atari-go/${revision}/atari-go.worker.js`;
}
