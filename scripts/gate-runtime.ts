import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const smokeScreenshotPath = (artifactPath: string): string =>
  process.env.SMOKE_SCREENSHOTS_TO_ARTIFACTS === '1' ? artifactPath : join(tmpdir(), 'crjm-smoke-screenshots', artifactPath);

export const browserGatePort = ({ gate, pid = process.pid }: { gate: 'classroom' | 'learner'; pid?: number }): number =>
  gate === 'classroom' ? 14800 + (pid % 500) : 13200 + (pid % 1000);

export function gateBunExecutable(): string {
  if (process.versions.bun) return process.execPath;
  const exe = process.env.CRJM_GATE_BUN;
  if (!exe || !isAbsolute(exe)) throw new Error('Run browser gates through scripts/run-browser-gate.ts (CRJM_GATE_BUN must be absolute).');
  return exe;
}
