#!/usr/bin/env python3
"""Suite de validação do oracle: regras, solver, Lema R e verificador.

1. Exemplos da DRE (diagrama 3: A8 e I8 ganham; A1 e C1 ilegais), regras lenta == rápida == C++.
2. Teste diferencial em posições aleatórias legais: lances legais/capturas (lenta, rápida, C++),
   solver com e sem Lema R / atalho h=3 (todas as assinaturas iguais), e naive Python em h<=3.
3. Certificados de posições aleatórias aceites pelo verificador (h até 7).
"""
from __future__ import annotations

import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rules_ref import (  # noqa: E402
    board_to_bits, fast_legal_moves, label, parse_label, place, slow_legal_moves, groups, pop,
)
from solver_client import Solver  # noqa: E402
from verify_certs import Verifier, VerifyError, derive_sigs  # noqa: E402


def mk(stones: str) -> str:
    b = ["."] * 81
    for tok in stones.split():
        col, lab = tok[0], tok[1:]
        b[parse_label(lab)] = col
    return "".join(b)


D3 = mk("O:A9 X:B9 X:C9 X:H9 O:I9 O:B8 O:C8 X:D8 O:A7 X:B7 X:C7 X:A3 X:B3 X:C3 X:D3 X:E3 "
        "O:A2 O:B2 O:C2 O:D2 X:E2 O:B1 O:D1 X:E1".replace(":", ""))


def random_legal_position(rng: random.Random, n_stones: int):
    """Posição alcançável sem capturas: lances legais alternados que nunca capturam."""
    b = w = 0
    stm = 0
    for _ in range(n_stones):
        info = groups(b, w)
        legal = [p for p, cap in fast_legal_moves(b, w, stm, "2027", info) if not cap]
        if not legal:
            break
        p = rng.choice(legal)
        b, w = place(b, w, stm, p)
        stm = 1 - stm
    return b, w, stm


def to_board(b: int, w: int) -> str:
    from rules_ref import bits_to_board
    return bits_to_board(b, w)


def naive_sig3(b: int, w: int, stm: int, m: int, rules: str):
    """WIN em <=3 e LOSE em <=2/4? Apenas h=1..3 por força bruta."""
    legal = dict(fast_legal_moves(b, w, stm, rules))
    if legal[m]:
        return "WWW"
    nb, nw = place(b, w, stm, m)
    reps = fast_legal_moves(nb, nw, 1 - stm, rules)
    # LOSE em 2: o adversário captura
    if any(c for _, c in reps):
        return "OLL"
    if not reps:
        return "OOO"
    win3 = True
    for r, _ in reps:
        qb, qw = place(nb, nw, 1 - stm, r)
        if not any(c for _, c in fast_legal_moves(qb, qw, stm, rules)):
            win3 = False
            break
    return "OOW" if win3 else "OOO"


def main() -> int:
    rng = random.Random(20270219)
    fails = 0

    # 1. DRE
    b, w = board_to_bits(D3)
    legal = dict(fast_legal_moves(b, w, 0))
    assert parse_label("A8") in legal and legal[parse_label("A8")], "A8 deve capturar"
    assert parse_label("I8") in legal and legal[parse_label("I8")], "I8 deve capturar"
    assert parse_label("A1") not in legal and parse_label("C1") not in legal, "A1 e C1 ilegais"
    assert dict(slow_legal_moves([{".": 0, "X": 1, "O": 2}[c] for c in D3], 1)) == legal
    print("DRE diagrama 3: OK (A8/I8 capturam; A1/C1 ilegais; lenta == rápida)")

    # 2. teste diferencial
    t0 = time.time()
    n_pos = 0
    with Solver() as full, Solver({"ATARI_CERT_NOLEMMA": "1"}) as nolem, \
            Solver({"ATARI_CERT_NOLEMMA": "1", "ATARI_CERT_NOCLOSED": "1"}) as naive:
        for it in range(300):
            ns = rng.choice([4, 6, 10, 14, 20, 28, 36, 50])
            b, w, stm = random_legal_position(rng, ns)
            board = to_board(b, w)
            tm = "BW"[stm]
            # lances legais: lenta vs rápida vs C++
            arr = [{".": 0, "X": 1, "O": 2}[c] for c in board]
            slow = dict(slow_legal_moves(arr, 1 + stm))
            fast = dict(fast_legal_moves(b, w, stm))
            if slow != fast:
                print("DIFERENÇA lenta/rápida", board, tm)
                fails += 1
                continue
            hmax = 5 if ns >= 20 else 3
            ra = full.analyze(board, tm, hmax, cap=10**9)
            if ra.get("term"):
                continue
            cpp = {m["m"]: m["cap"] for m in ra["moves"]}
            if cpp != {p: int(c) for p, c in fast.items()}:
                print("DIFERENÇA C++/rápida", board, tm)
                fails += 1
                continue
            rb = nolem.analyze(board, tm, hmax, cap=10**9)
            rc = naive.analyze(board, tm, 3 if ns < 20 else hmax, cap=10**9) if ns < 14 or hmax == 3 else None
            sa = {m["m"]: m["sig"] for m in ra["moves"]}
            sb = {m["m"]: m["sig"] for m in rb["moves"]}
            if sa != sb:
                print("DIFERENÇA Lema R / sem Lema", board, tm)
                fails += 1
            if rc is not None:
                sc = {m["m"]: m["sig"] for m in rc["moves"]}
                if hmax == 3 and sc != sa:
                    print("DIFERENÇA naive/fechado h=3", board, tm)
                    fails += 1
            if hmax == 3:
                for m in sa:
                    if naive_sig3(b, w, stm, m, "2027") != sa[m]:
                        print("DIFERENÇA Python naive h<=3", board, tm, label(m), sa[m], naive_sig3(b, w, stm, m, "2027"))
                        fails += 1
                        break
            n_pos += 1
    print(f"diferencial: {n_pos} posições, {fails} diferenças, {time.time() - t0:.1f}s")

    # 3. certificados até h=7 em posições aleatórias
    ok_certs = 0
    t0 = time.time()
    with Solver() as s:
        for it in range(60):
            b, w, stm = random_legal_position(rng, rng.choice([10, 16, 22, 30]))
            board, tm = to_board(b, w), "BW"[stm]
            hmax = rng.choice([3, 4, 5, 6, 7])
            r = s.analyze(board, tm, hmax, cap=300000, cert=True)
            if r.get("term") or r.get("capHit"):
                continue
            v = Verifier(r["cert"]["nodes"], "2027")
            try:
                sigs = derive_sigs(v, board, stm, hmax, r["cert"]["claims"])
            except VerifyError as e:
                print("CERT FALHOU", board, tm, hmax, e)
                fails += 1
                continue
            for m in r["moves"]:
                if sigs[m["m"]] != m["sig"]:
                    print("CERT assinatura difere", board, tm, hmax)
                    fails += 1
                    break
            else:
                ok_certs += 1
    print(f"certificados verificados: {ok_certs}, {time.time() - t0:.1f}s")
    print("RESULTADO:", "OK" if fails == 0 else f"{fails} FALHAS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
