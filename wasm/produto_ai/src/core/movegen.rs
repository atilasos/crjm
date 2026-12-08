use super::board::{bit, Board, CELLS, FULL_MASK};
use super::groups::component_ids;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stone {
    Black = 0,
    White = 1,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Move {
    pub pos_a: u8,
    pub color_a: Stone,
    pub pos_b: i8, // -1 = none (opening)
    pub color_b: Stone,
}

#[derive(Clone, Copy, Debug)]
pub struct StateView {
    pub black: u64,
    pub white: u64,
    pub player_to_move: Stone, // home color of the current player
    pub first_move: bool,
}

pub fn empty_mask(state: StateView) -> u64 {
    FULL_MASK & !(state.black | state.white)
}

pub fn is_empty(state: StateView, idx: usize) -> bool {
    (empty_mask(state) & bit(idx)) != 0
}

pub fn apply_move(state: StateView, mv: Move) -> Option<StateView> {
    let mut black = state.black;
    let mut white = state.white;
    let mut occupied = black | white;

    let a = mv.pos_a as usize;
    if (occupied & bit(a)) != 0 {
        return None;
    }

    match mv.color_a {
        Stone::Black => black |= bit(a),
        Stone::White => white |= bit(a),
    }
    occupied |= bit(a);

    let mut first_move = state.first_move;

    if !first_move {
        if mv.pos_b < 0 {
            return None;
        }
        let b = mv.pos_b as usize;
        if a == b || (occupied & bit(b)) != 0 {
            return None;
        }
        match mv.color_b {
            Stone::Black => black |= bit(b),
            Stone::White => white |= bit(b),
        }
    } else {
        // opening: only one stone
        first_move = false;
    }

    let next_player = match state.player_to_move {
        Stone::Black => Stone::White,
        Stone::White => Stone::Black,
    };

    Some(StateView {
        black,
        white,
        player_to_move: next_player,
        first_move,
    })
}

fn scored_empty_candidates(state: StateView, board: &Board, max_k: usize) -> ([(u16, u8); CELLS], usize) {
    let empty = empty_mask(state);
    let mut scores = [(0, 0); CELLS];
    let mut length = 0;

    let occupied = state.black | state.white;
    let ids_black = component_ids(state.black, board);
    let ids_white = component_ids(state.white, board);
    let mut frontier = 0;
    let mut cells = empty;
    while cells != 0 {
        let idx = cells.trailing_zeros() as usize;
        cells &= cells - 1;
        let adjacent = board.neighbours[idx] & occupied;
        if adjacent == 0 { continue; }
        frontier |= bit(idx);
        let bridges = |mut neighbors: u64, components: &[u8; CELLS]| {
            if neighbors == 0 { return false; }
            let first = components[neighbors.trailing_zeros() as usize];
            neighbors &= neighbors - 1;
            while neighbors != 0 {
                if components[neighbors.trailing_zeros() as usize] != first { return true; }
                neighbors &= neighbors - 1;
            }
            false
        };
        let bridge = bridges(adjacent & state.black, &ids_black) ||
            bridges(adjacent & state.white, &ids_white);
        scores[length] = (adjacent.count_ones() as u16 + 10 * u16::from(bridge), idx as u8);
        length += 1;
    }

    if length < max_k {
        let mut remaining = empty & !frontier;
        while remaining != 0 {
            scores[length] = (0, remaining.trailing_zeros() as u8);
            remaining &= remaining - 1;
            length += 1;
        }
    }

    scores[..length].sort_unstable_by(|a, b| b.0.cmp(&a.0));
    (scores, length.min(max_k))
}

pub const EMPTY_MOVE: Move = Move {
    pos_a: 0, color_a: Stone::Black, pos_b: -1, color_b: Stone::Black,
};

pub(super) fn for_candidate_move(
    state: StateView,
    board: &Board,
    candidate_k: usize,
    mut emit: impl FnMut(Move),
) {
    let empty = empty_mask(state);
    if empty == 0 {
        return;
    }
    let (scores, len) = scored_empty_candidates(state, board, candidate_k.max(6));
    visit_moves(scores[..len].iter().map(|&(_, cell)| cell), state.first_move, |mv| {
        emit(mv);
        false
    });
}

pub(super) fn visit_moves(
    cells: impl Iterator<Item = u8> + Clone,
    first_move: bool,
    mut stop: impl FnMut(Move) -> bool,
) {
    let colors = [Stone::Black, Stone::White];
    for (i, a) in cells.clone().enumerate() {
        if first_move {
            for color in colors {
                if stop(Move { pos_a: a, color_a: color, pos_b: -1, color_b: color }) { return; }
            }
        } else {
            for b in cells.clone().skip(i + 1) {
                for color_a in colors {
                    for color_b in colors {
                        if stop(Move { pos_a: a, color_a, pos_b: b as i8, color_b }) { return; }
                    }
                }
            }
        }
    }
}

pub fn generate_candidate_moves(state: StateView, board: &Board, candidate_k: usize) -> Vec<Move> {
    let mut moves = Vec::new();
    for_candidate_move(state, board, candidate_k, |mv| moves.push(mv));
    moves
}
