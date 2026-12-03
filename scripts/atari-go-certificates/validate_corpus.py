#!/usr/bin/env python3
"""Validação estrutural e diferencial do corpus (todas as partições, incluindo as seladas).

Verifica: ficheiros vs manifesto/compromissos, mínimos por motivo, famílias disjuntas dentro e
entre partições, simetria/duplicados, cobertura de cores/zonas/fases, regras lentas == rápidas
para os lances legais de cada item, e (opção --differential) re-resolução com Lema R e atalho
h=3 desligados a comparar todas as assinaturas. O relatório sobre partições seladas é agregado
(sem posições).

Uso: validate_corpus.py --sealed-root DIRECTÓRIO [--differential] [--out relatório.json]
"""
from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from generate_corpus import (  # noqa: E402
    CAPTURE_N, DEFAULT_N, GENERATION, NODE_CAP, ORDER, PROPOSAL_CAP, SEALED,
    commitment_path, part_dir, require_private_directory, sealed_material, seed_commitment, sha256_file,
)
from motifs import MOTIFS  # noqa: E402
from proposals import board_canon_hash  # noqa: E402
from rules_ref import board_to_bits, fast_legal_moves, slow_legal_moves  # noqa: E402

MIN_PER_MOTIF = 24
MIN_CAPTURE_SEALED = 64


def load(part: str, root: Path):
    d = part_dir(part, root)
    with open(d / "items.jsonl") as f:
        return [json.loads(ln) for ln in f if ln.strip()], json.loads((d / "manifest.json").read_text())


