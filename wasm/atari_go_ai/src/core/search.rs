use super::board::{adjacent, take_point, Board, CELLS};
use super::eval::{evaluate, rank_moves, Candidate};
use super::rng::SplitMix64;
use super::rules::{connected, Groups, State, Turn};

#[derive(Default, Clone, Copy)]
pub struct SearchStats {
    pub nodes: u64,
    pub depth: u8,
    pub cutoffs: u64,
    pub elapsed_ms: u32,
}

const WIN: i32 = 30_000;

struct Search<'a, Clock> {
    board: &'a Board,
    now: &'a Clock,
    deadline: f64,
    stats: SearchStats,
}

impl<Clock: Fn() -> f64> Search<'_, Clock> {
    fn visit(&mut self, state: State) -> Option<Turn> {
        if (self.now)() >= self.deadline {
            return None;
        }
        self.stats.nodes += 1;
        Some(Turn::new(state))
    }

    // With no immediate capture, a three-ply win needs an atari on the
    // first move. Replies that leave a capture are losing, except when the
    // attacker has exhausted the reserve and cannot play the capture.
    fn mate_in_three(&mut self, state: State, turn: &Turn) -> Option<Option<u8>> {
        if turn.captures != 0 {
            return Some(Some(turn.captures.trailing_zeros() as u8));
        }
        if turn.next_player_exhausted {
            return Some(None);
        }
        let mut attacks = turn.attacks & turn.legal;
        if turn.own_atari != 0 {
            attacks &= turn.own_atari;
        }
        while attacks != 0 {
            let point = take_point(&mut attacks);
            let next = state.place(point);
            let reply = self.visit(next)?;
            if reply.legal != 0 && reply.safe_moves(next, self.board) == 0 {
                return Some(Some(point));
            }
        }
        Some(None)
    }

    fn wins_in_five(&mut self, state: State, reply: &Turn) -> Option<bool> {
        if reply.legal == 0 || reply.captures != 0 || reply.next_player_exhausted {
            return Some(false);
        }
        let safe = reply.safe_moves(state, self.board);
        // When an atari can be defended, only that group extension can
        // change the outcome. Without atari, check every safe reply.
        for candidate in rank_moves(state, safe, self.board, false) {
            let next = state.place(candidate.point);
            let attack = self.visit(next)?;
            if self.mate_in_three(next, &attack)?.is_none() {
                self.stats.cutoffs += 1;
                return Some(false);
            }
        }
        Some(true)
    }

    // A non-capturing atari has at most one reply that prevents a
    // capture. This reads consecutive ataris against all replies, with
    // open branches reported as unproven.
    fn forced_atari_win(&mut self, state: State, turn: &Turn, plies: u8) -> Option<Option<u8>> {
        if turn.captures != 0 {
            return Some(Some(turn.captures.trailing_zeros() as u8));
        }
        if plies < 3 || turn.next_player_exhausted {
            return Some(None);
        }
        let mut attacks = turn.attacks & turn.legal;
        if turn.own_atari != 0 {
            attacks &= turn.own_atari;
        }
        while attacks != 0 {
            let point = take_point(&mut attacks);
            let defended = state.place(point);
            let reply = self.visit(defended)?;
            if reply.legal == 0 || reply.captures != 0 || reply.next_player_exhausted {
                continue;
            }
            let safe = reply.safe_moves(defended, self.board);
            if safe == 0 {
                return Some(Some(point));
            }
            debug_assert_eq!(safe.count_ones(), 1);
            let counter = defended.place(safe.trailing_zeros() as u8);
            let turn = self.visit(counter)?;
            if self.forced_atari_win(counter, &turn, plies - 2)?.is_some() {
                return Some(Some(point));
            }
        }
        Some(None)
    }

    fn score(
        &mut self,
        state: State,
        tree: &mut QuietTree,
        depth: u8,
        mut alpha: i32,
        beta: i32,
    ) -> Option<i32> {
        let turn = self.visit(state)?;
        let ply = (state.black | state.white).count_ones() as i32 - tree.root_stones;
        if turn.legal == 0 {
            return Some(0);
        }
        if turn.captures != 0 {
            return Some(WIN - ply - 1);
        }
        if turn.next_player_exhausted {
            return Some(0);
        }

        let index = tree.index(state);
        let cached = tree.entries[index];
        let cached =
            cached.filter(|entry| entry.black == state.black && entry.white == state.white);
        if let Some(entry) = cached.filter(|entry| entry.depth == depth) {
            match entry.bound {
                Bound::Exact => return Some(entry.score),
                Bound::Lower if entry.score >= beta => return Some(entry.score),
                Bound::Upper if entry.score <= alpha => return Some(entry.score),
                _ => (),
            }
        }

        let original_alpha = alpha;
        let mut best_point = None;
        let score = if depth == 0 && turn.own_atari == 0 {
            evaluate(state, self.board)
        } else {
            let safe = turn.safe_moves(state, self.board);
            if safe == 0 {
                return Some(-WIN + ply + 2);
            }
            // After a non-capturing atari, every safe reply must extend at the
            // sole shared liberty. Follow that forced reply across the cutoff.
            let mut candidates = rank_moves(state, safe, self.board, false);
            candidates.truncate(tree.width.saturating_sub((ply as usize - 1) * 2).max(7));
            if let Some(previous) = cached.and_then(|entry| entry.point) {
                if let Some(i) = candidates
                    .iter()
                    .position(|candidate| candidate.point == previous)
                {
                    candidates.swap(0, i);
                }
            }

            let mut best = -WIN;
            for (index, candidate) in candidates.into_iter().enumerate() {
                let next = state.place(candidate.point);
                let next_depth = depth.saturating_sub(1);
                let score = if index > 0 && next_depth > 0 && beta > alpha + 1 {
                    let probe = -self.score(next, tree, next_depth, -alpha - 1, -alpha)?;
                    if probe > alpha && probe < beta {
                        -self.score(next, tree, next_depth, -beta, -alpha)?
                    } else {
                        probe
                    }
                } else {
                    -self.score(next, tree, next_depth, -beta, -alpha)?
                };
                if score > best {
                    best = score;
                    best_point = Some(candidate.point);
                }
                alpha = alpha.max(best);
                if alpha >= beta {
                    self.stats.cutoffs += 1;
                    break;
                }
            }
            best
        };
        let bound = if score <= original_alpha {
            Bound::Upper
        } else if score >= beta {
            Bound::Lower
        } else {
            Bound::Exact
        };
        tree.entries[index] = Some(Entry {
            black: state.black,
            white: state.white,
            depth,
            score,
            bound,
            point: best_point,
        });
        Some(score)
    }
}

