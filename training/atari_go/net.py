"""AlphaZero network for Atari Go 9x9."""
from __future__ import annotations

import numpy as np

from atari_go import rules
from common.net import AlphaZeroNet, ResidualBlock, num_params

NUM_PLANES, SIZE, NUM_CELLS = 9, rules.SIZE, rules.NUM_CELLS


def encode_features(board: np.ndarray, to_play: int, last_move: int | None) -> np.ndarray:
    planes = np.zeros((NUM_PLANES, NUM_CELLS), dtype=np.float32)
    libs = rules.stone_liberty_counts(board)
    own, opp = board == to_play, board == rules.opponent(to_play)
    planes[0], planes[1], planes[2] = own & (libs == 1), own & (libs == 2), own & (libs >= 3)
    planes[3], planes[4], planes[5] = opp & (libs == 1), opp & (libs == 2), opp & (libs >= 3)
    if last_move is not None and last_move >= 0:
        planes[6, last_move] = 1.0
    if to_play == rules.BLACK:
        planes[7] = 1.0
    planes[8] = 1.0
    return planes.reshape(NUM_PLANES, SIZE, SIZE)


class AtariGoNet(AlphaZeroNet):
    def __init__(self, channels: int = 64, blocks: int = 6):
        super().__init__(NUM_PLANES, NUM_CELLS, NUM_CELLS, channels=channels, blocks=blocks)
