"""Serve immutable Atari Go weights with tactical capture proofs and PUCT."""
from __future__ import annotations

from contextlib import asynccontextmanager
from hashlib import sha256
from io import BytesIO
import os, threading, time
from typing import Literal

import numpy as np
import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from atari_go import mcts, rules, tactics
from atari_go.net import AtariGoNet, encode_features
from common.serve import TRAINING_DIR, compute_deadline, evaluate_single, pick_device, summarize_root

DEFAULT_MODEL = "runs/az-v1/best.pt"
TARGET_SIMS = int(os.environ.get("AZ_SIMS", "400"))
LEAF_TACTICS = os.environ.get("AZ_LEAF_TACTICS", "0") == "1"
CONCURRENT_MOVES = int(os.environ.get("AZ_CONCURRENT_MOVES", "1"))
DEFAULT_BUDGET_MS = int(os.environ.get("AZ_BUDGET_MS", "1800"))
BUDGET_MARGIN = 0.85
PORT, HOST = int(os.environ.get("PORT", "8100")), os.environ.get("HOST", "127.0.0.1")


class ModelManager:
    def __init__(self) -> None:
        self.device = pick_device()
        self.device_name = torch.cuda.get_device_name(self.device) if self.device.startswith("cuda") else "cpu"
        self.path = TRAINING_DIR / os.environ.get("MODEL_PATH", DEFAULT_MODEL)
        weights = self.path.read_bytes()
        self.model_hash = sha256(weights).hexdigest()
        expected = os.environ.get("MODEL_SHA256")
        if expected is not None and self.model_hash != expected:
            raise RuntimeError(f"checkpoint SHA-256 {self.model_hash}, expected {expected}")
        ckpt = torch.load(BytesIO(weights), map_location="cpu", weights_only=True)
        self.net = AtariGoNet()
        self.net.load_state_dict(ckpt["model"])
        self.net.to(self.device).eval()
        policy, value = self.evaluate(rules.new_board(), rules.BLACK, -1)
        if not np.isfinite(policy).all() or not np.isfinite(value):
            raise RuntimeError("o checkpoint produziu uma avaliação de arranque inválida")

    def evaluate(self, board: np.ndarray, to_play: int, last_move: int) -> tuple[np.ndarray, float]:
        return evaluate_single(self.net, encode_features, self.device, board, to_play, last_move)


class MoveRequest(BaseModel):
    board: list[int] = Field(..., min_length=rules.NUM_CELLS, max_length=rules.NUM_CELLS)
    toPlay: int
    lastMove: int | None = Field(default=None, ge=0, le=rules.NUM_CELLS - 1)
    timeBudgetMs: int | None = None
    seed: int | None = Field(default=None, ge=0)
    rulesVersion: Literal["crjm-2027", "legacy"] | None = None
    status: Literal["ongoing", "win", "draw"] | None = None


def _read_leaf(position: tactics.Position, legal: int, threats: int, reader: tactics.Reader) -> tuple[float | None, set[int] | None]:
    replies = legal
    if not position.reserve or position.enemy.bit_count() < rules.STONE_RESERVE:
        replies = position.atari_replies(legal)
        if replies != legal:
            replies = sum(mv for mv in tactics.bits(replies) if not reader.moves(position.after(mv))[1])
            if not replies:
                return -1.0, None
    for mv in tactics.bits(threats & replies):
        if reader.proves(position.after(mv), 2, False):
            return 1.0, None
    return (None, None) if replies == legal else (None, {mv.bit_length() - 1 for mv in tactics.bits(replies)})


def _search(manager: ModelManager, board: np.ndarray, to_play: int, last_move: int, sims: int,
            deadline: float, restrict: set[int] | None, rng: np.random.Generator | None, rules_version: str | None):
    reader = tactics.Reader(deadline, 12_000) if LEAF_TACTICS else None

    def leaf_eval(child):
        nonlocal reader
        pos = tactics.Position.from_board(child.board, child.to_play, rules_version)
        legal, captures, threats = pos.moves()
        if captures:
            return 1.0, None
        if reader is not None:
            try:
                return _read_leaf(pos, legal, threats, reader)
            except tactics.LimitReached:
                reader = None
        return None, None

    return mcts.sync_search(manager.evaluate, board, to_play, last_move, sims, deadline=deadline,
                            restrict=restrict, rng=rng, rules_version=rules_version, leaf_eval=leaf_eval)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.manager = ModelManager()
    yield


