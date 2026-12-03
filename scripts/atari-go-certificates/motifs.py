"""Definição executável dos motivos tácticos N1–N6 (especificação do plano atari-go-11crjm).

Entrada: tabuleiro, jogador a mover e a assinatura por lance devolvida pelo solver
(`sig[h-1]` em {W,L,O,U} para h = 1..hmax: W = o jogador força a captura em <= h meios-lances,
L = o adversário força a captura em <= h meios-lances, O = nenhuma das duas, U = desconhecido).

Interpretação das cláusulas ambíguas (confirmada pelo orquestrador; sem exigências extra):
  * «pelo menos duas alternativas passam o crivo» = pelo menos DUAS alternativas TOTAIS
    sobrevivem ao crivo do horizonte anterior (uma pode ser a correcta).
  * atari-chain (N4): defesa PREVENTIVA (sem atari próprio na raiz): única defesa que evita a
    refutação por sequência de ataris em 4 meios-lances; as alternativas do crivo perdem por
    captura no 4.º meio-lance e a refutação começa por um atari.
  * double-threat / ladder (N5): «ameaça dupla» = o primeiro lance prepara (não é atari) e há uma
    variante certificada em que o terceiro meio-lance põe dois grupos adversários distintos em atari
    com liberdades finais distintas (testemunha guardada);
    «escada» = o primeiro lance põe um grupo em atari, a fuga é forçada e o terceiro lance volta a
    pôr em atari o grupo da fuga; exige-se uma alternativa atacante em atari refutada.
  * atari-choice (N6): exactamente um lance da raiz força a captura em 7 meios-lances (e nenhum
    em <= 5); esse lance põe em atari; existe pelo menos uma alternativa que também põe em atari.
"""
from __future__ import annotations

from rules_ref import (
    ALL, NEIGH, fast_legal_moves, groups, label, place, pop,
)

MOTIFS = {
    # id: (nível, hmax, horizonte distintivo h*)
    "immediate-capture": (1, 2, 1),
    "immediate-defense": (2, 2, 2),
    "quiet-safety": (3, 2, 2),
    "atari-chain": (4, 4, 4),
    "double-threat": (5, 5, 5),
    "ladder": (5, 5, 5),
    "atari-choice": (6, 7, 7),
}


def _info(b: int, w: int):
    return groups(b, w)


def own_atari(b: int, w: int, stm: int) -> bool:
    gs, _ = _info(b, w)
    return any(g[0] == stm and pop(g[2]) == 1 for g in gs)


def opp_atari_groups(b: int, w: int, stm: int):
    gs, _ = _info(b, w)
    return [g for g in gs if g[0] != stm and pop(g[2]) == 1]


def atari_moves(b: int, w: int, stm: int, rules: str) -> list[int]:
    """Lances não-captura que deixam um grupo adversário com uma única liberdade."""
    out = []
    for p, cap in fast_legal_moves(b, w, stm, rules):
        if cap:
            continue
        nb, nw = place(b, w, stm, p)
        if opp_atari_groups(nb, nw, stm):
            out.append(p)
    return out


def _mask_to_points(x: int) -> list[int]:
    out = []
    while x:
        low = x & -x
        x ^= low
        out.append(low.bit_length() - 1)
    return out


def _wins_within3(b: int, w: int, stm: int, rules: str, candidates_only_atari: bool = True) -> list[int]:
    """Lances m2 de `stm` (a mover em b,w) que forçam a captura em <= 3 meios-lances (não-captura imediata).

    Restringe a lances que criam atari (candidatos suficientes salvo ausência total de tenuki
    seguro; nesse caso o motivo fica sem testemunha e o item é rejeitado, conservador)."""
    out = []
    for p, cap in fast_legal_moves(b, w, stm, rules):
        if cap:
            continue
        nb, nw = place(b, w, stm, p)
        if candidates_only_atari and not opp_atari_groups(nb, nw, stm):
            continue
        d = 1 - stm
        replies = fast_legal_moves(nb, nw, d, rules)
        if not replies:
            continue  # empate
        ok = True
        for r, rcap in replies:
            if rcap:
                ok = False
                break
            qb, qw = place(nb, nw, d, r)
            if not any(c for _, c in fast_legal_moves(qb, qw, stm, rules)):
                ok = False
                break
        if ok:
            out.append(p)
    return out


def _atari_groups_after(b: int, w: int, stm: int, m2: int):
    nb, nw = place(b, w, stm, m2)
    gs, _ = groups(nb, nw)
    return [g for g in gs if g[0] != stm and pop(g[2]) == 1]


