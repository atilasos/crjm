"""Self-play e gating de atari_go (implementação partilhada em common/selfplay.py)."""

from __future__ import annotations

from common import selfplay as _common
from common.selfplay import (  # noqa: F401 — API pública e utilitários testados
    TEMP_MOVES, WORKER_STALL_TIMEOUT_S, GameSamples, _collect_worker_parts, _shutdown_workers,
    _split, _start_processes, concat_samples,
)

GAME = "atari_go"


def run_selfplay(*args, **kwargs):
    return _common.run_selfplay(GAME, *args, **kwargs)


def run_gating(*args, **kwargs):
    return _common.run_gating(GAME, *args, **kwargs)
