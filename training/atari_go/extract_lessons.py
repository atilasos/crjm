"""Extract openings and puzzle candidates from an AlphaZero checkpoint."""
from __future__ import annotations

import argparse, json, time
from pathlib import Path

import numpy as np
import torch

from common.serve import evaluate_single, pick_device
from . import mcts, rules
from .net import AtariGoNet, encode_features

RUNS_DIR = Path(__file__).resolve().parent.parent / "runs"


class Evaluator:
    def __init__(self, run_id: str) -> None:
        self.device = pick_device()
        ckpt = torch.load(RUNS_DIR / run_id / "best.pt", map_location="cpu", weights_only=True)
        net = AtariGoNet()
        net.load_state_dict(ckpt["model"])
        self.net = net.to(self.device).eval()

    def evaluate(self, board: np.ndarray, to_play: int, last_move: int) -> tuple[np.ndarray, float]:
        return evaluate_single(self.net, encode_features, self.device, board, to_play, last_move)


def sync_search(ev: Evaluator, board: np.ndarray, to_play: int, last_move: int, sims: int) -> mcts.Node:
    return mcts.sync_search(ev.evaluate, board, to_play, last_move, sims)[0]


def root_stats(root: mcts.Node) -> list[dict]:
    stats = [{"move": int(c), "visits": int(root.N[i]), "q": float(root.W[i] / root.N[i]) if root.N[i] > 0 else None, "prior": float(root.P[i])}
             for i, c in enumerate(root.legal)]
    return sorted(stats, key=lambda s: s["visits"], reverse=True)


def board_rows(board: np.ndarray, to_play: int) -> list[str]:
    sym = {0: ".", to_play: "X", rules.opponent(to_play): "O"}
    return ["".join(sym[int(board[r * 9 + c])] for c in range(9)) for r in range(9)]


def classify(board: np.ndarray, to_play: int, move: int) -> str:
    if rules.play(board, to_play, move)[1] == rules.WIN:
        return "captura-imediata"
    opp = rules.opponent(to_play)
    return "defesa-de-captura" if any(rules.play(board, opp, int(m))[1] == rules.WIN for m in rules.legal_moves(board, opp)) else "estrategica"


def extract_openings(ev: Evaluator, sims: int) -> dict:
    board = rules.new_board()
    policy, value = ev.evaluate(board, 1, -1)
    top = root_stats(sync_search(ev, board, 1, -1, sims))[:8]
    replies = []
    for entry in top[:4]:
        nxt, status = rules.play(board, 1, entry["move"])
        if status == rules.ONGOING:
            replies.append({"after_move": entry["move"], "top_replies": root_stats(sync_search(ev, nxt, 2, entry["move"], sims))[:5]})
    return {"empty_board": {"value_black": value, "policy_prior": [round(float(p), 5) for p in policy], "top_moves": top}, "replies": replies}


def extract_candidates(ev: Evaluator, run_id: str, iters: list[int], sims: int, max_candidates: int, min_share: float, min_gap: float) -> list[dict]:
    candidates, seen = [], set()
    for it in iters:
        data = np.load(RUNS_DIR / run_id / "selfplay" / f"iter_{it:03d}.npz")
        boards, to_play, last_move, pi = data["boards"], data["to_play"], data["last_move"], data["pi"]
        stones = (boards != 0).sum(axis=1)
        indices = np.flatnonzero((stones >= 6) & (stones <= 30) & (pi.max(axis=1) >= 0.5))
        print(f"iter {it}: {indices.size} pré-candidatos de {boards.shape[0]} posições")
        for idx in indices:
            if len(candidates) >= max_candidates:
                return candidates
            board, tp = boards[idx].astype(np.int8), int(to_play[idx])
            key = board.tobytes() + bytes([tp])
            if key in seen:
                continue
            seen.add(key)
            stats = [s for s in root_stats(sync_search(ev, board, tp, int(last_move[idx]), sims)) if s["visits"] > 0]
            if len(stats) < 2 or stats[0]["q"] is None or stats[1]["q"] is None:
                continue
            share, gap = stats[0]["visits"] / max(1, sum(s["visits"] for s in stats)), stats[0]["q"] - stats[1]["q"]
            if share < min_share or gap < min_gap:
                continue
            best = stats[0]["move"]
            candidates.append({
                "source": {"iter": int(it), "index": int(idx)}, "to_play": tp, "last_move": int(last_move[idx]),
                "stones": int(stones[idx]), "rows": board_rows(board, tp), "best_move": best, "best_rc": [best // 9, best % 9],
                "share": round(share, 3), "q_gap": round(gap, 3), "tactic": classify(board, tp, best), "top_moves": stats[:4],
            })
    return candidates


def render_preview(candidates: list[dict]) -> str:
    lines = []
    for i, c in enumerate(candidates):
        r, col = c["best_rc"]
        lines.append(f"#{i} iter={c['source']['iter']} idx={c['source']['index']} toPlay={c['to_play']} stones={c['stones']} share={c['share']} gap={c['q_gap']} tactic={c['tactic']} best={c['best_move']} (r{r} c{col})")
        marked = [list(row) for row in c["rows"]]
        marked[r][col] = "!"
        lines.extend(["  " + "".join(row) for row in marked] + [""])
    return "\n".join(lines)


def main() -> None:
    p = argparse.ArgumentParser()
    for flag, typ, default in (("--run-id", str, "az-v1"), ("--iters", str, "27,28,29"), ("--sims", int, 800),
                               ("--max-candidates", int, 30), ("--min-share", float, 0.6), ("--min-gap", float, 0.4)):
        p.add_argument(flag, type=typ, default=default)
    args = p.parse_args()
    ev, started = Evaluator(args.run_id), time.monotonic()
    print(f"modelo {args.run_id}/best.pt em {ev.device}")
    out_dir = RUNS_DIR / args.run_id / "lessons" / time.strftime("%Y-%m-%dT%H-%M-%S")
    out_dir.mkdir(parents=True, exist_ok=True)
    openings = extract_openings(ev, args.sims)
    (out_dir / "openings.json").write_text(json.dumps(openings, indent=2))
    print(f"aberturas em {time.monotonic() - started:.1f}s; top: {[(s['move'], s['visits']) for s in openings['empty_board']['top_moves'][:5]]}")
    candidates = extract_candidates(ev, args.run_id, [int(x) for x in args.iters.split(",")], args.sims, args.max_candidates, args.min_share, args.min_gap)
    (out_dir / "puzzle_candidates.json").write_text(json.dumps(candidates, indent=2))
    (out_dir / "puzzle_candidates.txt").write_text(render_preview(candidates))
    print(f"{len(candidates)} candidatos em {time.monotonic() - started:.1f}s → {out_dir}")


if __name__ == "__main__":
    main()
