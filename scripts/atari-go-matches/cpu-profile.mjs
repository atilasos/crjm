import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function verifyCpuProfile(config, profile) {
  if (profile !== 'slow') return;
  const expected = config.slowProfile?.maxPercent;
  if (!Number.isFinite(expected) || expected <= 0 || expected > 25) {
    throw new Error('Declare slowProfile.maxPercent between 0 and 25 for the Linux CPU scope');
  }

  const root = '/sys/fs/cgroup';
  const cgroup = readFileSync('/proc/self/cgroup', 'utf8').match(/^0::(.*)$/m)?.[1];
  if (!cgroup) throw new Error('The slow profile requires Linux cgroup v2 CPU controls');
  let scope = resolve(root, '.' + cgroup);
  if (scope !== root && !scope.startsWith(root + '/')) throw new Error('Invalid cgroup mount path');
  let percent = Infinity;
  for (;;) {
    const file = join(scope, 'cpu.max');
    if (existsSync(file)) {
      const [quota, period] = readFileSync(file, 'utf8').trim().split(/\s+/);
      if (quota !== 'max') percent = Math.min(percent, 100 * Number(quota) / Number(period));
    }
    if (scope === root) break;
    scope = dirname(scope);
  }
  if (Math.abs(percent - expected) > 0.01) {
    throw new Error(`Effective cgroup CPU quota is ${percent}% and the frozen slow profile specifies ${expected}%`);
  }
}
