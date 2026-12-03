"""Geradores de propostas («moldes») para o corpus táctico, historiais legais e chaves de família.

Cada proposta é uma posição construída por um molde paramétrico (alvo(s) + cerco + ruído) e
depois julgada pelo solver exacto: o molde só propõe, o solver e o verificador decidem.
Tudo é determinístico dado (seed, motivo, índice da proposta).
"""
from __future__ import annotations

import hashlib
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rules_ref import (  # noqa: E402
    CELLS, NEIGH, bits_to_board, fast_legal_moves, groups, label, place, pop,
)

# colour codes: 1 = preta (X), 2 = branca (O). stm 0 = B, 1 = W.
PHASES = {"opening": (8, 11), "middle": (12, 27), "late": (28, 44)}
PHASE_QUOTA = {"opening": 0.2, "middle": 0.4, "late": 0.4}   # pré-registado

MOLD_SPECS = {
    # motivo: dict(target='opp'|'own', attacker_is_mover, ntargets, libs choices)
    "immediate-capture": dict(target="opp", targets=(1, 1), libs=(1, 1)),
    "immediate-defense": dict(target="own", targets=(1, 1), libs=(1, 1)),
    "quiet-safety": dict(target="own", targets=(1, 2), libs=(2, 3)),
    "atari-chain": dict(target="own", targets=(2, 2), libs=(2, 3), shared=0.9, sizes=(1, 1, 2),
                        pairs=[(2, 2), (2, 2), (2, 3), (3, 2)]),
    "double-threat": dict(target="opp", targets=(2, 2), libs=(2, 3), shared=1.0, sizes=(1, 1, 2),
                          pairs=[(3, 2), (2, 3), (3, 2), (2, 3), (3, 3)]),
    "ladder": dict(target="opp", targets=(1, 1), libs=(2, 2)),
    "atari-choice": dict(target="opp", targets=(1, 2), libs=(2, 3), shared=0.5),
}


def stream(seed: int, motif: str, index: int) -> random.Random:
    h = hashlib.sha256(f"{seed}|{motif}|{index}".encode()).digest()
    return random.Random(int.from_bytes(h[:8], "big"))


def _zone_point(rng: random.Random, zone: str) -> int:
    for _ in range(100):
        r, c = rng.randrange(9), rng.randrange(9)
        er, ec = min(r, 8 - r), min(c, 8 - c)
        if zone == "corner" and er <= 2 and ec <= 2:
            return r * 9 + c
        if zone == "edge" and (er <= 1) != (ec <= 1):
            return r * 9 + c
        if zone == "interior" and er >= 2 and ec >= 2:
            return r * 9 + c
    return rng.randrange(CELLS)


def _grow(rng: random.Random, board: list[int], start: int, k: int, forbid: set[int]) -> list[int]:
    shape = [start]
    for _ in range(k - 1):
        cands = []
        for s in shape:
            for n in NEIGH[s]:
                if n not in shape and board[n] == 0 and n not in forbid:
                    cands.append(n)
        if not cands:
            break
        shape.append(rng.choice(cands))
    return shape


def _zero_lib(board: list[int]) -> bool:
    b = w = 0
    for i, v in enumerate(board):
        if v == 1:
            b |= 1 << i
        elif v == 2:
            w |= 1 << i
    gs, _ = groups(b, w)
    return any(pop(g[2]) == 0 for g in gs)


def _bits(board: list[int]):
    b = w = 0
    for i, v in enumerate(board):
        if v == 1:
            b |= 1 << i
        elif v == 2:
            w |= 1 << i
    return b, w


