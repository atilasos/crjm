import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { historicalIdentity, wasmIdentity } from '../atari-go-matches/engines.mjs';
import { verifyCpuProfile } from '../atari-go-matches/cpu-profile.mjs';
import { fileHash, sha256 } from '../atari-go-matches/openings.mjs';

export const ASSET_REVISION = '6b3d0512fb663cdd5be601bf06231664d0115084be5e2ce44449908e35ec25d9';
export const HISTORICAL_CHECKPOINT = 'a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651';
const HISTORICAL_IMAGE = 'sha256:1687cc4594b6874e51bbbab4dcbec01f926af5a911d383d1530fd5e9279ef35e';
const WASM = '3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628';
const GLUE = 'a980e0968a86f108e6095fcfbc533108b9719aa3430a70831f8367b739aabae0';
const WORKER = 'bbd3dfe808c1f7e7e0634902b50db72566cf28e8f085716ed5868fb9f91335dd';
const RELEASE_FILES = ['atari-go.worker.js', 'wasm/pkg/atari_go_ai.js', 'wasm/pkg/atari_go_ai_bg.wasm'];
export const DATA = join(homedir(), '.local/share/crjm/atari-go-2027');
export const CPU = 4;
export const SLOW_PERCENT = 20;
export const PERIOD_US = 10000;
export const CPU_SCOPE = ['systemd-run', '--user', '--scope', '-p', `AllowedCPUs=${CPU}`,
  '-p', `CPUQuota=${SLOW_PERCENT}%`, '-p', `CPUQuotaPeriodSec=${PERIOD_US / 1000}ms`, '--'];
const CPU_SYS = `/sys/devices/system/cpu/cpu${CPU}`;
const ENV_KEYS = ['AZ_DEVICE', 'AZ_SIMS', 'AZ_BUDGET_MS', 'AZ_LEAF_TACTICS', 'MODEL_PATH', 'MODEL_SHA256',
  'HOST', 'PORT', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'PYTHONPATH', 'CUDA_VISIBLE_DEVICES', 'NVIDIA_VISIBLE_DEVICES'];

const read = (file) => readFileSync(file, 'utf8').trim();
const abs = (path) => typeof path === 'string' && path.startsWith('/');
const hex = (text) => typeof text === 'string' && /^[a-f0-9]{64}$/.test(text);
const eq = (actual, expected, message) => assert.deepEqual(actual, expected, message);

export function assets(root, release) {
  const historicalAssets = join(root, 'baseline-7ec367c7');
  const revision = release?.revision ?? ASSET_REVISION;
  assert.ok(hex(revision), 'Invalid candidate asset revision');
  const candidate = join(root, 'candidates', revision);
  const candidatePkg = join(candidate, 'wasm/pkg');
  const candidateWorker = join(candidate, RELEASE_FILES[0]);
  historicalIdentity(historicalAssets);
  if (release) {
    const pinned = Object.fromEntries(RELEASE_FILES.map((name) => {
      assert.ok(hex(release.files?.[name]), `Release is missing SHA-256 for ${name}`);
      return [name, release.files[name]];
    }));
    eq(Object.keys(release.files).sort(), [...RELEASE_FILES].sort(), 'Unexpected release asset set');
    eq(sha256(JSON.stringify(pinned)), revision, 'Release asset revision does not match the deployed manifest format');
    for (const [name, digest] of Object.entries(pinned)) {
      const path = join(candidate, name);
      assert.ok(realpathSync(path) === path && lstatSync(path).isFile() && !(lstatSync(path).mode & 0o222),
        `Expected a read-only regular asset at ${path}`);
      eq(fileHash(path), digest, `Candidate asset changed at ${path}`);
    }
  } else {
    const { wasm, glue, workerSha256 } = wasmIdentity(candidatePkg, candidateWorker);
    eq({ wasm, glue, workerSha256 }, { wasm: WASM, glue: GLUE, workerSha256: WORKER }, 'V5 asset hashes differ');
  }
  return { revision, historicalAssets, candidatePkg, candidateWorker };
}

export function cpuList(text) {
  assert.match(text, /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/, 'Expected an explicit Linux CPU list');
  return [...new Set(text.split(',').flatMap((piece) => {
    const [first, last = first] = piece.split('-').map(Number);
    assert.ok(first <= last && last < 4096, 'Invalid CPU range');
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  }))].sort((a, b) => a - b);
}

export function cpuCommands() {
  const normal = ['taskset', '-c', String(CPU)];
  return { normal, slow: [...CPU_SCOPE, ...normal] };
}

export function cpuRecord() {
  return {
    cpu: CPU,
    siblings: cpuList(read(join(CPU_SYS, 'topology/thread_siblings_list'))),
    governor: read(join(CPU_SYS, 'cpufreq/scaling_governor')),
    ...cpuCommands(),
    quotaUs: PERIOD_US * SLOW_PERCENT / 100,
    periodUs: PERIOD_US,
  };
}

