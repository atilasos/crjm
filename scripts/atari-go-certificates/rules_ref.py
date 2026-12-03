"""Regras de referência do Atari Go 9x9, independentes dos motores TS/Rust/Python do projeto.

Convenção de coordenadas (plano 11.º CRJM): índice p = linha*9 + coluna; linha 0 = rank 9
(topo), coluna 0 = A. A1 = (8,0) = 72; I9 = (0,8) = 8. Tabuleiro em texto: 81 caracteres
'.', 'X' (preta), 'O' (branca). Preta = 0 / jogador 'B'; branca = 1 / 'W'.

Regras (crjm-2027): 40 pedras por cor; quem retira a última liberdade a um ou mais grupos
adversários ganha de imediato; uma colocação sem liberdades próprias só é legal se capturar;
sem captura, se o jogador seguinte gastou as 40 pedras ou não tem lance legal, empate.
Regra legada (7ec367c7): empate apenas por ausência de lance legal, sem teste da reserva.

Há duas implementações: `slow_*` (pela definição, DFS sobre listas) e `fast_*`
(bitboards em inteiros Python). A suite `selftest.py` valida a rápida contra a lenta e ambas
contra o solver C++.
"""
from __future__ import annotations

from functools import lru_cache
from typing import Iterable

N = 9
CELLS = 81
RESERVE = 40
ALL = (1 << 81) - 1
COL0 = sum(1 << (r * 9) for r in range(9))
COL8 = sum(1 << (r * 9 + 8) for r in range(9))


def label(p: int) -> str:
    return "ABCDEFGHI"[p % 9] + str(9 - p // 9)


def parse_label(s: str) -> int:
    return (9 - int(s[1])) * 9 + "ABCDEFGHI".index(s[0].upper())


def neighbours(p: int) -> list[int]:
    r, c = divmod(p, 9)
    out = []
    if r > 0:
        out.append(p - 9)
    if c > 0:
        out.append(p - 1)
    if c < 8:
        out.append(p + 1)
    if r < 8:
        out.append(p + 9)
    return out


NEIGH = [neighbours(p) for p in range(CELLS)]


# ------------------------------------------------------------------ pela definição
def slow_group(board: list[int], p: int) -> tuple[set[int], set[int]]:
    col = board[p]
    stones, libs, stack = set(), set(), [p]
    while stack:
        x = stack.pop()
        if x in stones:
            continue
        stones.add(x)
        for n in NEIGH[x]:
            if board[n] == 0:
                libs.add(n)
            elif board[n] == col:
                stack.append(n)
    return stones, libs


def slow_move(board: list[int], color: int, p: int) -> str:
    """'illegal' | 'capture' | 'ok' para colocar `color` (1 preta, 2 branca) em p (sem reserva)."""
    if board[p] != 0:
        return "illegal"
    nb = list(board)
    nb[p] = color
    opp = 3 - color
    for n in NEIGH[p]:
        if nb[n] == opp and not slow_group(nb, n)[1]:
            return "capture"
    if not slow_group(nb, p)[1]:
        return "illegal"
    return "ok"


def slow_legal_moves(board: list[int], color: int, rules: str = "2027") -> list[tuple[int, bool]]:
    if rules == "2027" and sum(1 for x in board if x == color) >= RESERVE:
        return []
    out = []
    for p in range(CELLS):
        r = slow_move(board, color, p)
        if r != "illegal":
            out.append((p, r == "capture"))
    return out


# ------------------------------------------------------------------ bitboards
def _spread(g: int) -> int:
    return ((g >> 9) | (g << 9) | ((g >> 1) & ~COL8) | ((g << 1) & ~COL0)) & ALL


NBM = [sum(1 << n for n in NEIGH[p]) for p in range(CELLS)]


def board_to_bits(board: str) -> tuple[int, int]:
    b = w = 0
    for i, ch in enumerate(board):
        if ch == "X":
            b |= 1 << i
        elif ch == "O":
            w |= 1 << i
    return b, w


def bits_to_board(b: int, w: int) -> str:
    return "".join("X" if (b >> i) & 1 else "O" if (w >> i) & 1 else "." for i in range(CELLS))


def groups(b: int, w: int):
    """Componentes de raiz: lista de (cor 0|1, pedras, liberdades) e mapa ponto->índice."""
    occ = b | w
    emp = ~occ & ALL
    gid = [-1] * CELLS
    out = []
    for col, own in ((0, b), (1, w)):
        rem = own
        while rem:
            seed = rem & -rem
            g = seed
            while True:
                ng = (g | _spread(g)) & own
                if ng == g:
                    break
                g = ng
            libs = _spread(g) & emp
            idx = len(out)
            out.append((col, g, libs))
            t = g
            while t:
                low = t & -t
                gid[low.bit_length() - 1] = idx
                t ^= low
            rem &= ~g
    return out, gid


def pop(x: int) -> int:
    return x.bit_count()


def fast_legal_moves(b: int, w: int, stm: int, rules: str = "2027", info=None) -> list[tuple[int, bool]]:
    own = (b, w)[stm]
    if rules == "2027" and pop(own) >= RESERVE:
        return []
    gs, gid = info if info is not None else groups(b, w)
    emp = ~(b | w) & ALL
    out = []
    while emp:
        low = emp & -emp
        emp ^= low
        p = low.bit_length() - 1
        cap = False
        lib = 0
        for n in NEIGH[p]:
            i = gid[n]
            if i < 0:
                lib |= 1 << n
            elif gs[i][0] == stm:
                lib |= gs[i][2]
            elif gs[i][2] == low:
                cap = True
        if cap or (lib & ~low):
            out.append((p, cap))
    return out


def place(b: int, w: int, stm: int, p: int) -> tuple[int, int]:
    """Posição após colocar (sem remover pedras: uma captura termina o jogo)."""
    if stm == 0:
        return b | (1 << p), w
    return b, w | (1 << p)


def replay(moves: Iterable[int], rules: str = "2027"):
    """Reproduz uma sequência de lances a partir do tabuleiro vazio.

    Devolve (b, w, stm, estado) onde estado é 'a-jogar', 'vitoria' (último lance capturou) ou
    'empate'; levanta ValueError num lance ilegal. Usa as regras rápidas."""
    b = w = 0
    stm = 0
    state = "a-jogar"
    for k, p in enumerate(moves):
        if state != "a-jogar":
            raise ValueError(f"lance {k} depois do fim da partida")
        info = groups(b, w)
        legal = dict(fast_legal_moves(b, w, stm, rules, info))
        if p not in legal:
            raise ValueError(f"lance {k} ({label(p)}) ilegal")
        if legal[p]:
            state = "vitoria"
        b, w = place(b, w, stm, p)
        stm = 1 - stm
        if state == "a-jogar":
            info = groups(b, w)
            if not fast_legal_moves(b, w, stm, rules, info):
                state = "empate"
    return b, w, stm, state
