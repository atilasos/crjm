"""Bounded capture proofs for inference. Every defender reply is covered.

Attackers are searched along ataris, with optional quiet setup at the root.
A completed positive proof establishes a win. Missing proofs are inconclusive.
"""
from __future__ import annotations

from dataclasses import dataclass
from time import monotonic

import numpy as np

from atari_go import rules

BOARD_MASK = (1 << rules.NUM_CELLS) - 1
LEFT = sum(1 << i for i in range(0, rules.NUM_CELLS, rules.SIZE))
RIGHT = LEFT << (rules.SIZE - 1)


def bits(mask: int):
    while mask:
        bit = mask & -mask
        yield bit
        mask ^= bit


def adjacent(stones: int) -> int:
    return (
        ((stones & ~LEFT) >> 1)
        | ((stones & ~RIGHT) << 1)
        | (stones >> rules.SIZE)
        | (stones << rules.SIZE)
    ) & BOARD_MASK


def groups(stones: int, empty: int):
    while stones:
        group = stones & -stones
        while True:
            neighbors = adjacent(group)
            expanded = group | (neighbors & stones)
            if expanded == group:
                break
            group = expanded
        yield group, neighbors & empty
        stones ^= group


@dataclass(frozen=True, slots=True)
class Position:
    own: int
    enemy: int
    reserve: bool

    @classmethod
    def from_board(cls, board: np.ndarray, to_play: int, rules_version: str | None):
        return cls(
            sum(1 << i for i, cell in enumerate(board.tolist()) if cell == to_play),
            sum(1 << i for i, cell in enumerate(board.tolist()) if cell == rules.opponent(to_play)),
            rules_version == rules.CRJM_2027,
        )

    def moves(self) -> tuple[int, int, int]:
        """Return masks of legal moves, immediate captures and fresh ataris."""
        if self.reserve and self.own.bit_count() >= rules.STONE_RESERVE:
            return 0, 0, 0
        empty = BOARD_MASK ^ (self.own | self.enemy)
        captures = threats = 0
        for _, liberties in groups(self.enemy, empty):
            if liberties.bit_count() == 1:
                captures |= liberties
            elif liberties.bit_count() == 2:
                threats |= liberties
        legal = empty & adjacent(empty)
        for _, liberties in groups(self.own, empty):
            if liberties.bit_count() > 1:
                legal |= liberties
        legal |= captures
        return legal, captures, threats & legal

    def atari_replies(self, legal: int) -> int:
        """Return replies that fill the last liberty of every endangered group."""
        empty = BOARD_MASK ^ (self.own | self.enemy)
        for _, liberties in groups(self.own, empty):
            if liberties.bit_count() == 1:
                legal &= liberties
        return legal

    def after(self, move: int):
        # Only non-capturing moves reach this method.
        return Position(self.enemy, self.own | move, self.reserve)


class LimitReached(Exception):
    pass


class Reader:
    def __init__(self, deadline: float, node_limit: int):
        self.deadline = deadline
        self.node_limit = node_limit
        self.nodes = 0
        self._moves: dict[Position, tuple[int, int, int]] = {}
        self._proofs: dict[tuple[Position, int, bool], bool] = {}

    def moves(self, position: Position) -> tuple[int, int, int]:
        if position not in self._moves:
            self._moves[position] = position.moves()
        return self._moves[position]

    def proves(self, position: Position, depth: int, attacker: bool) -> bool:
        self.nodes += 1
        if self.nodes > self.node_limit or monotonic() >= self.deadline:
            raise LimitReached
        key = position, depth, attacker
        if key in self._proofs:
            return self._proofs[key]
        result = self._proves(position, depth, attacker)
        self._proofs[key] = result
        return result

    def _proves(self, position: Position, depth: int, attacker: bool) -> bool:
        legal, captures, threats = self.moves(position)
        if not legal or not depth:
            return False
        if captures:
            return attacker
        if depth <= (2 if attacker else 1):
            return False
        if attacker:
            return any(self.proves(position.after(move), depth - 1, False) for move in bits(threats))

        if position.reserve and position.enemy.bit_count() >= rules.STONE_RESERVE:
            return False
        # A defender capture was already checked above.
        saving_replies = position.atari_replies(legal)
        return all(self.proves(position.after(move), depth - 1, True) for move in bits(saving_replies))


def choose(
    position: Position, safe: list[int], deadline: float, node_limit: int,
) -> tuple[int | None, int | None, list[int], int]:
    """Return a proven capture or filter moves with a proven counterattack."""
    reader = Reader(deadline, node_limit)
    _, _, threats = reader.moves(position)
    candidates = [move for move in safe if threats & (1 << move)]
    remaining = list(safe)
    try:
        for depth in (3, 5, 7):
            for move in candidates:
                if reader.proves(position.after(1 << move), depth - 1, False):
                    return move, depth, remaining, reader.nodes
        remaining = [
            move for move in safe
            if not reader.proves(position.after(1 << move), 3, True)
        ]
        # A quiet first move can set up a fork on the third ply.
        for move in remaining:
            if not threats & (1 << move) and reader.proves(position.after(1 << move), 4, False):
                return move, 5, remaining, reader.nodes
    except LimitReached:
        pass
    return None, None, remaining or safe, reader.nodes