export function certificateCpus(text, services) {
  const excluded = [CPU, ...services.flatMap(({ cpus }) => cpus)];
  const reserved = new Set(excluded.flatMap((cpu) =>
    cpuList(read(`/sys/devices/system/cpu/cpu${cpu}/topology/thread_siblings_list`))));
  const allowed = procAffinity('self');
  const selected = cpuList(text);
  assert.ok(selected.every((cpu) => allowed.includes(cpu) && !reserved.has(cpu)),
    'Certificate verification CPUs must be available and outside the benchmark and inference cores');
  return selected;
}

function procAffinity(pid) {
  const match = read(`/proc/${pid}/status`).match(/^Cpus_allowed_list:\s+([^\n]+)$/m);
  assert.ok(match, `Missing CPU affinity in /proc/${pid}/status`);
  return cpuList(match[1]);
}

export function checkCpu(config, profile) {
  eq(procAffinity('self'), [CPU], 'Benchmark process affinity differs');
  const root = '/sys/fs/cgroup';
  const cgroup = read('/proc/self/cgroup').match(/^0::(.*)$/m)?.[1];
  assert.ok(cgroup, 'Benchmark requires cgroup v2');
  for (let path = resolve(root, '.' + cgroup); ; path = dirname(path)) {
    assert.ok(path === root || path.startsWith(root + '/'), 'Invalid cgroup mount path');
    const limit = join(path, 'cpu.max');
    if (existsSync(limit)) {
      const [quota, period] = read(limit).split(/\s+/);
      if (profile === 'slow' && path === resolve(root, '.' + cgroup)) {
        eq([Number(quota), Number(period)], [2000, PERIOD_US], 'Expected the scoped 20% quota with a 10 ms period');
      }
      if (profile === 'normal') assert.ok(quota === 'max' || Number(quota) >= Number(period), 'Normal CPU is quota constrained');
    } else if (profile === 'slow' && path === resolve(root, '.' + cgroup)) {
      throw new Error('systemd scope did not enable the cgroup CPU controller');
    }
    if (path === root) break;
  }
  verifyCpuProfile(config, profile);
}

function manifestDigest(path) {
  const stat = lstatSync(path);
  if (stat.isFile()) return fileHash(path);
  assert.ok(stat.isDirectory(), `Mount source must contain only regular files or directories: ${path}`);
  const contents = readdirSync(path).sort().map((entry) => [entry, manifestDigest(join(path, entry))]);
  return sha256(JSON.stringify(contents));
}

function inspectContainer(name) {
  assert.match(name, /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'Invalid Docker container name');
  // Filter in Docker before reading any output. Compare the command without returning raw arguments.
  const env = ENV_KEYS.map((key) => `(eq (index $env 0) ${JSON.stringify(key)})`).join(' ');
  const format = [
    '{{json .Image}}', '{{.State.Running}}', '{{.State.Pid}}', '{{json .HostConfig.CpusetCpus}}',
    '{{json .HostConfig.PortBindings}}', '{{json .NetworkSettings.Ports}}', '{{json .Mounts}}',
    '{{json .HostConfig.ReadonlyRootfs}}', '{{json .HostConfig.RestartPolicy.Name}}',
    '{{json .HostConfig.DeviceRequests}}',
    '{{and (or (eq .Path "python") (eq .Path "python3")) (eq (json .Args) `["-m","atari_go.serve"]`)}}',
    `{{range .Config.Env}}{{$env := split . "="}}{{if or ${env}}}{{println (json .)}}{{end}}{{end}}`,
  ].join('\n');
  const result = spawnSync('docker', ['inspect', '--type', 'container', '--format', format, name], { encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `Cannot inspect Docker container ${name}`);
  const [image, running, pid, cpuset, requestedPorts, livePorts, mounts, readOnlyRoot, restart, gpu, command, ...envPairs] =
    result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  const envEntries = envPairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]);
  const environment = Object.fromEntries(envEntries.sort(([x], [y]) => x.localeCompare(y)));
  eq(Object.keys(environment).length, envEntries.length, `${name} sets duplicate inference settings`);
  assert.ok(running && command, `${name} must be running python -m atari_go.serve`);
  return { image, pid, cpuset, requestedPorts, livePorts, mounts, readOnlyRoot, restart, gpu, environment };
}

