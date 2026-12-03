#!/usr/bin/env python3
"""Mutações dirigidas: respostas ilegais, '-1' indevido e remoção de filhos têm de ser rejeitadas.
(Trocar uma resposta refutadora por outra refutadora é legítimo e é aceite; ver mutation_test.py.)"""
import copy, gzip, json, random, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_corpus import CORPUS
from verify_certs import verify_item
from rules_ref import board_to_bits

def run(args):
    it, name = args
    return name, verify_item(it)["ok"]

def main():
    rng = random.Random(11)
    items = [json.loads(l) for l in open(CORPUS / "dev" / "items.jsonl")]
    certs = {}
    with gzip.open(CORPUS / "dev" / "certs.jsonl.gz", "rt") as f:
        for l in f:
            c = json.loads(l); certs[c["id"]] = c["certificate"]
    tasks = []
    for it in rng.sample([i for i in items if i["level"] >= 4], 28):
        base = copy.deepcopy(it); base["certificate"] = certs[it["id"]]
        occ = [i for i, ch in enumerate(it["board"]) if ch != "."]
        ns = [k for k, n in enumerate(base["certificate"]["nodes"]) if n[0] == 1]
        if ns:
            m = copy.deepcopy(base); k = rng.choice(ns); tr = m["certificate"]["nodes"][k][1]
            j = 3 * rng.randrange(len(tr) // 3) + 1; tr[j] = rng.choice(occ); tasks.append((m, "N-reply-occupied"))
            m = copy.deepcopy(base); k = rng.choice(ns); tr = m["certificate"]["nodes"][k][1]
            j = 3 * rng.randrange(len(tr) // 3) + 1; tr[j] = -1; tr[j + 1] = -1; tasks.append((m, "N-no-reply"))
        ws = [k for k, n in enumerate(base["certificate"]["nodes"]) if n[0] == 0 and len(n) > 3]
        if ws:
            m = copy.deepcopy(base); k = rng.choice(ws); m["certificate"]["nodes"][k].pop(); tasks.append((m, "W-drop-child"))
            m = copy.deepcopy(base); k = rng.choice(ws); m["certificate"]["nodes"][k][1] = occ[0]; tasks.append((m, "W-move-occupied"))
    with ProcessPoolExecutor(14) as ex:
        res = list(ex.map(run, tasks))
    from collections import Counter
    tot, acc = Counter(), Counter()
    for n, ok in res:
        tot[n] += 1; acc[n] += ok
    print({n: f"{tot[n]-acc[n]}/{tot[n]} rejeitadas" for n in tot})
    return 1 if any(acc.values()) else 0

if __name__ == "__main__":
    sys.exit(main())
