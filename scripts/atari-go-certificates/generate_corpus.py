#!/usr/bin/env python3
"""Gera uma partição do corpus táctico do Atari Go (crjm-2027).

Uso: generate_corpus.py --partition dev|pilot [--jobs 4]
     generate_corpus.py --prepare-sealed --sealed-root DIRECTÓRIO
     generate_corpus.py --partition test|reserve --sealed-root DIRECTÓRIO [--jobs 4]

Para test e reserve, a preparação grava sementes privadas antes de publicar o
compromisso v2. A geração lê apenas esses ficheiros privados e valida o compromisso.

Famílias: dedupe por molde OU por sequência causal (ver proposals.family_keys), entre todas as
partições anteriores e dentro desta; uma posição por família. Tetos (pré-registados em
PREREGISTRATION.json): 200 000 nós por posição, 10 000 propostas por motivo e partição.
"""
from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import math
import os
import secrets
import stat
import sys
import time
from multiprocessing import Pool
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluate import evaluate  # noqa: E402
from motifs import MOTIFS  # noqa: E402
from proposals import PHASE_QUOTA, label  # noqa: E402

ROOT = HERE.parent.parent
CORPUS = ROOT / "artifacts" / "atari-go-2027" / "corpus"
PUBLIC_SEEDS = {"dev": 20270101, "pilot": 20270202}
GENERATION = "v2"
SEALED = {"test", "reserve"}
ORDER = ["dev", "pilot", "test", "reserve"]
DEFAULT_N = {"dev": 40, "pilot": 40, "test": 48, "reserve": 32}
CAPTURE_N = {"dev": 40, "pilot": 40, "test": 64, "reserve": 32}
NODE_CAP = 200_000
PROPOSAL_CAP = 10_000
BATCH = 256
MOTIF_LIST = list(MOTIFS)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def source_hashes() -> dict:
    out = {}
    for name in ["motifs.py", "proposals.py", "evaluate.py", "rules_ref.py", "verify_certs.py",
                 "solver_client.py", "generate_corpus.py", "solver/atari_cert.cpp"]:
        out[name] = sha256_file(HERE / name)[:16]
    binary = HERE / "solver" / "atari_cert"
    out["solver-binary"] = sha256_file(binary)[:16] if binary.exists() else None
    return out


def require_private_directory(path: Path) -> Path:
    if path.is_symlink():
        raise ValueError("o directório privado não pode ser um symlink")
    path = path.resolve(strict=True)
    info = path.stat()
    if (path.is_relative_to(ROOT) or not path.is_dir() or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) != 0o700):
        raise ValueError("use um directório privado 0700, fora do checkout e do próprio utilizador")
    return path


def part_dir(part: str, sealed_root: Path | None = None) -> Path:
    if part not in SEALED:
        return CORPUS / part
    if sealed_root is None:
        raise ValueError("a partição selada exige --sealed-root")
    return sealed_root / part


def commitment_path(part: str) -> Path:
    return CORPUS / "commitments" / f"{part}-{GENERATION}.json"


def seed_commitment(seed: int, salt: str) -> str:
    return hashlib.sha256(f"{seed}|{salt}".encode()).hexdigest()


def private_material(path: Path) -> tuple[int, str]:
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "r") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
            raise ValueError("o ficheiro de semente deve ser regular, privado (0600) e do próprio utilizador")
        try:
            body = json.load(stream)
            if set(body) != {"seed", "salt"}:
                raise ValueError
            seed, salt = body["seed"], body["salt"]
            if (type(seed) is not int or not 128 <= seed.bit_length() <= 256 or not isinstance(salt, str)
                    or len(salt) != 64 or len(bytes.fromhex(salt)) != 32):
                raise ValueError
        except (TypeError, ValueError, KeyError):
            raise ValueError("material de selagem malformado") from None
    return seed, salt


def precommit_inputs() -> dict:
    return {
        "generation": GENERATION, "rulesVersion": "crjm-2027", "sources": source_hashes(),
        "generatorSha256": sha256_file(Path(__file__)),
        "publicFamiliesSha256": {part: sha256_file(part_dir(part) / "families.json") for part in PUBLIC_SEEDS},
        "nodeCap": NODE_CAP, "proposalCap": PROPOSAL_CAP,
        "expectedItems": {part: CAPTURE_N[part] + (len(MOTIF_LIST) - 1) * DEFAULT_N[part]
                          for part in ORDER if part in SEALED},
    }


