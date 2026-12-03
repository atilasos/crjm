import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const manager = ['--user', 'call', 'org.freedesktop.systemd1', '/org/freedesktop/systemd1',
  'org.freedesktop.systemd1.Manager'];
const read = (file) => readFileSync(file, 'utf8').trim();
const cgroupOf = (pid) => read(`/proc/${pid}/cgroup`).match(/^0::(.*)$/m)?.[1];
const control = (...args) => execFileSync('systemctl', ['--user', ...args], { encoding: 'utf8' }).trim();

function isBrowserDescendant(pid, browserPid) {
  for (let candidate = pid; candidate > 1;) {
    if (candidate === browserPid) return true;
    const parent = read(`/proc/${candidate}/status`).match(/^PPid:\s+(\d+)$/m);
    candidate = Number(parent?.[1]);
  }
  return false;
}

export async function identifyRenderer(browser, page, browserPid) {
  const browserCdp = await browser.newBrowserCDPSession();
  try {
    await browser.startTracing(page, { categories: ['blink.user_timing'] });
    const mark = 'crjm-atari-go-worker-probe';
    await page.evaluate((name) => performance.mark(name).name, mark);
    const trace = JSON.parse((await browser.stopTracing()).toString());
    const pids = [...new Set(trace.traceEvents.filter((entry) => entry.name === mark).map((entry) => entry.pid))];
    assert.equal(pids.length, 1, 'Expected one renderer PID in the probe tab trace');
    const [pid] = pids;
    const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
    assert(processInfo.some((process) => process.id === pid && process.type === 'renderer'));
    assert(pid !== browserPid && isBrowserDescendant(pid, browserPid), 'Renderer must belong to this Hub browser');
    return pid;
  } finally {
    await browserCdp.detach();
  }
}

export async function isolateRenderer(pid, cpu) {
  const unit = `crjm-atari-browser-${pid}.scope`;
  const periodUSec = 20_000;
  // The transient user scope contains the traced renderer only.
  execFileSync('busctl', [...manager, 'StartTransientUnit', 'ssa(sv)a(sa(sv))', unit, 'fail', '2',
    'PIDs', 'au', '1', String(pid), 'CPUQuotaPeriodUSec', 't', String(periodUSec), '0']);
  const group = control('show', '-P', 'ControlGroup', unit);
  assert(group.endsWith('/' + unit));
  for (let retry = 0; cgroupOf(pid) !== group && retry < 20; retry++) await delay(50);
  assert.equal(cgroupOf(pid), group);
  const scope = join('/sys/fs/cgroup', group);
  execFileSync('taskset', ['--all-tasks', '--pid', '--cpu-list', String(cpu), String(pid)]);

  return {
    setQuota(percent) {
      control('set-property', '--runtime', unit, `CPUQuota=${percent === null ? '' : percent + '%'}`);
      const quota = read(join(scope, 'cpu.max'));
      if (percent === null) assert.match(quota, /^max \d+$/);
      else assert.equal(quota, `${Math.round(percent * periodUSec / 100)} ${periodUSec}`);
      return this.snapshot();
    },
    snapshot() {
      assert.equal(cgroupOf(pid), group);
      assert.equal(read(join(scope, 'cgroup.procs')), String(pid), 'Expected only the probe renderer in the quota scope');
      const cpus = String(cpu);
      const tasks = `/proc/${pid}/task`;
      for (const tid of readdirSync(tasks)) {
        try {
          const affinity = read(join(tasks, tid, 'status')).match(/^Cpus_allowed_list:\s+(.*)$/m)?.[1];
          assert.equal(affinity, cpus, `Renderer thread ${tid} must stay on CPU ${cpu}`);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error; // A transient renderer thread exited.
        }
      }
      return { pid, cpus, quota: read(join(scope, 'cpu.max')), usage: read(join(scope, 'cpu.stat')) };
    },
  };
}
