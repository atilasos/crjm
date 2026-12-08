"""Shared self-play and gating with cross-game batched GPU inference."""
from __future__ import annotations

import importlib, multiprocessing as mp, os, time, traceback
from dataclasses import dataclass
from queue import Empty

import numpy as np
import torch

FIRST, SECOND, TEMP_MOVES = 1, 2, 8
WORKER_STALL_TIMEOUT_S = float(os.environ.get("AZ_WORKER_STALL_TIMEOUT_S", "1800"))
SAMPLE_KEYS = ("boards", "to_play", "last_move", "legal_mask", "pi", "z")


def _modules(game: str):
    return tuple(importlib.import_module(f"{game}.{m}") for m in ("rules", "mcts", "net"))


def num_actions(rules) -> int:
    return getattr(rules, "NUM_ACTIONS", rules.NUM_CELLS)


def terminal_winner(rules, status, to_play: int) -> int | None:
    if hasattr(rules, "LOSS") and status == rules.LOSS:
        return rules.opponent(to_play)
    return to_play if hasattr(rules, "WIN") and status == rules.WIN else 0 if hasattr(rules, "DRAW") and status == rules.DRAW else None


@dataclass
class GameSamples:
    boards: np.ndarray; to_play: np.ndarray; last_move: np.ndarray; legal_mask: np.ndarray; pi: np.ndarray; z: np.ndarray; plies: int; winner: int


class NetEvaluator:
    def __init__(self, game: str, nets: dict, device: str, fp16: bool = True):
        self.encode_features, self.nets, self.device, self.fp16 = _modules(game)[2].encode_features, nets, device, fp16 and device.startswith("cuda")
        for net in nets.values():
            net.to(device).eval()

    def __call__(self, net_key: str, reqs: list[tuple[np.ndarray, int, int]]):
        x = torch.from_numpy(np.stack([self.encode_features(b, tp, lm) for b, tp, lm in reqs])).to(self.device, non_blocking=True)
        with torch.no_grad():
            if self.fp16:
                with torch.autocast("cuda", dtype=torch.float16):
                    logits, values = self.nets[net_key](x)
            else:
                logits, values = self.nets[net_key](x)
            return torch.softmax(logits.float(), dim=-1).cpu().numpy(), values.float().cpu().numpy()


def selfplay_game(game: str, sims: int, rng: np.random.Generator, net_key: str = "best", temp_moves: int = TEMP_MOVES):
    rules, mcts, _ = _modules(game)
    board, to_play, last_move, winner, hist = rules.new_board(), FIRST, -1, 0, []
    for ply in range(rules.NUM_CELLS):
        visits, legal = yield from mcts.mcts_decide(board, to_play, last_move, sims, net_key, rng, dirichlet=(mcts.DIRICHLET_ALPHA, mcts.DIRICHLET_EPS))
        mask = np.zeros(num_actions(rules), dtype=bool)
        mask[legal] = True
        pi = (visits / visits.sum()).astype(np.float32)
        hist.append((board.copy(), to_play, last_move, mask, pi))
        move = int(rng.choice(visits.size, p=visits / visits.sum())) if ply < temp_moves else int(rng.choice(np.flatnonzero(visits == visits.max())))
        board, status = rules.play(board, to_play, move)
        last_move, outcome = move, terminal_winner(rules, status, to_play)
        if outcome is not None:
            winner = outcome
            break
        to_play = rules.opponent(to_play)
    z = np.array([0.0 if winner == 0 else (1.0 if h[1] == winner else -1.0) for h in hist], dtype=np.float32)
    return GameSamples(np.stack([h[0] for h in hist]), np.array([h[1] for h in hist], dtype=np.int8), np.array([h[2] for h in hist], dtype=np.int16),
                       np.stack([h[3] for h in hist]), np.stack([h[4] for h in hist]), z, len(hist), winner)


