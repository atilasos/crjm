//! Search engine: negamax with alpha-beta, iterative deepening, TT

use crate::bitboard::{apply_move, generate_moves_bb, Side};
use crate::eval::{evaluate, score_move_for_ordering, INF, MATE_SCORE};
use crate::tt::{TTFlag, TranspositionTable};
use crate::zobrist::ZobristKeys;
use crate::now;

/// Search result
pub struct SearchResult {
    pub best_move: Option<u8>,
    pub score: i32,
    pub depth_reached: u32,
    pub nodes_searched: u64,
    pub tt_hits: u64,
    pub tt_probes: u64,
}

type Killers = [[Option<u8>; 2]; 64];

fn rank_moves(
    mut moves: u64,
    buffer: &mut [(u8, i32)],
    mut priority: impl FnMut(u8) -> i32,
) -> &[(u8, i32)] {
    let moves_to_rank = &mut buffer[..moves.count_ones() as usize];
    for entry in &mut *moves_to_rank {
        let mv = moves.trailing_zeros() as u8;
        moves &= moves - 1;
        *entry = (mv, priority(mv));
    }
    moves_to_rank.sort_unstable_by_key(|&(mv, score)| (std::cmp::Reverse(score), mv));
    moves_to_rank
}

/// Searcher state
pub struct Searcher<'a> {
    tt: &'a mut TranspositionTable,
    zobrist: &'a ZobristKeys,
    age: u8,
    deadline: f64,
    max_depth: u32,
    nodes: u64,
    killers: Killers,
    aborted: bool,
}

impl<'a> Searcher<'a> {
    pub fn new(
        tt: &'a mut TranspositionTable,
        zobrist: &'a ZobristKeys,
        age: u8,
        deadline: f64,
        max_depth: u32,
    ) -> Self {
        tt.reset_stats();
        Searcher {
            tt,
            zobrist,
            age,
            deadline,
            max_depth,
            nodes: 0,
            killers: [[None; 2]; 64],
            aborted: false,
        }
    }

    /// Check if we should abort due to time
    #[inline]
    fn check_time(&mut self) -> bool {
        if self.nodes & 1023 == 0 {
            let current = now();
            if current >= self.deadline {
                self.aborted = true;
                return true;
            }
        }
        false
    }

    /// Iterative deepening search
    pub fn iterative_deepening(
        &mut self,
        occupied: u64,
        side: Side,
        top_n: u32,
        score_delta: i32,
    ) -> SearchResult {
        let mut best_move = None;
        let mut best_score = -INF;
        let mut depth_reached = 0;

        // Collect all root moves with scores for randomization
        let mut root_moves: Vec<(u8, i32)> = Vec::new();

        for depth in 1..=self.max_depth {
            self.aborted = false;

            let score = self.search_root(occupied, side, depth, &mut root_moves);

            if self.aborted {
                break;
            }

            depth_reached = depth;
            best_score = score;

            // Get best move from root_moves
            if let Some(&(mv, _)) = root_moves.first() {
                best_move = Some(mv);
            }
        }

        // Apply randomization if requested
        if top_n > 0 && !root_moves.is_empty() {
            let candidates: Vec<_> = root_moves
                .iter()
                .take(top_n as usize)
                .filter(|(_, s)| best_score - *s <= score_delta)
                .collect();

            if candidates.len() > 1 {
                // Simple random selection using node count as entropy
                let idx = (self.nodes as usize) % candidates.len();
                best_move = Some(candidates[idx].0);
                best_score = candidates[idx].1;
            }
        }

        SearchResult {
            best_move,
            score: best_score,
            depth_reached,
            nodes_searched: self.nodes,
            tt_hits: self.tt.hits(),
            tt_probes: self.tt.probes(),
        }
    }

