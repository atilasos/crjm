use super::board::{take_point, Board, CELLS};
use super::rules::{Group, Groups, State};

fn group_value(liberties: u32, size: u32) -> i32 {
    // A group with two liberties can be put in atari on the very next turn.
    // Extra liberties on an already healthy group have diminishing returns.
    const LIBERTY_VALUE: [i32; 9] = [-240, -185, -46, 1, 26, 42, 52, 59, 64];
    LIBERTY_VALUE[liberties.min(8) as usize] + 8 * size.min(5) as i32
}

#[derive(Clone, Copy, Default)]
pub struct Candidate {
    pub point: u8,
    pub score: i32,
}

fn advanced_group_value(liberties: u32, size: u32) -> i32 {
    const LIBERTY: [i32; 11] = [-300, -170, -53, -11, 12, 31, 45, 54, 60, 65, 69];
    LIBERTY[liberties.min(10) as usize] + 11 * size.min(6) as i32
}

pub fn evaluate(state: State, board: &Board) -> i32 {
    let own = state.stones(state.to_play);
    let enemy = state.stones(state.to_play.other());
    let empty = state.empty();
    let mut score = 0;
    for (stones, sign) in [(own, 1), (enemy, -1)] {
        for group in Groups::new(stones, empty) {
            score += sign
                * advanced_group_value(group.liberties.count_ones(), group.stones.count_ones());
        }
        let mut points = stones;
        while points != 0 {
            let at = take_point(&mut points) as usize;
            score += sign
                * (board.position_value[at]
                    + 10 * (board.diagonals[at] & points).count_ones() as i32);
        }
    }
    score
}

pub fn rank_moves<'a>(
    state: State, mut moves: u128, board: &Board, basic: bool, ranked: &'a mut [Candidate; CELLS],
) -> &'a mut [Candidate] {
    let own = state.stones(state.to_play);
    let enemy = state.stones(state.to_play.other());
    let empty = state.empty();
    let group_value = if basic {
        group_value
    } else {
        advanced_group_value
    };
    let diagonal_weight = if basic { 12 } else { 10 };
    let mut group_at = [0; CELLS];
    let mut groups = [(Group { stones: 0, liberties: 0 }, 0); CELLS];
    let mut group_count = 0;
    let mut score = 0;
    for group in Groups::new(own, empty) {
        let value = group_value(group.liberties.count_ones(), group.stones.count_ones());
        score += value;
        let mut stones = group.stones;
        while stones != 0 {
            group_at[take_point(&mut stones) as usize] = group_count;
        }
        groups[group_count] = (group, value);
        group_count += 1;
    }

    let mut pressure = [0; CELLS];
    for group in Groups::new(enemy, empty) {
        let liberties = group.liberties.count_ones();
        let size = group.stones.count_ones();
        let value = group_value(liberties, size);
        score -= value;
        if liberties <= 1 {
            continue;
        }
        let mut change = value - group_value(liberties - 1, size);
        if basic {
            change /= 2;
        }
        let mut points = group.liberties & moves;
        while points != 0 {
            pressure[take_point(&mut points) as usize] += change;
        }
    }

    // Positional terms are part of the full score so scores can be compared
    // across children of different parents.
    for (mut stones, sign) in [(own, 1), (enemy, -1)] {
        while stones != 0 {
            let at = take_point(&mut stones) as usize;
            let diagonal_pairs = (board.diagonals[at] & stones).count_ones() as i32;
            score += sign * (board.position_value[at] + diagonal_weight * diagonal_pairs);
        }
    }

    let mut length = 0;
    while moves != 0 {
        let point = take_point(&mut moves);
        let idx = point as usize;
        let neighbours = board.neigh[idx];
        let mut attached = neighbours & own;
        let mut liberties = neighbours & empty;
        let mut size = 1;
        let mut delta = board.position_value[idx] + pressure[idx];
        while attached != 0 {
            let at = attached.trailing_zeros() as usize;
            let (group, value) = groups[group_at[at]];
            attached &= !group.stones;
            liberties |= group.liberties;
            size += group.stones.count_ones();
            delta -= value;
        }
        liberties &= !(1u128 << point);
        delta += group_value(liberties.count_ones(), size);
        // Diagonal support leaves two ways to connect and room to spread.
        let diagonals = board.diagonals[idx];
        delta += diagonal_weight * (diagonals & own).count_ones() as i32;
        ranked[length] = Candidate { point, score: score + delta };
        length += 1;
    }
    let ranked = &mut ranked[..length];
    ranked.sort_unstable_by_key(|candidate| (std::cmp::Reverse(candidate.score), candidate.point));
    ranked
}
