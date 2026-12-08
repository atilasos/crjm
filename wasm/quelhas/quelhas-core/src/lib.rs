pub const BOARD_SIZE: usize = 10;
pub const CELL_COUNT: usize = BOARD_SIZE * BOARD_SIZE;
pub const MIN_LEN: usize = 2;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Occupancy {
    pub low: u64,
    pub high: u64,
}

impl Occupancy {
    #[inline]
    pub fn is_set(&self, idx: usize) -> bool {
        debug_assert!(idx < 128);
        if idx < 64 {
            (self.low & (1u64 << idx)) != 0
        } else {
            (self.high & (1u64 << (idx - 64))) != 0
        }
    }

    #[inline]
    pub fn set(&mut self, idx: usize) {
        debug_assert!(idx < 128);
        if idx < 64 {
            self.low |= 1u64 << idx;
        } else {
            self.high |= 1u64 << (idx - 64);
        }
    }

    #[inline]
    pub fn from_u32_parts(low_lo: u32, low_hi: u32, high_lo: u32, high_hi: u32) -> Self {
        let low = (low_hi as u64) << 32 | (low_lo as u64);
        let high = (high_hi as u64) << 32 | (high_lo as u64);
        Self { low, high }
    }
}

// Move encoding: start(0..127) | (len<<7) | (orient<<11)
// orient: 0 = vertical, 1 = horizontal
pub type EncMove = u16;

#[inline]
pub fn encode_move(start: u8, len: u8, orient: u8) -> EncMove {
    (start as u16) | ((len as u16) << 7) | ((orient as u16) << 11)
}

#[inline]
pub fn decode_move(m: EncMove) -> (u8, u8, u8) {
    let start = (m & 0x7f) as u8;
    let len = ((m >> 7) & 0x0f) as u8;
    let orient = ((m >> 11) & 0x01) as u8;
    (start, len, orient)
}

