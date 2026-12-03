#!/usr/bin/env python3
"""Consulta o oracle táctico exacto sobre uma posição arbitrária.

  oracle.py analyze --board <81 chars .XO> --to-move B|W [--hmax 7] [--cap 200000] [--rules 2027|legacy]
  oracle.py analyze --history "A1 E5 ..."         # historial a partir do tabuleiro vazio (coordenadas A1..I9)
  oracle.py classify ... --motif atari-choice      # aplica a definição do motivo (imprime correctos)

Imprime, por lance legal da raiz, a assinatura W/L/O/U para h=1..hmax (ply 1 = lance da raiz).
"""
import argparse, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from motifs import MOTIFS, classify
from rules_ref import bits_to_board, label, parse_label, replay
from solver_client import Solver

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["analyze", "classify"])
    ap.add_argument("--board"); ap.add_argument("--to-move", choices=["B", "W"])
    ap.add_argument("--history"); ap.add_argument("--hmax", type=int, default=7)
    ap.add_argument("--cap", type=int, default=200000); ap.add_argument("--rules", default="2027")
    ap.add_argument("--motif", choices=list(MOTIFS))
    a = ap.parse_args()
    if a.history is not None:
        b, w, stm, state = replay([parse_label(t) for t in a.history.split()], a.rules)
        if state != "a-jogar":
            sys.exit(f"posição terminal: {state}")
        board, tm = bits_to_board(b, w), "BW"[stm]
    else:
        board, tm = a.board, a.to_move
    with Solver() as s:
        r = s.analyze(board, tm, a.hmax, cap=a.cap, rules=a.rules)
    if r.get("term"):
        print(json.dumps({"terminal": True})); return
    out = {"board": board, "toMove": tm, "hmax": a.hmax, "nodes": r["nodes"], "evals": r["evals"], "capHit": r["capHit"],
           "moves": {label(m["m"]): m["sig"] for m in r["moves"]}}
    if a.cmd == "classify":
        res = classify(a.motif, board, "BW".index(tm), "2027" if a.rules == "2027" else "legacy",
                       {m["m"]: m["sig"] for m in r["moves"]})
        out["classification"] = {k: ([label(x) for x in v] if k in ("correct", "wrong", "sieve", "decoys") else v)
                                 for k, v in res.items() if k != "witnesses"}
    print(json.dumps(out, indent=1))

if __name__ == "__main__":
    main()