// The table belongs to a single root. Stone count determines the ply and
// side to move, and all entries share the root's rules and search width.
#[derive(Clone, Copy)]
enum Bound {
    Exact,
    Lower,
    Upper,
}

#[derive(Clone, Copy)]
struct Entry {
    black: u128,
    white: u128,
    depth: u8,
    score: i32,
    bound: Bound,
    point: Option<u8>,
}

struct QuietTree {
    entries: Vec<Option<Entry>>,
    root_stones: i32,
    width: usize,
}

impl QuietTree {
    fn index(&self, state: State) -> usize {
        let black = (state.black as u64) ^ ((state.black >> 64) as u64).rotate_left(29);
        let white = (state.white as u64) ^ ((state.white >> 64) as u64).rotate_left(23);
        let mixed =
            black.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ white.wrapping_mul(0xBF58_476D_1CE4_E5B9);
        (mixed >> (64 - self.entries.len().trailing_zeros())) as usize
    }
}

fn sample_index(count: u64, rng: &mut SplitMix64) -> u64 {
    let mut sample = rng.next_u64();
    while sample < count.wrapping_neg() % count {
        sample = rng.next_u64();
    }
    sample % count
}

fn pick_move(mut moves: u128, rng: &mut SplitMix64) -> u8 {
    for _ in 0..sample_index(u64::from(moves.count_ones()), rng) {
        take_point(&mut moves);
    }
    moves.trailing_zeros() as u8
}

fn explore_move(state: State, turn: &Turn, mut safe: u128, rng: &mut SplitMix64) -> u8 {
    let own = state.stones(state.to_play);
    let empty = state.empty();
    let fragile = Groups::new(own, empty)
        .filter(|group| group.liberties.count_ones() == 2)
        .fold(0, |points, group| points | group.liberties);
    let mut weights = [0; CELLS];
    let mut total = 0;
    while safe != 0 {
        let point = take_point(&mut safe) as usize;
        let bit = 1u128 << point;
        let group = connected(own | bit, bit);
        let room = (adjacent(group) & (empty ^ bit)).count_ones() >= 3;
        let weight = 3
            + 2 * u8::from(room)
            + 4 * u8::from(room && fragile & bit != 0)
            + u8::from(room && turn.attacks & bit != 0);
        weights[point] = weight;
        total += u64::from(weight);
    }
    let mut ticket = sample_index(total, rng);
    for (point, weight) in weights.into_iter().enumerate() {
        if ticket < u64::from(weight) {
            return point as u8;
        }
        ticket -= u64::from(weight);
    }
    unreachable!("sampled ticket belongs to a safe move")
}

pub fn search_best_move(
    state: State,
    time_ms: u32,
    level: u8,
    board: &Board,
    now: &impl Fn() -> f64,
    rng: &mut SplitMix64,
) -> (Option<u8>, SearchStats) {
    let start = now();
    let mut search = Search {
        board,
        now,
        deadline: start + f64::from(time_ms),
        stats: SearchStats::default(),
    };
    let point = select_move(state, level, rng, &mut search);
    search.stats.elapsed_ms = (now() - start).max(0.0) as u32;
    (point, search.stats)
}

