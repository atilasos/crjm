"""Shared FastAPI inference utilities for AlphaZero game servers."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Callable

import numpy as np
import torch

TRAINING_DIR = Path(__file__).resolve().parent.parent


def pick_device() -> str:
    return os.environ.get("AZ_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")


def evaluate_single(
    net: torch.nn.Module,
    encode_features: Callable[[np.ndarray, int, int | None], np.ndarray],
    device: str,
    board: np.ndarray,
    to_play: int,
    last_move: int,
) -> tuple[np.ndarray, float]:
    x = torch.from_numpy(encode_features(board, to_play, last_move)[None]).to(device)
    with torch.inference_mode():
        logits, value = net(x)
        policy = torch.softmax(logits.float(), dim=-1)[0].cpu().numpy()
    return policy, float(value[0].item())


def compute_deadline(started: float, req_budget_ms: int | None, default_budget_ms: int, margin: float = 0.85) -> tuple[int, float]:
    budget_ms = min(req_budget_ms if req_budget_ms and req_budget_ms > 0 else default_budget_ms, 2_200)
    return budget_ms, started + (budget_ms / 1000.0) * margin


def summarize_root(root, root_value: float) -> tuple[int, float, list[dict]]:
    scores = root.N if root.N.any() else root.P
    best = int(np.argmax(scores))
    value = float(root.W[best] / root.N[best]) if root.N[best] else root_value
    top_moves = [
        {"move": int(root.legal[e]), "prior": round(float(root.P[e]), 4), "visits": int(root.N[e])}
        for e in np.argsort(-scores, kind="stable")[:5]
    ]
    return int(root.legal[best]), value, top_moves