def n5_witness(b: int, w: int, stm: int, m: int, rules: str):
    """Classifica o lance correcto m (N5) como 'dt' ou 'ladder' (ou None) com testemunhas."""
    nb, nw = place(b, w, stm, m)
    d = 1 - stm
    first_atari = opp_atari_groups(nb, nw, stm)
    hard = []
    for r, rcap in fast_legal_moves(nb, nw, d, rules):
        if rcap:
            return None
        qb, qw = place(nb, nw, d, r)
        if any(c for _, c in fast_legal_moves(qb, qw, stm, rules)):
            continue  # perde mais cedo (captura no ply 3): não é resposta dura
        hard.append((r, qb, qw))
    if not hard:
        return None
    # ameaça dupla: o 1.º lance prepara (não é atari) e existe uma variante certificada (resposta dura r,
    # vitória em <=3 a seguir) em que o 3.º meio-lance põe dois grupos distintos em atari com
    # liberdades distintas. Escada: o 1.º lance é atari e em TODAS as respostas duras o 3.º meio-lance
    # volta a pôr em atari o grupo da fuga.
    dt_wit = None
    ladder_ok = bool(first_atari)
    ladder_wit = None
    for r, qb, qw in hard:
        wins = _wins_within3(qb, qw, stm, rules)
        if not wins:
            return None
        found_lad = None
        for m2 in wins:
            ag = _atari_groups_after(qb, qw, stm, m2)
            libs = {g[2] for g in ag}
            if not first_atari and dt_wit is None and len(ag) >= 2 and len(libs) >= 2:
                dt_wit = (r, (m2, [(_mask_to_points(g[1]), _mask_to_points(g[2])) for g in ag]))
            r_bit = 1 << r
            if first_atari and any((g[1] & r_bit) or (g[1] & g_prev[1]) for g in ag for g_prev in first_atari):
                found_lad = (m2, [(_mask_to_points(g[1]), _mask_to_points(g[2])) for g in ag])
        if not found_lad:
            ladder_ok = False
        ladder_wit = ladder_wit or (r, found_lad)
        if dt_wit is None and not ladder_ok:
            if not first_atari:
                continue
            return None
    if dt_wit is not None:
        return {"kind": "dt", "move": m, "hardReplies": len(hard), "witness": {
            "reply": label(dt_wit[0]), "double": label(dt_wit[1][0]),
            "groups": [{"stones": [label(x) for x in s], "libs": [label(x) for x in l]} for s, l in dt_wit[1][1]]}}
    if ladder_ok:
        return {"kind": "ladder", "move": m, "hardReplies": len(hard), "witness": {
            "reply": label(ladder_wit[0]), "atari2": label(ladder_wit[1][0]),
            "groups": [{"stones": [label(x) for x in s], "libs": [label(x) for x in l]} for s, l in ladder_wit[1][1]],
            "firstAtari": [{"stones": [label(x) for x in _mask_to_points(g[1])],
                            "libs": [label(x) for x in _mask_to_points(g[2])]} for g in first_atari]}}
    return None


