"""Shared supervised training step over the self-play replay buffer."""
from __future__ import annotations

import math

import numpy as np
import torch
import torch.nn.functional as F


def train_iteration(
    net: torch.nn.Module, data: dict[str, np.ndarray], steps: int, batch_size: int, device: str, rng: np.random.Generator,
    lr_max: float = 1e-2, lr_min: float = 1e-4, momentum: float = 0.9, weight_decay: float = 1e-4, log_every: int = 50, *, make_batch,
) -> dict:
    n = data["z"].shape[0]
    net.to(device).train()
    opt = torch.optim.SGD(net.parameters(), lr=lr_max, momentum=momentum, weight_decay=weight_decay)
    history, window_p, window_v = [], [], []
    first_p = last_p = None
    for step in range(steps):
        lr = lr_min + 0.5 * (lr_max - lr_min) * (1.0 + math.cos(math.pi * step / max(steps - 1, 1)))
        for g in opt.param_groups:
            g["lr"] = lr
        x, pi, mask, z = (t.to(device) for t in make_batch(data, rng.integers(0, n, batch_size), rng))
        logits, value = net(x)
        policy_loss = -(pi * F.log_softmax(logits.masked_fill(~mask, -1e9), dim=-1)).sum(dim=-1).mean()
        value_loss = F.mse_loss(value, z)
        opt.zero_grad(set_to_none=True)
        (policy_loss + value_loss).backward()
        opt.step()
        p, v = float(policy_loss.item()), float(value_loss.item())
        window_p.append(p)
        window_v.append(v)
        first_p = p if first_p is None else first_p
        last_p = p
        if (step + 1) % log_every == 0 or step == steps - 1:
            history.append({"step": step + 1, "lr": round(lr, 6), "policy_loss": round(sum(window_p) / len(window_p), 4),
                            "value_loss": round(sum(window_v) / len(window_v), 4)})
            window_p, window_v = [], []
    return {"steps": steps, "positions": n, "policy_loss_first": round(first_p, 4), "policy_loss_last": round(last_p, 4), "history": history}
