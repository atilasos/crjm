"""Avaliação de uma proposta: molde -> historial legal -> solver exacto -> definição do motivo."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from motifs import MOTIFS, atari_moves, classify  # noqa: E402
from proposals import (  # noqa: E402
    board_canon_hash, family_keys, label, phase_of, propose, stream, synthesize_history, zone_of,
)
from rules_ref import bits_to_board, board_to_bits, fast_legal_moves  # noqa: E402
from solver_client import Solver  # noqa: E402

_SOLVER: Solver | None = None


def solver() -> Solver:
    global _SOLVER
    if _SOLVER is None:
        _SOLVER = Solver()
    return _SOLVER


def evaluate(task: dict) -> dict:
    """task: seed, motif, index, phase, cap. Devolve registo (aceite ou excluído, com razão)."""
    seed, motif, index, phase, cap = task["seed"], task["motif"], task["index"], task["phase"], task["cap"]
    level, hmax, hstar = MOTIFS[motif]
    rec = {"motif": motif, "index": index, "phase": phase, "nodes": 0, "evals": 0, "capHit": False,
           "accepted": False, "reason": "", "wall": 0.0}
    prop = propose(seed, motif, index, phase)
    if prop is None:
        rec["reason"] = "proposal-failed"
        return rec
    board = "".join(".XO"[v] for v in prop["board"])
    stm = prop["stm"]
    tm = "BW"[stm]
    n_stones = sum(1 for ch in board if ch != ".")
    rec.update(stones=n_stones, free=81 - n_stones, board=board, toMove=tm, zone=prop["zone"])
    rng = stream(seed, motif + "/history", index)
    history = synthesize_history(board, stm, rng)
    if history is None:
        rec["reason"] = "no-legal-history"
        return rec
    b, w = board_to_bits(board)
    legal = fast_legal_moves(b, w, stm, "2027")
    if not legal:
        rec["reason"] = "terminal"
        return rec
    s = solver()
    import time
    t0 = time.time()
    # estágio 1 (barato): detecta vitórias antecipadas e esgota nós
    h1 = hmax if hmax <= 5 else 5
    r1 = s.analyze(board, tm, h1, cap=cap, cert=False, hstar=hstar)
    rec["nodes"] = r1.get("nodes", 0)
    rec["evals"] = r1.get("evals", 0)
    rec["capHit"] = bool(r1.get("capHit"))
    if r1.get("capHit"):
        rec["reason"] = "node-cap"
        rec["wall"] = time.time() - t0
        return rec
    if r1.get("abort"):
        rec["reason"] = "early-win"
        rec["wall"] = time.time() - t0
        return rec
    final = r1
    if hmax > h1:
        # pré-filtro N6: pelo menos dois ataris e nenhuma captura/vitória ≤5
        if any(m["cap"] for m in r1["moves"]) or any("W" in m["sig"] for m in r1["moves"]):
            rec["reason"] = "early-win" if not any(m["cap"] for m in r1["moves"]) else "capture-available"
            rec["wall"] = time.time() - t0
            return rec
        if len(atari_moves(b, w, stm, "2027")) < 2:
            rec["reason"] = "few-ataris"
            rec["wall"] = time.time() - t0
            return rec
        final = s.analyze(board, tm, hmax, cap=max(1, cap - rec["nodes"]), cert=False, hstar=hstar)
        rec["nodes"] += final.get("nodes", 0)
        rec["evals"] += final.get("evals", 0)
        if final.get("capHit"):
            rec["capHit"] = True
            rec["reason"] = "node-cap"
            rec["wall"] = time.time() - t0
            return rec
    sig = {m["m"]: m["sig"] for m in final["moves"]}
    res = classify(motif, board, stm, "2027", sig)
    if not res.get("ok"):
        rec["reason"] = "motif:" + res.get("reason", "?")
        rec["wall"] = time.time() - t0
        return rec
    # aceite pelo motivo: emitir certificado
    fc = s.analyze(board, tm, hmax, cap=10**9, cert=True, hstar=0)
    rec["wall"] = time.time() - t0
    pv = list(res["correct"])
    for wit in res.get("witnesses", []):
        w_ = wit["witness"]
        pv += [p for p in (_idx(w_.get("reply")), _idx(w_.get("double")), _idx(w_.get("atari2"))) if p is not None]
    mold, seq = family_keys(board, stm, prop["core"], pv)
    rec.update(
        accepted=True, history=history, level=level, hmax=hmax,
        moves=fc["moves"], correctMoves=sorted(res["correct"]), wrongMoves=sorted(res.get("wrong", [])),
        sieve=sorted(res.get("sieve", [])), altCount=res.get("altCount", 0), res=res,
        mold=mold, seq=seq, canon=board_canon_hash(board, stm),
        certificate=fc["cert"], phaseActual=phase_of(n_stones),
        certNodes=len(fc["cert"]["nodes"]), zoneCorrect=zone_of(res["correct"][0]),
        lemmaHits=fc.get("lemma", 0),
    )
    return rec


def _idx(lab):
    if lab is None:
        return None
    from rules_ref import parse_label
    return parse_label(lab)
