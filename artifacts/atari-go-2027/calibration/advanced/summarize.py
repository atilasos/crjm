"""Summarize the development journals produced by matches.mjs."""
from collections import Counter
import gzip
from hashlib import sha256
import json
from math import ceil
from statistics import median
from pathlib import Path
import sys


def load(path):
    data = path.read_bytes()
    if path.suffix == ".gz":
        data = gzip.decompress(data)
    lines = data.splitlines()
    return sha256(data).hexdigest(), [json.loads(line) for line in lines]


def summarize(path):
    digest, (header, *games) = load(path)
    outcomes = Counter(
        "drawn" if not game["result"]["winner"]
        else "won" if game["result"]["winner"] == game["subjectColor"]
        else "lost"
        for game in games
    )
    pairs = Counter(game["opening"]["family"] for game in games)
    turns = [[], []]
    for game in games:
        for i, move in enumerate(game["moves"], start=len(game["opening"]["moves"])):
            side = i % 2 + 1
            slot = int(side != game["subjectColor"])
            turns[slot].append(move)
    engine_reports = []
    for engine, moves in zip(header["engines"], turns):
        latency = sorted(move["elapsedMs"] for move in moves)
        engine_reports.append({
            "level": engine["level"],
            "budgetMs": engine["budgetMs"],
            "nodeCap": engine["nodeCap"],
            "wasmSha256": engine["identity"]["wasm"],
            "moves": len(moves),
            "medianNodes": median(move["nodes"] for move in moves) if moves else None,
            "medianDepth": median(move["depth"] for move in moves) if moves else None,
            "p95DirectMs": latency[ceil(len(latency) * 0.95) - 1] if latency else None,
            "maxDirectMs": latency[-1] if latency else None,
        })
    return {
        "journalSha256": digest,
        "from": header["from"],
        "pairsRequested": header["count"],
        "pairsComplete": sum(value == 2 for value in pairs.values()),
        "mode": header["mode"],
        "engines": engine_reports,
        "won": outcomes["won"],
        "lost": outcomes["lost"],
        "drawn": outcomes["drawn"],
        "score": (outcomes["won"] + outcomes["drawn"] / 2) / len(games) if games else None,
    }


def main():
    report = {}
    for arg in sys.argv[1:]:
        path = Path(arg)
        report[path.name.split(".jsonl")[0]] = summarize(path)
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
