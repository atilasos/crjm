use quelhas_core::{apply_move, extract_runs_into, playable_mask, Occupancy, Run, BOARD_SIZE, MAX_RUNS};

/// Turn capacities of today's runs without interference. Shared runs can be
/// split or removed. protected_min alone is an unavoidable lower bound on work.
#[derive(Clone, Copy, Debug, Default)]
pub struct Metrics {
    pub min: i32,
    pub max: i32,
    pub min_excl: i32,
    pub max_excl: i32,
    pub protected_min: i32,
}

const VERTICAL_RUNS: [u128; BOARD_SIZE + 1] = {
    let mut masks = [0; BOARD_SIZE + 1];
    let mut length = 1;
    while length <= BOARD_SIZE {
        masks[length] = masks[length - 1] | (1 << ((length - 1) * BOARD_SIZE));
        length += 1;
    }
    masks
};

fn count_turns(runs: &[Run], opponent_mask: u128) -> Metrics {
    let mut counts = Metrics::default();
    for run in runs {
        counts.min += 1;
        let max = i32::from(run.len) / 2;
        counts.max += max;
        let (cells, step) = if run.orient == 0 {
            (VERTICAL_RUNS[run.len as usize], BOARD_SIZE)
        } else {
            ((1u128 << run.len) - 1, 1)
        };
        let overlap = (cells << run.start) & opponent_mask;
        if overlap == 0 {
            counts.min_excl += 1;
            counts.max_excl += max;
            counts.protected_min += 1;
        } else {
            let protected = (cells << run.start) & !overlap;
            if protected & (protected >> step) != 0 {
                counts.protected_min += 1;
            }
        }
    }
    counts
}

pub fn analyze_turn_counts(occ: Occupancy) -> [Metrics; 2] {
    let mut storage = [Run::default(); MAX_RUNS];
    let vertical = count_turns(extract_runs_into(occ, 0, &mut storage), playable_mask(occ, 1));
    let horizontal = count_turns(extract_runs_into(occ, 1, &mut storage), playable_mask(occ, 0));
    [vertical, horizontal]
}

pub fn tempo_outcome(my: Metrics, opp: Metrics) -> Option<bool> {
    if my.max == 0 {
        return Some(true);
    }
    if opp.max == 0 {
        return Some(false);
    }
    // Independent runs: both players can empty one whole run per turn.
    // The first player wins ties because the opponent must take their turn.
    if my.min == my.min_excl && opp.min == opp.min_excl {
        return Some(my.min <= opp.min);
    }
    if my.max <= opp.protected_min {
        return Some(true);
    }
    if opp.max < my.protected_min {
        return Some(false);
    }
    None
}

pub fn evaluate_misere(occ: Occupancy, side_to_move: u8) -> i32 {
    let counts = analyze_turn_counts(occ);
    evaluate_counts(counts[side_to_move as usize], counts[(1 - side_to_move) as usize])
}

fn evaluate_counts(my: Metrics, opp: Metrics) -> i32 {
    if let Some(win) = tempo_outcome(my, opp) {
        return if win { 90_000 } else { -90_000 };
    }
    // Positive is favourable for the player to move: exhaust one's own work
    // sooner, leave work to the opponent. No proof from total-move parity.
    (opp.min - my.min) * 200
        + (opp.max - my.max) * 40
        + (opp.protected_min - my.protected_min) * 160
        + ((my.max - my.min) - (opp.max - opp.min)) * 20
}

pub fn evaluate_search_leaf(occ: Occupancy, side_to_move: u8) -> i32 {
    evaluate_misere(occ, side_to_move)
}

pub fn cheap_move_score(occ: Occupancy, mv: u16, side_to_move: u8) -> i32 {
    let child = apply_move(occ, mv);
    let opp = 1 - side_to_move;
    let counts = analyze_turn_counts(child);
    let theirs = counts[opp as usize];
    if theirs.max == 0 {
        return -1_000_000;
    }
    -evaluate_counts(theirs, counts[side_to_move as usize])
}