def prepare_sealed(sealed_root: Path) -> None:
    precommit = commitment_path("seeds")
    if precommit.exists():
        raise ValueError("os compromissos das sementes v2 já existem")
    private = sealed_root / "secrets"
    private.mkdir(mode=0o700)
    committed = {}
    for part in ORDER:
        if part not in SEALED:
            continue
        seed = int(secrets.token_hex(32), 16)
        salt = secrets.token_hex(32)
        fd = os.open(private / f"{part}.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as stream:
            json.dump({"seed": seed, "salt": salt}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        committed[part] = seed_commitment(seed, salt)
    payload = {"schema": 1, **precommit_inputs(),
               "committedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
               "seedCommitments": committed}
    with precommit.open("x") as stream:
        stream.write(json.dumps(payload, indent=1) + "\n")
    print(f"Compromissos das sementes v2 gravados: {sha256_file(precommit)}")


def sealed_material(part: str, root: Path) -> tuple[int, str]:
    precommit = json.loads(commitment_path("seeds").read_text())
    if any(precommit.get(key) != value for key, value in precommit_inputs().items()):
        raise ValueError("fontes, famílias públicas ou critérios diferem do compromisso v2")
    private = require_private_directory(root / "secrets")
    seed, salt = private_material(private / f"{part}.json")
    if seed_commitment(seed, salt) != precommit["seedCommitments"][part]:
        raise ValueError("o material privado não corresponde ao compromisso v2")
    return seed, salt


def load_prior_keys(part: str, sealed_root: Path | None):
    mold, seq, canon = set(), set(), set()
    for prev in ORDER[: ORDER.index(part)]:
        f = part_dir(prev, sealed_root) / "families.json"
        if part in SEALED and not f.is_file():
            raise ValueError("faltam as famílias de uma partição anterior")
        if f.exists():
            d = json.loads(f.read_text())
            mold.update(d["mold"])
            seq.update(d["seq"])
            canon.update(d["canon"])
    return mold, seq, canon


def quotas(n: int) -> dict:
    o = int(PHASE_QUOTA["opening"] * n + 0.5)
    m = int(PHASE_QUOTA["middle"] * n + 0.5)
    return {"opening": o, "middle": m, "late": n - o - m}


def log_bin(x: int) -> str:
    if x == 0:
        return "0"
    e = int(math.log10(x))
    return f"1e{e}"


def free_bin(x: int) -> str:
    return f"{(x // 10) * 10}-{(x // 10) * 10 + 9}"


def run_motif(pool, part: str, motif: str, n: int, seed: int, prior, stats, seen):
    """Processa propostas em lotes ordenados; decisão sequencial e determinística."""
    quota = quotas(n)
    count = collections.Counter()
    items, spill = [], []
    used = 0
    t0 = time.time()
    while used < PROPOSAL_CAP and sum(count.values()) < n:
        remaining = [p for p in ("opening", "middle", "late") if count[p] < quota[p]]
        cyc = [p for p in remaining for _ in range(max(1, quota[p] - count[p]))] or ["middle"]
        take = min(BATCH, PROPOSAL_CAP - used)
        tasks = [dict(seed=seed, motif=motif, index=used + i, phase=cyc[(used + i) % len(cyc)], cap=NODE_CAP)
                 for i in range(take)]
        used += take
        for rec in pool.imap(evaluate, tasks, chunksize=4):
            st = stats[motif]
            st["proposals"] += 1
            phase = rec.get("phase", "?")
            status = "accepted" if rec["accepted"] else ("interrupted" if rec["capHit"] else "excluded")
            reason = rec["reason"] or "accepted"
            if rec["nodes"] or rec["evals"]:
                st["nodeHist"][f"{phase}|{status}|{log_bin(rec['nodes'])}"] += 1
            if "free" in rec:
                st["freeHist"][f"{phase}|{status}|{free_bin(rec['free'])}"] += 1
            st["reasons"][reason.split(":")[0] if reason.startswith("motif:") and False else reason] += 1
            st["wall"] += rec["wall"]
            st["nodesTotal"] += rec["nodes"]
            st["nodesMax"] = max(st["nodesMax"], rec["nodes"])
            if rec["capHit"]:
                st["interrupted"] += 1
            if not rec["accepted"]:
                continue
            if rec["mold"] in prior[0] or rec["seq"] in prior[1] or rec["canon"] in prior[2] \
                    or rec["mold"] in seen[0] or rec["seq"] in seen[1] or rec["canon"] in seen[2]:
                st["reasons"]["family-duplicate"] += 1
                continue
            bucket = rec["phaseActual"]
            if count[bucket] < quota[bucket] and sum(count.values()) < n:
                count[bucket] += 1
                items.append(rec)
                seen[0].add(rec["mold"]); seen[1].add(rec["seq"]); seen[2].add(rec["canon"])
            elif len(spill) < 80:
                spill.append(rec)
            else:
                st["reasons"]["quota-bucket-full"] += 1
    shortfall = {p: quota[p] - count[p] for p in quota if count[p] < quota[p]}
    for rec in spill:  # preenche com excedentes de outras fases (sinalizado)
        if len(items) >= n:
            break
        if rec["mold"] in seen[0] or rec["seq"] in seen[1] or rec["canon"] in seen[2]:
            continue
        items.append(rec)
        rec["quotaFill"] = True
        seen[0].add(rec["mold"]); seen[1].add(rec["seq"]); seen[2].add(rec["canon"])
    st = stats[motif]
    st.update(proposalsUsed=used, accepted=len(items), quota=quota, shortfall=shortfall,
              targetN=n, elapsed=round(time.time() - t0, 1), met=len(items) >= n)
    return items


def build_items(part: str, recs: list[dict], seed: int, salt: str):
    light, certs = [], []
    counters = collections.Counter()
    for rec in recs:
        motif = rec["motif"]
        counters[motif] += 1
        iid = f"{part}-{motif}-{counters[motif]:03d}"
        board = rec["board"]
        arr = [".XO".index(c) for c in board]
        stm = 0 if rec["toMove"] == "B" else 1
        legal_caps = [m["m"] for m in rec["moves"] if m["cap"]]
        safe = [m["m"] for m in rec["moves"] if m["sig"][1:2] != "L"]
        item = {
            "schema": 1, "id": iid, "split": part, "level": rec["level"], "motif": motif,
            "family": rec["mold"], "seqKey": rec["seq"], "rulesVersion": "crjm-2027",
            "board": board, "boardArray": arr, "toMove": rec["toMove"], "toPlay": stm + 1,
            "lastMove": rec["history"][-1], "history": rec["history"],
            "hmax": rec["hmax"], "moves": rec["moves"],
            "correctMoves": rec["correctMoves"], "solutions": rec["correctMoves"],
            "solutionLabels": [label(m) for m in rec["correctMoves"]],
            "wrongMoves": rec["wrongMoves"], "sieve": rec["sieve"], "sieveSize": rec["altCount"],
            "inherited": {"captureMoves": legal_caps, "safeMoves": safe},
            "stones": rec["stones"], "freeIntersections": rec["free"], "phase": rec["phaseActual"],
            "zone": rec["zoneCorrect"], "colour": rec["toMove"],
            "witnesses": rec["res"].get("witnesses"), "decoys": rec["res"].get("decoys"),
            "solver": {"nodes": rec["nodes"], "evals": rec["evals"], "lemmaHits": rec["lemmaHits"],
                       "certNodes": rec["certNodes"], "nodeCap": NODE_CAP},
            "proposal": {"seed": seed, "index": rec["index"], "requestedPhase": rec["phase"]},
            "quotaFill": bool(rec.get("quotaFill")),
        }
        item["commitment"] = hashlib.sha256((salt + json.dumps(item, sort_keys=True)).encode()).hexdigest()
        light.append(item)
        certs.append({"id": iid, "certificate": rec["certificate"]})
    return light, certs


def write_partition(part: str, light, certs, stats, seed: int, salt: str, d: Path):
    items_path, certs_path = d / "items.jsonl", d / "certs.jsonl.gz"
    with open(items_path, "w") as f:
        for it in light:
            f.write(json.dumps(it, separators=(",", ":")) + "\n")
    with gzip.open(certs_path, "wt", compresslevel=6) as f:
        for c in certs:
            f.write(json.dumps(c, separators=(",", ":")) + "\n")
    fam = {"mold": [i["family"] for i in light], "seq": [i["seqKey"] for i in light],
           "canon": []}
    # canon: recalcular a partir do tabuleiro (guardado nos itens)
    from proposals import board_canon_hash
    fam["canon"] = [board_canon_hash(i["board"], 0 if i["toMove"] == "B" else 1) for i in light]
    (d / "families.json").write_text(json.dumps(fam))
    by_motif = collections.defaultdict(lambda: collections.Counter())
    for it in light:
        by_motif[it["motif"]]["items"] += 1
        by_motif[it["motif"]][f"colour:{it['colour']}"] += 1
        by_motif[it["motif"]][f"zone:{it['zone']}"] += 1
        by_motif[it["motif"]][f"phase:{it['phase']}"] += 1
    ser_stats = {}
    for m, st in stats.items():
        ser_stats[m] = {k: (dict(v) if isinstance(v, collections.Counter) else v) for k, v in st.items()}
    manifest = {
        "schema": 1, "partition": part, "sealed": part in SEALED, "rulesVersion": "crjm-2027",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "nodeCap": NODE_CAP, "proposalCap": PROPOSAL_CAP,
        "phaseQuota": PHASE_QUOTA, "phaseRanges": {"opening": "8-11", "middle": "12-27", "late": "28-44"},
        "sources": source_hashes(),
        "counts": {m: dict(c) for m, c in by_motif.items()},
        "itemsSha256": sha256_file(items_path), "certsSha256": sha256_file(certs_path),
        "items": len(light), "stats": ser_stats,
    }
    if part in SEALED:
        public = {
            "schema": 1, "partition": part, "sealed": True, "generation": GENERATION,
            "generatedAt": manifest["generatedAt"], "nodeCap": NODE_CAP, "proposalCap": PROPOSAL_CAP,
            "sources": manifest["sources"],
            "itemsSha256": manifest["itemsSha256"], "certsSha256": manifest["certsSha256"],
            "seedCommitment": seed_commitment(seed, salt),
            "seedPrecommitSha256": sha256_file(commitment_path("seeds")),
            "itemCount": len(light),
            "countsPerMotif": {m: c["items"] for m, c in by_motif.items()},
            "itemCommitments": {i["id"]: i["commitment"] for i in light},
            "note": "Itens, certificados e seed seladas até ao congelamento do candidato; "
                    "commitment = sha256(sal + item JSON canónico).",
        }
        (d / "salt.txt").write_text(salt)
        (d / "manifest.json").write_text(json.dumps({**manifest, "seed": seed, "salt": salt}, indent=1))
        for f in d.iterdir():
            os.chmod(f, 0o600)
    else:
        manifest["seed"] = seed
        (d / "manifest.json").write_text(json.dumps(manifest, indent=1))
    return manifest, public if part in SEALED else None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    action = ap.add_mutually_exclusive_group(required=True)
    action.add_argument("--partition", choices=ORDER)
    action.add_argument("--prepare-sealed", action="store_true")
    ap.add_argument("--sealed-root", type=Path)
    ap.add_argument("--n", type=int, help="famílias por motivo (por omissão conforme a partição)")
    ap.add_argument("--jobs", type=int, default=14)
    ap.add_argument("--motifs", nargs="*", default=MOTIF_LIST)
    args = ap.parse_args()
    part = args.partition
    root = require_private_directory(args.sealed_root) if args.sealed_root is not None else None
    if args.prepare_sealed:
        if root is None:
            ap.error("--prepare-sealed exige --sealed-root")
        prepare_sealed(root)
        return 0
    if part in SEALED:
        if root is None or args.n is not None or args.motifs != MOTIF_LIST:
            ap.error("a geração selada exige --sealed-root e os motivos e contagens pré-registados")
        if part_dir(part, root).exists() or commitment_path(part).exists():
            ap.error("a partição v2 já existe")
        seed, salt = sealed_material(part, root)
        os.umask(0o077)
    else:
        seed, salt = PUBLIC_SEEDS[part], secrets.token_hex(16)
    d = part_dir(part, root)
    if (d / "items.jsonl").exists():
        ap.error("a partição já existe")
    prior = load_prior_keys(part, root)
    seen = (set(), set(), set())
    stats = {m: {"proposals": 0, "reasons": collections.Counter(), "nodeHist": collections.Counter(),
                 "freeHist": collections.Counter(), "wall": 0.0, "nodesTotal": 0, "nodesMax": 0,
                 "interrupted": 0} for m in args.motifs}
    recs = []
    with Pool(args.jobs) as pool:
        for motif in args.motifs:
            n = args.n or (CAPTURE_N[part] if motif == "immediate-capture" else DEFAULT_N[part])
            t0 = time.time()
            got = run_motif(pool, part, motif, n, seed, prior, stats, seen)
            recs += got
            st = stats[motif]
            print(f"[{part}] {motif}: {len(got)}/{n} itens, {st['proposalsUsed']} propostas, "
                  f"shortfall={st['shortfall']}, {time.time() - t0:.1f}s", flush=True)
    light, certs = build_items(part, recs, seed, salt)
    if part in SEALED:
        if not all(row["met"] for row in stats.values()):
            raise ValueError("a partição v2 não atingiu a contagem pré-registada dentro dos tetos")
        with TemporaryDirectory(dir=root, prefix=f".{part}-") as scratch:
            staged = Path(scratch) / part
            staged.mkdir(mode=0o700)
            m, public = write_partition(part, light, certs, stats, seed, salt, staged)
            staged.rename(d)
        with commitment_path(part).open("x") as stream:
            stream.write(json.dumps(public, indent=1) + "\n")
    else:
        d.mkdir(parents=True, exist_ok=True)
        m, _ = write_partition(part, light, certs, stats, seed, salt, d)
    print(f"[{part}] escrito: {m['items']} itens, itemsSha256={m['itemsSha256'][:16]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
