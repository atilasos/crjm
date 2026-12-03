"""Serve immutable Atari Go weights with tactical capture proofs and PUCT."""

from __future__ import annotations

from contextlib import asynccontextmanager
from hashlib import sha256
from io import BytesIO
from typing import Literal

import os
import threading
import time
from pathlib import Path

import numpy as np
import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from atari_go import mcts, rules, tactics
from atari_go.net import AtariGoNet, encode_features

TRAINING_DIR = Path(__file__).resolve().parent.parent  # .../training
DEFAULT_MODEL = "runs/az-v1/best.pt"

TARGET_SIMS = int(os.environ.get("AZ_SIMS", "400"))
LEAF_TACTICS = os.environ.get("AZ_LEAF_TACTICS", "0") == "1"
CONCURRENT_MOVES = int(os.environ.get("AZ_CONCURRENT_MOVES", "1"))
DEFAULT_BUDGET_MS = int(os.environ.get("AZ_BUDGET_MS", "1800"))
BUDGET_MARGIN = 0.85  # fração do budget dedicada à pesquisa (margem p/ overhead)
PORT = int(os.environ.get("PORT", "8100"))
HOST = os.environ.get("HOST", "127.0.0.1")


class ModelManager:
    def __init__(self) -> None:
        self.device = os.environ.get("AZ_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
        self.device_name = torch.cuda.get_device_name(self.device) if self.device.startswith("cuda") else "cpu"
        self.path = TRAINING_DIR / os.environ.get("MODEL_PATH", DEFAULT_MODEL)
        weights = self.path.read_bytes()
        self.model_hash = sha256(weights).hexdigest()
        expected_hash = os.environ.get("MODEL_SHA256")
        if expected_hash is not None and self.model_hash != expected_hash:
            raise RuntimeError(f"checkpoint SHA-256 {self.model_hash}, expected {expected_hash}")
        ckpt = torch.load(BytesIO(weights), map_location="cpu", weights_only=True)
        self.net = AtariGoNet()
        self.net.load_state_dict(ckpt["model"])
        self.net.to(self.device).eval()
        policy, value = self.evaluate(rules.new_board(), rules.BLACK, -1)
        if not np.isfinite(policy).all() or not np.isfinite(value):
            raise RuntimeError("o checkpoint produziu uma avaliação de arranque inválida")

    def evaluate(self, board: np.ndarray, to_play: int, last_move: int) -> tuple[np.ndarray, float]:
        feats = encode_features(board, to_play, last_move)[None]
        x = torch.from_numpy(feats).to(self.device)
        with torch.inference_mode():
            logits, value = self.net(x)
            policy = torch.softmax(logits.float(), dim=-1)[0].cpu().numpy()
        return policy, float(value[0].item())


class MoveRequest(BaseModel):
    board: list[int] = Field(..., min_length=rules.NUM_CELLS, max_length=rules.NUM_CELLS)
    toPlay: int
    lastMove: int | None = Field(default=None, ge=0, le=rules.NUM_CELLS - 1)
    timeBudgetMs: int | None = None
    seed: int | None = Field(default=None, ge=0)
    rulesVersion: Literal["crjm-2027", "legacy"] | None = None
    status: Literal["ongoing", "win", "draw"] | None = None


def _restrict_root(root: mcts.Node, allowed: set[int]) -> None:
    keep = np.asarray([int(m) in allowed for m in root.legal], dtype=bool)
    root.legal = root.legal[keep]
    p = root.P[keep].astype(np.float64)
    s = p.sum()
    root.P = p / s if s > 1e-9 else np.full(root.legal.size, 1.0 / root.legal.size)
    root.N = np.zeros(root.legal.size, dtype=np.int32)
    root.W = np.zeros(root.legal.size, dtype=np.float64)
    root.children = {}


def _read_leaf(
    position: tactics.Position, legal: int, threats: int, reader: tactics.Reader,
) -> tuple[float | None, set[int] | None]:
    # A previous atari must be answered unless the opponent has exhausted
    # its reserve. Captures and draws have already been checked by the caller.
    replies = legal
    if not position.reserve or position.enemy.bit_count() < rules.STONE_RESERVE:
        replies = position.atari_replies(legal)
        if replies != legal:
            replies = sum(move for move in tactics.bits(replies)
                          if not reader.moves(position.after(move))[1])
            if not replies:
                return -1.0, None
    for move in tactics.bits(threats & replies):
        if reader.proves(position.after(move), 2, False):
            return 1.0, None
    if replies == legal:
        return None, None
    return None, {move.bit_length() - 1 for move in tactics.bits(replies)}


def _search(
    manager: ModelManager,
    board: np.ndarray,
    to_play: int,
    last_move: int,
    sims: int,
    deadline: float,
    restrict: set[int] | None,
    rng: np.random.Generator | None,
    rules_version: str | None,
) -> tuple[mcts.Node, int, float]:
    """MCTS síncrono (1 folha por simulação), sem ruído Dirichlet."""
    policy, root_value = manager.evaluate(board, to_play, last_move)
    root = mcts.Node(board, to_play, last_move, rules_version=rules_version)
    root.expand(policy)
    if restrict is not None:
        _restrict_root(root, restrict)
    if rng is not None and root.legal.size > 1:
        # O seed é usado apenas em arenas/testes para diversificar aberturas;
        # pedidos normais sem seed continuam determinísticos.
        noise = rng.dirichlet(np.full(root.legal.size, 0.3))
        root.P = 0.97 * root.P + 0.03 * noise
        root.P /= root.P.sum()
    done = 0
    reader = tactics.Reader(deadline, 12_000) if LEAF_TACTICS else None
    while done < sims and time.monotonic() < deadline and root.legal.size > 0:
        node = root
        path: list[tuple[mcts.Node, int]] = []
        while True:
            edge = mcts._select_edge(node, mcts.C_PUCT)
            path.append((node, edge))
            child = node.children.get(edge)
            if child is None:
                child = mcts._make_child(node, edge)
                if child.terminal is not None:
                    value = child.terminal
                else:
                    position = tactics.Position.from_board(child.board, child.to_play, rules_version)
                    legal, captures, threats = position.moves()
                    if captures:
                        child.terminal = value = 1.0
                    else:
                        solved, allowed = None, None
                        if reader is not None:
                            try:
                                solved, allowed = _read_leaf(position, legal, threats, reader)
                            except tactics.LimitReached:
                                reader = None
                        if solved is not None:
                            child.terminal = value = solved
                        else:
                            pol, value = manager.evaluate(child.board, child.to_play, child.last_move)
                            child.expand(pol)
                            if allowed is not None:
                                _restrict_root(child, allowed)
                break
            if child.terminal is not None:
                value = child.terminal
                break
            node = child
        for parent, edge in reversed(path):
            value = -value
            parent.N[edge] += 1
            parent.W[edge] += value
        done += 1
    return root, done, root_value


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.manager = ModelManager()
    yield


app = FastAPI(title="crjm-az-serve", version="2.0", lifespan=lifespan)
_admission = threading.BoundedSemaphore(CONCURRENT_MOVES)


def metadata(manager: ModelManager) -> dict:
    return {"modelHash": manager.model_hash, "device": manager.device, "deviceName": manager.device_name}


@app.get("/health")
def health() -> dict:
    manager = app.state.manager
    return {"status": "ok", "model": str(manager.path),
            "targetSims": TARGET_SIMS, "leafTactics": LEAF_TACTICS,
            "rulesVersions": ["legacy", rules.CRJM_2027], **metadata(manager)}


def _compute_move(req: MoveRequest, manager: ModelManager, *, fixed_sims: int | None = None) -> dict:
    started = time.monotonic()
    if req.toPlay not in (rules.BLACK, rules.WHITE):
        raise HTTPException(status_code=422, detail="toPlay deve ser 1 (pretas) ou 2 (brancas)")
    if any(cell not in (0, 1, 2) for cell in req.board):
        raise HTTPException(status_code=422, detail="board deve conter apenas 0, 1 ou 2")
    if req.status in ("win", "draw"):
        raise HTTPException(status_code=422, detail="a posição é terminal")

    board = np.asarray(req.board, dtype=np.int8)
    position = tactics.Position.from_board(board, req.toPlay, req.rulesVersion)
    legal, captures, _ = position.moves()
    if not legal:
        raise HTTPException(status_code=422, detail="sem jogadas legais nesta posição")

    budget_ms = min(req.timeBudgetMs or DEFAULT_BUDGET_MS, 2200)
    if budget_ms <= 0:
        budget_ms = DEFAULT_BUDGET_MS
    deadline = started + (budget_ms / 1000.0) * BUDGET_MARGIN
    stats = {"engine": "server-nn", "sims": 0, "tacticalNodes": 0,
             "rulesVersion": req.rulesVersion or "legacy", **metadata(manager)}

    def response(move, value, top_moves, tactical):
        return {
            "move": move, "value": round(value, 4), "topMoves": top_moves,
            "stats": {**stats, "tactical": tactical,
                      "elapsedMs": round((time.monotonic() - started) * 1000.0, 2)},
        }

    def winning(move, tactical):
        return response(move, 1.0, [{"move": move, "prior": 1.0, "visits": 0}], tactical)

    if captures:
        return winning(next(tactics.bits(captures)).bit_length() - 1, "immediate-capture")

    safe = [move.bit_length() - 1 for move in tactics.bits(legal)
            if not position.after(move).moves()[1]]
    tactical_deadline = started + min(0.35, budget_ms / 4000)
    if fixed_sims is not None:
        deadline = tactical_deadline = float("inf")
    forced, depth, remaining, stats["tacticalNodes"] = tactics.choose(
        position, safe, tactical_deadline, 12_000,
    )
    if forced is not None:
        stats["capturePlies"] = depth
        return winning(forced, "forced-capture")

    restrict = set(remaining) if remaining and len(remaining) < legal.bit_count() else None
    rng = np.random.default_rng(req.seed) if req.seed is not None else None
    root, stats["sims"], root_value = _search(
        manager, board, req.toPlay, req.lastMove if req.lastMove is not None else -1,
        TARGET_SIMS if fixed_sims is None else fixed_sims, deadline, restrict, rng, req.rulesVersion,
    )
    scores = root.N if root.N.any() else root.P
    best_edge = int(np.argmax(scores))
    value = float(root.W[best_edge] / root.N[best_edge]) if root.N[best_edge] else root_value
    order = np.argsort(-scores, kind="stable")[:5]
    top_moves = [
        {"move": int(root.legal[e]), "prior": round(float(root.P[e]), 4), "visits": int(root.N[e])}
        for e in order
    ]
    return response(int(root.legal[best_edge]), value, top_moves,
                    "defense-restricted" if restrict is not None else None)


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
