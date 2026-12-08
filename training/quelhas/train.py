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
from quelhas import rules
from quelhas.net import AtariGoNet, encode_features

SIZE = rules.SIZE


def _make_batch(data: dict[str, np.ndarray], idx: np.ndarray,
                rng: np.random.Generator) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Constrói um batch (features, pi, legal_mask, z), SEM augmentação.

    A augmentação D4 do Atari Go não é válida aqui: rotações de 90° trocam
    segmentos verticais por horizontais (ou seja, trocam os jogadores) e o
    espaço de ações (start×comprimento) não roda como uma grelha de células.
    Os espelhos horizontais/verticais seriam válidos com remapeamento das
    ações — melhoria futura.
    """
    feats = np.stack([
        encode_features(data["boards"][i], int(data["to_play"][i]), int(data["last_move"][i]))
        for i in idx
    ])
    x = torch.from_numpy(feats)
    pi = torch.from_numpy(data["pi"][idx])
    mask = torch.from_numpy(data["legal_mask"][idx])
    z = torch.from_numpy(data["z"][idx])
    return x, pi.reshape(-1, rules.NUM_ACTIONS), mask.reshape(-1, rules.NUM_ACTIONS), z


def train_iteration(*args, **kwargs) -> dict:
    """Treina `net` in-place com o `_make_batch` deste jogo (ver common/train.py)."""
    return _common.train_iteration(*args, make_batch=_make_batch, **kwargs)
