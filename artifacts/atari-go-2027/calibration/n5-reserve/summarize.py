#!/usr/bin/env python3
"""Summarize paired fixed-work development screens and tactical checks."""

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path
from random import Random
from statistics import mean


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def paired_interval(values):
    random = Random(20271203)
    samples = sorted(mean(random.choices(values, k=len(values))) for _ in range(10_000))
    return [samples[250], samples[9750]]


def summarize(path):
    header, *games = map(json.loads, path.read_text().splitlines())
    pairs = defaultdict(list)
    tally = Counter()
    for game in games:
        winner = game['result']['winner']
        score = 0.5 if winner in (None, 0) else float(winner == game['subjectColor'])
        tally[{0.0: 'losses', 0.5: 'draws', 1.0: 'wins'}[score]] += 1
        pairs[game['opening']['family']].append((game['subjectColor'], score))
    if len(pairs) != header['count'] or any(sorted(color for color, _ in pair) != [1, 2] for pair in pairs.values()):
        raise ValueError(f'Incomplete color-swapped pairs in {path.name}')
    scores = {family: mean(score for _, score in pair) for family, pair in pairs.items()}
    return ({
        'pairs': len(pairs), **{key: tally[key] for key in ('wins', 'losses', 'draws')},
        'score': mean(scores.values()), 'paired95': paired_interval(list(scores.values())),
        'openingRange': [header['from'], header['from'] + header['count'] - 1],
        'openingSha256': header['openingSha256'],
        'engines': [{key: value for key, value in desc.items() if key != 'identity'}
                    | {'wasmSha256': desc['identity']['wasm']} for desc in header['descriptors']],
        'journalSha256': digest(path),
    }, scores)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch', type=Path)
    args = parser.parse_args()
    matches = {}
    scores = {}
    for path in sorted(args.scratch.glob('*.jsonl')):
        matches[path.stem], scores[path.stem] = summarize(path)
    for scenario in ('n4-standard', 'n4-quarter', 'n4-expanded', 'n4-expanded-quarter'):
        control = scores.get(f'v5-{scenario}')
        if control is None:
            continue
        for variant in ('r1', 'r2', 'r3'):
            key = f'{variant}-{scenario}'
            if key not in scores:
                continue
            candidate = scores[key]
            if candidate.keys() != control.keys():
                raise ValueError('Mismatched paired control')
            deltas = [score - control[family] for family, score in candidate.items()]
            matches[key]['deltaAgainstMatchedV5'] = {'points': mean(deltas), 'paired95': paired_interval(deltas)}
    tactics = {path.stem.removesuffix('-tactics'): json.loads(path.read_text())
               for path in sorted(args.scratch.glob('*-tactics.json'))}
    print(json.dumps({'matches': matches, 'tactics': tactics}, indent=2))


if __name__ == '__main__':
    main()
