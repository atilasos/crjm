use super::board::Board;
use super::groups::{update_top_two, visit_group_sizes};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Winner {
    Black,
    White,
    Draw,
}

#[derive(Clone, Copy, Debug)]
pub struct Score {
    pub top1: u8,
    pub top2: u8,
    pub product: u32,
    pub count: u8,
}

pub fn score_for(mask: u64, board: &Board) -> Score {
    let mut top = (0, 0);
    visit_group_sizes(mask, board, |size| update_top_two(&mut top, size));
    let (top1, top2) = top;
    let product = u32::from(top1) * u32::from(top2);
    let count = mask.count_ones() as u8;
    Score {
        top1,
        top2,
        product,
        count,
    }
}

pub fn winner(black_mask: u64, white_mask: u64, board: &Board) -> Winner {
    let sb = score_for(black_mask, board);
    let sw = score_for(white_mask, board);

    match sb.product.cmp(&sw.product).then_with(|| sw.count.cmp(&sb.count)) {
        std::cmp::Ordering::Greater => Winner::Black,
        std::cmp::Ordering::Less => Winner::White,
        std::cmp::Ordering::Equal => Winner::Draw,
    }
}
