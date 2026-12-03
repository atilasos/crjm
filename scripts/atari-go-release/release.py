#!/usr/bin/env python3
"""Stage a paired portal release and switch code and inference with one rename."""

import argparse
import fcntl
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import build_opener, ProxyHandler

ASSETS = ('atari-go.worker.js', 'wasm/pkg/atari_go_ai.js', 'wasm/pkg/atari_go_ai_bg.wasm')
ASSET_ROOT = 'dist/ai/atari-go'
PRODUCTION_TOURNAMENT = 'wss://crjmai-torneio.infantinho.xyz'
PROPERTIES = ('FragmentPath', 'DropInPaths', 'WorkingDirectory', 'EnvironmentFiles',
              'MainPID', 'ActiveState', 'ExecMainStartTimestampMonotonic')
HTTP = build_opener(ProxyHandler({}))


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(*command, **kwargs):
    return subprocess.check_output(command, text=True, **kwargs).strip()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def asset_hashes(directory):
    return {name: sha((directory / name).read_bytes()) for name in ASSETS}


def git_identity(checkout):
    return {
        'sha': run('git', '-C', checkout, 'rev-parse', 'HEAD'),
        'status': run('git', '-C', checkout, 'status', '--porcelain', '--untracked-files=normal',
                      env={**os.environ, 'GIT_OPTIONAL_LOCKS': '0'}),
    }


def systemd_properties(unit):
    output = run('systemctl', '--user', 'show', unit, '-p', ','.join(PROPERTIES))
    properties = {}
    for line in output.splitlines():
        key, value = line.split('=', 1)
        properties[key] = f'{properties[key]} {value}' if key in properties else value
    return properties


def ctl(*args):
    run('systemctl', '--user', *args)


def atomic_write(path, data):
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=f'.{path.name}-')
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def point(root, target):
    with tempfile.TemporaryDirectory(dir=root) as scratch:
        link = Path(scratch) / 'current'
        link.symlink_to(target, target_is_directory=True)
        os.replace(link, root / 'current')


def get(url, timeout=1):
    with HTTP.open(url, timeout=timeout) as response:
        return response.read()


def json_get(url, timeout=1):
    return json.loads(get(url, timeout))


class BundleScripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []

    def handle_starttag(self, tag, attributes):
        source = dict(attributes).get('src')
        if tag == 'script' and source and not source.endswith('runtime-config.js'):
            self.sources.append(source)


def portal_identity(base, asset_paths, expected_worker=None, expected_model=None):
    require(json_get(base + '/api/health').get('ok') is True, 'portal health failed')
    bundle = BundleScripts()
    bundle.feed(get(base + '/').decode())
    require(bundle.sources, 'portal HTML has no script bundle')
    scripts = {urljoin(base, source): get(urljoin(base, source), timeout=15) for source in bundle.sources}
    if expected_worker:
        require(any(expected_worker.encode() in script for script in scripts.values()),
                'served portal bundle does not refer to the expected worker')
    for route, expected in asset_paths.items():
        require(sha(get(base + route)) == expected, f'asset hash mismatch at {route}')
    if expected_model:
        health = json_get(base + '/api/ai/atari-go/health')
        require(health.get('modelHash') == expected_model, 'portal proxy model identity mismatch')
    # Moving a Bun checkout can change minified variable names and the debug IDs.
    # Compare source contents as well as recording the actual served script digests.
    sources = []
    for url, script in scripts.items():
        match = re.search(rb'^//# sourceMappingURL=(.+)$', script, re.MULTILINE)
        require(match, 'portal bundle lacks a source map for release identity')
        modules = json_get(urljoin(url, match[1].decode()), timeout=15)['sourcesContent']
        require(modules and all(isinstance(module, str) for module in modules), 'incomplete portal source map')
        sources.extend(sha(module.encode()) for module in modules)
    return {'scriptsSha256': [sha(script) for script in scripts.values()],
            'sourcesSha256': sha(json.dumps(sorted(sources)).encode())}


def wait_for_portal(base, asset_paths, expected_worker=None, expected_model=None):
    deadline = time.monotonic() + 30
    while True:
        try:
            return portal_identity(base, asset_paths, expected_worker, expected_model)
        except (OSError, RuntimeError, ValueError):
            if time.monotonic() >= deadline:
                raise
            time.sleep(.25)


