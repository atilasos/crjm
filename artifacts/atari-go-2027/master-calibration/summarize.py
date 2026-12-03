"""Summarize development-only timing and paired-game journals."""
import json
from collections import Counter, defaultdict
from math import ceil
from pathlib import Path
from statistics import median
import sys


def rows(path):
    with open(path) as data:
        return [json.loads(line) for line in data]


def timing(samples):
    ordered = sorted(samples)
    return {
        "n": len(ordered),
        "medianMs": round(median(ordered), 2),
        "p95Ms": round(ordered[ceil(0.95 * len(ordered)) - 1], 2),
        "maxMs": round(ordered[-1], 2),
    }


def bootstrap(pairs):
    """Exact percentile bootstrap over observed opening pairs."""
    probability = {0: 1.0}
    for _ in pairs:
        next_probability = defaultdict(float)
        for total, mass in probability.items():
            for score in pairs:
                next_probability[total + score] += mass / len(pairs)
        probability = next_probability
    bounds = []
    for threshold in (0.025, 0.975):
        cumulative = 0.0
        for total, mass in sorted(probability.items()):
            cumulative += mass
            if cumulative >= threshold:
                bounds.append(round(total / (4 * len(pairs)), 4))
                break
    return bounds


def score(game):
    winner = game["result"]["winner"]
    return 1 if winner == 0 else 2 * (winner == game["subjectColor"])


def split_journal(journal):
    matches = {}
    for row in journal:
        if row.get("type") == "game":
            games.append(row)
        else:
            games = []
            match = row["match"]
            matches[match["opponent"] if isinstance(match, dict) else match] = (row, games)
    return matches


def strength(journal, original):
    result = {}
    for match, (header, games) in split_journal(journal).items():
        by_pair = defaultdict(dict)
        outcomes = Counter()
        requests = []
        sims = []
        for game in games:
            if game["invalid"]:
                outcomes["invalid"] += 1
                continue
            points = score(game)
            outcomes[("losses", "draws", "wins")[points]] += 1
            by_pair[game["opening"]["family"]][game["subjectColor"]] = points
            for move in game["moves"]:
                if move["engine"] != "c6":
                    continue
                requests.append(move["elapsedMs"])
                if move["stats"]["sims"]:
                    sims.append(move["stats"]["sims"])
        pairs = [sum(colors.values()) for colors in by_pair.values() if len(colors) == 2]
        result[match] = {
            "scheduledPairs": header["count"], "completedPairs": len(pairs),
            **{name: outcomes[name] for name in ("wins", "draws", "losses", "invalid")},
            "pairScores": [score / 2 for score in pairs],
            "bootstrap95": bootstrap(pairs) if pairs else None,
            "roundTrip": timing(requests) if requests else None,
            "medianSimsExcludingRootProof": median(sims) if sims else None,
        }
        if match in original:
            historical = defaultdict(dict)
            for game in original[match][1]:
                if not game["invalid"]:
                    historical[game["opening"]["family"]][game["subjectColor"]] = score(game)
            deltas = [sum(colors.values()) - sum(historical[family].values())
                      for family, colors in by_pair.items()
                      if len(colors) == len(historical.get(family, {})) == 2]
            if deltas:
                result[match]["matchedGainOverOriginal400"] = {
                    "pairs": len(deltas), "pointsPerPair": sum(deltas) / (4 * len(deltas)),
                    "bootstrap95": bootstrap(deltas),
                }
    return result


def main():
    directory = Path(__file__).parent
    probes = defaultdict(list)
    for probe in rows(directory / "http-probe.jsonl"):
        probes[probe["endpoint"]].append(probe)
    positions = rows(directory / "fixed-positions.jsonl")
    fixed = defaultdict(int)
    for row in positions:
        for comparison in row["comparisons"]:
            config = f'{comparison["sims"]}-leaf-{int(comparison["leaf"])}'
            fixed[config] += comparison["provenLoss"]
    print(json.dumps({
        "fixedPositions": {"count": len(positions), "observedProvenLosses": fixed},
        "warmRoundTrip": {
            endpoint: {**timing([probe["ms"] for probe in samples]),
                       "emptySims": [probe["stats"]["sims"] for probe in samples if probe["kind"] == "empty"],
                       "sevenPlyMs": next(probe["ms"] for probe in samples if probe["kind"] == "seven-ply")}
            for endpoint, samples in probes.items()
        },
        "paired": strength(
            rows(Path(sys.argv[1]) if len(sys.argv) > 1 else directory / "1600-tactics.jsonl"),
            split_journal(rows(directory / "original-400-outcomes.jsonl")),
        ),
    }, indent=2))


if __name__ == "__main__":
    main()