fn select_move(
    state: State,
    level: u8,
    rng: &mut SplitMix64,
    search: &mut Search<'_, impl Fn() -> f64>,
) -> Option<u8> {
    let turn = Turn::new(state);
    if turn.legal == 0 {
        return None;
    }
    search.stats.nodes = 1;
    search.stats.depth = 1;
    if turn.captures != 0 {
        let point = if level == 1 {
            pick_move(turn.captures, rng)
        } else {
            turn.captures.trailing_zeros() as u8
        };
        return Some(point);
    }
    let safe = turn.safe_moves(state, search.board);
    if level == 1 {
        if safe == 0 || state.black | state.white == 0 {
            return Some(pick_move(turn.legal, rng));
        }
        if turn.own_atari != 0 {
            return Some(pick_move(safe, rng));
        }
        return Some(explore_move(state, &turn, safe, rng));
    }

    let allowed = if safe != 0 && (turn.own_atari != 0 || level >= 3) {
        safe
    } else {
        turn.legal
    };
    let ranked = rank_moves(state, allowed, search.board, level == 2);
    let mut fallback = ranked[0].point;
    if level == 2 {
        let choices = ranked
            .iter()
            .take_while(|candidate| candidate.score == ranked[0].score);
        let tied = choices.fold(0, |mask, candidate| mask | (1u128 << candidate.point));
        return Some(pick_move(tied, rng));
    }

    search.stats.depth = 2;
    if allowed.count_ones() == 1 || turn.next_player_exhausted || safe == 0 {
        return Some(fallback);
    }
    match search.mate_in_three(state, &turn) {
        Some(Some(winning)) => {
            search.stats.depth = 3;
            return Some(winning);
        }
        Some(None) => search.stats.depth = 3,
        None => return Some(fallback),
    }
    if level == 3 {
        return choose_quiet_move(state, level, ranked, search);
    }

    // A completed refutation removes a candidate. Keep a safe fallback
    // even when a short deadline interrupts the reading.
    let mut surviving = Vec::with_capacity(ranked.len());
    for candidate in &ranked {
        let next = state.place(candidate.point);
        let Some(reply) = search.visit(next) else {
            return Some(fallback);
        };
        let Some(refutation) = search.mate_in_three(next, &reply) else {
            return Some(fallback);
        };
        if refutation.is_none() {
            if surviving.is_empty() {
                fallback = candidate.point;
            }
            surviving.push(*candidate);
        }
    }
    if surviving.is_empty() {
        return Some(fallback);
    }
    search.stats.depth = 4;
    if level == 5 {
        for candidate in &surviving {
            let next = state.place(candidate.point);
            let Some(reply) = search.visit(next) else {
                return Some(fallback);
            };
            match search.wins_in_five(next, &reply) {
                Some(true) => {
                    search.stats.depth = 5;
                    return Some(candidate.point);
                }
                Some(false) => (),
                None => return Some(fallback),
            }
        }
        search.stats.depth = 5;
        match search.forced_atari_win(state, &turn, 7) {
            Some(Some(point)) => {
                search.stats.depth = 7;
                return Some(point);
            }
            None => return Some(fallback),
            Some(None) => (),
        }
        let mut defended = Vec::with_capacity(surviving.len());
        for candidate in &surviving {
            let next = state.place(candidate.point);
            let Some(reply) = search.visit(next) else {
                return Some(fallback);
            };
            match search.forced_atari_win(next, &reply, 5) {
                Some(None) => {
                    if defended.is_empty() {
                        fallback = candidate.point;
                    }
                    defended.push(*candidate);
                }
                Some(Some(_)) => (),
                None => return Some(fallback),
            }
        }
        if !defended.is_empty() {
            surviving = defended;
        }
    }
    choose_quiet_move(state, level, surviving, search)
}

fn choose_quiet_move(
    state: State,
    level: u8,
    mut candidates: Vec<Candidate>,
    search: &mut Search<'_, impl Fn() -> f64>,
) -> Option<u8> {
    let (root_width, width, max_depth) = match level {
        3 => (36, 16, 5),
        4 => (42, 16, 7),
        _ => (54, 18, 9),
    };
    candidates.truncate(root_width);
    let mut tree = QuietTree {
        entries: vec![None; 1 << 16],
        root_stones: (state.black | state.white).count_ones() as i32,
        width,
    };
    let mut best_point = candidates[0].point;
    for depth in 2..=max_depth {
        let mut best = -WIN;
        let mut best_index = 0;
        for (i, candidate) in candidates.iter().enumerate() {
            let Some(reply) = search.score(
                state.place(candidate.point),
                &mut tree,
                depth - 1,
                -WIN,
                -best,
            ) else {
                return Some(best_point);
            };
            let score = -reply;
            if score > best {
                best = score;
                best_index = i;
            }
        }
        best_point = candidates[best_index].point;
        search.stats.depth = search.stats.depth.max(depth);
        if best >= WIN - i32::from(depth) {
            break;
        }
        candidates[..=best_index].rotate_right(1);
    }
    Some(best_point)
}
