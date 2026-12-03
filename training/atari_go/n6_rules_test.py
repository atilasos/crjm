"""DRE diagrams and reserve/bitboard parity for the N6 service."""
from __future__ import annotations

import unittest

import numpy as np

from atari_go import mcts, rules, tactics


def index(point):
    column, row = point
    return (9 - int(row)) * 9 + ord(column) - ord("A")


def diagram(black, white):
    board = rules.new_board()
    board[[index(point) for point in black.split()]] = rules.BLACK
    board[[index(point) for point in white.split()]] = rules.WHITE
    return board


TACTICAL_CASES = (
    (5, 14, (4, 24, 36, 46, 3, 13, 21, 68, 16, 5)),
    (7, 16, (74, 3, 11, 42, 75, 8, 50, 47, 58, 9, 77, 63, 51, 48, 46, 53, 7, 17, 14, 60, 61, 13, 78)),
)


def replay(moves):
    board, player = rules.new_board(), rules.BLACK
    for move in moves:
        board, status = rules.play(board, player, move, rules.CRJM_2027)
        assert status == rules.ONGOING
        player = rules.opponent(player)
    return board, player


def reserve_position():
    board = np.full(81, rules.WHITE, dtype=np.int8)
    board[:40] = rules.BLACK
    board[[40, 80]] = rules.EMPTY
    return board


class N6RulesTest(unittest.TestCase):
    def test_dre_first_diagram_liberties(self):
        # Official sheet SHA-256 516f382d796b4690fba89ea109fbd372a94f8e891fee3ada7af1a0ab26829eec.
        board = diagram("E7 A3 B3 C3 D3 A2 D2 B1 C1 D1 H3 H2 H1", "C9 C8 A7 B7 I3 I2 I1")
        expected_liberties = {"E7": 4, "A3": 10, "D2": 10, "H3": 4, "C9": 5, "A7": 5, "I3": 1}
        for point, expected in expected_liberties.items():
            with self.subTest(point=point):
                self.assertEqual(rules.group_and_liberties(board, index(point))[1], expected)

    def test_dre_second_diagram_captures_and_suicide(self):
        board = diagram("B9 C9 H9 D8 B7 C7 A3 B3 C3 D3 E3 E2 E1", "A9 I9 B8 C8 A7 A2 B2 C2 D2 B1 D1")
        for version in (None, rules.CRJM_2027):
            legal = rules.legal_moves(board, rules.BLACK, version)
            self.assertNotIn(index("A1"), legal)
            self.assertNotIn(index("C1"), legal)
            for move, expected in (("A8", {"A9", "B8", "C8"}), ("I8", {"I9"})):
                result, status = rules.play(board, rules.BLACK, index(move), version)
                self.assertEqual(status, rules.WIN)
                self.assertEqual(set(np.flatnonzero((board == rules.WHITE) & (result == rules.EMPTY))),
                                 {index(point) for point in expected})
            position = tactics.Position.from_board(board, rules.BLACK, version)
            self.assertEqual(position.moves()[1], (1 << index("A8")) | (1 << index("I8")))

    def test_reserve_draw_and_legacy_extra_move(self):
        board = reserve_position()
        played, status = rules.play(board, rules.WHITE, 80, rules.CRJM_2027)
        self.assertEqual(status, rules.DRAW)
        self.assertEqual(rules.legal_moves(played, rules.BLACK, rules.CRJM_2027).size, 0)
        self.assertEqual(rules.legal_moves(played, rules.BLACK).tolist(), [40])
        self.assertEqual(rules.play(board, rules.WHITE, 80)[1], rules.ONGOING)
        with self.assertRaisesRegex(ValueError, "reserva"):
            rules.play(played, rules.BLACK, 40, rules.CRJM_2027)

        root = mcts.Node(board, rules.WHITE, 39, rules_version=rules.CRJM_2027)
        root.expand(np.ones(81))
        child = mcts._make_child(root, root.legal.tolist().index(80))
        self.assertEqual(child.terminal, 0.0)

    def test_capture_on_fortieth_stone_wins(self):
        board = np.full(81, rules.WHITE, dtype=np.int8)
        board[:41] = rules.BLACK
        board[[0, 1, 41]] = rules.EMPTY
        self.assertEqual(rules.play(board, rules.BLACK, 41, rules.CRJM_2027)[1], rules.WIN)

    def test_five_and_seven_ply_capture_proofs(self):
        for depth, expected, moves in TACTICAL_CASES:
            with self.subTest(depth=depth):
                board, player = replay(moves)
                position = tactics.Position.from_board(board, player, rules.CRJM_2027)
                legal, captures, threats = position.moves()
                self.assertFalse(captures)
                safe = [move.bit_length() - 1 for move in tactics.bits(legal)
                        if not position.after(move).moves()[1]]
                self.assertGreaterEqual(sum(bool(threats & (1 << m)) for m in safe), 2)
                move, capture_plies, _, nodes = tactics.choose(position, safe, float("inf"), 12000)
                self.assertEqual((move, capture_plies), (expected, depth))
                self.assertGreater(nodes, 0)
                self.assertIsNone(tactics.choose(position, safe, float("inf"), 0)[0])

    def test_bitboard_matches_rules_across_legal_replays(self):
        rng = np.random.default_rng(20270119)
        for version in (None, rules.CRJM_2027):
            for _ in range(80):
                board, player = rules.new_board(), rules.BLACK
                while True:
                    indices = rules.legal_moves(board, player, version)
                    position = tactics.Position.from_board(board, player, version)
                    legal, wins, _ = position.moves()
                    self.assertEqual(legal, sum(1 << int(move) for move in indices))
                    calculated_wins = 0
                    safe = []
                    for move in indices:
                        result, status = rules.play(board, player, int(move), version)
                        if status == rules.WIN:
                            calculated_wins |= 1 << int(move)
                        else:
                            reply = position.after(1 << int(move))
                            self.assertEqual(reply, tactics.Position.from_board(result, rules.opponent(player), version))
                            self.assertEqual(bool(reply.moves()[0]), status == rules.ONGOING)
                            if reply.moves()[0] and not reply.moves()[1]:
                                safe.append(move)
                    self.assertEqual(wins, calculated_wins)
                    # Follow safe replies when possible to cover later board phases.
                    if not len(indices):
                        break
                    move = int(rng.choice(safe if safe else indices))
                    board, status = rules.play(board, player, move, version)
                    if status != rules.ONGOING:
                        break
                    player = rules.opponent(player)


if __name__ == "__main__":
    unittest.main()