def wait_for_model(url, expected_hash, settings):
    deadline = time.monotonic() + 60
    streak = 0
    while time.monotonic() < deadline:
        try:
            health = json_get(url + '/health')
            require(health.get('status') == 'ok' and health.get('modelHash') == expected_hash
                    and health.get('rulesVersions') == ['legacy', 'crjm-2027']
                    and all(health.get(key) == value for key, value in settings.items()),
                    'candidate model hash or rules mismatch')
            streak += 1
            if streak == 3:
                return
        except (OSError, RuntimeError, ValueError):
            streak = 0
        time.sleep(.25)
    raise RuntimeError('candidate failed three consecutive readiness checks within 60 seconds')


def backup_sqlite(source_path, target_path):
    temporary = target_path.with_suffix('.partial')
    fd = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with closing(sqlite3.connect(source_path.as_uri() + '?mode=ro', uri=True, timeout=5)) as source:
            with closing(sqlite3.connect(temporary)) as target:
                deadline = time.monotonic() + 30

                def progress(_status, _remaining, _total):
                    require(time.monotonic() < deadline, 'SQLite backup exceeded 30 seconds')

                source.backup(target, pages=128, progress=progress)
                require(target.execute('PRAGMA integrity_check').fetchall() == [('ok',)],
                        'SQLite backup failed integrity_check')
        with temporary.open('rb') as stream:
            os.fsync(stream.fileno())
        os.replace(temporary, target_path)
        return sha(target_path.read_bytes())
    finally:
        temporary.unlink(missing_ok=True)


def copy_portal(source, target):
    target.mkdir()
    for name in ('src', 'scripts', 'dist', 'node_modules', 'bunfig.toml', 'package.json', 'bun.lock'):
        path = source / name
        if path.is_dir():
            shutil.copytree(path, target / name, symlinks=True)
        else:
            shutil.copy2(path, target / name)


def freeze(directory):
    for path in [*directory.rglob('*'), directory]:
        if not path.is_symlink():
            path.chmod(path.stat().st_mode & ~0o222)


def build_candidate(repository, revision, target, tournament_url):
    target.mkdir()
    # Export the commit so ignored files, runtime data, and local configuration stay behind.
    with tempfile.TemporaryFile() as archive:
        subprocess.run(['git', '-C', repository, 'archive', revision], stdout=archive, check=True)
        archive.seek(0)
        subprocess.run(['tar', '-xf', '-', '-C', target], stdin=archive, check=True)
    env = {**os.environ, 'VITE_TOURNAMENT_SERVER_URL': tournament_url,
           'BUN_PUBLIC_TOURNAMENT_SERVER_URL': tournament_url}
    bun = shutil.which('bun')
    require(bun is not None, 'release build requires Bun on PATH')
    subprocess.run([bun, 'install', '--frozen-lockfile'], cwd=target, env=env, check=True)
    # A package script also puts node_modules/.bin on PATH. The Tailwind plugin
    # installs a different Bun there, which emits different worker bytes.
    subprocess.run([bun, 'run', './build.ts'], cwd=target, env=env, check=True)


def input_path(config, key):
    path = Path(config[key])
    require(path.is_absolute() and path.resolve() == path and re.fullmatch(r'[/a-zA-Z0-9._-]+', str(path)),
            f'{key} requires a canonical absolute path without whitespace')
    return path


def loopback(url):
    parsed = urlsplit(url)
    require(parsed.scheme == 'http' and parsed.hostname == '127.0.0.1' and parsed.port
            and parsed.netloc == f'127.0.0.1:{parsed.port}' and not (parsed.path or parsed.query or parsed.fragment),
            'expected a loopback HTTP origin with an explicit port')
    return parsed.port


def runtime_value(service, key, fallback=None):
    # This file contains service credentials. Select the named setting without logging its contents.
    prefix = key.encode() + b'='
    with Path('/proc', service['MainPID'], 'environ').open('rb') as stream:
        for entry in stream.read().split(b'\0'):
            if entry.startswith(prefix):
                return entry[len(prefix):].decode()
    return fallback


def watch(config):
    checkout = input_path(config, 'tournament_checkout')
    state = systemd_properties(config['tournament_unit'])
    require(state['ActiveState'] == 'active' and Path(state['WorkingDirectory']) == checkout,
            'unexpected tournament service state')
    identity = git_identity(checkout)
    require(not identity['status'] and identity['sha'] == config['tournament_sha'],
            'tournament checkout SHA or cleanliness differs from expected')
    return {'systemd': state, 'sha': identity['sha']}