def _diff_one(item):
    from solver_client import Solver
    s = Solver({"ATARI_CERT_NOLEMMA": "1", "ATARI_CERT_NOCLOSED": "1"})
    try:
        r = s.analyze(item["board"], item["toMove"], item["hmax"], cap=3_000_000)
    finally:
        s.close()
    if r.get("capHit"):
        return item["id"], "cap"
    sig = {m["m"]: m["sig"] for m in r["moves"]}
    ref = {m["m"]: m["sig"] for m in item["moves"]}
    return item["id"], ("ok" if sig == ref else "DIFF")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sealed-root", required=True, type=Path)
    ap.add_argument("--differential", action="store_true")
    ap.add_argument("--jobs", type=int, default=12)
    ap.add_argument("--out")
    args = ap.parse_args()
    root = require_private_directory(args.sealed_root)
    report: dict = {"generation": GENERATION, "partitions": {}, "errors": []}
    all_keys = {"mold": {}, "seq": {}, "canon": {}}
    err = report["errors"]
    for part in ORDER:
        items, man = load(part, root)
        d = part_dir(part, root)
        pr: dict = {
            "items": len(items), "sealed": part in SEALED,
            "itemsSha256": sha256_file(d / "items.jsonl"), "certsSha256": sha256_file(d / "certs.jsonl.gz"),
        }
        if pr["itemsSha256"] != man["itemsSha256"]:
            err.append(f"{part}: itemsSha256 não corresponde ao manifesto")
        if pr["certsSha256"] != man["certsSha256"]:
            err.append(f"{part}: certsSha256 não corresponde ao manifesto")
        if part in SEALED:
            require_private_directory(d)
            pub = json.loads(commitment_path(part).read_text())
            preregistered_seed, preregistered_salt = sealed_material(part, root)
            if pub["generation"] != GENERATION or pub["itemCount"] != len(items):
                err.append(f"{part}: geração ou count do compromisso público divergente")
            if pub["seedPrecommitSha256"] != sha256_file(commitment_path("seeds")):
                err.append(f"{part}: compromisso prévio da seed divergente")
            if man["sources"] != pub["sources"] or man["nodeCap"] != NODE_CAP or man["proposalCap"] != PROPOSAL_CAP:
                err.append(f"{part}: fontes ou tetos divergentes")
            if pub["itemsSha256"] != man["itemsSha256"] or pub["certsSha256"] != man["certsSha256"]:
                err.append(f"{part}: compromisso público != ficheiros")
            salt = (d / "salt.txt").read_text()
            if (man["seed"], salt) != (preregistered_seed, preregistered_salt) \
                    or seed_commitment(man["seed"], salt) != pub["seedCommitment"]:
                err.append(f"{part}: compromisso da seed não confere")
            if set(pub["itemCommitments"]) != {item["id"] for item in items}:
                err.append(f"{part}: IDs dos compromissos públicos inválidos")
            for it in items:
                if it["proposal"]["seed"] != preregistered_seed or it["solver"]["nodeCap"] != NODE_CAP \
                        or it["solver"]["nodes"] > NODE_CAP:
                    err.append(f"{part}: proposta ou teto por item divergente")
                    break
                c = it["commitment"]
                body = {k: v for k, v in it.items() if k != "commitment"}
                if hashlib.sha256((salt + json.dumps(body, sort_keys=True)).encode()).hexdigest() != c:
                    err.append(f"{part}: compromisso do item {it['id']} não confere")
                    break
                if pub["itemCommitments"].get(it["id"]) != c:
                    err.append(f"{part}: compromisso público do item {it['id']} difere")
                    break
        per = collections.defaultdict(lambda: collections.Counter())
        ids = set()
        families = {key: [] for key in all_keys}
        for it in items:
            if it["id"] in ids:
                err.append(f"{part}: id duplicado {it['id']}")
            ids.add(it["id"])
            m = it["motif"]
            per[m]["n"] += 1
            per[m]["colour:" + it["colour"]] += 1
            per[m]["zone:" + it["zone"]] += 1
            per[m]["phase:" + it["phase"]] += 1
            if it["quotaFill"]:
                per[m]["quotaFill"] += 1
            for key, val in (("mold", it["family"]), ("seq", it["seqKey"]),
                             ("canon", board_canon_hash(it["board"], 0 if it["toMove"] == "B" else 1))):
                if val in all_keys[key]:
                    err.append(f"família/posição repetida ({key}): {it['id']} ~ {all_keys[key][val]}")
                all_keys[key][val] = it["id"]
                families[key].append(val)
            # regras: lenta == rápida == solver para os lances legais da raiz
            b, w = board_to_bits(it["board"])
            stm = 0 if it["toMove"] == "B" else 1
            fast = dict(fast_legal_moves(b, w, stm))
            arr = [{".": 0, "X": 1, "O": 2}[c] for c in it["board"]]
            slow = dict(slow_legal_moves(arr, 1 + stm))
            if fast != slow or {m_["m"]: bool(m_["cap"]) for m_ in it["moves"]} != fast:
                err.append(f"{it['id']}: lances legais divergem entre implementações")
        if json.loads((d / "families.json").read_text()) != families:
            err.append(f"{part}: chaves das famílias divergentes")
        with gzip.open(d / "certs.jsonl.gz", "rt") as stream:
            cert_ids = [json.loads(line)["id"] for line in stream]
        if set(cert_ids) != ids or len(cert_ids) != len(ids):
            err.append(f"{part}: certificados insuficientes ou repetidos")
        pr["perMotif"] = {m: dict(c) for m, c in per.items()}
        for motif in MOTIFS:
            need = MIN_CAPTURE_SEALED if (motif == "immediate-capture" and part == "test") else MIN_PER_MOTIF
            n = per[motif]["n"]
            if part in SEALED:
                expected = CAPTURE_N[part] if motif == "immediate-capture" else DEFAULT_N[part]
                stats = man["stats"][motif]
                if (n != expected or pub["countsPerMotif"][motif] != expected or not stats["met"]
                        or stats["proposalsUsed"] > PROPOSAL_CAP or stats["nodesMax"] > NODE_CAP):
                    err.append(f"{part}/{motif}: contagem ou teto divergente")
            if n < need:
                err.append(f"{part}/{motif}: {n} < {need} famílias")
            for col in ("B", "W"):
                if per[motif]["colour:" + col] == 0:
                    err.append(f"{part}/{motif}: sem cor {col}")
        report["partitions"][part] = pr
    if args.differential:
        diffs = collections.Counter()
        bad = []
        for part in ORDER:
            items, _ = load(part, root)
            with ProcessPoolExecutor(args.jobs) as ex:
                for iid, res in ex.map(_diff_one, items, chunksize=4):
                    diffs[res] += 1
                    if res == "DIFF":
                        bad.append(iid)
        report["differential"] = dict(diffs)
        if bad or diffs["cap"]:
            err.append(f"differential: {len(bad)} diferenças e {diffs['cap']} interrupções sem Lema R/atalho")
    report["ok"] = not err
    text = json.dumps(report, indent=1)
    if args.out:
        Path(args.out).write_text(text)
    print(json.dumps({k: v for k, v in report.items() if k != "partitions"}, indent=1))
    for part, pr in report["partitions"].items():
        print(part, pr["items"], {m: c["n"] for m, c in pr["perMotif"].items()})
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
