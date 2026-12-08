"""Supervised training batch builder for Quelhas (no D4 augmentation)."""
from __future__ import annotations

import numpy as np
import torch

from common import train as _common
from quelhas import rules
from quelhas.net import AtariGoNet, encode_features

SIZE = rules.SIZE


def _make_batch(data: dict[str, np.ndarray], idx: np.ndarray, rng: np.random.Generator):
    del rng
    x = torch.from_numpy(np.stack([encode_features(data["boards"][i], int(data["to_play"][i]), int(data["last_move"][i])) for i in idx]))
    return (x, torch.from_numpy(data["pi"][idx]).reshape(-1, rules.NUM_ACTIONS),
            torch.from_numpy(data["legal_mask"][idx]).reshape(-1, rules.NUM_ACTIONS), torch.from_numpy(data["z"][idx]))


def train_iteration(*args, **kwargs) -> dict:
    return _common.train_iteration(*args, make_batch=_make_batch, **kwargs)
