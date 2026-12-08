"""Supervised training batch builder with D4 augmentation for Atari Go."""
from __future__ import annotations

import numpy as np
import torch

from atari_go import rules
from atari_go.net import AtariGoNet, encode_features
from common import train as _common

SIZE = rules.SIZE


def _d4(x: torch.Tensor, k: int) -> torch.Tensor:
    return torch.rot90(torch.flip(x, dims=(-1,)) if k >= 4 else x, k % 4, dims=(-2, -1))


def _make_batch(data: dict[str, np.ndarray], idx: np.ndarray, rng: np.random.Generator):
    x = torch.from_numpy(np.stack([encode_features(data["boards"][i], int(data["to_play"][i]), int(data["last_move"][i])) for i in idx]))
    pi = torch.from_numpy(data["pi"][idx]).view(-1, SIZE, SIZE)
    mask = torch.from_numpy(data["legal_mask"][idx]).view(-1, SIZE, SIZE)
    z = torch.from_numpy(data["z"][idx])
    syms = rng.integers(0, 8, idx.size)
    for k in range(1, 8):
        sel = torch.from_numpy(syms == k)
        if sel.any():
            x[sel], pi[sel], mask[sel] = _d4(x[sel], k), _d4(pi[sel], k), _d4(mask[sel], k)
    return x, pi.reshape(-1, rules.NUM_CELLS), mask.reshape(-1, rules.NUM_CELLS), z


def train_iteration(*args, **kwargs) -> dict:
    return _common.train_iteration(*args, make_batch=_make_batch, **kwargs)
