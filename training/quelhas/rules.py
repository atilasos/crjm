"""Quelhas 10x10 rules in numpy (mirrors src/games/quelhas/logic.ts)."""
from __future__ import annotations

import numpy as np

SIZE, NUM_CELLS, MIN_LEN, MAX_LEN = 10, 100, 2, 10
NUM_ACTIONS = NUM_CELLS * (MAX_LEN - MIN_LEN + 1)  # 900
ONGOING, LOSS = "ongoing", "loss"


def opponent(to_play: int) -> int:
    return 3 - to_play


def new_board() -> np.ndarray:
    return np.zeros(NUM_CELLS, dtype=np.uint8)


def action_fields(action: int) -> tuple[int, int]:
    return action // 9, action % 9 + MIN_LEN


def _runs(board: np.ndarray, vertical: bool):
    grid = board.reshape(SIZE, SIZE)
    lanes = grid.T if vertical else grid
    for lane_idx in range(SIZE):
        lane, start = lanes[lane_idx], -1
        for pos in range(SIZE + 1):
            empty = pos < SIZE and lane[pos] == 0
            if empty and start == -1:
                start = pos
            elif not empty and start != -1:
                yield lane_idx, start, pos - start
                start = -1


def _cell(lane_idx: int, pos: int, vertical: bool) -> int:
    return (pos * SIZE + lane_idx) if vertical else (lane_idx * SIZE + pos)


def legal_moves(board: np.ndarray, to_play: int) -> np.ndarray:
    vertical = to_play == 1
    actions = [
        _cell(lane_idx, start + offset, vertical) * 9 + (length - MIN_LEN)
        for lane_idx, start, run_len in _runs(board, vertical)
        for length in range(MIN_LEN, run_len + 1)
        for offset in range(run_len - length + 1)
    ]
    return np.array(sorted(actions), dtype=np.int32)


def action_cells(action: int, to_play: int) -> list[int]:
    start, length = action_fields(action)
    step = SIZE if to_play == 1 else 1
    return [start + i * step for i in range(length)]


def play(board: np.ndarray, to_play: int, action: int) -> tuple[np.ndarray, str]:
    cells = action_cells(action, to_play)
    start, length = action_fields(action)
    row, col = divmod(start, SIZE)
    if (to_play == 1 and row + length > SIZE) or (to_play != 1 and col + length > SIZE):
        raise ValueError(f"segmento fora do tabuleiro: {action}")
    if any(board[c] != 0 for c in cells):
        raise ValueError(f"ação ilegal: célula ocupada em {action}")
    new = board.copy()
    new[cells] = 1
    return new, (LOSS if legal_moves(new, opponent(to_play)).size == 0 else ONGOING)
