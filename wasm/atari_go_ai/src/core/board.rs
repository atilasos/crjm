pub const SIZE: usize = 9;
pub const CELLS: usize = SIZE * SIZE;
pub const FULL_MASK: u128 = (1u128 << CELLS) - 1;
const LEFT: u128 = FULL_MASK / ((1 << SIZE) - 1);
const RIGHT: u128 = LEFT << (SIZE - 1);

#[inline]
fn horizontal(bits: u128) -> u128 {
    ((bits & !LEFT) >> 1) | ((bits & !RIGHT) << 1)
}

#[inline]
pub fn adjacent(bits: u128) -> u128 {
    horizontal(bits) | (bits >> SIZE) | ((bits << SIZE) & FULL_MASK)
}

pub fn two_empty_neighbours(empty: u128) -> u128 {
    let left = (empty & !LEFT) >> 1;
    let right = (empty & !RIGHT) << 1;
    let above = empty >> SIZE;
    let below = empty << SIZE;
    (left & right) | (above & below) | ((left | right) & (above | below))
}

pub fn take_point(bits: &mut u128) -> u8 {
    let point = bits.trailing_zeros() as u8;
    *bits &= *bits - 1;
    point
}

pub struct Board {
    pub neigh: [u128; CELLS],
    pub diagonals: [u128; CELLS],
    pub position_value: [i32; CELLS],
}

impl Board {
    pub fn new() -> Self {
        Self {
            neigh: std::array::from_fn(|i| adjacent(1 << i)),
            diagonals: std::array::from_fn(|i| {
                let side = horizontal(1 << i);
                ((side << SIZE) | (side >> SIZE)) & FULL_MASK
            }),
            position_value: std::array::from_fn(|i| {
                let row = i / SIZE;
                let col = i % SIZE;
                let edge = row.min(SIZE - 1 - row).min(col.min(SIZE - 1 - col));
                // Third and fourth lines offer room to escape and access to the sides.
                [0, 7, 13, 14, 14][edge] + (4 - row.abs_diff(4) + 4 - col.abs_diff(4)) as i32
            }),
        }
    }
}
