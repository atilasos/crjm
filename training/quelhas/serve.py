"""AlphaZero inference server for Quelhas 10x10 (FastAPI)."""
from __future__ import annotations

import os, threading, time
from pathlib import Path

import numpy as np
import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from common.serve import TRAINING_DIR, compute_deadline, evaluate_single, pick_device, summarize_root
from quelhas import mcts, rules
from quelhas.net import AtariGoNet, encode_features

DEFAULT_MODEL, FALLBACK_MODEL = "runs/qz-v1/best.pt", "runs/qz-smoke2/best.pt"
TARGET_SIMS = int(os.environ.get("AZ_SIMS", "400"))
DEFAULT_BUDGET_MS = int(os.environ.get("AZ_BUDGET_MS", "1800"))
BUDGET_MARGIN = 0.85
PORT, HOST = int(os.environ.get("PORT", "8101")), os.environ.get("HOST", "127.0.0.1")


def _resolve_model_path() -> Path:
    candidates = [os.environ.get("MODEL_PATH", DEFAULT_MODEL), FALLBACK_MODEL]
    for cand in candidates:
        path = Path(cand) if Path(cand).is_absolute() else TRAINING_DIR / cand
        if path.exists():
            return path
    raise FileNotFoundError(f"nenhum checkpoint encontrado (tentado: {candidates}, base {TRAINING_DIR})")


class ModelManager:
    def __init__(self) -> None:
        self.device, self.path, self.loaded_mtime, self.lock = pick_device(), _resolve_model_path(), 0.0, threading.Lock()
        self.net: AtariGoNet | None = None
        self._load(self.path)

    def _load(self, path: Path) -> None:
        ckpt = torch.load(path, map_location="cpu", weights_only=True)
        net = AtariGoNet()
        net.load_state_dict(ckpt["model"])
        self.net = net.to(self.device).eval()
        self.loaded_mtime = path.stat().st_mtime

    def maybe_reload(self) -> None:
        try:
            preferred = _resolve_model_path()
            if preferred == self.path and preferred.stat().st_mtime <= self.loaded_mtime:
                return
            self._load(preferred)
            self.path = preferred
        except Exception:
            pass

    def evaluate(self, board: np.ndarray, to_play: int, last_move: int) -> tuple[np.ndarray, float]:
        return evaluate_single(self.net, encode_features, self.device, board, to_play, last_move)


class MoveRequest(BaseModel):
    board: list[int] = Field(..., min_length=rules.NUM_CELLS, max_length=rules.NUM_CELLS)
    toPlay: int
    lastMove: int | None = Field(default=None, ge=0, le=rules.NUM_ACTIONS - 1)
    timeBudgetMs: int | None = None
    seed: int | None = None


def _solve_endgame(board: np.ndarray, to_play: int, max_moves: int = 16, node_budget: int = 300_000) -> int | None:
    legal = rules.legal_moves(board, to_play)
    if legal.size == 0 or legal.size > max_moves:
        return None
    memo: dict[tuple[bytes, int], bool] = {}
    nodes = 0

    def wins(b: np.ndarray, tp: int) -> bool:
        nonlocal nodes
        key = (b.tobytes(), tp)
        if key in memo:
            return memo[key]
        nodes += 1
        if nodes > node_budget:
            raise RuntimeError("endgame-budget")
        moves = rules.legal_moves(b, tp)
        if moves.size == 0:
            memo[key] = True
            return True
        res = any(status != rules.LOSS and not wins(nb, rules.opponent(tp))
                  for nb, status in (rules.play(b, tp, int(mv)) for mv in moves))
        memo[key] = res
        return res

    try:
        best_losing = None
        for mv in legal:
            nb, status = rules.play(board, to_play, int(mv))
            if status == rules.LOSS:
                best_losing = int(mv) if best_losing is None else best_losing
            elif not wins(nb, rules.opponent(to_play)):
                return int(mv)
        return best_losing if best_losing is not None else int(legal[0])
    except RuntimeError:
        return None


app = FastAPI(title="crjm-az-serve", version="1.0")
_manager: ModelManager | None = None
_serve_lock, _admission = threading.Lock(), threading.BoundedSemaphore(1)


def get_manager() -> ModelManager:
    global _manager
    if _manager is None:
        _manager = ModelManager()
    return _manager


@app.get("/health")
def health() -> dict:
    m = get_manager()
    return {"status": "ok", "model": str(m.path), "device": m.device}


def _compute_move(req: MoveRequest) -> dict:
    started = time.monotonic()
    if req.toPlay not in (1, 2):
        raise HTTPException(status_code=422, detail="toPlay deve ser 1 (vertical) ou 2 (horizontal)")
    if any(c not in (0, 1) for c in req.board):
        raise HTTPException(status_code=422, detail="board deve conter apenas 0 ou 1")
    board, to_play = np.asarray(req.board, dtype=np.int8), req.toPlay
    _, deadline = compute_deadline(started, req.timeBudgetMs, DEFAULT_BUDGET_MS, BUDGET_MARGIN)
    with _serve_lock:
        manager = get_manager()
        manager.maybe_reload()
        if rules.legal_moves(board, to_play).size == 0:
            raise HTTPException(status_code=422, detail="sem jogadas legais nesta posição")
        solved = _solve_endgame(board, to_play)
        if solved is not None:
            return {"move": solved, "value": 1.0, "topMoves": [{"move": solved, "prior": 1.0, "visits": 0}],
                    "stats": {"sims": 0, "elapsedMs": round((time.monotonic() - started) * 1000.0, 2), "engine": "server-nn", "tactical": "exact-endgame"}}
        rng = np.random.default_rng(req.seed) if req.seed is not None else None
        root, sims_done, root_value = mcts.sync_search(
            manager.evaluate, board, to_play, req.lastMove if req.lastMove is not None else -1, TARGET_SIMS, deadline=deadline, rng=rng,
        )
    if root.legal.size == 0:
        raise HTTPException(status_code=422, detail="sem jogadas legais nesta posição")
    best_move, value, top_moves = summarize_root(root, root_value)
    return {"move": best_move, "value": round(value, 4), "topMoves": top_moves,
            "stats": {"sims": sims_done, "elapsedMs": round((time.monotonic() - started) * 1000.0, 2), "engine": "server-nn", "tactical": None}}


@app.post("/move")
def move(req: MoveRequest) -> dict:
    if not _admission.acquire(blocking=False):
        raise HTTPException(status_code=429, detail="inferência ocupada; o cliente deve usar o fallback N5")
    try:
        return _compute_move(req)
    finally:
        _admission.release()


if __name__ == "__main__":
    import uvicorn
    get_manager()
    uvicorn.run(app, host=HOST, port=PORT)
