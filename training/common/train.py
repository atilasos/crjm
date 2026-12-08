"""Treino supervisionado partilhado sobre o replay buffer de self-play.

- batch 512, SGD momentum 0.9, weight decay 1e-4
- cosine lr 1e-2 -> 1e-4 ao longo dos steps da iteração
- loss = cross-entropy da policy (logits com máscara de ilegais) + MSE do value
- `make_batch(data, idx, rng)` é específico de cada jogo (features e augmentação)
"""

from __future__ import annotations

import math

import numpy as np
import torch
import torch.nn.functional as F


def train_iteration(
    net: torch.nn.Module,
    data: dict[str, np.ndarray],
    steps: int,
    batch_size: int,
    device: str,
    rng: np.random.Generator,
    lr_max: float = 1e-2,
    lr_min: float = 1e-4,
    momentum: float = 0.9,
    weight_decay: float = 1e-4,
    log_every: int = 50,
    *,
    make_batch,
) -> dict:
    """Treina `net` in-place; devolve métricas (loss inicial/final, histórico)."""
    n = data["z"].shape[0]
    net.to(device).train()
    opt = torch.optim.SGD(net.parameters(), lr=lr_max, momentum=momentum,
                          weight_decay=weight_decay)
    history: list[dict] = []
    window_p: list[float] = []
    window_v: list[float] = []
    first_policy_loss = last_policy_loss = None

    for step in range(steps):
        lr = lr_min + 0.5 * (lr_max - lr_min) * (1.0 + math.cos(math.pi * step / max(steps - 1, 1)))
        for group in opt.param_groups:
            group["lr"] = lr

        idx = rng.integers(0, n, batch_size)
        x, pi, mask, z = make_batch(data, idx, rng)
        x, pi, mask, z = x.to(device), pi.to(device), mask.to(device), z.to(device)

        logits, value = net(x)
        masked = logits.masked_fill(~mask, -1e9)  # máscara de ilegais fora da rede
        logp = F.log_softmax(masked, dim=-1)
        policy_loss = -(pi * logp).sum(dim=-1).mean()
        value_loss = F.mse_loss(value, z)
        loss = policy_loss + value_loss

        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()

        p, v = float(policy_loss.item()), float(value_loss.item())
        window_p.append(p)
        window_v.append(v)
        if first_policy_loss is None:
            first_policy_loss = p
        last_policy_loss = p
        if (step + 1) % log_every == 0 or step == steps - 1:
            history.append({
                "step": step + 1,
                "lr": round(lr, 6),
                "policy_loss": round(sum(window_p) / len(window_p), 4),
                "value_loss": round(sum(window_v) / len(window_v), 4),
            })
            window_p, window_v = [], []

    return {
        "steps": steps,
        "positions": n,
        "policy_loss_first": round(first_policy_loss, 4),
        "policy_loss_last": round(last_policy_loss, 4),
        "history": history,
    }