def _cheb(p: int, q: int) -> int:
    return max(abs(p // 9 - q // 9), abs(p % 9 - q % 9))


def _quiet_ok(board: list[int], p: int, core_pts: set[int]) -> bool:
    """O ruído «tranquilo» deixa os grupos de ruído com >= 3 liberdades e não aperta grupos adjacentes."""
    b, w = _bits(board)
    gs, gid = groups(b, w)
    gi = gid[p]
    if pop(gs[gi][2]) < 3:
        return False
    for n in NEIGH[p]:
        j = gid[n]
        if j >= 0 and j != gi:
            if pop(gs[j][2]) < 3 and not (gs[j][1] >> next(iter(core_pts)) & 1 and False):
                # grupos adjacentes do adversário não ficam com <=2 liberdades (salvo se tocarem o núcleo)
                touch = any((gs[j][1] >> q) & 1 for q in core_pts)
                if not touch:
                    return False
    return True


def propose(seed: int, motif: str, index: int, phase: str):
    """Devolve dict(board:list[int], stm:int, targets:list[list[int]], core:set[int]) ou None.

    Tenta até 6 construções com a mesma sequência pseudoaleatória (determinístico)."""
    rng = stream(seed, motif, index)
    for _ in range(6):
        out = _propose_once(rng, motif, phase)
        if out is not None:
            return out
    return None


def _propose_once(rng: random.Random, motif: str, phase: str):
    spec = MOLD_SPECS[motif]
    stm = rng.randrange(2)
    mover, other = stm + 1, 2 - stm
    tcol, acol = (other, mover) if spec["target"] == "opp" else (mover, other)
    board = [0] * CELLS
    ntargets = rng.randint(*spec["targets"])
    zone = rng.choices(["corner", "edge", "interior"], [0.3, 0.4, 0.3])[0]
    anchor = _zone_point(rng, zone)
    targets: list[list[int]] = []
    shared_x = None
    if ntargets == 2 and rng.random() < spec.get("shared", 0.0):
        # dois grupos que partilham a liberdade x
        shared_x = anchor
        nbs = list(NEIGH[shared_x])
        rng.shuffle(nbs)
        if len(nbs) < 2:
            return None
        used: set[int] = {shared_x}
        for k in range(2):
            start = nbs[k]
            shape = _grow(rng, board, start, rng.choice(spec.get("sizes", (1, 1, 2, 3))), used | {shared_x})
            for s in shape:
                board[s] = tcol
                used.add(s)
            targets.append(shape)
        board_b = _bits(board)
        gs, _ = groups(*board_b)
        if len([g for g in gs if g[0] == tcol - 1]) != 2:
            return None  # tocaram-se
    else:
        for k in range(ntargets):
            if k == 0:
                start = anchor
            else:
                cand = [p for p in range(CELLS) if board[p] == 0 and 2 <= min(_cheb(p, s) for s in targets[0]) <= 4]
                if not cand:
                    return None
                start = rng.choice(cand)
            shape = _grow(rng, board, start, rng.choice([1, 1, 2, 2, 3, 4]), set())
            if any(board[s] for s in shape):
                return None
            for s in shape:
                board[s] = tcol
            targets.append(shape)
        gs, _ = groups(*_bits(board))
        if len([g for g in gs if g[0] == tcol - 1]) != ntargets:
            return None
    # cerco: manter L liberdades por alvo (incluindo x, se partilhada), preencher o resto
    keep: set[int] = set()
    if shared_x is not None:
        keep.add(shared_x)
    allnb: set[int] = set()
    pair = rng.choice(spec["pairs"]) if spec.get("pairs") else None
    for ti, shape in enumerate(targets):
        nbs = sorted({n for s in shape for n in NEIGH[s] if board[n] == 0})
        allnb.update(nbs)
        L = pair[ti] if pair else rng.randint(*spec["libs"])
        own_keep = [n for n in nbs if n in keep]
        pool = [n for n in nbs if n not in keep]
        rng.shuffle(pool)
        need = max(0, L - len(own_keep))
        keep.update(pool[:need])
    for n in sorted(allnb - keep):
        board[n] = acol
    if shared_x is not None:
        # o ponto partilhado fica «apertado»: restantes vizinhos de x ocupados pelo atacante (quase sempre)
        for n in NEIGH[shared_x]:
            if board[n] == 0 and rng.random() < 0.85:
                board[n] = acol
    if _zero_lib(board):
        return None
    zone_pts = set()
    for shape in targets:
        for s in shape:
            zone_pts.update(p for p in range(CELLS) if _cheb(p, s) <= 2)
    # ruído próximo
    for _ in range(rng.choice([0, 0, 1, 2, 3, 4])):
        cand = [p for p in zone_pts if board[p] == 0]
        if not cand:
            break
        p = rng.choice(cand)
        board[p] = rng.choice([1, 2])
        if _zero_lib(board):
            board[p] = 0
    # equilíbrio de pedras para historial legal: B a mover => nx==no; W a mover => nx==no+1
    lo, hi = PHASES[phase]
    total_target = rng.randint(lo, hi)

    def counts():
        return board.count(1), board.count(2)

    far = [p for p in range(CELLS) if all(_cheb(p, s) >= 3 for sh in targets for s in sh)]
    quiet = rng.random() < 0.7
    core_pts = {p for p in range(CELLS) if board[p] and any(_cheb(p, s) <= 2 for sh in targets for s in sh)} or {0}
    guard = 0
    while guard < 400:
        guard += 1
        nx, no = counts()
        want_diff = 0 if stm == 0 else 1
        diff = nx - no
        if diff == want_diff and nx + no >= total_target:
            break
        need_col = 1 if diff < want_diff else 2 if diff > want_diff else (1 if rng.random() < 0.5 else 2)
        if diff == want_diff:
            # adicionar um par (uma de cada cor) para atingir a fase
            for col in (1, 2):
                cand = [p for p in far if board[p] == 0] or [p for p in range(CELLS) if board[p] == 0]
                p = rng.choice(cand)
                board[p] = col
                if _zero_lib(board) or (quiet and not _quiet_ok(board, p, core_pts)):
                    board[p] = 0
            continue
        cand = [p for p in far if board[p] == 0] or [p for p in range(CELLS) if board[p] == 0]
        p = rng.choice(cand)
        board[p] = need_col
        if _zero_lib(board) or (quiet and not _quiet_ok(board, p, core_pts)):
            board[p] = 0
    nx, no = counts()
    if nx - no != (0 if stm == 0 else 1) or nx + no > 60:
        return None
    return {"board": board, "stm": stm, "targets": targets, "zone": zone,
            "core": {p for p in range(CELLS) if any(_cheb(p, s) <= 2 for sh in targets for s in sh)}}


# ------------------------------------------------------------------ historial legal
def synthesize_history(board: str, stm: int, rng: random.Random, limit: int = 4000):
    """Sequência legal de lances (alternados, pretas primeiro, sem capturas) que produz a posição."""
    from rules_ref import board_to_bits
    b, w = board_to_bits(board)
    n = pop(b) + pop(w)
    if pop(b) != (n + 1) // 2 or pop(w) != n // 2 or (stm == 0) != (n % 2 == 0):
        return None
    failed: set[tuple[int, int]] = set()
    steps = [0]

    def rec(b: int, w: int, k: int):
        # k = número de lances ainda por desfazer; lance k-1 tem cor (k-1)%2
        if k == 0:
            return []
        if (b, w) in failed:
            return None
        steps[0] += 1
        if steps[0] > limit:
            return None
        col = (k - 1) % 2
        own = (b, w)[col]
        pts = []
        t = own
        while t:
            low = t & -t
            t ^= low
            pts.append(low.bit_length() - 1)
        rng.shuffle(pts)
        for p in pts:
            nb, nw = (b & ~(1 << p), w) if col == 0 else (b, w & ~(1 << p))
            # o lance p em (nb,nw) tem de ser legal e não capturar
            lm = dict(fast_legal_moves(nb, nw, col, "legacy"))
            if p in lm and not lm[p]:
                r = rec(nb, nw, k - 1)
                if r is not None:
                    return r + [p]
        failed.add((b, w))
        return None

    return rec(b, w, n)


# ------------------------------------------------------------------ chaves de família
def _transforms():
    out = []
    for flip in (False, True):
        for rot in range(4):
            def f(p, rot=rot, flip=flip):
                r, c = divmod(p, 9)
                if flip:
                    c = 8 - c
                for _ in range(rot):
                    r, c = c, 8 - r
                return r * 9 + c
            out.append(f)
    return out


TRANSFORMS = _transforms()


def _canon(items: list[tuple[int, str]]) -> str:
    best = None
    for f in TRANSFORMS:
        s = ";".join(sorted(f"{f(p)}{t}" for p, t in items))
        if best is None or s < best:
            best = s
    return best


def relative_stones(board: str, stm: int, pts):
    me = "X" if stm == 0 else "O"
    return [(p, "M" if board[p] == me else "T") for p in pts if board[p] != "."]


def family_keys(board: str, stm: int, core: set[int], pv: list[int]):
    """(mold, seq): molde = padrão do núcleo (relativo ao jogador a mover, canónico por simetria);
    sequência = lances causais com o contexto 3x3 à sua volta."""
    mold_items = relative_stones(board, stm, core)
    mold = hashlib.sha256(_canon(mold_items).encode()).hexdigest()[:16]
    ctx = set()
    for p in pv:
        ctx.update(q for q in range(CELLS) if _cheb(p, q) <= 1)
    items = relative_stones(board, stm, ctx) + [(p, "*") for p in pv]
    seq = hashlib.sha256(_canon(items).encode()).hexdigest()[:16]
    return mold, seq


def board_canon_hash(board: str, stm: int) -> str:
    best = None
    for f in TRANSFORMS:
        arr = ["."] * CELLS
        for p, ch in enumerate(board):
            if ch != ".":
                arr[f(p)] = ch
        s = "".join(arr) + "BW"[stm]
        if best is None or s < best:
            best = s
    return hashlib.sha256(best.encode()).hexdigest()[:16]


def phase_of(n_stones: int) -> str:
    for name, (lo, hi) in PHASES.items():
        if lo <= n_stones <= hi:
            return name
    return "late" if n_stones > 44 else "opening"


def zone_of(point: int) -> str:
    r, c = divmod(point, 9)
    er, ec = min(r, 8 - r), min(c, 8 - c)
    if er <= 2 and ec <= 2:
        return "corner"
    if er <= 1 or ec <= 1:
        return "edge"
    return "interior"
