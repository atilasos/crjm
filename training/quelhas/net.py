"""AlphaZero network for Quelhas 10x10."""
from __future__ import annotations

import numpy as np

from common.net import AlphaZeroNet, ResidualBlock, num_params
from quelhas import rules

NUM_PLANES, SIZE, NUM_CELLS, NUM_ACTIONS = 5, rules.SIZE, rules.NUM_CELLS, rules.NUM_ACTIONS


def _playable_mask(board: np.ndarray, to_play: int) -> np.ndarray:
    mask = np.zeros(NUM_CELLS, dtype=np.float32)
    vertical = to_play == 1
    for lane_idx, start, run_len in rules._runs(board, vertical):
        if run_len >= rules.MIN_LEN:
            for pos in range(start, start + run_len):
                mask[rules._cell(lane_idx, pos, vertical)] = 1.0
    return mask


def encode_features(board: np.ndarray, to_play: int, last_move: int | None) -> np.ndarray:
    planes = np.zeros((NUM_PLANES, NUM_CELLS), dtype=np.float32)
    planes[0] = board != 0
    planes[1] = _playable_mask(board, to_play)
    planes[2] = _playable_mask(board, rules.opponent(to_play))
    if last_move is not None and last_move >= 0:
        for cell in rules.action_cells(int(last_move), rules.opponent(to_play)):
            planes[3, cell] = 1.0
    planes[4] = 1.0
    return planes.reshape(NUM_PLANES, SIZE, SIZE)


class AtariGoNet(AlphaZeroNet):
    def __init__(self, channels: int = 64, blocks: int = 6):
        super().__init__(NUM_PLANES, NUM_CELLS, NUM_ACTIONS, channels=channels, blocks=blocks)
