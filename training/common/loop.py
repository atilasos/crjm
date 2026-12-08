"""Shared AlphaZero self-play -> train -> gate loop with resumable checkpoints."""
from __future__ import annotations

import argparse, copy, importlib, json, time
from pathlib import Path

import numpy as np
import torch

from common.selfplay import SAMPLE_KEYS

RUNS_DIR = Path(__file__).resolve().parents[1] / "runs"


def log_event(run_dir: Path, event: dict) -> None:
    with (run_dir / "log.jsonl").open("a") as fh:
        fh.write(json.dumps({"time": time.strftime("%Y-%m-%dT%H:%M:%S"), **event}) + "\n")


def save_net(path: Path, net, iteration: int) -> None:
    torch.save({"model": net.state_dict(), "iteration": iteration}, path)


def load_net(path: Path, net_cls) -> tuple[object, int]:
    ckpt = torch.load(path, map_location="cpu", weights_only=True)
    net = net_cls()
    net.load_state_dict(ckpt["model"])
    return net, int(ckpt.get("iteration", -1))


def build_buffer(selfplay_dir: Path, cap: int) -> dict[str, np.ndarray] | None:
    parts, total = [], 0
    for f in sorted(selfplay_dir.glob("iter_*.npz"), reverse=True):
        with np.load(f) as npz:
            part = {k: npz[k] for k in SAMPLE_KEYS}
        parts.append(part)
        total += part["z"].shape[0]
        if total >= cap:
            break
    if not parts:
        return None
    data = {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}
    return {k: v[:cap] for k, v in data.items()} if data["z"].shape[0] > cap else data


def main(game: str) -> None:
    net_mod, selfplay, train = (importlib.import_module(f"{game}.{m}") for m in ("net", "selfplay", "train"))
    AtariGoNet, num_params = net_mod.AtariGoNet, net_mod.num_params
    p = argparse.ArgumentParser(description=f"Ciclo AlphaZero ({game})")
    p.add_argument("--run-id", required=True)
    for flag, typ, default in (
        ("--iterations", int, 30), ("--games", int, 2000), ("--sims", int, 160), ("--steps", int, 1000),
        ("--concurrency", int, 128), ("--workers", int, 12), ("--batch", int, 512), ("--buffer", int, 300_000),
        ("--gate-games", int, 100), ("--gate-sims", int, 100), ("--gate-threshold", float, 0.55),
        ("--lr-max", float, 1e-2), ("--lr-min", float, 1e-4), ("--seed", int, 0),
    ):
        p.add_argument(flag, type=typ, default=default)
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--resume", action="store_true")
    args = p.parse_args()

    run_dir = RUNS_DIR / args.run_id
    selfplay_dir, ckpt_dir, state_path, best_path = run_dir / "selfplay", run_dir / "checkpoints", run_dir / "state.json", run_dir / "best.pt"
    if state_path.exists() and not args.resume:
        raise SystemExit(f"{state_path} já existe; usa --resume para continuar ou outro --run-id")
    selfplay_dir.mkdir(parents=True, exist_ok=True)
    ckpt_dir.mkdir(parents=True, exist_ok=True)

    if args.resume and state_path.exists():
        start_iter = json.loads(state_path.read_text())["next_iteration"]
        best, _ = load_net(best_path, AtariGoNet)
        print(f"[loop] resume: iteração {start_iter}, best={best_path}")
    else:
        start_iter, best = 0, AtariGoNet()
        save_net(best_path, best, -1)
        state_path.write_text(json.dumps({"next_iteration": 0}))
        log_event(run_dir, {"event": "init", "params": num_params(best), "args": vars(args)})
        print(f"[loop] novo run em {run_dir} ({num_params(best)} parâmetros)")

    for it in range(start_iter, args.iterations):
        it_t0, seed = time.time(), args.seed + 1_000_003 * it
        print(f"[loop] iteração {it}: self-play {args.games} jogos x {args.sims} sims ({args.workers}w, {args.concurrency}c)")
        samples, sp = selfplay.run_selfplay(best, args.games, args.sims, args.concurrency, args.workers, seed, args.device)
        np.savez_compressed(selfplay_dir / f"iter_{it:03d}.npz", **samples)
        log_event(run_dir, {"event": "selfplay", "iteration": it, **sp})
        print(f"[loop]   self-play: {sp['games_per_min']} jogos/min, {sp['positions']} posições, {sp['seconds']}s")

        cand = copy.deepcopy(best)
        tr = train.train_iteration(cand, build_buffer(selfplay_dir, args.buffer), args.steps, args.batch, args.device,
                                   np.random.default_rng(seed + 1), lr_max=args.lr_max, lr_min=args.lr_min)
        save_net(ckpt_dir / f"iter_{it:03d}.pt", cand, it)
        log_event(run_dir, {"event": "train", "iteration": it, **tr})
        print(f"[loop]   treino: policy loss {tr['policy_loss_first']} -> {tr['policy_loss_last']} ({tr['steps']} steps, {tr['positions']} posições)")

        gate = selfplay.run_gating(cand, best, args.gate_games, args.gate_sims, args.concurrency, args.workers, seed + 2, args.device)
        promoted = gate["score"] >= args.gate_threshold
        if promoted:
            best = cand
            save_net(best_path, best, it)
        log_event(run_dir, {"event": "gate", "iteration": it, **gate, "threshold": args.gate_threshold, "promoted": promoted})
        print(f"[loop]   gating: score {gate['score']} ({gate['cand_wins']}V/{gate['draws']}E/{gate['best_wins']}D) -> {'PROMOVIDO' if promoted else 'rejeitado'}")
        state_path.write_text(json.dumps({"next_iteration": it + 1}))
        log_event(run_dir, {"event": "iteration", "iteration": it, "seconds": round(time.time() - it_t0, 1)})
    print(f"[loop] concluído: {args.iterations} iterações em {run_dir}")