def verify_portal_config(config, root, prepared=False):
    main = systemd_properties(config['portal_unit'])
    old = input_path(config, 'tournament_checkout')
    envfile = input_path(config, 'environment_file')
    db_path = input_path(config, 'learner_db')
    current = root / 'current'
    expected_paths = f'{envfile} (ignore_errors=no)'
    if prepared:
        expected_paths += f' {current}/atari-go.env (ignore_errors=no)'
    require(main['WorkingDirectory'] == str(current if prepared else old)
            and main['EnvironmentFiles'] == expected_paths and main['ActiveState'] == 'active',
            f"portal unit has unexpected launch configuration (cwd={main['WorkingDirectory']}, "
            f"envfiles={main['EnvironmentFiles']}, state={main['ActiveState']}, expected={expected_paths})")
    require(envfile.is_file() and os.access(envfile, os.R_OK), 'portal EnvironmentFile must be readable')
    require(db_path.is_file() and os.access(db_path, os.R_OK | os.W_OK)
            and os.access(db_path.parent, os.W_OK), 'learner database and its directory must be accessible')
    require(runtime_value(main, 'CRJM_LEARNER_DB_PATH') == str(db_path),
            'configured learner database differs from live service setting')
    expected_url = config['old_ai_url']
    if prepared and current.readlink().name == f"candidate-{config['candidate_sha']}":
        expected_url = config['candidate_ai_url']
    require(runtime_value(main, 'ATARI_GO_AI_URL', 'http://127.0.0.1:8100') == expected_url,
            'configured inference URL differs from live service setting')
    return main


def verify_static_inputs(config, root, rehearsal):
    candidate_port = loopback(config['candidate_ai_url'])
    require(candidate_port not in (8100, loopback(config['old_ai_url'])),
            'candidate inference must use a separate loopback port')
    loopback(config['portal_url'])
    if config.get('candidate_model_hash'):
        require(re.fullmatch(r'[0-9a-f]{64}', config['candidate_model_hash']), 'invalid model hash')
        settings = config.get('candidate_inference_settings', {})
        require(set(settings) == {'targetSims', 'leafTactics', 'device'} and
                type(settings['targetSims']) is int and settings['targetSims'] > 0 and
                type(settings['leafTactics']) is bool and settings['device'] in ('cuda', 'cpu'),
                'specify the evaluated inference settings')
    require(config.get('candidate_model_hash') or config.get('candidate_local') is True,
            'select a pinned remote model or a local candidate')
    require(not (config.get('candidate_model_hash') and config.get('candidate_local')),
            'select exactly one candidate inference mode')
    for key in ('portal_unit', 'tournament_unit'):
        require(re.fullmatch(r'[a-z0-9-]+\.service', config[key]), 'invalid service name')
    if rehearsal:
        require(all(config[key].startswith('atari-go-rehearsal-') for key in ('portal_unit', 'tournament_unit')),
                'rehearsal requires scratch units')
        for key in ('tournament_checkout', 'environment_file', 'learner_db'):
            require(input_path(config, key).is_relative_to(root.parent), 'rehearsal inputs must be isolated')
    else:
        require(config['portal_unit'] == 'crjm-main.service'
                and config['tournament_unit'] == 'crjm-tournament.service'
                and input_path(config, 'tournament_checkout') == Path('/home/proteu/crjm')
                and input_path(config, 'environment_file') == Path('/home/proteu/crjm/.env.main')
                and not root.is_relative_to(Path('/home/proteu/crjm')),
                'unexpected production release paths or units')