def gate_game(game: str, black_key: str, white_key: str, sims: int, rng: np.random.Generator):
    rules, mcts, _ = _modules(game)
    board, to_play, last_move = rules.new_board(), FIRST, -1
    for _ in range(rules.NUM_CELLS):
        visits, _ = yield from mcts.mcts_decide(board, to_play, last_move, sims, black_key if to_play == FIRST else white_key, rng, dirichlet=None)
        move = int(rng.choice(np.flatnonzero(visits == visits.max())))
        board, status = rules.play(board, to_play, move)
        last_move, outcome = move, terminal_winner(rules, status, to_play)
        if outcome is not None:
            return outcome
        to_play = rules.opponent(to_play)
    return 0


def concat_samples(games: list[GameSamples]) -> dict[str, np.ndarray]:
    return {k: np.concatenate([getattr(g, k) for g in games]) for k in SAMPLE_KEYS}


def _run_worker(queue, fn):
    try:
        torch.set_num_threads(1)
        queue.put({"ok": True, "pid": os.getpid(), "payload": fn()})
    except BaseException as exc:
        queue.put({"ok": False, "pid": os.getpid(), "error": f"{type(exc).__name__}: {exc}", "traceback": traceback.format_exc()})
        raise


def _selfplay_worker(game: str, state_dict, games: int, sims: int, concurrency: int, seed: int, device: str, queue) -> None:
    def body():
        _, mcts, net_mod = _modules(game)
        net = net_mod.AtariGoNet(); net.load_state_dict(state_dict)
        base_rng = np.random.default_rng(seed)
        res = mcts.drive(lambda _: selfplay_game(game, sims, np.random.default_rng(base_rng.integers(0, 2**63))), games, concurrency, NetEvaluator(game, {"best": net}, device))
        return concat_samples(res) | {"plies": np.array([g.plies for g in res], dtype=np.int32), "winners": np.array([g.winner for g in res], dtype=np.int8)}
    _run_worker(queue, body)


def _gate_worker(game: str, cand_sd, best_sd, g_cb: int, g_bb: int, sims: int, concurrency: int, seed: int, device: str, queue) -> None:
    def body():
        _, mcts, net_mod = _modules(game)
        cand, best = net_mod.AtariGoNet(), net_mod.AtariGoNet()
        cand.load_state_dict(cand_sd); best.load_state_dict(best_sd)
        base_rng, total = np.random.default_rng(seed), g_cb + g_bb
        winners = mcts.drive(lambda gid: gate_game(game, *(("cand", "best") if gid < g_cb else ("best", "cand")), sims, np.random.default_rng(base_rng.integers(0, 2**63))),
                             total, concurrency, NetEvaluator(game, {"cand": cand, "best": best}, device))
        return {"cand_wins": sum(w != 0 and ((w == FIRST) == (gid < g_cb)) for gid, w in enumerate(winners)), "draws": sum(w == 0 for w in winners), "games": total}
    _run_worker(queue, body)


def _split(n: int, parts: int) -> list[int]:
    base, rem = divmod(n, parts)
    return [base + (i < rem) for i in range(parts)]


def _join_until(procs: list[mp.Process], seconds: float) -> None:
    deadline = time.monotonic() + seconds
    for proc in procs:
        proc.join(timeout=max(0.0, deadline - time.monotonic()))


def _shutdown_workers(procs: list[mp.Process]) -> None:
    _join_until(procs, 5)
    for action, wait in (("terminate", 2), ("kill", 2)):
        for proc in procs:
            if proc.is_alive():
                getattr(proc, action)()
        _join_until(procs, wait)


def _start_processes(procs: list[mp.Process]) -> list[mp.Process]:
    started: list[mp.Process] = []
    try:
        for proc in procs:
            proc.start()
            started.append(proc)
        return started
    except BaseException:
        _shutdown_workers(started)
        raise