app = FastAPI(title="crjm-az-serve", version="2.0", lifespan=lifespan)
_admission = threading.BoundedSemaphore(CONCURRENT_MOVES)
metadata = lambda m: {"modelHash": m.model_hash, "device": m.device, "deviceName": m.device_name}


@app.get("/health")
def health() -> dict:
    m = app.state.manager
    return {"status": "ok", "model": str(m.path), "targetSims": TARGET_SIMS, "leafTactics": LEAF_TACTICS,
            "rulesVersions": ["legacy", rules.CRJM_2027], **metadata(m)}


def _compute_move(req: MoveRequest, manager: ModelManager, *, fixed_sims: int | None = None) -> dict:
    started = time.monotonic()
    if req.toPlay not in (rules.BLACK, rules.WHITE):
        raise HTTPException(status_code=422, detail="toPlay deve ser 1 (pretas) ou 2 (brancas)")
    if any(c not in (0, 1, 2) for c in req.board):
        raise HTTPException(status_code=422, detail="board deve conter apenas 0, 1 ou 2")
    if req.status in ("win", "draw"):
        raise HTTPException(status_code=422, detail="a posição é terminal")
    board = np.asarray(req.board, dtype=np.int8)
    position = tactics.Position.from_board(board, req.toPlay, req.rulesVersion)
    legal, captures, _ = position.moves()
    if not legal:
        raise HTTPException(status_code=422, detail="sem jogadas legais nesta posição")
    budget_ms, deadline = compute_deadline(started, req.timeBudgetMs, DEFAULT_BUDGET_MS, BUDGET_MARGIN)
    stats = {"engine": "server-nn", "sims": 0, "tacticalNodes": 0, "rulesVersion": req.rulesVersion or "legacy", **metadata(manager)}
    reply = lambda mv, val, top, tac: {"move": mv, "value": round(val, 4), "topMoves": top,
                                       "stats": {**stats, "tactical": tac, "elapsedMs": round((time.monotonic() - started) * 1000.0, 2)}}
    win = lambda mv, tac: reply(mv, 1.0, [{"move": mv, "prior": 1.0, "visits": 0}], tac)
    if captures:
        return win(next(tactics.bits(captures)).bit_length() - 1, "immediate-capture")
    safe = [mv.bit_length() - 1 for mv in tactics.bits(legal) if not position.after(mv).moves()[1]]
    tactical_deadline = float("inf") if fixed_sims is not None else started + min(0.35, budget_ms / 4000)
    if fixed_sims is not None:
        deadline = float("inf")
    forced, depth, remaining, stats["tacticalNodes"] = tactics.choose(position, safe, tactical_deadline, 12_000)
    if forced is not None:
        stats["capturePlies"] = depth
        return win(forced, "forced-capture")
    restrict = set(remaining) if remaining and len(remaining) < legal.bit_count() else None
    rng = np.random.default_rng(req.seed) if req.seed is not None else None
    root, stats["sims"], root_value = _search(
        manager, board, req.toPlay, req.lastMove if req.lastMove is not None else -1,
        TARGET_SIMS if fixed_sims is None else fixed_sims, deadline, restrict, rng, req.rulesVersion,
    )
    best_move, value, top_moves = summarize_root(root, root_value)
    return reply(best_move, value, top_moves, "defense-restricted" if restrict is not None else None)


@app.post("/move")
def move(req: MoveRequest) -> dict:
    if not _admission.acquire(blocking=False):
        raise HTTPException(status_code=429, detail="inferência ocupada")
    try:
        return _compute_move(req, app.state.manager)
    finally:
        _admission.release()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=HOST, port=PORT)