    /// Search at root with move sorting
    fn search_root(
        &mut self,
        occupied: u64,
        side: Side,
        depth: u32,
        root_moves: &mut Vec<(u8, i32)>,
    ) -> i32 {
        let moves = generate_moves_bb(occupied, side);
        if moves == 0 { return -MATE_SCORE; }

        let mut previous_rank = [0; 64];
        for (i, &(mv, _)) in root_moves.iter().enumerate() {
            previous_rank[mv as usize] = 1000000 - i as i32 * 1000;
        }
        let mut buffer = [(0, 0); 56];
        let scored_moves = rank_moves(moves, &mut buffer, |mv| {
            previous_rank[mv as usize] + score_move_for_ordering(occupied, mv, side)
        });

        let mut alpha = -INF;
        let beta = INF;
        let root_hash = self.zobrist.hash(occupied, side);
        root_moves.clear();

        for &(mv, _) in scored_moves.iter() {
            let new_occupied = apply_move(occupied, mv, side);
            let hash = self.zobrist.update_hash(root_hash, mv, side);

            let score = -self.negamax(
                new_occupied,
                side.opposite(),
                hash,
                depth - 1,
                -beta,
                -alpha,
                1,
            );

            if self.aborted {
                return alpha;
            }

            root_moves.push((mv, score));
            alpha = alpha.max(score);
        }

        // Sort root_moves by score for next iteration
        root_moves.sort_by(|a, b| b.1.cmp(&a.1));

        alpha
    }

    /// Negamax with alpha-beta pruning
    fn negamax(
        &mut self,
        occupied: u64,
        side: Side,
        hash: u64,
        depth: u32,
        mut alpha: i32,
        beta: i32,
        ply: u32,
    ) -> i32 {
        self.nodes += 1;

        if self.check_time() {
            return 0;
        }

        let moves = generate_moves_bb(occupied, side);
        if moves == 0 {
            return -MATE_SCORE + ply as i32;
        }

        // Depth 0: evaluate
        if depth == 0 {
            return evaluate(occupied, side);
        }

        let tt_move = self.tt.get_tt_move(hash);
        if let Some(entry) = self.tt.probe(hash).filter(|entry| entry.depth >= depth as u8) {
            let score = i32::from(entry.score);
            match entry.flag {
                TTFlag::Exact => return score,
                TTFlag::Lower if score >= beta => return score,
                TTFlag::Upper if score <= alpha => return score,
                _ => {}
            }
        }

        let mut buffer = [(0, 0); 56];
        let killers = self.killers.get(ply as usize).copied().unwrap_or_default();
        let ordered_moves = rank_moves(moves, &mut buffer, |mv| {
            let score = i32::from(tt_move == Some(mv)) * 10_000_000
                + i32::from(killers.contains(&Some(mv))) * 1_000_000;
            if score == 0 { score_move_for_ordering(occupied, mv, side) } else { score }
        });

        let mut best_move = None;
        let mut best_score = -INF;
        let original_alpha = alpha;

        for &(mv, _) in ordered_moves {
            let new_occupied = apply_move(occupied, mv, side);
            let new_hash = self.zobrist.update_hash(hash, mv, side);

            let score = -self.negamax(
                new_occupied,
                side.opposite(),
                new_hash,
                depth - 1,
                -beta,
                -alpha,
                ply + 1,
            );

            if self.aborted {
                return 0;
            }

            if score > best_score {
                best_score = score;
                best_move = Some(mv);
            }

            if score > alpha {
                alpha = score;
            }

            if alpha >= beta {
                if let Some(killers) = self.killers.get_mut(ply as usize) {
                    if killers[0] != Some(mv) {
                        *killers = [Some(mv), killers[0]];
                    }
                }
                break;
            }
        }

        // TT store
        let flag = if best_score <= original_alpha {
            TTFlag::Upper
        } else if best_score >= beta {
            TTFlag::Lower
        } else {
            TTFlag::Exact
        };

        self.tt.store(
            hash,
            best_move,
            depth as u8,
            flag,
            best_score as i16,
            self.age,
        );

        best_score
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tt::TranspositionTable;
    use crate::zobrist::ZobristKeys;

    // Note: These tests use a mock deadline far in the future
    // In real usage, the deadline comes from JavaScript

    #[test]
    fn test_search_finds_winning_move() {
        // This is a basic sanity test
        // Real tests would need more sophisticated setups
        let mut tt = TranspositionTable::new(1024);
        let zobrist = ZobristKeys::new();

        // Empty board search should not panic
        let mut searcher = Searcher::new(&mut tt, &zobrist, 1, f64::MAX, 3);
        let result = searcher.iterative_deepening(0, Side::Vertical, 0, 0);

        assert!(result.best_move.is_some());
        assert!(result.depth_reached >= 1);
    }
}
