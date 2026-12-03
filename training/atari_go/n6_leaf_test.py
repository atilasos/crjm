"""Verify exact tactical scores and legal policy restrictions at N6 leaves."""
import unittest

from atari_go import rules, tactics
from atari_go.serve import _read_leaf


class LeafTacticsTest(unittest.TestCase):
    def test_only_safe_reply_restricts_policy(self):
        position = tactics.Position(1, 1 << 1, True)
        legal, captures, threats = position.moves()
        self.assertEqual(captures, 0)
        self.assertEqual(_read_leaf(position, legal, threats, self.reader()), (None, {9}))

    def test_disjoint_atari_is_an_exact_loss(self):
        position = tactics.Position(1 | (1 << 80), (1 << 1) | (1 << 79), True)
        legal, captures, threats = position.moves()
        self.assertEqual(captures, 0)
        self.assertEqual(_read_leaf(position, legal, threats, self.reader()), (-1.0, None))

    def test_atari_with_no_legal_escape_is_an_exact_win(self):
        position = tactics.Position((1 << 10) | (1 << 18), 1, True)
        legal, captures, threats = position.moves()
        self.assertEqual(captures, 0)
        self.assertEqual(_read_leaf(position, legal, threats, self.reader()), (1.0, None))

    def test_exhausted_opponent_cannot_capture(self):
        occupied = (1 << 1) | (((1 << (rules.STONE_RESERVE - 1)) - 1) << 20)
        position = tactics.Position(1, occupied, True)
        legal, captures, threats = position.moves()
        self.assertEqual(position.atari_replies(legal), 1 << 9)
        self.assertEqual(captures, 0)
        self.assertEqual(_read_leaf(position, legal, threats, self.reader()), (None, None))

    @staticmethod
    def reader():
        return tactics.Reader(float("inf"), 100)