def stage(config, root, rehearsal=False):
    require(not (root / 'releases').exists(), 'release already staged')
    watched = watch(config)
    main = verify_portal_config(config, root)
    old_source = input_path(config, 'tournament_checkout')
    candidate_source = input_path(config, 'candidate_checkout')
    candidate_id = git_identity(candidate_source)
    require(candidate_id['sha'] == config['candidate_sha'] and (rehearsal or not candidate_id['status']),
            'candidate checkout SHA or cleanliness differs from expected')
    with tempfile.TemporaryDirectory(dir=root, prefix='.stage-') as scratch:
        pair = Path(scratch) / 'pair'
        pair.mkdir()
        previous, candidate = pair / 'previous', pair / f"candidate-{candidate_id['sha']}"
        copy_portal(old_source, previous)
        if rehearsal:
            copy_portal(candidate_source, candidate)
        else:
            build_candidate(candidate_source, candidate_id['sha'], candidate, PRODUCTION_TOURNAMENT)
        previous_assets, candidate_assets = (path / ASSET_ROOT for path in (previous, candidate))
        legacy = asset_hashes(previous_assets)
        manifest = json.loads((candidate_assets / 'release.json').read_text())
        revision = manifest['revision']
        require(re.fullmatch(r'[0-9a-f]{64}', revision) and revision == config['candidate_worker_revision'],
                'built worker or WASM differs from the evaluated revision')
        versioned = asset_hashes(candidate_assets / revision)
        require(versioned == manifest['files'] and sha(json.dumps(versioned, separators=(',', ':')).encode()) == revision,
                'versioned asset manifest hash does not match staged files')
        worker = (candidate_assets / revision / ASSETS[0]).read_text()
        glue = (candidate_assets / revision / ASSETS[1]).read_text()
        require('./wasm/pkg/atari_go_ai_bg.wasm' in worker and '__wbindgen' in worker
                and '__wbg_init' in glue and '__wbindgen' in glue,
                'Atari Go worker lacks bundled glue or relative WASM reference')
        # Preserve the old unversioned paths plus any prior namespaced assets in both releases.
        for path in previous_assets.iterdir():
            if path.name == 'release.json':
                continue
            destination = candidate_assets / path.name
            if path.is_dir():
                if re.fullmatch(r'[0-9a-f]{64}', path.name) and destination.exists():
                    require(asset_hashes(path) == asset_hashes(destination), 'content-addressed asset collision')
                shutil.copytree(path, destination, dirs_exist_ok=True)
            else:
                shutil.copy2(path, destination)
        if not (previous_assets / revision).exists():
            shutil.copytree(candidate_assets / revision, previous_assets / revision)
        require(asset_hashes(candidate_assets) == legacy, 'legacy assets were not preserved')
        paths = {f'/ai/atari-go/{name}': digest for name, digest in legacy.items()}
        for directory in sorted(previous_assets.iterdir()):
            if directory.is_dir() and re.fullmatch(r'[0-9a-f]{64}', directory.name):
                paths.update({f'/ai/atari-go/{directory.name}/{name}': digest
                              for name, digest in asset_hashes(directory).items()})
        for name, release in [('old', previous), ('candidate', candidate)]:
            value = config[f'{name}_ai_url']
            contents = f'ATARI_GO_AI_URL={value}\n'
            if name == 'candidate':
                if config.get('candidate_model_hash'):
                    contents += f"ATARI_GO_MODEL_SHA256={config['candidate_model_hash']}\n"
                    contents += f"ATARI_GO_MODEL_DEVICE={config['candidate_inference_settings']['device']}\n"
                tournament_url = config.get('bundle_tournament_url', PRODUCTION_TOURNAMENT)
                require(rehearsal or tournament_url == PRODUCTION_TOURNAMENT, 'invalid production tournament bundle URL')
                require(re.fullmatch(r'wss?://[a-zA-Z0-9.:-]+', tournament_url), 'invalid tournament bundle URL')
                contents += f'BUN_PUBLIC_TOURNAMENT_SERVER_URL={tournament_url}\n'
            (release / 'atari-go.env').write_text(contents)
        require(watch(config) == watched and systemd_properties(config['portal_unit']) == main,
                'live service drift during staging')
        require(git_identity(candidate_source) == candidate_id, 'candidate checkout changed during staging')
        worker_route = f'/ai/atari-go/{revision}/{ASSETS[0]}'
        receipt = {
            'config': config, 'candidate': candidate_id['sha'], 'candidateDirty': bool(candidate_id['status']),
            'watched': watched, 'oldAssets': {f'/ai/atari-go/{name}': digest for name, digest in legacy.items()},
            'assets': paths, 'worker': worker_route, 'rehearsal': rehearsal, 'originalPortal': main,
        }
        atomic_write(pair / 'receipt.json', json.dumps(receipt, indent=2).encode())
        (pair / 'receipt.json').chmod(0o400)
        freeze(previous)
        freeze(candidate)
        os.replace(pair, root / 'releases')
        (root / 'releases').chmod(0o500)
    return receipt


def dropin_path(config):
    fragment = Path(systemd_properties(config['portal_unit'])['FragmentPath'])
    require(fragment.is_file(), 'portal unit fragment must exist')
    return fragment.parent / (config['portal_unit'] + '.d') / '90-atari-go-release.conf'


