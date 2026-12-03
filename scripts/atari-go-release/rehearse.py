#!/usr/bin/env python3
"""Exercise the portal switch, live backup, old tournament and rollback on scratch data."""

import argparse
import json
import os
import select
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
from contextlib import ExitStack, closing
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import release


LEGACY_MODEL = '1' * 64
CANDIDATE_MODEL = '2' * 64


def unused_port():
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        return reservation.getsockname()[1]


def mock_model(stack, model_hash):
    checks = []
    moves = []
    identity = {'modelHash': model_hash, 'device': 'cpu', 'deviceName': 'Isolated release fixture'}

    class Health(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path != '/health':
                self.send_error(404)
                return
            checks.append(model_hash)
            self.send_json(200, {'status': 'ok', 'targetSims': 400, 'leafTactics': False,
                                 'rulesVersions': ['legacy', 'crjm-2027'], **identity})

        def do_POST(self):
            if self.path != '/move' or model_hash != CANDIDATE_MODEL:
                self.send_error(404)
                return
            board = [0] * 81
            board[0] = 1
            request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            if request != {'board': board, 'toPlay': 2, 'lastMove': 0, 'timeBudgetMs': 2000,
                           'rulesVersion': 'crjm-2027'}:
                self.send_json(422, {'error': 'unexpected fixture opening'})
                return
            moves.append(request)
            self.send_json(200, {'move': 40, 'stats': {**identity, 'engine': 'server-nn',
                                                       'rulesVersion': 'crjm-2027',
                                                       'sims': 1, 'elapsedMs': 1}})

        def send_json(self, status, data):
            payload = json.dumps(data).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    server = stack.enter_context(ThreadingHTTPServer(('127.0.0.1', 0), Health))
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    stack.callback(thread.join)
    stack.callback(server.shutdown)
    return f'http://127.0.0.1:{server.server_port}', checks, moves


def install_unit(stack, directory, unit, working, environment, entrypoint):
    path = directory / unit
    with path.open('x') as stream:
        stream.write(f'[Service]\nWorkingDirectory={working}\nEnvironmentFile={environment}\n'
                     f'ExecStart={shutil.which("bun")} {entrypoint}\n')
    stack.callback(path.unlink, missing_ok=True)
    stack.callback(shutil.rmtree, directory / (unit + '.d'), ignore_errors=True)
    stack.callback(release.ctl, 'stop', unit)


def remove_scratch(directory):
    for child in Path(directory).rglob('*'):
        if child.is_dir() and not child.is_symlink():
            child.chmod(child.stat().st_mode | 0o700)


def live_identity(old):
    return {unit: release.systemd_properties(unit) for unit in ('crjm-main.service', 'crjm-tournament.service')} | {
        'originalCheckout': release.git_identity(old)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate-checkout', type=Path, default=Path.cwd())
    parser.add_argument('--candidate-dist', type=Path, help='isolated build output (defaults to candidate dist)')
    parser.add_argument('--candidate-sha', help='require this exact clean candidate Git commit')
    parser.add_argument('--worker-revision', help='require this candidate worker revision')
    parser.add_argument('--legacy-checkout', type=Path, default=Path('/home/proteu/crjm'))
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--browser-session', help='dedicated running Agent Browser Hub session (optional)')
    args = parser.parse_args()
    old = args.legacy_checkout.resolve()
    candidate = args.candidate_checkout.resolve()
    candidate_id = release.git_identity(candidate)
    if args.candidate_sha:
        release.require(candidate_id['sha'] == args.candidate_sha and not candidate_id['status'],
                        'candidate checkout SHA or cleanliness differs from expected')
    candidate_dist = (args.candidate_dist or candidate / 'dist').resolve()
    manifest_path = candidate_dist / 'ai/atari-go/release.json'
    manifest_bytes = manifest_path.read_bytes()
    manifest = json.loads(manifest_bytes)
    harness_sha = release.sha(Path(__file__).read_bytes())
    if args.worker_revision:
        release.require(manifest['revision'] == args.worker_revision, 'candidate worker revision differs from expected')
    before = live_identity(old)
    tournament_sha = before['originalCheckout']['sha']
    bun = shutil.which('bun')
    with ExitStack() as stack:
        scratch = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='crjm-atari-go-release-')))
        stack.callback(remove_scratch, scratch)
        source_snapshot = scratch / 'candidate-snapshot'
        subprocess.run(['git', 'clone', '--quiet', '--no-local', candidate, source_snapshot], check=True)
        subprocess.run(['git', '-C', source_snapshot, 'checkout', '--quiet', '--detach', candidate_id['sha']], check=True)
        shutil.rmtree(source_snapshot / 'src')
        shutil.copytree(candidate / 'src', source_snapshot / 'src', symlinks=True)
        shutil.copytree(candidate / 'scripts', source_snapshot / 'scripts', dirs_exist_ok=True, symlinks=True)
        shutil.copytree(candidate_dist, source_snapshot / 'dist', symlinks=True)
        release.require((source_snapshot / release.ASSET_ROOT / 'release.json').read_bytes() == manifest_bytes,
                        'candidate manifest changed during snapshot')
        shutil.copytree(candidate / 'node_modules', source_snapshot / 'node_modules', symlinks=True)
        for name in ('bunfig.toml', 'package.json', 'bun.lock'):
            shutil.copy2(candidate / name, source_snapshot / name)
        legacy = scratch / 'legacy'
        subprocess.run(['git', 'clone', '--quiet', '--no-local', old, legacy], check=True)
        subprocess.run(['git', '-C', legacy, 'checkout', '--quiet', '--detach', tournament_sha], check=True)
        for name in ('dist', 'node_modules'):
            shutil.copytree(old / name, legacy / name, symlinks=True)
        for package in old.glob('src/games/*/ai/wasm/pkg'):
            shutil.copytree(package, legacy / package.relative_to(old), dirs_exist_ok=True)
        portal_port, tournament_port = unused_port(), unused_port()
        portal_url = f'http://127.0.0.1:{portal_port}'
        tournament_url = f'ws://127.0.0.1:{tournament_port}'
        root = scratch / 'release'
        old_url, old_checks, _ = mock_model(stack, LEGACY_MODEL)
        candidate_url, candidate_checks, candidate_moves = mock_model(stack, CANDIDATE_MODEL)
        runtime_units = Path(os.environ['XDG_RUNTIME_DIR']) / 'systemd' / 'user'
        runtime_units.mkdir(parents=True, exist_ok=True)
        stack.callback(release.ctl, 'daemon-reload')
        main_unit, tournament_unit = (f'atari-go-rehearsal-{scratch.name.rsplit("-", 1)[-1].replace("_", "z")}-{name}.service'
                                     for name in ('portal', 'tournament'))
        portal_env, tournament_env = (scratch / name for name in ('portal.env', 'tournament.env'))
        learner = scratch / 'learner.sqlite'
        db = stack.enter_context(closing(sqlite3.connect(learner)))
        release.require(db.execute('PRAGMA journal_mode=WAL').fetchone() == ('wal',), 'scratch DB WAL setup failed')
        db.execute('PRAGMA wal_autocheckpoint=0')
        db.execute('CREATE TABLE release_rehearsal (value TEXT NOT NULL)')
        db.execute('INSERT INTO release_rehearsal VALUES (?)', ('before activation',))
        db.commit()
        portal_env.write_text(f'PORT={portal_port}\nNODE_ENV=production\nATARI_GO_AI_URL={old_url}\n'
                              f'CRJM_LEARNER_DB_PATH={learner}\nCRJM_SESSION_SECRET=rehearsal-only\n'
                              'CRJM_BIND_HOST=127.0.0.1\n')
        tournament_env.write_text(f'PORT={tournament_port}\nADMIN_KEY=rehearsal-only\n'
                                  f'CLASS_STORE_PATH={scratch}/classes.json\n')
        install_unit(stack, runtime_units, main_unit, legacy, portal_env, 'src/index.ts')
        install_unit(stack, runtime_units, tournament_unit, legacy, tournament_env, 'src/server/tournament-server.ts')
        release.ctl('daemon-reload')
        release.ctl('start', main_unit, tournament_unit)
        release.wait_for_portal(portal_url, {}, expected_model=LEGACY_MODEL)
        base_tournament = f'http://127.0.0.1:{tournament_port}'
        tournament_before = release.json_get(base_tournament + '/health')
        release.require(tournament_before.get('status') == 'ok', 'scratch tournament health failed')
        configuration = {
            'root': str(root), 'portal_unit': main_unit, 'tournament_unit': tournament_unit,
            'portal_url': portal_url, 'tournament_checkout': str(legacy), 'tournament_sha': tournament_sha,
            'candidate_checkout': str(source_snapshot), 'candidate_sha': release.git_identity(source_snapshot)['sha'],
            'candidate_worker_revision': json.loads((source_snapshot / release.ASSET_ROOT / 'release.json').read_text())['revision'],
            'candidate_inference_settings': {'targetSims': 400, 'leafTactics': False, 'device': 'cpu'},
            'environment_file': str(portal_env), 'learner_db': str(learner),
            'old_ai_url': old_url, 'candidate_ai_url': candidate_url,
            'candidate_model_hash': CANDIDATE_MODEL, 'bundle_tournament_url': tournament_url,
        }
        config_path = scratch / 'config.json'
        config_path.write_text(json.dumps(configuration))
        release_scripts = source_snapshot / 'scripts/atari-go-release'
        script = release_scripts / 'release.py'

        def release_command(action):
            return json.loads(release.run(sys.executable, script, action, config_path, '--rehearsal'))

        staged = release_command('stage')
        metadata = json.loads((root / 'releases' / 'receipt.json').read_text())
        browser_checks = []
        if args.browser_session:
            browser = subprocess.Popen(['node', release_scripts / 'tabs.mjs', args.browser_session,
                                        portal_url, metadata['worker'], tournament_url], stdin=subprocess.PIPE,
                                       stdout=subprocess.PIPE, text=True)

            def close_browser():
                browser.stdin.close()
                browser.wait(timeout=20)
                browser.stdout.close()

            stack.callback(close_browser)

        def browser_phase(phase):
            if args.browser_session:
                browser.stdin.write(phase + '\n')
                browser.stdin.flush()
                release.require(select.select([browser.stdout], [], [], 30)[0], 'browser phase timed out')
                data = browser.stdout.readline()
                release.require(data, f'browser closed during phase {phase}')
                result = json.loads(data)
                release.require(result['phase'] == phase and result['wasm'], 'browser phase failed')
                browser_checks.append(result)

        browser_phase('before')
        before_bundle = release.portal_identity(portal_url, metadata['oldAssets'], expected_model=LEGACY_MODEL)
        activated = release_command('activate')
        browser_phase('candidate')
        six_levels = None
        if args.browser_session:
            six_levels_path = scratch / 'six-levels.json'
            subprocess.run(['node', release_scripts / 'verify-public.mjs', portal_url, args.browser_session,
                            manifest['revision'], CANDIDATE_MODEL, six_levels_path, '--manifest', manifest_path,
                            '--fixture'], check=True, timeout=60, cwd=source_snapshot)
            six_levels = json.loads(six_levels_path.read_text())
            release.require(six_levels['pass'] and len(candidate_moves) == 1, 'six-level browser check failed')
            # Fixture response timings do not measure performance of the elected N6.
            six_levels['n6'].pop('replyMs', None)
        release.require(len(candidate_checks) >= 4, 'expected three preactivation and one proxy health response')
        release.require(activated['previousBundle'] == before_bundle
                        and activated['candidateBundle']['sourcesSha256'] != before_bundle['sourcesSha256'], 'portal bundle identity did not change')
        tournament_after_join = release.json_get(base_tournament + '/health')
        with closing(sqlite3.connect(root / 'learner-before.sqlite')) as backup:
            release.require(backup.execute('SELECT value FROM release_rehearsal').fetchall() == [('before activation',)],
                            'online SQLite backup missed committed WAL rows')
        db.execute('INSERT INTO release_rehearsal VALUES (?)', ('after activation',))
        db.commit()
        compatibility = subprocess.run([bun, 'test', 'src/server/tournament-gameplay.test.ts', '--test-name-pattern', 'Atari Go'],
                                       env={**os.environ, 'CRJM_COMPAT_TOURNAMENT_CWD': str(legacy)},
                                       capture_output=True, text=True, cwd=source_snapshot)
        if compatibility.returncode != 0:
            print(compatibility.stderr, file=sys.stderr)
        release.require(compatibility.returncode == 0 and '1 pass' in compatibility.stderr, 'legacy tournament compatibility failed')
        restored = release_command('rollback')
        browser_phase('rollback')
        release.portal_identity(portal_url, metadata['assets'], expected_model=LEGACY_MODEL)
        release.require(db.execute('SELECT value FROM release_rehearsal ORDER BY rowid').fetchall()
                        == [('before activation',), ('after activation',)], 'rollback changed the live scratch database')
        release.require(release.json_get(base_tournament + '/health') == tournament_after_join,
                        'scratch tournament state changed across rollback')
        release.require(live_identity(old) == before, 'live services or checkout changed during rehearsal')
        receipt = {
            'checkedAt': datetime.now(timezone.utc).isoformat(), 'productionServicesChanged': False,
            'candidateSha': candidate_id['sha'], 'candidateCheckoutClean': not candidate_id['status'],
            'candidateGitTree': release.run('git', '-C', candidate, 'rev-parse', candidate_id['sha'] + '^{tree}'),
            'candidateWorkerManifestSha256': release.sha(manifest_bytes), 'rehearsalHarnessSha256': harness_sha,
            'tournamentSha': tournament_sha, 'stage': staged, 'activation': activated, 'rollback': restored,
            'legacyAndVersionedAssetHashesAcrossSwitch': metadata['assets'],
            'sqliteCommittedWalRowBackedUp': True, 'sqlitePostActivationRowRetainedAfterRollback': True,
            'isolatedTournamentRulesCheck': '80-ply training draw; legacy 81st move captures 40, wins black',
            'candidatePortalConnectedToLegacyTournament': any(check['connectedToLegacyTournament']
                                                               for check in browser_checks),
            'browserTabContinuity': browser_checks,
            'browserSixLevels': six_levels,
            'inferenceIdentity': {'source': 'isolated HTTP fixtures', 'candidateModelSha256': CANDIDATE_MODEL,
                                  'candidateDevice': 'cpu', 'candidateHealthResponses': len(candidate_checks),
                                  'candidateMoveResponses': len(candidate_moves), 'previousHealthResponses': len(old_checks)},
            'limitations': [*(['Candidate source included working-tree changes.'] if candidate_id['status'] else []),
                            *([] if browser_checks else ['HTTP bundle and asset retention were verified without tab interaction.']),
                            'GPU inference, public endpoints, and production activation were not exercised.'],
        }
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(receipt, indent=2) + '\n')
        print(json.dumps(receipt, indent=2))


if __name__ == '__main__':
    main()