def _collect_worker_parts(procs: list[mp.Process], queue, label: str, stall_timeout_s: float = WORKER_STALL_TIMEOUT_S) -> list[dict]:
    parts, last_progress = [], time.monotonic()
    try:
        while len(parts) < len(procs):
            try:
                env = queue.get(timeout=1.0)
            except Empty:
                failed = [p for p in procs if p.exitcode not in (None, 0)]
                if failed:
                    raise RuntimeError(f"{label}: worker terminou sem resultado ({', '.join(f'pid={p.pid} exit={p.exitcode}' for p in failed)})")
                if procs and all(p.exitcode is not None for p in procs):
                    raise RuntimeError(f"{label}: todos os workers terminaram, mas faltam {len(procs) - len(parts)} resultados")
                stalled = time.monotonic() - last_progress
                if stalled >= stall_timeout_s:
                    raise RuntimeError(f"{label}: sem progresso durante {stalled:.1f}s (workers vivos: {', '.join(str(p.pid) for p in procs if p.is_alive()) or 'nenhum'})")
                continue
            last_progress = time.monotonic()
            if not env.get("ok"):
                raise RuntimeError(f"{label}: worker pid={env.get('pid')} falhou: {env.get('error', 'erro desconhecido')}\n{env.get('traceback', '')}")
            parts.append(env["payload"])
        _shutdown_workers(procs)
        failed = [p for p in procs if p.exitcode != 0]
        if failed:
            raise RuntimeError(f"{label}: worker falhou após enviar resultado ({', '.join(f'pid={p.pid} exit={p.exitcode}' for p in failed)})")
        return parts
    except BaseException:
        _shutdown_workers(procs)
        raise


def _spawn_and_collect(target, arg_list: list[tuple], label: str) -> list[dict]:
    ctx = mp.get_context("spawn")
    queue = ctx.Queue()
    return _collect_worker_parts(_start_processes([ctx.Process(target=target, args=(*a, queue)) for a in arg_list]), queue, label)


def run_selfplay(game: str, net, games: int, sims: int, concurrency: int, workers: int, seed: int, device: str) -> tuple[dict[str, np.ndarray], dict]:
    t0, sd = time.time(), {k: v.cpu() for k, v in net.state_dict().items()}
    parts = _spawn_and_collect(_selfplay_worker, [(game, sd, g, sims, min(concurrency, g), seed + 7919 * w, device) for w, g in enumerate(_split(games, workers)) if g > 0], "self-play")
    samples = {k: np.concatenate([p[k] for p in parts]) for k in SAMPLE_KEYS}
    plies, winners, dt = np.concatenate([p["plies"] for p in parts]), np.concatenate([p["winners"] for p in parts]), time.time() - t0
    return samples, {"games": games, "positions": int(samples["z"].shape[0]), "seconds": round(dt, 1), "games_per_min": round(games / dt * 60.0, 1),
                     "mean_plies": round(float(plies.mean()), 2), "black_wins": int((winners == FIRST).sum()), "white_wins": int((winners == SECOND).sum()), "draws": int((winners == 0).sum())}


def run_gating(game: str, cand, best, games: int, sims: int, concurrency: int, workers: int, seed: int, device: str) -> dict:
    t0 = time.time()
    cand_sd, best_sd = ({k: v.cpu() for k, v in m.state_dict().items()} for m in (cand, best))
    parts = _spawn_and_collect(_gate_worker, [(game, cand_sd, best_sd, a, b, sims, min(concurrency, a + b), seed + 104729 * w, device)
                                              for w, (a, b) in enumerate(zip(_split(games // 2, workers), _split(games - games // 2, workers))) if a + b > 0], "gating")
    cw, dr, tot = sum(p["cand_wins"] for p in parts), sum(p["draws"] for p in parts), sum(p["games"] for p in parts)
    return {"games": tot, "cand_wins": cw, "best_wins": tot - cw - dr, "draws": dr, "score": round((cw + 0.5 * dr) / tot, 4), "seconds": round(time.time() - t0, 1)}