def classify(motif: str, board: str, stm: int, rules: str, sig: dict[int, str]) -> dict:
    """Aplica a definição do motivo. `sig` mapeia cada lance legal da raiz à sua assinatura.

    Devolve {'ok', 'reason', 'correct', 'wrong', 'sieve', 'altCount', ...}."""
    from rules_ref import board_to_bits
    b, w = board_to_bits(board)
    level, hmax, hstar = MOTIFS[motif]
    moves = sorted(sig)
    if any("U" in s for s in sig.values()):
        return {"ok": False, "reason": "unknown"}
    if any(len(s) != hmax for s in sig.values()):
        return {"ok": False, "reason": "bad-hmax"}
    legal = dict(fast_legal_moves(b, w, stm, rules))
    if sorted(legal) != moves:
        return {"ok": False, "reason": "legal-mismatch"}
    caps = [m for m in moves if legal[m]]
    res: dict = {"ok": False, "reason": "", "motif": motif}
    mine_atari = own_atari(b, w, stm)

    if motif == "immediate-capture":
        if not caps:
            return {**res, "reason": "no-capture"}
        return {**res, "ok": True, "correct": caps, "wrong": [m for m in moves if not legal[m]],
                "sieve": [], "altCount": len(moves) - len(caps)}

    if motif in ("immediate-defense", "quiet-safety"):
        if caps:
            return {**res, "reason": "capture-available"}
        if motif == "immediate-defense" and not mine_atari:
            return {**res, "reason": "no-own-atari"}
        if motif == "quiet-safety" and mine_atari:
            return {**res, "reason": "own-atari"}
        correct = [m for m in moves if sig[m][1] != "L"]
        wrong = [m for m in moves if sig[m][1] == "L"]
        if not correct:
            return {**res, "reason": "no-safe-move"}
        if motif == "quiet-safety" and len(wrong) < 3:
            return {**res, "reason": "few-offers"}
        if motif == "immediate-defense" and len(wrong) < 3:
            return {**res, "reason": "few-wrong"}
        return {**res, "ok": True, "correct": correct, "wrong": wrong, "sieve": [], "altCount": len(wrong)}

    # N4–N6: nenhuma vitória forçada antes do horizonte, nenhuma captura imediata
    if caps:
        return {**res, "reason": "capture-available"}
    for m in moves:
        for h in range(1, hstar):
            if h % 2 == 1 and sig[m][h - 1] == "W":
                return {**res, "reason": "early-win"}

    if motif == "atari-chain":
        if mine_atari:
            return {**res, "reason": "own-atari-at-root"}
        sieve = [m for m in moves if sig[m][1] != "L"]           # passam o crivo de 2 meios-lances
        correct = [m for m in sieve if sig[m][3] != "L"]           # sobrevivem ao quarto
        alts = [m for m in sieve if sig[m][3] == "L"]
        if len(correct) != 1:
            return {**res, "reason": f"correct-count-{len(correct)}"}
        if len(sieve) < 2 or not alts:
            return {**res, "reason": f"sieve-{len(sieve)}"}
        if any(sig[m][2] != sig[m][1] for m in sieve):
            return {**res, "reason": "distinguished-before-4"}
        # a refutação de cada alternativa começa por um atari (sequência de ataris)
        for m in alts:
            nb, nw = place(b, w, stm, m)
            ok = False
            for r, _ in fast_legal_moves(nb, nw, 1 - stm, rules):
                qb, qw = place(nb, nw, 1 - stm, r)
                gs, _ = groups(qb, qw)
                if any(g[0] == stm and pop(g[2]) == 1 for g in gs):
                    ok = True
                    break
            if not ok:
                return {**res, "reason": "refutation-without-atari"}
        return {**res, "ok": True, "correct": correct, "wrong": alts, "sieve": sieve, "altCount": len(sieve)}

    atk = set(atari_moves(b, w, stm, rules))
    if motif in ("double-threat", "ladder"):
        correct = [m for m in moves if sig[m][4] == "W"]
        if not correct:
            return {**res, "reason": "no-win-at-5"}
        sieve = [m for m in moves if sig[m][3] not in "LW"]
        alts = [m for m in sieve if m not in correct]
        if len(sieve) < 2:
            return {**res, "reason": f"sieve-{len(sieve)}"}
        kinds = []
        witnesses = []
        for m in correct:
            wit = n5_witness(b, w, stm, m, rules)
            if wit is None:
                return {**res, "reason": "no-classification"}
            kinds.append(wit["kind"])
            witnesses.append(wit)
        if len(set(kinds)) != 1:
            return {**res, "reason": "mixed-classification"}
        kind = kinds[0]
        if motif == "double-threat" and kind != "dt":
            return {**res, "reason": f"classified-{kind}"}
        if motif == "ladder":
            if kind != "ladder":
                return {**res, "reason": f"classified-{kind}"}
            refuted = [m for m in atk if m not in correct and sig[m][4] != "W"]
            if not refuted:
                return {**res, "reason": "no-refuted-atari-alternative"}
            witnesses[0]["refutedAlternatives"] = [label(m) for m in refuted]
        return {**res, "ok": True, "correct": correct, "wrong": alts, "sieve": sieve,
                "altCount": len(sieve), "witnesses": witnesses}

    if motif == "atari-choice":
        if any(sig[m][4] == "W" for m in moves):
            return {**res, "reason": "win-before-7"}
        correct = [m for m in moves if sig[m][6] == "W"]
        if len(correct) != 1:
            return {**res, "reason": f"correct-count-{len(correct)}"}
        m = correct[0]
        if m not in atk:
            return {**res, "reason": "winner-not-atari"}
        decoys = [x for x in atk if x != m and sig[x][6] != "W"]
        if not decoys:
            return {**res, "reason": "no-atari-decoy"}
        sieve = [x for x in moves if sig[x][5] != "L"]
        alts = [x for x in sieve if x != m]
        if len(sieve) < 2:
            return {**res, "reason": f"sieve-{len(sieve)}"}
        return {**res, "ok": True, "correct": correct, "wrong": alts, "sieve": sieve,
                "altCount": len(sieve), "decoys": decoys}
    return {**res, "reason": "unknown-motif"}