#[inline]
pub fn apply_move(mut occ: Occupancy, m: EncMove) -> Occupancy {
    let (start, len, orient) = decode_move(m);
    let delta = if orient == 0 { BOARD_SIZE } else { 1 };
    let mut idx = start as usize;
    for _ in 0..(len as usize) {
        occ.set(idx);
        idx += delta;
    }
    occ
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Run {
    pub start: u8,
    pub len: u8,
    pub orient: u8,
}

pub const MAX_RUNS: usize = CELL_COUNT / MIN_LEN;
pub const MAX_MOVES: usize = BOARD_SIZE * BOARD_SIZE * (BOARD_SIZE - 1) / 2;

pub fn extract_runs_into(occ: Occupancy, orient: u8, runs: &mut [Run; MAX_RUNS]) -> &[Run] {
    let board = (u128::from(occ.high) << 64) | u128::from(occ.low);
    let mut count = 0;
    for line in 0..BOARD_SIZE {
        let line_mask = (1u16 << BOARD_SIZE) - 1;
        let occupied = if orient == 0 {
            let column = board >> line;
            let mut cells = 0;
            for row in 0..BOARD_SIZE {
                cells |= (((column >> (row * BOARD_SIZE)) & 1) as u16) << row;
            }
            cells
        } else {
            ((board >> (line * BOARD_SIZE)) as u16) & line_mask
        };
        let mut empty = !occupied & line_mask;
        while empty != 0 {
            let start = empty.trailing_zeros() as usize;
            let len = (empty >> start).trailing_ones() as usize;
            empty &= !(((1u16 << len) - 1) << start);
            if len >= MIN_LEN {
                runs[count] = Run {
                    start: if orient == 0 { start * BOARD_SIZE + line } else { line * BOARD_SIZE + start } as u8,
                    len: len as u8,
                    orient,
                };
                count += 1;
            }
        }
    }
    &runs[..count]
}

pub fn extract_runs(occ: Occupancy, orient: u8) -> Vec<Run> {
    extract_runs_into(occ, orient, &mut [Run::default(); MAX_RUNS]).to_vec()
}

const ROW_ENDS: u128 = {
    let mut row = 1;
    let mut mask = 0;
    while row <= BOARD_SIZE {
        mask |= 1 << (row * BOARD_SIZE - 1);
        row += 1;
    }
    mask
};

pub fn playable_mask(occ: Occupancy, orient: u8) -> u128 {
    let full = (1u128 << CELL_COUNT) - 1;
    let empty = full & !((u128::from(occ.high) << 64) | u128::from(occ.low));
    if orient == 0 {
        let pairs = empty & (empty >> BOARD_SIZE);
        pairs | (pairs << BOARD_SIZE)
    } else {
        let pairs = empty & (empty >> 1) & !ROW_ENDS;
        pairs | (pairs << 1)
    }
}

pub fn estimate_moves_from_runs(runs: &[Run]) -> u32 {
    let mut total: u32 = 0;
    for run in runs {
        let l = run.len as u32;
        total += l * (l - 1) / 2;
    }
    total
}

fn generate_all_from_runs(runs: &[Run], orient: u8, mut emit: impl FnMut(EncMove)) {
    let delta = if orient == 0 { BOARD_SIZE } else { 1 };
    for run in runs {
        let base = run.start as usize;
        let l = run.len as usize;
        for len in MIN_LEN..=l {
            for off in 0..=(l - len) {
                let start = (base + off * delta) as u8;
                emit(encode_move(start, len as u8, orient));
            }
        }
    }
}

fn generate_candidates_from_runs(runs: &[Run], orient: u8, mut emit: impl FnMut(EncMove)) {
    let delta = if orient == 0 { BOARD_SIZE } else { 1 };
    let mut seen = [0u64; 64];

    let mut add = |start: usize, len: usize| {
        if len < MIN_LEN {
            return;
        }
        let m = encode_move(start as u8, len as u8, orient);
        let word = &mut seen[(m >> 6) as usize];
        let bit = 1u64 << (m & 63);
        if *word & bit == 0 {
            *word |= bit;
            emit(m);
        }
    };

    let split_score = |l: usize, offset: usize, len: usize| -> f64 {
        let left = offset;
        let right = l - (offset + len);
        let left_good = if left >= 2 { 1.0 } else { 0.0 };
        let right_good = if right >= 2 { 1.0 } else { 0.0 };
        let wasted = (if left == 1 { 1.0 } else { 0.0 }) + (if right == 1 { 1.0 } else { 0.0 });
        10.0 * (left_good + right_good) - 3.0 * wasted - ((left as f64 - right as f64).abs()) * 0.2
    };

    for run in runs {
        let base = run.start as usize;
        let l = run.len as usize;

        if l <= 6 {
            for len in MIN_LEN..=l {
                for off in 0..=(l - len) {
                    add(base + off * delta, len);
                }
            }
            continue;
        }

        for len in [2usize, 3usize] {
            if len > l {
                continue;
            }
            add(base, len);
            add(base + (l - len) * delta, len);
        }

        add(base, l);
        if l >= 3 {
            add(base, l - 1);
            add(base + 1 * delta, l - 1);
        }

        let mut best: Option<(f64, usize, usize)> = None;
        for len in [2usize, 3usize, 4usize] {
            if len > l {
                continue;
            }
            let center = (l - len) / 2;
            for off in [center.saturating_sub(1), center, (center + 1).min(l - len)] {
                if off > l - len {
                    continue;
                }
                let sc = split_score(l, off, len);
                if best.is_none() || sc > best.unwrap().0 {
                    best = Some((sc, off, len));
                }
            }
        }
        if let Some((_, off, len)) = best {
            add(base + off * delta, len);
        }

        let samples = [
            0usize,
            l / 4,
            l / 2,
            (3 * l) / 4,
            l.saturating_sub(2),
        ];
        for off in samples {
            for len in [2usize, 3usize, 4usize] {
                if len > l {
                    continue;
                }
                if off > l - len {
                    continue;
                }
                add(base + off * delta, len);
            }
        }
    }

}

pub fn generate_all_moves(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    let mut storage = [Run::default(); MAX_RUNS];
    let mut moves = Vec::new();
    generate_all_from_runs(extract_runs_into(occ, orient, &mut storage), orient, |mv| moves.push(mv));
    moves
}

pub fn generate_candidate_moves(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    let mut storage = [Run::default(); MAX_RUNS];
    let mut moves = Vec::new();
    generate_candidates_from_runs(extract_runs_into(occ, orient, &mut storage), orient, |mv| moves.push(mv));
    moves
}

pub fn generate_moves_dynamic_into(occ: Occupancy, orient: u8, moves: &mut [EncMove; MAX_MOVES]) -> &mut [EncMove] {
    let mut storage = [Run::default(); MAX_RUNS];
    let runs = extract_runs_into(occ, orient, &mut storage);
    let mut count = 0;
    let mut emit = |mv| {
        moves[count] = mv;
        count += 1;
    };
    if estimate_moves_from_runs(runs) <= 220 {
        generate_all_from_runs(runs, orient, &mut emit);
    } else {
        generate_candidates_from_runs(runs, orient, &mut emit);
    }
    &mut moves[..count]
}

pub fn generate_moves_dynamic(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    generate_moves_dynamic_into(occ, orient, &mut [0; MAX_MOVES]).to_vec()
}
