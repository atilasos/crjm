import { isAbsolute } from 'node:path';

export function browserGatePort({ gate, pid = process.pid }: {
  gate: 'classroom' | 'learner'; pid?: number;
}): number {
  // Keep both ranges above the ports blocked by Fetch/Chromium (including
  // 3659, 4045, 5060 and 5061), and separate from each other and tournaments.
  return gate === 'classroom' ? 14800 + (pid % 500) : 13200 + (pid % 1000);
}

/** Keep every gate server on the Bun executable selected by its coordinator. */
export function gateBunExecutable(): string {
  if (process.versions.bun) return process.execPath;
  const executable = process.env.CRJM_GATE_BUN;
  if (!executable || !isAbsolute(executable)) {
    throw new Error('Run browser gates through scripts/run-browser-gate.ts (CRJM_GATE_BUN must be absolute).');
  }
  return executable;
}