def activation(config, root, receipt):
    require(watch(config) == receipt['watched'], 'tournament service drift since staging')
    main = verify_portal_config(config, root)
    require(main == receipt['originalPortal'], 'portal service drift since staging')
    candidate = root / 'releases' / f"candidate-{receipt['candidate']}"
    if config.get('candidate_model_hash'):
        wait_for_model(config['candidate_ai_url'], config['candidate_model_hash'],
                       config['candidate_inference_settings'])
    previous_bundle = portal_identity(config['portal_url'], receipt['oldAssets'])
    dropin = dropin_path(config)
    current = root / 'current'
    require(not dropin.exists(), 'release switch already installed')
    if current.is_symlink():
        require(current.readlink() == candidate and (root / 'switch.json').exists(), 'unexpected current link')
        current.unlink()
    require(not current.exists(), 'unexpected current path')
    digest = backup_sqlite(input_path(config, 'learner_db'), root / 'learner-before.sqlite')
    require(watch(config) == receipt['watched'] and systemd_properties(config['portal_unit']) == main,
            'service drift immediately before switch')
    # The EnvironmentFile and WorkingDirectory resolve the same current symlink at process start.
    dropin.parent.mkdir(exist_ok=True)
    configuration = f'[Service]\nWorkingDirectory={current}\nEnvironmentFile={current}/atari-go.env\n'
    atomic_write(root / 'switch.json', json.dumps({'previousBundle': previous_bundle,
                  'overrideSha256': sha(configuration.encode())}, indent=2).encode())
    try:
        point(root, candidate)
        atomic_write(dropin, configuration.encode())
        ctl('daemon-reload')
        ctl('restart', config['portal_unit'])
        bundle = wait_for_portal(config['portal_url'], receipt['assets'], receipt['worker'],
                                 config.get('candidate_model_hash'))
        verify_portal_config(config, root, prepared=True)
        require(watch(config) == receipt['watched'], 'tournament service drift during switch')
    except (Exception, KeyboardInterrupt):
        if dropin.exists():
            # The failure may have happened before systemd picked up the new drop-in.
            ctl('daemon-reload')
            rollback(config, root, receipt, previous_bundle)
        else:
            current.unlink(missing_ok=True)
        raise
    result = {'candidateBundle': bundle, 'previousBundle': previous_bundle,
              'learnerBackupSha256': digest, 'tournamentUnchanged': True}
    atomic_write(root / 'activation.json', json.dumps(result, indent=2).encode())
    return result


def rollback(config, root, receipt, previous_bundle):
    watched = systemd_properties(config['tournament_unit'])
    dropin = dropin_path(config)
    switch = json.loads((root / 'switch.json').read_text())
    require(dropin.is_file() and sha(dropin.read_bytes()) == switch['overrideSha256']
            and (root / 'current').is_symlink(), 'release switch missing or changed')
    point(root, root / 'releases' / 'previous')
    ctl('restart', config['portal_unit'])
    bundle = wait_for_portal(config['portal_url'], receipt['assets'])
    verify_portal_config(config, root, prepared=True)
    require(bundle['sourcesSha256'] == previous_bundle['sourcesSha256'],
            'restored portal bundle sources differ from original')
    require(systemd_properties(config['tournament_unit']) == watched, 'tournament service changed during rollback')
    return {'restoredBundle': bundle, 'tournamentUnchanged': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['stage', 'activate', 'rollback'])
    parser.add_argument('config', type=Path, help='JSON release configuration containing paths and public values')
    parser.add_argument('--rehearsal', action='store_true', help='use isolated scratch units and a prebuilt worktree')
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    root = input_path(config, 'root')
    verify_static_inputs(config, root, args.rehearsal)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.action == 'stage':
            result = stage(config, root, args.rehearsal)
        else:
            receipt = json.loads((root / 'releases' / 'receipt.json').read_text())
            require(receipt['config'] == config and receipt['rehearsal'] == args.rehearsal,
                    'configuration changed since staging')
            if args.action == 'activate':
                result = activation(config, root, receipt)
            else:
                switch = json.loads((root / 'switch.json').read_text())
                result = rollback(config, root, receipt, switch['previousBundle'])
        if args.action == 'stage':
            result = {key: result[key] for key in ('candidate', 'candidateDirty', 'worker', 'rehearsal')}
        print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
