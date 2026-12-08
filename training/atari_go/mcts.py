"""Atari Go MCTS bindings over common.mcts."""
from __future__ import annotations

from atari_go import rules
from common.mcts import (
    C_PUCT, DIRICHLET_ALPHA, DIRICHLET_EPS, EvalReply, EvalRequest,
    Node as _Node, _make_child, _select_edge, drive, mcts_decide as _mcts_decide,
    restrict_root, sync_search as _sync_search,
)


class Node(_Node):
    def __init__(self, board, to_play, last_move, terminal=None, rules_version=None):
        super().__init__(rules, board, to_play, last_move, terminal=terminal, rules_version=rules_version)


def mcts_decide(board, to_play, last_move, sims, net_key, rng, c_puct=C_PUCT, dirichlet=(DIRICHLET_ALPHA, DIRICHLET_EPS)):
    return _mcts_decide(rules, board, to_play, last_move, sims, net_key, rng, c_puct=c_puct, dirichlet=dirichlet)


def sync_search(evaluate, board, to_play, last_move, sims, **kwargs):
    return _sync_search(rules, evaluate, board, to_play, last_move, sims, **kwargs)
