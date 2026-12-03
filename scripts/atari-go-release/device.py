#!/usr/bin/env python3
"""Switch the published Atari Go N6 between CPU and GPU."""

import argparse
import fcntl
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.request import Request

import release


CPU_URL = 'http://127.0.0.1:18103'
UNITS = {
    'cpu': 'crjm-atari-go-n6-cpu.service',
    'gpu': 'crjm-atari-go-n6@championship.service',
}
PROXY = '/api/ai/atari-go'


def prepare_cpu_release(cpu, approved, model_hash):
    # Bun resolves the HTML entrypoint and build root by their real paths.
    # Give the CPU release its own directories and reuse the immutable files.
    base_env = (approved / 'atari-go.env').read_text()
    settings = {'ATARI_GO_AI_URL': CPU_URL, 'ATARI_GO_MODEL_DEVICE': 'cpu'}
    lines = [line for line in base_env.splitlines() if line.partition('=')[0] not in settings]
    release.require(f'ATARI_GO_MODEL_SHA256={model_hash}' in lines, 'approved portal model mismatch')
    lines.extend(f'{key}={value}' for key, value in settings.items())
    contents = '\n'.join(lines) + '\n'
    if cpu.exists():
        release.require(not (cpu / 'src').is_symlink() and (cpu / 'atari-go.env').read_text() == contents,
                        'CPU release layout or settings changed')
        return

    with tempfile.TemporaryDirectory(dir=cpu.parent) as scratch:
        view = Path(scratch) / 'cpu'
        shutil.copytree(approved, view, symlinks=True, copy_function=os.link)
        view.chmod(0o700)
        release.atomic_write(view / 'atari-go.env', contents.encode())
        (view / 'atari-go.env').chmod(0o400)
        view.rename(cpu)
        cpu.chmod(0o500)


def verify_move(proxy, settings, model_hash):
    # Black can capture the white stone at A9. The check is quick and exercises
    # the portal's per-move model hash and device validation.
    payload = {'board': [2, 1] + [0] * 79, 'toPlay': 1, 'rulesVersion': 'crjm-2027'}
    request = Request(proxy + '/move', data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json'})
    with release.HTTP.open(request, timeout=3) as response:
        move = json.load(response)
    release.require(move['move'] == 9 and move['stats']['device'] == settings['device']
                    and move['stats']['modelHash'] == model_hash, 'portal returned an unexpected N6 move')


def switch(mode, previous, root, paths, receipt):
    config = receipt['config']
    model_hash = config['candidate_model_hash']
    proxy = config['portal_url'] + PROXY
    urls = {'cpu': CPU_URL, 'gpu': config['candidate_ai_url']}
    settings = {key: {**config['candidate_inference_settings'], 'device': device}
                for key, device in (('cpu', 'cpu'), ('gpu', 'cuda'))}
    portal = config['portal_unit']
    if mode == 'cpu':
        prepare_cpu_release(paths['cpu'], paths['gpu'], model_hash)

    # Start and probe the target before touching the portal. Keep the previous
    # unit running until the portal has returned a move from the new device.
    changed = False
    try:
        release.ctl('start', UNITS[mode])
        release.wait_for_model(urls[mode], model_hash, settings[mode])
        release.ctl('enable', UNITS[mode])
        try:
            live = release.json_get(proxy + '/health').get('device')
        except (OSError, ValueError):
            live = None
        if mode != previous or live != settings[mode]['device']:
            release.point(root, paths[mode])
            changed = True
            release.ctl('restart', portal)
        release.wait_for_model(proxy, model_hash, settings[mode])
        release.wait_for_portal(config['portal_url'], receipt['assets'], receipt['worker'], model_hash)
        verify_move(proxy, settings[mode], model_hash)
    except (Exception, KeyboardInterrupt):
        if changed and mode != previous:
            release.point(root, paths[previous])
            release.ctl('restart', portal)
            release.wait_for_model(proxy, model_hash, settings[previous])
            release.wait_for_portal(config['portal_url'], receipt['assets'], receipt['worker'], model_hash)
        if mode != previous:
            release.ctl('disable', '--now', UNITS[mode])
        raise

    other = 'gpu' if mode == 'cpu' else 'cpu'
    release.ctl('disable', '--now', UNITS[other])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['cpu', 'gpu', 'status'])
    args = parser.parse_args()
    root = Path.home() / 'crjm-atari-go-release'
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        receipt = json.loads((root / 'releases' / 'receipt.json').read_text())
        approved = 'candidate-' + receipt['candidate']
        paths = {'cpu': root / ('cpu-' + approved), 'gpu': root / 'releases' / approved}
        current = (root / 'current').resolve(strict=True)
        previous = next((mode for mode, path in paths.items() if path == current), None)
        release.require(previous is not None, 'the championship release is not selected')
        config = receipt['config']
        if args.mode != 'status':
            switch(args.mode, previous, root, paths, receipt)
        health = release.json_get(config['portal_url'] + PROXY + '/health')
        print(json.dumps({
            'mode': previous if args.mode == 'status' else args.mode,
            'portalDevice': health['device'],
            'deviceName': health['deviceName'],
            'modelHash': health['modelHash'],
            'services': {mode: release.run('systemctl', '--user', 'show', unit,
                                          '--property=ActiveState,UnitFileState')
                         for mode, unit in UNITS.items()},
        }, indent=2))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        sys.exit(str(error))
