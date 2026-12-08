"""Treino supervisionado sobre o replay buffer de self-play.

- batch 512, SGD momentum 0.9, weight decay 1e-4
- cosine lr 1e-2 -> 1e-4 ao longo dos steps da iteração
- augmentação D4 (8 simetrias) on-the-fly por amostra
- loss = cross-entropy da policy (logits com máscara de ilegais) + MSE do value
"""

from __future__ import annotations

import numpy as np
import torch

from common import train as _common
from atari_go import rules
from atari_go.net import AtariGoNet, encode_features

SIZE = rules.SIZE


def _d4(x: torch.Tensor, k: int) -> torch.Tensor:
    """Aplica a simetria k (0..7) nas duas últimas dimensões (9, 9)."""
    if k >= 4:
        x = torch.flip(x, dims=(-1,))
    return torch.rot90(x, k % 4, dims=(-2, -1))


def _make_batch(data: dict[str, np.ndarray], idx: np.ndarray,
                rng: np.random.Generator) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Constrói um batch (features, pi, legal_mask, z) com augmentação D4."""
    feats = np.stack([
        encode_features(data["boards"][i], int(data["to_play"][i]), int(data["last_move"][i]))
        for i in idx
    ])
    x = torch.from_numpy(feats)
    pi = torch.from_numpy(data["pi"][idx]).view(-1, SIZE, SIZE)
    mask = torch.from_numpy(data["legal_mask"][idx]).view(-1, SIZE, SIZE)
    z = torch.from_numpy(data["z"][idx])
    syms = rng.integers(0, 8, idx.size)
    for k in range(1, 8):
        sel = torch.from_numpy(syms == k)
        if sel.any():
            x[sel] = _d4(x[sel], k)
            pi[sel] = _d4(pi[sel], k)
            mask[sel] = _d4(mask[sel], k)
    return x, pi.reshape(-1, rules.NUM_CELLS), mask.reshape(-1, rules.NUM_CELLS), z


def train_iteration(*args, **kwargs) -> dict:
    """Treina `net` in-place com o `_make_batch` deste jogo (ver common/train.py)."""
    return _common.train_iteration(*args, make_batch=_make_batch, **kwargs)
