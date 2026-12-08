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

#[derive(Clone, Copy)]
struct Pattern {
    moves: [u8; 45],
    count: usize,
}

impl Pattern {
    const EMPTY: Self = Self { moves: [0; 45], count: 0 };

    const fn add(&mut self, offset: usize, len: usize) {
        let mv = (offset | (len << 4)) as u8;
        let mut i = 0;
        while i < self.count {
            if self.moves[i] == mv {
                return;
            }
            i += 1;
        }
        self.moves[i] = mv;
        self.count += 1;
    }
}

fn patterns() -> &'static [(Pattern, Pattern); BOARD_SIZE + 1] {
    use std::sync::OnceLock;
    static PATTERNS: OnceLock<[(Pattern, Pattern); BOARD_SIZE + 1]> = OnceLock::new();
    PATTERNS.get_or_init(|| std::array::from_fn(|length| {
        let mut all = Pattern::EMPTY;
        for len in MIN_LEN..=length {
            for offset in 0..=length - len {
                all.add(offset, len);
            }
        }
        if length <= 6 {
            return (all, all);
        }

        let mut selected = Pattern::EMPTY;
        for len in [2, 3] {
            selected.add(0, len);
            selected.add(length - len, len);
        }
        selected.add(0, length);
        selected.add(0, length - 1);
        selected.add(1, length - 1);

        // A central split leaves as many playable sub-runs as possible.
        let mut best = (f64::NEG_INFINITY, 0, MIN_LEN);
        for len in 2..=4 {
            let center = (length - len) / 2;
            for left in center - 1..=center + 1 {
                let right = length - left - len;
                let playable = i32::from(left >= 2) + i32::from(right >= 2);
                let wasted = i32::from(left == 1) + i32::from(right == 1);
                let score = f64::from(10 * playable - 3 * wasted) - left.abs_diff(right) as f64 * 0.2;
                if score > best.0 {
                    best = (score, left, len);
                }
            }
        }
        selected.add(best.1, best.2);
        for offset in [0, length / 4, length / 2, 3 * length / 4, length - 2] {
            for len in 2..=4.min(length - offset) {
                selected.add(offset, len);
            }
        }
        (all, selected)
    }))
}

fn generate_from_runs(runs: &[Run], orient: u8, narrowed: bool, mut emit: impl FnMut(EncMove)) {
    let step = if orient == 0 { BOARD_SIZE as u8 } else { 1 };
    let patterns = patterns();
    for run in runs {
        let (all, selected) = &patterns[run.len as usize];
        let pattern = if narrowed { selected } else { all };
        for &mv in &pattern.moves[..pattern.count] {
            emit(encode_move(run.start + (mv & 0x0f) * step, mv >> 4, orient));
        }
    }
}

fn generate_moves(occ: Occupancy, orient: u8, narrowed: bool) -> Vec<EncMove> {
    let mut storage = [Run::default(); MAX_RUNS];
    let mut moves = Vec::new();
    generate_from_runs(extract_runs_into(occ, orient, &mut storage), orient, narrowed, |mv| moves.push(mv));
    moves
}

pub fn generate_all_moves(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    generate_moves(occ, orient, false)
}

pub fn generate_candidate_moves(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    generate_moves(occ, orient, true)
}

pub fn generate_moves_dynamic_into(occ: Occupancy, orient: u8, moves: &mut [EncMove; MAX_MOVES]) -> &mut [EncMove] {
    let mut storage = [Run::default(); MAX_RUNS];
    let runs = extract_runs_into(occ, orient, &mut storage);
    let mut count = 0;
    generate_from_runs(runs, orient, estimate_moves_from_runs(runs) > 220, |mv| {
        moves[count] = mv;
        count += 1;
    });
    &mut moves[..count]
}

pub fn generate_moves_dynamic(occ: Occupancy, orient: u8) -> Vec<EncMove> {
    generate_moves_dynamic_into(occ, orient, &mut [0; MAX_MOVES]).to_vec()
}
