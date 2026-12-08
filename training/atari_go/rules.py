"""Atari Go 9x9 rules in numpy (mirrors src/games/atari-go/logic.ts)."""
from __future__ import annotations

import numpy as np

SIZE, NUM_CELLS = 9, 81
ONGOING, WIN, DRAW = "ongoing", "win", "draw"
EMPTY, BLACK, WHITE = 0, 1, 2
CRJM_2027, STONE_RESERVE = "crjm-2027", 40


def reserve_exhausted(board: np.ndarray, to_play: int, rules_version: str | None) -> bool:
    return rules_version == CRJM_2027 and np.count_nonzero(board == to_play) >= STONE_RESERVE


NEIGHBORS: list[tuple[int, ...]] = [
    tuple(nb for ok, nb in ((r > 0, i - SIZE), (r < SIZE - 1, i + SIZE), (c > 0, i - 1), (c < SIZE - 1, i + 1)) if ok)
    for i in range(NUM_CELLS) for r, c in (divmod(i, SIZE),)
]


def opponent(to_play: int) -> int:
    return BLACK + WHITE - to_play


def new_board() -> np.ndarray:
    return np.zeros(NUM_CELLS, dtype=np.int8)


def group_and_liberties(board: np.ndarray, idx: int) -> tuple[list[int], int]:
    color = board[idx]
    if color == EMPTY:
        raise ValueError(f"célula {idx} vazia")
    stones, stack, seen, libs_seen, n_libs = [idx], [idx], bytearray(NUM_CELLS), bytearray(NUM_CELLS), 0
    seen[idx] = 1
    while stack:
        for nb in NEIGHBORS[stack.pop()]:
            v = board[nb]
            if v == EMPTY:
                if not libs_seen[nb]:
                    libs_seen[nb] = 1
                    n_libs += 1
            elif v == color and not seen[nb]:
                seen[nb] = 1
                stones.append(nb)
                stack.append(nb)
    return stones, n_libs


def _captures_after_placement(board: np.ndarray, move: int, to_play: int) -> list[int]:
    opp = opponent(to_play)
    board[move] = to_play
    captured, checked = [], bytearray(NUM_CELLS)
    for nb in NEIGHBORS[move]:
        if board[nb] == opp and not checked[nb]:
            stones, libs = group_and_liberties(board, nb)
            for s in stones:
                checked[s] = 1
            if libs == 0:
                captured.extend(stones)
    return captured


def _is_legal_full(board: np.ndarray, move: int, to_play: int) -> bool:
    if _captures_after_placement(board, move, to_play):
        board[move] = EMPTY
        return True
    _, libs = group_and_liberties(board, move)
    board[move] = EMPTY
    return libs > 0


def _empty_neighbor_mask(board: np.ndarray) -> np.ndarray:
    empty, has = (board == EMPTY).reshape(SIZE, SIZE), np.zeros((SIZE, SIZE), dtype=bool)
    has[1:, :] |= empty[:-1, :]
    has[:-1, :] |= empty[1:, :]
    has[:, 1:] |= empty[:, :-1]
    has[:, :-1] |= empty[:, 1:]
    return has.reshape(NUM_CELLS)


def legal_moves(board: np.ndarray, to_play: int, rules_version: str | None = None) -> np.ndarray:
    if reserve_exhausted(board, to_play, rules_version):
        return np.empty(0, dtype=np.int32)
    empty_mask = board == EMPTY
    fast = empty_mask & _empty_neighbor_mask(board)
    result = list(np.flatnonzero(fast))
    slow = np.flatnonzero(empty_mask & ~fast)
    if slow.size:
        b = board.copy()
        result.extend(int(m) for m in slow if _is_legal_full(b, int(m), to_play))
    result.sort()
    return np.asarray(result, dtype=np.int32)


def play(board: np.ndarray, to_play: int, move: int, rules_version: str | None = None) -> tuple[np.ndarray, str]:
    if reserve_exhausted(board, to_play, rules_version):
        raise ValueError("jogada ilegal: reserva esgotada")
    if not 0 <= move < NUM_CELLS or board[move] != EMPTY:
        raise ValueError(f"jogada ilegal: célula {move} ocupada")
    new = board.copy()
    captured = _captures_after_placement(new, move, to_play)
    if captured:
        new[captured] = EMPTY
        return new, WIN
    if group_and_liberties(new, move)[1] == 0:
        raise ValueError(f"jogada ilegal (suicídio): célula {move}")
    return new, (DRAW if legal_moves(new, opponent(to_play), rules_version).size == 0 else ONGOING)


def stone_liberty_counts(board: np.ndarray) -> np.ndarray:
    out, seen = np.zeros(NUM_CELLS, dtype=np.int8), bytearray(NUM_CELLS)
    for idx in range(NUM_CELLS):
        if board[idx] != EMPTY and not seen[idx]:
            stones, libs = group_and_liberties(board, idx)
            v = min(libs, 127)
            for s in stones:
                seen[s], out[s] = 1, v
    return out
