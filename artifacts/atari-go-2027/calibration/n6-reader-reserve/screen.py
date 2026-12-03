#!/usr/bin/env python3
"""Compare tactical readers by visits on public development fixtures."""

import argparse
import ast
import hashlib
import importlib.util
import io
import json
import sys
import unittest
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[4]
CORPUS = ROOT / 'artifacts/atari-go-2027/corpus/dev/items.jsonl'
ORACLE = ROOT / 'scripts/atari-go-certificates'
SERVICE = ROOT / 'training/atari_go/serve.py'
LEAF_TEST = ROOT / 'training/atari_go/n6_leaf_test.py'
sys.path[:0] = [str(ROOT / 'training'), str(ORACLE)]
from atari_go import rules
from solver_client import BIN, Solver

CAPS = (12_000, 3_000, 1_500)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(name, path):
    spec = importlib.util.spec_from_file_location('reader_' + name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def points(mask, reader):
    return [bit.bit_length() - 1 for bit in reader.bits(mask)]


def decision(reader, board, side, cap, version=rules.CRJM_2027):
    position = reader.Position.from_board(board, side, version)
    legal, captures, _ = position.moves()
    if captures:
        move = points(captures, reader)[0]
        return {'proof': [move, 1], 'options': [move], 'nodes': 0}
    safe = [bit.bit_length() - 1 for bit in reader.bits(legal) if not position.after(bit).moves()[1]]
    move, depth, remaining, nodes = reader.choose(position, safe, float('inf'), cap)
    proof = [move, depth] if move is not None else None
    options = [move] if move is not None else remaining or points(legal, reader)
    assert set(options) <= set(points(legal, reader))
    assert nodes <= cap + 1
    return {'proof': proof, 'options': options, 'nodes': nodes}


def verify_proof(result, signatures):
    move, depth = result['proof']
    assert signatures[move][depth - 1] == 'W', (move, depth)


def summarize(rows, cap):
    motifs = defaultdict(Counter)
    visited = sorted(row['nodes'] for row in rows)
    for row in rows:
        stats = motifs[row['motif']]
        stats[row['outcome']] += 1
        if row['proof']:
            stats[f"proved{row['proof'][1]}"] += 1
        if row['nodes'] >= cap:
            stats['atNodeCap'] += 1
    return {'motifs': dict(motifs), 'nodes': {'total': sum(visited),
            'p95': visited[(95 * len(visited) + 99) // 100 - 1], 'max': visited[-1]}}


def synthetic(readers, oracle):
    fixtures = (
        (5, 14, (4, 24, 36, 46, 3, 13, 21, 68, 16, 5)),
        (7, 16, (74, 3, 11, 42, 75, 8, 50, 47, 58, 9, 77, 63, 51, 48, 46, 53, 7, 17, 14, 60, 61, 13, 78)),
    )
    for depth, move, history in fixtures:
        board, side = rules.new_board(), rules.BLACK
        for point in history:
            board, status = rules.play(board, side, point, rules.CRJM_2027)
            assert status == rules.ONGOING
            side = rules.opponent(side)
        signature = oracle.analyze(''.join('.XO'[cell] for cell in board), 'BW'[side - 1], depth)
        assert not signature['capHit']
        for reader in readers:
            result = decision(reader, board, side, 12_000)
            assert result['proof'] == [move, depth]
            verify_proof(result, {row['m']: row['sig'] for row in signature['moves']})
            assert decision(reader, board, side, 0)['proof'] is None
    board = np.full(81, rules.WHITE, dtype=np.int8)
    board[:40] = rules.BLACK
    board[[40, 80]] = rules.EMPTY
    board, status = rules.play(board, rules.WHITE, 80, rules.CRJM_2027)
    assert status == rules.DRAW
    for reader in readers:
        assert decision(reader, board, rules.BLACK, 12_000)['options'] == []
        assert decision(reader, board, rules.BLACK, 12_000, version=None)['proof'] == [40, 1]
    return len(fixtures) + 1


def verify_service_leaf(readers):
    # Exercise the unchanged service function and its existing tests without
    # importing serve.py, opening a listener, or loading any model.
    service = ast.parse(SERVICE.read_text())
    tests = ast.parse(LEAF_TEST.read_text())
    leaf = next(node for node in service.body if isinstance(node, ast.FunctionDef) and node.name == '_read_leaf')
    fixtures = next(node for node in tests.body if isinstance(node, ast.ClassDef) and node.name == 'LeafTacticsTest')
    source = ast.Module(body=[leaf, fixtures], type_ignores=[])
    compiled = compile(source, str(SERVICE), 'exec')
    counts = {}
    for name, reader in readers.items():
        namespace = {'rules': rules, 'tactics': reader, 'unittest': unittest}
        exec(compiled, namespace)
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(namespace['LeafTacticsTest'])
        log = io.StringIO()
        report = unittest.TextTestRunner(stream=log).run(suite)
        assert report.wasSuccessful(), log.getvalue()
        counts[name] = report.testsRun
    return {'fixtures': counts, 'serviceSha256': digest(SERVICE), 'testsSha256': digest(LEAF_TEST)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('readers', nargs='+', help='baseline=/path/tactics.py and optional variants')
    args = parser.parse_args()
    paths = {name: Path(path) for name, path in (value.split('=', 1) for value in args.readers)}
    assert next(iter(paths)) == 'baseline'
    readers = {name: load(name, path) for name, path in paths.items()}
    items = [json.loads(line) for line in CORPUS.read_text().splitlines()]
    assert len(items) == 280 and all(item['split'] == 'dev' for item in items)
    evidence = {'source': {name: digest(path) for name, path in paths.items()},
                'corpusSha256': digest(CORPUS), 'oracleSha256': digest(BIN), 'caps': {}, 'oracleRechecks': 0,
                'serviceLeaf': verify_service_leaf(readers)}
    with Solver() as oracle:
        evidence['syntheticFixtures'] = synthetic(readers.values(), oracle)
        oracle_cache = {}
        for cap in CAPS:
            rows = defaultdict(list)
            for item in items:
                board = np.asarray(item['boardArray'], dtype=np.int8)
                correct = set(item['correctMoves'])
                baseline = None
                for name, reader in readers.items():
                    result = decision(reader, board, item['toPlay'], cap)
                    if name == 'baseline':
                        baseline = result
                    if result['proof']:
                        _, depth = result['proof']
                        signatures = {entry['m']: entry['sig'] for entry in item['moves']}
                        # Re-solve a newly selected proof, and any proof beyond the fixture's recorded horizon.
                        if result['proof'] != baseline['proof'] or depth > item['hmax']:
                            key = item['id'], max(depth, item['hmax'])
                            if key not in oracle_cache:
                                reply = oracle.analyze(item['board'], item['toMove'], key[1])
                                assert not reply['capHit'], f"oracle cap in public fixture {item['id']}"
                                oracle_cache[key] = {move['m']: move['sig'] for move in reply['moves']}
                            signatures = oracle_cache[key]
                        verify_proof(result, signatures)
                    options = set(result['options'])
                    outcome = ('guaranteed' if options and options <= correct else
                               'network' if options & correct else 'wrong')
                    rows[name].append({'id': item['id'], 'motif': item['motif'], 'outcome': outcome,
                                       'nodes': result['nodes'], 'proof': result['proof']})
            evidence['caps'][cap] = {
                name: summarize(results, cap) for name, results in rows.items()
            }
            for name in readers:
                if name == 'baseline':
                    continue
                comparable = zip(rows['baseline'], rows[name])
                changed = [{'id': trial['id'], 'motif': trial['motif'],
                            'from': original['outcome'], 'to': trial['outcome'],
                            'proofBefore': original['proof'], 'proofAfter': trial['proof']}
                           for original, trial in comparable if original['outcome'] != trial['outcome']]
                evidence['caps'][cap][name]['outcomeChanges'] = changed
        evidence['oracleRechecks'] = len(oracle_cache)
    print(json.dumps(evidence, indent=2))


if __name__ == '__main__':
    main()
