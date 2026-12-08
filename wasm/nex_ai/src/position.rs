use super::{Action, BLACK, EMPTY, N, NEUTRAL, NN};

const DIRECTIONS: [(i32, i32); 6] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1)];
pub(super) const NEIGHBORS: [([u8; 6], usize); NN] = {
    let mut table = [([0; 6], 0); NN];
    let mut index = 0;
    while index < NN {
        let x = (index / N) as i32;
        let y = (index % N) as i32;
        let mut dir = 0;
        while dir < DIRECTIONS.len() {
            let (dx, dy) = DIRECTIONS[dir];
            let (nx, ny) = (x + dx, y + dy);
            if nx >= 0 && nx < N as i32 && ny >= 0 && ny < N as i32 {
                table[index].0[table[index].1] = (nx as usize * N + ny as usize) as u8;
                table[index].1 += 1;
            }
            dir += 1;
        }
        index += 1;
    }
    table
};

const START_Y: u128 = {
    let mut x = 0;
    let mut mask = 0;
    while x < N {
        mask |= 1 << (x * N);
        x += 1;
    }
    mask
};
const END_Y: u128 = START_Y << (N - 1);
const START_X: u128 = (1 << N) - 1;
const END_X: u128 = START_X << (NN - N);

pub(super) fn neighboring_bits(bits: u128) -> u128 {
    let up = bits & !START_Y;
    let down = bits & !END_Y;
    (bits << N) | (bits >> N) | (up >> 1) | (down << 1) | (up << (N - 1)) | (down >> (N - 1))
}

pub(super) fn flood(bits: u128, mut reached: u128) -> u128 {
    let mut frontier = reached;
    while frontier != 0 {
        frontier = neighboring_bits(frontier) & bits & !reached;
        reached |= frontier;
    }
    reached
}

pub(super) fn edges(color: u8) -> (u128, u128) {
    if color == BLACK {
        (START_Y, END_Y)
    } else {
        (START_X, END_X)
    }
}

pub(super) const BOARD_MASK: u128 = (1 << NN) - 1;

pub(super) fn cells(mut mask: u128) -> impl Iterator<Item = u8> {
    std::iter::from_fn(move || {
        if mask == 0 {
            return None;
        }
        let cell = mask.trailing_zeros() as u8;
        mask &= mask - 1;
        Some(cell)
    })
}

pub(super) type Position = [u128; 4];

pub(super) fn bitboards(board: &[u8; NN]) -> Position {
    let mut bits = [0; 4];
    for (cell, &stone) in board.iter().enumerate() {
        bits[stone as usize] |= 1 << cell;
    }
    bits
}

pub(super) fn has_connection(bits: &Position, color: u8) -> bool {
    let stones = bits[color as usize];
    let (start, end) = edges(color);
    flood(stones, stones & start) & end != 0
}

// Bucketed shortest paths. Own stones cost 0, empty cells 1 and neutrals 2.
// Every cost layer floods the zero-cost stones before scheduling the next layers.
fn distances(
    bits: &Position,
    color: u8,
    start: u128,
    goal: u128,
    mut visit: impl FnMut(u128, u16),
) -> u16 {
    let own = bits[color as usize];
    let empty = bits[EMPTY as usize];
    let neutral = bits[NEUTRAL as usize];
    let mut seen = 0;
    let mut current = start & own;
    let mut next = start & empty;
    let mut later = start & neutral;
    let mut distance = 0;
    while current | next | later != 0 {
        let frontier = current & !seen;
        let reached = frontier | flood(own & !seen, neighboring_bits(frontier) & own & !seen);
        if reached & goal != 0 {
            return distance;
        }
        seen |= reached;
        visit(reached, distance);
        let adjacent = neighboring_bits(reached) & !seen;
        current = next | (adjacent & empty);
        next = later | (adjacent & neutral);
        later = 0;
        distance += 1;
    }
    u16::MAX
}

pub(super) fn distance(bits: &Position, color: u8) -> u16 {
    let (start, end) = edges(color);
    distances(bits, color, start, end, |_, _| {})
}

pub(super) fn min_path_mask(bits: &Position, color: u8) -> u128 {
    let (start, end) = edges(color);
    let mut from_start = [u16::MAX; NN];
    distances(bits, color, start, 0, |reached, cost| {
        for cell in cells(reached) {
            from_start[cell as usize] = cost;
        }
    });
    let best = cells(end).map(|cell| from_start[cell as usize]).min().unwrap_or(u16::MAX);
    if best == u16::MAX {
        return 0;
    }

    let mut mask = 0;
    distances(bits, color, end, 0, |reached, cost| {
        for cell in cells(reached) {
            let bit = 1 << cell;
            let entry = if bits[NEUTRAL as usize] & bit != 0 {
                2
            } else {
                u16::from(bits[EMPTY as usize] & bit != 0)
            };
            if from_start[cell as usize].checked_add(cost) == Some(best + entry) {
                mask |= bit;
            }
        }
    });
    mask
}

pub(super) fn center(cell: usize) -> i32 {
    (cell as i32 / N as i32 - 5).abs() + (cell as i32 % N as i32 - 5).abs()
}

pub(super) fn play(mut bits: Position, color: u8, action: Action) -> Position {
    match action {
        Action::Place { own, neutral } => {
            bits[EMPTY as usize] ^= (1 << own) | (1 << neutral);
            bits[color as usize] |= 1 << own;
            bits[NEUTRAL as usize] |= 1 << neutral;
        }
        Action::Substitute { n1, n2, sac } => {
            let changed = (1 << n1) | (1 << n2) | (1 << sac);
            bits[color as usize] ^= changed;
            bits[NEUTRAL as usize] ^= changed;
        }
        _ => {}
    }
    bits
}

pub(super) fn candidate_cells(bits: &Position) -> u128 {
    let occupied = BOARD_MASK ^ bits[EMPTY as usize];
    if occupied == 0 {
        return 1 << (NN / 2);
    }
    let adjacent = neighboring_bits(occupied);
    (adjacent | neighboring_bits(adjacent & BOARD_MASK)) & bits[EMPTY as usize]
}

pub(super) const NEIGHBOR_MASKS: [u128; NN] = {
    let mut masks = [0; NN];
    let mut cell = 0;
    while cell < NN {
        let (neighbors, count) = NEIGHBORS[cell];
        let mut i = 0;
        while i < count {
            masks[cell] |= 1 << neighbors[i];
            i += 1;
        }
        cell += 1;
    }
    masks
};
