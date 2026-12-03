"""Certify three fixed histories for the tactical evaluator smoke."""
import gzip
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "atari-go-certificates"))
from motifs import MOTIFS, classify
from rules_ref import replay
from solver_client import Solver

FIXTURES = {
    "immediate-capture": [9, 0, 80, 70],
    "immediate-defense": [0, 9, 80, 70],
    "quiet-safety": [40, 9, 42, 17, 44, 63],
}
RULES = "crjm-2027"


def main():
    directory = Path(sys.argv[1])
    directory.mkdir(parents=True, exist_ok=True)
    records, certificates = [], []
    with Solver() as solver:
        for motif, history in FIXTURES.items():
            b, w, side, game = replay(history, "2027")
            if game != "a-jogar":
                raise ValueError(f"{motif} must be playable")
            board = "".join("X" if b >> point & 1 else "O" if w >> point & 1 else "." for point in range(81))
            to_move = "BW"[side]
            _, hmax, horizon = MOTIFS[motif]
            proof = solver.analyze(board, to_move, hmax, cert=True, hstar=horizon)
            result = classify(motif, board, side, "2027", {m["m"]: m["sig"] for m in proof["moves"]})
            if not result["ok"]:
                raise ValueError(result)
            identifier = f"dev-{motif}-001"
            records.append({
                "schema": 1, "id": identifier, "family": digest("mold-" + motif), "seqKey": digest("seq-" + motif),
                "split": "dev", "motif": motif, "rulesVersion": RULES,
                "board": board, "boardArray": [".XO".index(cell) for cell in board],
                "toMove": to_move, "toPlay": side + 1, "history": history, "lastMove": history[-1],
                "hmax": hmax, "moves": proof["moves"], "correctMoves": result["correct"], "solutions": result["correct"],
            })
            certificates.append({"id": identifier, "certificate": proof["cert"]})
    items = jsonl(records)
    certs = gzip.compress(jsonl(certificates), mtime=0)
    (directory / "items.jsonl").write_bytes(items)
    (directory / "certs.jsonl.gz").write_bytes(certs)
    commitment = {
        "schema": 1, "partition": "dev", "sealed": False, "rulesVersion": RULES, "items": len(records),
        "itemsSha256": hashlib.sha256(items).hexdigest(),
        "certsSha256": hashlib.sha256(certs).hexdigest(),
        "counts": {motif: {"items": 1} for motif in FIXTURES},
    }
    (directory / "manifest.json").write_text(json.dumps(commitment, indent=2) + "\n")


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:16]


def jsonl(records):
    return "".join(json.dumps(item, separators=(",", ":")) + "\n" for item in records).encode()


if __name__ == "__main__":
    main()