export async function serverManifest({ role, name, image, checkpoint, checkpointSha256 }) {
  assert.ok(['historical', 'candidate'].includes(role), 'Use server role historical or candidate');
  const historical = role === 'historical';
  const port = historical ? '18100' : '18101';
  assert.ok(abs(checkpoint) && hex(checkpointSha256) && /^sha256:[a-f0-9]{64}$/.test(image), 'Supply reviewed image and checkpoint hashes');
  if (historical) {
    eq(checkpointSha256, HISTORICAL_CHECKPOINT, 'Historical checkpoint hash is fixed');
    eq(image, HISTORICAL_IMAGE, 'Historical image ID is fixed');
  }
  checkpoint = realpathSync(checkpoint);
  assert.ok(lstatSync(checkpoint).isFile(), 'Checkpoint must be a regular file');
  eq(fileHash(checkpoint), checkpointSha256, 'Checkpoint hash differs');
  assert.ok(!(lstatSync(checkpoint).mode & 0o222), 'Freeze the checkpoint as a read-only host file');
  const actual = inspectContainer(name);
  eq(actual.image, image, `${name} image ID differs`);
  const ports = { '8100/tcp': [{ HostIp: '127.0.0.1', HostPort: port }] };
  eq(actual.requestedPorts, ports, `${name} must publish only 127.0.0.1:${port}`);
  eq(actual.livePorts, ports, `${name} live port does not match the reviewed binding`);
  eq(actual.restart, 'no', `${name} must expose interruptions to the study`);
  const allowed = cpuList(actual.cpuset);
  const { siblings } = cpuRecord();
  assert.ok(allowed.every((cpu) => !siblings.includes(cpu)), `${name} CPU set overlaps benchmark core ${siblings}`);
  assert.ok(procAffinity(actual.pid).every((cpu) => allowed.includes(cpu)), `${name} live CPU affinity differs`);
  const [device] = actual.gpu ?? [];
  assert.ok(actual.gpu?.length === 1 && device.DeviceIDs?.length === 1 &&
    /^GPU-[a-f0-9-]+$/.test(device.DeviceIDs[0]), `${name} must pin one GPU by UUID`);
  const model = actual.environment.MODEL_PATH;
  assert.ok(abs(model), `${name} must set MODEL_PATH to the read-only mount`);
  const weights = actual.mounts.find((mount) => mount.Destination === model);
  assert.ok(weights && realpathSync(weights.Source) === checkpoint, `${name} is serving a different checkpoint mount`);
  if (!historical) eq(actual.environment.MODEL_SHA256, checkpointSha256, `${name} must enforce the selected checkpoint hash`);
  const mounts = actual.mounts.map((mount) => {
    assert.ok(mount.Type === 'bind' && !mount.RW && abs(mount.Destination), `${name} has a writable or unsupported mount`);
    const source = realpathSync(mount.Source);
    return { source, destination: mount.Destination, sha256: manifestDigest(source) };
  }).sort((a, b) => a.destination.localeCompare(b.destination));
  const healthIdentity = { status: 'ok', model, device: 'cuda', ...(!historical && { modelHash: checkpointSha256 }) };
  // The study process blocks while a timed runner owns the CPU. Close each
  // preflight connection so the next check cannot reuse an idle socket.
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { connection: 'close' }, signal: AbortSignal.timeout(2500),
  });
  assert.ok(response.ok, `${name} health returned HTTP ${response.status}`);
  const health = await response.json();
  for (const [field, expected] of Object.entries(healthIdentity)) eq(health[field], expected, `${name} health ${field} differs`);
  let settings = {};
  if (!historical) {
    assert.ok(Array.isArray(health.rulesVersions) && health.rulesVersions.includes('crjm-2027'), 'Candidate lacks CRJM rules in health');
    assert.match(health.deviceName, /^NVIDIA /, 'Candidate health must name the GPU device');
    if (health.targetSims !== undefined) eq(health.targetSims, Number(actual.environment.AZ_SIMS ?? 400), 'Candidate simulation cap differs from the launch environment');
    if (health.leafTactics !== undefined) eq(health.leafTactics, actual.environment.AZ_LEAF_TACTICS === '1', 'Candidate leaf tactics differ from the launch environment');
    settings = Object.fromEntries(['targetSims', 'leafTactics'].filter((key) => health[key] !== undefined).map((key) => [key, health[key]]));
  }
  return {
    role, name, image, checkpoint, checkpointSha256, port: Number(port), cpus: allowed, gpu: device.DeviceIDs[0],
    readOnlyRoot: actual.readOnlyRoot, environment: actual.environment, mounts,
    health: { ...healthIdentity, ...(!historical && { rulesVersions: health.rulesVersions, deviceName: health.deviceName }), ...settings },
  };
}

export function serverConfig(path, manifest, historical) {
  eq(manifest.role, historical ? 'historical' : 'candidate', 'Invalid service manifest role');
  eq(fileHash(manifest.checkpoint), manifest.checkpointSha256, 'Reviewed checkpoint changed');
  return {
    checkpoint: manifest.checkpoint, files: [path], health: manifest.health,
    ...(!historical && { response: { device: manifest.health.device } }),
  };
}

export function assertPrivate(path, root) {
  const rel = relative(realpathSync(root), realpathSync(path));
  assert.ok(rel && rel !== '..' && !rel.startsWith('../') && !lstatSync(path).isSymbolicLink(), 'Private path escapes its declared archive');
  const stat = lstatSync(path);
  assert.ok(stat.uid === process.getuid() && !(stat.mode & 0o077), `Restrict permissions on ${path} to the study owner`);
}
