use super::board::Board;
use super::groups::visit_group_sizes;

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
    let (mut top1, mut top2) = (0, 0);
    visit_group_sizes(mask, board, |size| {
        if size > top1 {
            top2 = top1;
            top1 = size;
        } else if size > top2 {
            top2 = size;
        }
    });
    let product = if top2 == 0 { 0 } else { top1 as u32 * top2 as u32 };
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

    if sb.product > sw.product {
        Winner::Black
    } else if sw.product > sb.product {
        Winner::White
    } else if sb.count < sw.count {
        Winner::Black
    } else if sw.count < sb.count {
        Winner::White
    } else {
        Winner::Draw
    }
}

