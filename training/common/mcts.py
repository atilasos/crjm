"""Shared PUCT MCTS with cross-game leaf batching and synchronous search."""
from __future__ import annotations

import math, time
from collections import defaultdict
from typing import Callable, Generator

import numpy as np

C_PUCT, DIRICHLET_ALPHA, DIRICHLET_EPS = 1.5, 0.15, 0.25
EvalRequest = tuple[str, np.ndarray, int, int]
EvalReply = tuple[np.ndarray, float]


class Node:
    __slots__ = ("rules", "board", "to_play", "last_move", "legal", "P", "N", "W", "children", "terminal", "rules_version")

    def __init__(self, rules, board, to_play, last_move, terminal=None, rules_version=None):
        self.rules, self.board, self.to_play, self.last_move = rules, board, to_play, last_move
        self.rules_version, self.terminal = rules_version, terminal
        self.legal = self.P = self.N = self.W = self.children = None

    def expand(self, policy: np.ndarray) -> None:
        r = self.rules
        self.legal = r.legal_moves(self.board, self.to_play, self.rules_version) if self.rules_version is not None else r.legal_moves(self.board, self.to_play)
        p = policy[self.legal].astype(np.float64)
        s = p.sum()
        self.P = p / s if s > 1e-9 else np.full(self.legal.size, 1.0 / self.legal.size)
        self.N, self.W, self.children = np.zeros(self.legal.size, dtype=np.int32), np.zeros(self.legal.size, dtype=np.float64), {}


def restrict_root(root: Node, allowed: set[int]) -> None:
    keep = np.asarray([int(m) in allowed for m in root.legal], dtype=bool)
    root.legal = root.legal[keep]
    p = root.P[keep].astype(np.float64)
    s = p.sum()
    root.P = p / s if s > 1e-9 else np.full(root.legal.size, 1.0 / root.legal.size)
    root.N, root.W, root.children = np.zeros(root.legal.size, dtype=np.int32), np.zeros(root.legal.size, dtype=np.float64), {}


def _select_edge(node: Node, c_puct: float) -> int:
    n_sum = node.N.sum()
    q = np.divide(node.W, node.N, out=np.zeros_like(node.W), where=node.N > 0)
    return int(np.argmax(q + c_puct * node.P * ((math.sqrt(n_sum) if n_sum > 0 else 1.0) / (1.0 + node.N))))


def _make_child(node: Node, edge: int) -> Node:
    move, r = int(node.legal[edge]), node.rules
    new_board, status = r.play(node.board, node.to_play, move, node.rules_version) if node.rules_version is not None else r.play(node.board, node.to_play, move)
    terminal = 1.0 if hasattr(r, "LOSS") and status == r.LOSS else -1.0 if hasattr(r, "WIN") and status == r.WIN else 0.0 if hasattr(r, "DRAW") and status == r.DRAW else None
    child = Node(r, new_board, r.opponent(node.to_play), move, terminal=terminal, rules_version=node.rules_version)
    node.children[edge] = child
    return child


def _backup(path: list[tuple[Node, int]], value: float) -> None:
    for parent, edge in reversed(path):
        value = -value
        parent.N[edge] += 1
        parent.W[edge] += value


def _descend(root: Node, c_puct: float) -> tuple[list[tuple[Node, int]], Node, bool]:
    node, path = root, []
    while True:
        edge = _select_edge(node, c_puct)
        path.append((node, edge))
        child = node.children.get(edge)
        if child is None:
            return path, _make_child(node, edge), True
        if child.terminal is not None:
            return path, child, False
        node = child


def mcts_decide(rules, board: np.ndarray, to_play: int, last_move: int, sims: int, net_key: str,
                rng: np.random.Generator, c_puct: float = C_PUCT, dirichlet: tuple[float, float] | None = (DIRICHLET_ALPHA, DIRICHLET_EPS)):
    policy, _ = yield (net_key, board, to_play, last_move)
    root = Node(rules, board, to_play, last_move)
    root.expand(policy)
    if dirichlet is not None and root.legal.size > 1:
        alpha, eps = dirichlet
        root.P = (1.0 - eps) * root.P + eps * rng.dirichlet(np.full(root.legal.size, alpha))
    for _ in range(sims):
        path, child, is_new = _descend(root, c_puct)
        if child.terminal is not None:
            value = child.terminal
        elif is_new:
            policy, value = yield (net_key, child.board, child.to_play, child.last_move)
            child.expand(policy)
        _backup(path, value)
    visits = np.zeros(getattr(rules, "NUM_ACTIONS", rules.NUM_CELLS), dtype=np.int32)
    visits[root.legal] = root.N
    return visits, root.legal


def sync_search(rules, evaluate, board: np.ndarray, to_play: int, last_move: int, sims: int,
                deadline: float = float("inf"), restrict: set[int] | None = None, rng: np.random.Generator | None = None,
                rules_version: str | None = None, leaf_eval=None) -> tuple[Node, int, float]:
    policy, root_value = evaluate(board, to_play, last_move)
    root = Node(rules, board.copy(), to_play, last_move, rules_version=rules_version)
    root.expand(policy)
    if restrict is not None:
        restrict_root(root, restrict)
    if rng is not None and root.legal.size > 1:
        root.P = 0.97 * root.P + 0.03 * rng.dirichlet(np.full(root.legal.size, 0.3))
        root.P /= root.P.sum()
    done = 0
    while done < sims and time.monotonic() < deadline and root.legal.size > 0:
        path, child, is_new = _descend(root, C_PUCT)
        if child.terminal is not None:
            value = child.terminal
        elif is_new:
            solved, allowed = leaf_eval(child) if leaf_eval is not None else (None, None)
            if solved is not None:
                child.terminal = value = solved
            else:
                pol, value = evaluate(child.board, child.to_play, child.last_move)
                child.expand(pol)
                if allowed is not None:
                    restrict_root(child, allowed)
        _backup(path, value)
        done += 1
    return root, done, root_value


def drive(make_game: Callable[[int], Generator], num_games: int, concurrency: int, evaluate) -> list:
    results, active, pending, next_game = [None] * num_games, {}, {}, 0

    def start_one() -> None:
        nonlocal next_game
        while next_game < num_games and len(active) < concurrency:
            gid, next_game = next_game, next_game + 1
            gen = make_game(gid)
            try:
                pending[gid], active[gid] = gen.send(None), gen
            except StopIteration as si:
                results[gid] = si.value

    start_one()
    while active:
        by_key: dict[str, list[int]] = defaultdict(list)
        for gid, req in pending.items():
            by_key[req[0]].append(gid)
        replies = {}
        for key, gids in by_key.items():
            policies, values = evaluate(key, [pending[g][1:] for g in gids])
            for g, p, v in zip(gids, policies, values):
                replies[g] = (p, float(v))
        pending = {}
        for gid, reply in replies.items():
            try:
                pending[gid] = active[gid].send(reply)
            except StopIteration as si:
                results[gid] = si.value
                del active[gid]
        start_one()
    return results
