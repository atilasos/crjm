//! Position evaluation heuristics

use crate::bitboard::{count_moves, Side};

/// Infinity score for winning positions
pub const INF: i32 = 30000;

/// Mate score base (actual mate score is INF - ply)
pub const MATE_SCORE: i32 = 29000;

/// Evaluate a position from the perspective of the side to move
/// Positive = good for side to move
pub fn evaluate(occupied: u64, side: Side) -> i32 {
    let my_moves = count_moves(occupied, side) as i32;
    let opp_moves = count_moves(occupied, side.opposite()) as i32;

    // Terminal check
    if my_moves == 0 {
        return -MATE_SCORE;
    }
    if opp_moves == 0 {
        return MATE_SCORE;
    }

    // Mobility difference (opponent weighted more heavily)
    let mobility = my_moves * 10 - opp_moves * 15;

    // Safe moves (guaranteed available moves in runs)
    let horizontal = row_metrics(!occupied);
    let vertical = row_metrics(transpose(!occupied));
    let ((my_safe, my_corridors, my_exclusive), (opp_safe, opp_corridors, opp_exclusive)) =
        if side == Side::Vertical { (vertical, horizontal) } else { (horizontal, vertical) };
    let safe = my_safe * 20 - opp_safe * 25;
    let corridor_score = my_corridors * 12 - opp_corridors * 15;

    let exclusive_score = my_exclusive * 30 - opp_exclusive * 35;

    // Tempo/parity: in endgame, odd mobility difference matters
    let total_empty = (64 - occupied.count_ones()) as i32;
    let parity_bonus = if total_empty < 24 {
        // Late game: having more moves when few remain is crucial
        let move_diff = my_moves - opp_moves;
        if move_diff > 0 && (my_moves % 2 == 1) {
            15 // Odd moves left means we have tempo control
        } else if move_diff < 0 && (opp_moves % 2 == 1) {
            -15
        } else {
            0
        }
    } else {
        0
    };

    mobility + safe + corridor_score + exclusive_score + parity_bonus
}

const NOT_LEFT: u64 = 0xfefefefefefefefe;
const NOT_RIGHT: u64 = 0x7f7f7f7f7f7f7f7f;

/// Flip across the main diagonal so both orientations share row operations.
fn transpose(mut bits: u64) -> u64 {
    for (shift, mask) in [
        (7, 0x00aa00aa00aa00aa),
        (14, 0x0000cccc0000cccc),
        (28, 0x00000000f0f0f0f0),
    ] {
        let swap = (bits ^ (bits >> shift)) & mask;
        bits ^= swap ^ (swap << shift);
    }
    bits
}

const SAFE_PER_LINE: [u8; 256] = {
    let mut table = [0; 256];
    let mut line = 0;
    while line < table.len() {
        let mut cells = line;
        while cells != 0 {
            if cells & 3 == 3 {
                table[line] += 1;
                cells >>= 2;
            } else {
                cells >>= 1;
            }
        }
        line += 1;
    }
    table
};

fn row_metrics(mut empty: u64) -> (i32, i32, i32) {
    let pairs = empty & (empty >> 1) & NOT_RIGHT;
    let corridors = pairs & (pairs >> 1) & NOT_RIGHT;
    // Exactly two consecutive squares, neither with a free perpendicular neighbor.
    let isolated = empty & !(empty << 8) & !(empty >> 8);
    let exclusive = pairs & isolated & (isolated >> 1)
        & !corridors & !((corridors << 1) & NOT_LEFT);
    let mut safe = 0;
    for _ in 0..8 {
        safe += i32::from(SAFE_PER_LINE[empty as u8 as usize]);
        empty >>= 8;
    }
    (safe, corridors.count_ones() as i32, exclusive.count_ones() as i32)
}

/// Score a move for move ordering (higher = search first)
pub fn score_move_for_ordering(occupied: u64, anchor: u8, side: Side) -> i32 {
    let new_occupied = crate::bitboard::apply_move(occupied, anchor, side);
    let opp_side = side.opposite();
    
    // Count opponent moves after this move
    let opp_moves_after = count_moves(new_occupied, opp_side) as i32;
    
    // Immediate win
    if opp_moves_after == 0 {
        return 100000;
    }
    
    // Our moves after
    let my_moves_after = count_moves(new_occupied, side) as i32;
    
    // Minimize opponent mobility, maximize ours
    let mut score = -opp_moves_after * 100 + my_moves_after * 50;
    
    // Centrality bonus for early game
    let row = anchor / 8;
    let col = anchor % 8;
    let center_dist = ((row as i32 - 3).abs() + (col as i32 - 4).abs()) as i32;
    score -= center_dist * 5;
    
    score
}

#[cfg(test)]
mod tests {
    use super::*;
    
    #[test]
    fn test_empty_board_eval() {
        let score = evaluate(0, Side::Vertical);
        // Symmetric mobility (56), safe moves (32), and corridors (48)
        // are weighted more heavily for the opponent.
        assert_eq!(score, -584);
    }
    
    #[test]
    fn test_winning_position() {
        // Create a position where vertical has no moves
        // Fill all columns with gaps of 1 only
        // Actually, this is complex. Let's just test the mate detection
        let occupied = !0u64; // All filled = no moves for anyone
        
        let score = evaluate(occupied, Side::Vertical);
        assert!(score <= -MATE_SCORE + 100);
    }
    
    #[test]
    fn test_safe_moves() {
        // Empty board should have maximum safe moves
        let vertical_safe = row_metrics(transpose(!0)).0;
        let horizontal_safe = row_metrics(!0).0;
        
        // Each column has 8 empty squares = 4 safe moves per column = 32 total vertical
        assert_eq!(vertical_safe, 32);
        // Each row has 8 empty squares = 4 safe moves per row = 32 total horizontal
        assert_eq!(horizontal_safe, 32);
    }
}


