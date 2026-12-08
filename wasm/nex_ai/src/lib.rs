mod position;

use position::{
    bitboards, candidate_cells, cells, center, distance, edges, flood, has_connection,
    min_path_mask, neighboring_bits, play, Position, NEIGHBOR_MASKS,
};
use wasm_bindgen::prelude::*;

#[cfg(target_arch = "wasm32")]
use js_sys::{Date, Function};
use js_sys::{Object, Reflect, Uint8Array};
use std::cell::{Cell, RefCell};
#[cfg(not(target_arch = "wasm32"))]
use std::sync::OnceLock;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::JsCast;

const N: usize = 11;
const NN: usize = N * N;

// 0 empty, 1 black, 2 white, 3 neutral
const EMPTY: u8 = 0;
const BLACK: u8 = 1;
const WHITE: u8 = 2;
const NEUTRAL: u8 = 3;

const FLAG_SWAP_AVAILABLE: u8 = 1;

#[wasm_bindgen(start)]
pub fn start() {
    #[cfg(feature = "console_error_panic_hook")]
    console_error_panic_hook::set_once();
}

#[cfg(target_arch = "wasm32")]
thread_local! {
    static PERFORMANCE_CLOCK: Option<(JsValue, Function)> = (|| {
        let performance = Reflect::get(&js_sys::global(), &JsValue::from_str("performance")).ok()?;
        let now = Reflect::get(&performance, &JsValue::from_str("now"))
            .ok()?
            .dyn_into::<Function>()
            .ok()?;
        Some((performance, now))
    })();
}

/// Relógio monotónico em milissegundos. Em runtimes WASM sem
/// `performance.now()`, Date é o fallback inevitavelmente não monotónico.
#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    PERFORMANCE_CLOCK.with(|clock| {
        clock
            .as_ref()
            .and_then(|(performance, now)| now.call0(performance).ok()?.as_f64())
            .unwrap_or_else(Date::now)
    })
}

#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

#[derive(Clone, Copy)]
struct Rng32 {
    x: u32,
}

impl Rng32 {
    fn new(seed: u32) -> Self {
        Self { x: seed ^ 0x9E37_79B9 }
    }
    fn next_u32(&mut self) -> u32 {
        // xorshift32
        let mut x = self.x;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.x = x;
        x
    }
    fn gen_range(&mut self, upper: usize) -> usize {
        if upper <= 1 {
            return 0;
        }
        (self.next_u32() as usize) % upper
    }
}

fn other(color: u8) -> u8 {
    BLACK + WHITE - color
}

fn evaluate(bits: &Position, color: u8, distance_cap: u16) -> i32 {
    let mine = distance(bits, color).min(distance_cap) as i32;
    if mine == 0 {
        return WIN_SCORE;
    }
    let theirs = distance(bits, other(color)).min(distance_cap) as i32;
    if theirs == 0 {
        return -WIN_SCORE;
    }
    let bonus = [0, 2500, 1000, 300].get(mine as usize).copied().unwrap_or(0);
    let penalty = [0, 3000, 1200, 400].get(theirs as usize).copied().unwrap_or(0);
    let central: i32 = cells(bits[color as usize]).map(|cell| 2 - 3 * center(cell as usize)).sum();
    (theirs - mine) * 150 + central + bonus - penalty
}

fn negamax_legacy(
    bits: &Position,
    color: u8,
    depth: u8,
    mut alpha: i32,
    beta: i32,
    level: u8,
    deadline: f64,
) -> i32 {
    if deadline_reached(deadline) {
        return alpha;
    }
    if depth == 0 {
        return evaluate(bits, color, u16::MAX);
    }
    let opp = other(color);
    let adjustment = i32::from(depth) * 100;
    if has_connection(bits, color) {
        return WIN_SCORE + adjustment;
    }
    if has_connection(bits, opp) {
        return -WIN_SCORE - adjustment;
    }

    let moves = gen_moves(bits, color, level);
    if moves.len == 0 {
        return evaluate(bits, color, u16::MAX);
    }
    let mut best = -INF;
    for &mv in moves.as_slice() {
        let next = play(*bits, color, mv);
        let score = -negamax_legacy(&next, opp, depth - 1, -beta, -alpha, level, deadline);
        best = best.max(score);
        alpha = alpha.max(score);
        if alpha >= beta || deadline_reached(deadline) {
            break;
        }
    }
    best
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Swap,
    RefuseSwap,
    Place { own: u8, neutral: u8 },
    Substitute { n1: u8, n2: u8, sac: u8 },
}

struct StackList<T, const C: usize> {
    items: [T; C],
    len: usize,
}

impl<T: Copy, const C: usize> StackList<T, C> {
    fn new(fill: T) -> Self {
        Self { items: [fill; C], len: 0 }
    }

    fn push(&mut self, value: T) {
        self.items[self.len] = value;
        self.len += 1;
    }

    fn as_slice(&self) -> &[T] {
        &self.items[..self.len]
    }

    fn as_mut_slice(&mut self) -> &mut [T] {
        &mut self.items[..self.len]
    }
}

// Candidate scores are emitted in cell order. Sorting by index second
// preserves stable tie-breaking without stable sort's scratch allocation.
fn pick_top_k(
    scored: &mut StackList<(i32, u8), NN>,
    k: usize,
) -> impl Iterator<Item = u8> + Clone + '_ {
    let count = k.min(scored.len);
    scored.as_mut_slice().sort_unstable_by_key(|&(score, cell)| (std::cmp::Reverse(score), cell));
    scored.as_slice()[..count].iter().map(|&(_, cell)| cell)
}

const LEGACY_MOVES: usize = 40 * 18 + 14 * 13 / 2 * 10;
const ROOT_MOVES: usize = 26 * 7 + 8 * 7 / 2 * 5;
const INNER_MOVES: usize = 12 * 3 + 4 * 3 / 2 * 3;

fn gen_moves(bits: &Position, color: u8, level: u8) -> StackList<Action, LEGACY_MOVES> {
    let empty = bits[EMPTY as usize];
    let neutral = bits[NEUTRAL as usize];
    let mine = bits[color as usize];
    let mut moves = StackList::new(Action::Swap);

    if empty.count_ones() >= 2 {
        let (own_limit, neutral_limit) = match level {
            1 => (18, 10),
            2 => (28, 14),
            _ => (40, 18),
        };
        let candidates = if level <= 2 { candidate_cells(bits) } else { empty };
        let mut own = StackList::new((0, 0));
        let mut pool = StackList::new((0, 0));
        for cell in cells(candidates) {
            own.push((-center(cell as usize), cell));
        }
        for cell in cells(empty) {
            let coordinate = if color == WHITE { cell as usize % N } else { cell as usize / N };
            pool.push((-(coordinate as i32 - 5).abs(), cell));
        }
        let mut ranked = StackList::new((0, 0));
        for (index, cell) in pick_top_k(&mut pool, 60).enumerate() {
            ranked.push((-center(cell as usize), index as u8));
        }
        let ranked = pick_top_k(&mut ranked, 60).map(|index| pool.items[index as usize].1);
        add_placements(&mut moves, pick_top_k(&mut own, own_limit), ranked, neutral_limit);
    }

    if neutral.count_ones() >= 2 && mine != 0 {
        let (n_limit, s_limit) = if level <= 2 { (10, 6) } else { (14, 10) };
        let before = distance(bits, color) as i32;
        let mut conversions = StackList::new((0, 0));
        for cell in cells(neutral) {
            let mut next = *bits;
            next[color as usize] |= 1 << cell;
            next[NEUTRAL as usize] ^= 1 << cell;
            conversions.push((before - distance(&next, color) as i32, cell));
        }
        let mut sacrifices = StackList::new((0, 0));
        for cell in cells(mine) {
            sacrifices.push((center(cell as usize), cell));
        }
        add_substitutions(
            &mut moves,
            pick_top_k(&mut conversions, n_limit),
            pick_top_k(&mut sacrifices, s_limit),
        );
    }
    moves
}

fn add_placements<const C: usize>(
    moves: &mut StackList<Action, C>,
    own: impl Iterator<Item = u8>,
    neutrals: impl Iterator<Item = u8> + Clone,
    limit: usize,
) {
    for own in own {
        for neutral in neutrals.clone().filter(|&cell| cell != own).take(limit) {
            moves.push(Action::Place { own, neutral });
        }
    }
}

fn add_substitutions<const C: usize>(
    moves: &mut StackList<Action, C>,
    conversions: impl Iterator<Item = u8> + Clone,
    sacrifices: impl Iterator<Item = u8> + Clone,
) {
    for (i, n1) in conversions.clone().enumerate() {
        for n2 in conversions.clone().skip(i + 1) {
            for sac in sacrifices.clone() {
                moves.push(Action::Substitute { n1, n2, sac });
            }
        }
    }
}

struct Zobrist {
    /// Chave por célula × estado não-vazio (BLACK/WHITE/NEUTRAL → índice estado-1).
    pieces: [[u64; 3]; NN],
    /// Chave para "brancas a jogar".
    side: u64,
}

const fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let z = (*state ^ (*state >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    let z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

static ZOBRIST: Zobrist = {
    let mut seed = 0x0DDB_1A5E_5BAD_5EED;
    let mut pieces = [[0; 3]; NN];
    let mut i = 0;
    while i < NN {
        pieces[i] = [splitmix64(&mut seed), splitmix64(&mut seed), splitmix64(&mut seed)];
        i += 1;
    }
    Zobrist { pieces, side: splitmix64(&mut seed) }
};

fn full_hash(board: &[u8; NN], to_move: u8) -> u64 {
    let mut hash = if to_move == WHITE { ZOBRIST.side } else { 0 };
    for (cell, &stone) in board.iter().enumerate() {
        if stone != EMPTY {
            hash ^= ZOBRIST.pieces[cell][stone as usize - 1];
        }
    }
    hash
}

fn hash_delta(mv: Action, color: u8) -> u64 {
    let key = |cell: u8, stone: u8| ZOBRIST.pieces[cell as usize][stone as usize - 1];
    let change = |cell| key(cell, color) ^ key(cell, NEUTRAL);
    ZOBRIST.side
        ^ match mv {
            Action::Place { own, neutral } => key(own, color) ^ key(neutral, NEUTRAL),
            Action::Substitute { n1, n2, sac } => change(n1) ^ change(n2) ^ change(sac),
            _ => 0,
        }
}

const TT_BITS: u32 = 20;
const TT_SIZE: usize = 1 << TT_BITS; // ~1M entradas

const BOUND_NONE: u8 = 0;
const BOUND_EXACT: u8 = 1;
const BOUND_LOWER: u8 = 2;
const BOUND_UPPER: u8 = 3;

#[derive(Clone, Copy)]
struct TtEntry {
    key: u64,
    mv: u32,
    score: i32,
    depth: u8,
    bound: u8,
    age: u8,
}

const TT_EMPTY_ENTRY: TtEntry =
    TtEntry { key: 0, mv: 0, score: 0, depth: 0, bound: BOUND_NONE, age: 0 };

thread_local! {
    static TT: RefCell<Vec<TtEntry>> = const { RefCell::new(Vec::new()) };
    static TT_AGE: Cell<u8> = const { Cell::new(0) };
}

fn tt_probe(tt: &[TtEntry], hash: u64) -> Option<TtEntry> {
    let e = tt[(hash as usize) & (TT_SIZE - 1)];
    if e.bound != BOUND_NONE && e.key == hash {
        Some(e)
    } else {
        None
    }
}

fn tt_store(tt: &mut [TtEntry], hash: u64, depth: u8, bound: u8, score: i32, mv: u32, age: u8) {
    let e = &mut tt[(hash as usize) & (TT_SIZE - 1)];
    // Replacement: depth-preferred com aging — substitui se a entrada é de outra
    // pesquisa (age difere), da mesma posição, ou de profundidade não superior.
    if e.bound == BOUND_NONE || e.key == hash || e.age != age || depth >= e.depth {
        *e = TtEntry { key: hash, mv, score, depth, bound, age };
    }
}

/// Codificação compacta de uma jogada (para TT/killers). 0 = nenhuma.
fn encode_move(mv: Action) -> u32 {
    match mv {
        Action::Place { own, neutral } => (1 << 28) | ((own as u32) << 8) | neutral as u32,
        Action::Substitute { n1, n2, sac } => {
            (2 << 28) | ((n1 as u32) << 16) | ((n2 as u32) << 8) | sac as u32
        }
        _ => 0,
    }
}

/// Célula "primária" de uma jogada, usada como índice da history heuristic.
fn primary_cell(mv: Action) -> usize {
    match mv {
        Action::Place { own, .. } => own as usize,
        Action::Substitute { n1, .. } => n1 as usize,
        _ => 0,
    }
}

const MAX_PLY: usize = 28;
const INF: i32 = 1_000_000;
const WIN_SCORE: i32 = 50_000;
/// Verificação do relógio a cada 64 nós, além dos limites da raiz.
const NODE_CHECK_MASK: u32 = 63;

fn deadline_reached(deadline: f64) -> bool {
    now_ms() >= deadline
}

fn gen_moves_new_until<const C: usize>(
    bits: &Position,
    color: u8,
    wide: bool,
    deadline: f64,
) -> Option<StackList<Action, C>> {
    if deadline_reached(deadline) {
        return None;
    }
    let (own_limit, neutral_limit, conversion_limit, sacrifice_limit) =
        if wide { (26, 7, 8, 5) } else { (12, 3, 4, 3) };
    let empty = bits[EMPTY as usize];
    let neutral = bits[NEUTRAL as usize];
    let mine = bits[color as usize];
    let theirs = bits[other(color) as usize];
    let mut moves = StackList::new(Action::Swap);
    let can_place = empty.count_ones() >= 2;
    let can_substitute = neutral.count_ones() >= 2 && mine != 0;
    if !can_place && !can_substitute {
        return Some(moves);
    }

    let my_path = min_path_mask(bits, color);
    let their_path = if can_place { min_path_mask(bits, other(color)) } else { 0 };
    let counts = |cell: usize| {
        let mask = NEIGHBOR_MASKS[cell];
        ((mine & mask).count_ones() as i32, (theirs & mask).count_ones() as i32)
    };

    if can_place {
        let candidates = candidate_cells(bits);
        let mut own = StackList::new((0, 0));
        let mut pool = StackList::new((0, 0));
        for cell in cells(empty) {
            let bit = 1 << cell;
            let (own_adj, opp_adj) = counts(cell as usize);
            let d = center(cell as usize);
            let attack = i32::from(my_path & bit != 0);
            let block = i32::from(their_path & bit != 0);
            if candidates & bit != 0 {
                own.push((-2 * d + 5 * own_adj + 4 * opp_adj + 48 * attack + 20 * block, cell));
            } else if candidates == 0 {
                own.push((-d, cell));
            }
            pool.push((5 * opp_adj - d - own_adj + 48 * block, cell));
        }
        let pool = pick_top_k(&mut pool, neutral_limit + 3);
        add_placements(&mut moves, pick_top_k(&mut own, own_limit), pool, neutral_limit);
    }
    if can_substitute {
        let mut conversions = StackList::new((0, 0));
        for cell in cells(neutral) {
            let (own_adj, opp_adj) = counts(cell as usize);
            let attack = i32::from(my_path & (1 << cell) != 0);
            conversions
                .push((6 * own_adj + 2 * opp_adj - center(cell as usize) + 32 * attack, cell));
        }
        let mut sacrifices = StackList::new((0, 0));
        for cell in cells(mine) {
            let (own_adj, _) = counts(cell as usize);
            sacrifices.push((2 * center(cell as usize) - 3 * own_adj, cell));
        }
        add_substitutions(
            &mut moves,
            pick_top_k(&mut conversions, conversion_limit),
            pick_top_k(&mut sacrifices, sacrifice_limit),
        );
    }
    (!deadline_reached(deadline)).then_some(moves)
}

#[cfg(test)]
fn gen_moves_new(board: &[u8; NN], my_color: u8, wide: bool) -> Vec<Action> {
    gen_moves_new_until::<ROOT_MOVES>(&bitboards(board), my_color, wide, f64::INFINITY)
        .map(|moves| moves.as_slice().to_vec())
        .unwrap_or_default()
}

struct SearchCtx<'a> {
    tt: &'a mut [TtEntry],
    age: u8,
    killers: [[u32; 2]; MAX_PLY],
    history: [[i32; NN]; 2],
    nodes: u32,
    deadline: f64,
    aborted: bool,
}

impl<'a> SearchCtx<'a> {
    fn check_deadline(&mut self) -> bool {
        if deadline_reached(self.deadline) {
            self.aborted = true;
        }
        self.aborted
    }

    fn bump_history(&mut self, my_color: u8, cell: usize, depth: u8) {
        let side = (my_color - 1) as usize;
        let h = &mut self.history[side][cell];
        *h += (depth as i32) * (depth as i32);
        if *h > 1_000_000 {
            for row in self.history.iter_mut() {
                for v in row.iter_mut() {
                    *v /= 2;
                }
            }
        }
    }
}

// PVS starts with a full window and re-searches only if a later move raises
// alpha. Late reductions apply below the root.
fn search_child(
    bits: &Position,
    mv: Action,
    hash: u64,
    color: u8,
    depth: u8,
    ply: usize,
    index: usize,
    alpha: i32,
    beta: i32,
    ctx: &mut SearchCtx,
) -> i32 {
    let child_hash = hash ^ hash_delta(mv, color);
    let child = play(*bits, color, mv);
    let next = other(color);
    let child_depth = depth - 1;
    let score = if index == 0 {
        -negamax_position(&child, child_hash, next, child_depth, ply + 1, -beta, -alpha, ctx)
    } else {
        let reduction = if ply == 0 {
            0
        } else if depth >= 5 && index >= 18 {
            3
        } else if depth >= 4 && index >= 10 {
            2
        } else {
            u8::from(depth >= 3 && index >= 4)
        };
        let mut score = -negamax_position(
            &child,
            child_hash,
            next,
            child_depth - reduction,
            ply + 1,
            -alpha - 1,
            -alpha,
            ctx,
        );
        if score > alpha && reduction > 0 && !ctx.aborted {
            score = -negamax_position(
                &child,
                child_hash,
                next,
                child_depth,
                ply + 1,
                -alpha - 1,
                -alpha,
                ctx,
            );
        }
        if score > alpha && score < beta && !ctx.aborted {
            score = -negamax_position(
                &child,
                child_hash,
                next,
                child_depth,
                ply + 1,
                -beta,
                -alpha,
                ctx,
            );
        }
        score
    };
    score
}

fn negamax_position(
    bits: &Position,
    hash: u64,
    color: u8,
    depth: u8,
    ply: usize,
    mut alpha: i32,
    beta: i32,
    ctx: &mut SearchCtx,
) -> i32 {
    ctx.nodes += 1;
    if ctx.nodes & NODE_CHECK_MASK == 0 {
        ctx.check_deadline();
    }
    if ctx.aborted {
        return 0;
    }
    if depth == 0 || ply >= MAX_PLY - 1 {
        return evaluate(bits, color, 500);
    }

    if has_connection(bits, other(color)) {
        return -WIN_SCORE;
    }

    let entry = tt_probe(ctx.tt, hash);
    if let Some(e) = entry.filter(|e| e.depth >= depth) {
        match e.bound {
            BOUND_EXACT => return e.score,
            BOUND_LOWER if e.score >= beta => return e.score,
            BOUND_UPPER if e.score <= alpha => return e.score,
            _ => {}
        }
    }

    // Exhaustive tactical wins must precede candidate pruning.
    match immediate_win(bits, color, ctx.deadline) {
        Ok(Some(mv)) => {
            tt_store(ctx.tt, hash, depth, BOUND_EXACT, WIN_SCORE, encode_move(mv), ctx.age);
            return WIN_SCORE;
        }
        Err(()) => {
            ctx.aborted = true;
            return 0;
        }
        Ok(None) => {}
    }
    let Some(moves) = gen_moves_new_until::<INNER_MOVES>(bits, color, false, ctx.deadline) else {
        ctx.aborted = true;
        return 0;
    };
    if moves.len == 0 {
        return evaluate(bits, color, 500);
    }

    let side = (color - 1) as usize;
    let tt_move = entry.map_or(0, |e| e.mv);
    let mut ordered = StackList::<_, INNER_MOVES>::new((0, 0, Action::Swap));
    for (index, &mv) in moves.as_slice().iter().enumerate() {
        let encoded = encode_move(mv);
        let priority = if encoded == tt_move {
            2_000_000
        } else if encoded == ctx.killers[ply][0] {
            900_000
        } else if encoded == ctx.killers[ply][1] {
            850_000
        } else {
            0
        };
        let score = priority - index as i32 + ctx.history[side][primary_cell(mv)];
        ordered.push((score, index, mv));
    }
    ordered
        .as_mut_slice()
        .sort_unstable_by_key(|&(score, index, _)| (std::cmp::Reverse(score), index));

    let alpha_orig = alpha;
    let mut best = -INF;
    let mut best_mv = 0;
    for (index, &(_, _, mv)) in ordered.as_slice().iter().enumerate() {
        let score = search_child(bits, mv, hash, color, depth, ply, index, alpha, beta, ctx);
        if ctx.aborted {
            return 0;
        }
        if score > best {
            best = score;
            best_mv = encode_move(mv);
        }
        alpha = alpha.max(score);
        if alpha >= beta {
            let encoded = encode_move(mv);
            let killers = &mut ctx.killers[ply];
            if killers[0] != encoded {
                *killers = [encoded, killers[0]];
            }
            ctx.bump_history(color, primary_cell(mv), depth);
            break;
        }
    }

    if ctx.check_deadline() {
        return 0;
    }
    let bound = if best <= alpha_orig {
        BOUND_UPPER
    } else if best >= beta {
        BOUND_LOWER
    } else {
        BOUND_EXACT
    };
    tt_store(ctx.tt, hash, depth, bound, best, best_mv, ctx.age);
    best
}

fn placement_win(bits: &Position, color: u8) -> Option<Action> {
    let empty = bits[EMPTY as usize];
    if empty.count_ones() < 2 {
        return None;
    }
    let mine = bits[color as usize];
    let (start, end) = edges(color);
    let from_start = flood(mine, mine & start);
    let winning = if from_start & end != 0 {
        empty
    } else {
        let from_end = flood(mine, mine & end);
        empty & (start | neighboring_bits(from_start)) & (end | neighboring_bits(from_end))
    };
    let own = cells(winning).next()?;
    let neutral = (empty & !(1 << own)).trailing_zeros() as u8;
    Some(Action::Place { own, neutral })
}

#[cfg(test)]
fn find_immediate_win(board: &[u8; NN], color: u8) -> Option<Action> {
    placement_win(&bitboards(board), color)
}

fn immediate_win(bits: &Position, color: u8, deadline: f64) -> Result<Option<Action>, ()> {
    if deadline_reached(deadline) {
        return Err(());
    }
    if let Some(mv) = placement_win(bits, color) {
        return Ok(Some(mv));
    }
    let neutral = bits[NEUTRAL as usize];
    let mine = bits[color as usize];
    if neutral.count_ones() < 2 || mine == 0 {
        return Ok(None);
    }

    let (start, end) = edges(color);
    let reached = flood(mine, mine & start);
    let frontier = (start | neighboring_bits(reached)) & neutral;
    let first = flood(mine | frontier, reached | frontier);
    let second_frontier = neighboring_bits(first) & neutral;
    if flood(mine | second_frontier, first | second_frontier) & end == 0 {
        return Ok(None);
    }

    for n1 in cells(neutral) {
        let after_n1 = neutral & !((1 << (n1 + 1)) - 1);
        for n2 in cells(after_n1) {
            if deadline_reached(deadline) {
                return Err(());
            }
            let pair = (1 << n1) | (1 << n2);
            if reached & end == 0 && pair & frontier == 0 {
                continue;
            }
            let placed = mine | pair;
            if flood(placed, placed & start) & end == 0 {
                continue;
            }
            for sac in cells(mine) {
                if deadline_reached(deadline) {
                    return Err(());
                }
                let left = placed & !(1 << sac);
                if flood(left, left & start) & end != 0 {
                    return Ok(Some(Action::Substitute { n1, n2, sac }));
                }
            }
        }
    }
    Ok(None)
}

fn first_legal_move(bits: &Position, color: u8) -> Option<Action> {
    let mut empty = cells(bits[EMPTY as usize]);
    if let (Some(own), Some(neutral)) = (empty.next(), empty.next()) {
        return Some(Action::Place { own, neutral });
    }
    let mut neutral = cells(bits[NEUTRAL as usize]);
    Some(Action::Substitute {
        n1: neutral.next()?,
        n2: neutral.next()?,
        sac: cells(bits[color as usize]).next()?,
    })
}

fn order_root<const C: usize>(
    bits: &Position,
    color: u8,
    moves: &StackList<Action, C>,
    cap: u16,
    deadline: f64,
) -> StackList<(i32, usize, Action), C> {
    let mut ordered = StackList::new((0, 0, Action::Swap));
    for (index, &mv) in moves.as_slice().iter().enumerate() {
        if index != 0 && deadline_reached(deadline) {
            break;
        }
        let score = evaluate(&play(*bits, color, mv), color, cap);
        ordered.push((score, index, mv));
    }
    sort_root(&mut ordered);
    ordered
}

fn sort_root<const C: usize>(moves: &mut StackList<(i32, usize, Action), C>) {
    moves
        .as_mut_slice()
        .sort_unstable_by_key(|&(score, index, _)| (std::cmp::Reverse(score), index));
}

fn search_best_id_until(
    bits: &Position,
    hash: u64,
    color: u8,
    level: u8,
    deadline: f64,
) -> Option<(Action, u8)> {
    let fallback = first_legal_move(bits, color)?;
    match immediate_win(bits, color, deadline) {
        Ok(Some(mv)) => return Some((mv, 0)),
        Err(()) => return Some((fallback, 0)),
        Ok(None) => {}
    }
    let Some(moves) = gen_moves_new_until::<ROOT_MOVES>(bits, color, true, deadline) else {
        return Some((fallback, 0));
    };
    let mut ordered = order_root(bits, color, &moves, 500, deadline);
    let mut best = ordered.as_slice().first().map_or(fallback, |entry| entry.2);
    let mut completed = 0;
    let max_depth = if level >= 4 { 24 } else { 8 };
    let age = TT_AGE.with(|a| {
        let next = a.get().wrapping_add(1);
        a.set(next);
        next
    });

    TT.with(|tt| {
        let mut tt = tt.borrow_mut();
        while tt.len() < TT_SIZE {
            if deadline_reached(deadline) {
                return;
            }
            let next_len = (tt.len() + 16_384).min(TT_SIZE);
            tt.resize(next_len, TT_EMPTY_ENTRY);
        }
        let mut ctx = SearchCtx {
            tt: &mut tt,
            age,
            killers: [[0; 2]; MAX_PLY],
            history: [[0; NN]; 2],
            nodes: 0,
            deadline,
            aborted: false,
        };
        for depth in 1..=max_depth {
            if ctx.check_deadline() {
                break;
            }
            let mut alpha = -INF;
            let mut scored = StackList::new((0, 0, Action::Swap));
            for (index, &(_, _, mv)) in ordered.as_slice().iter().enumerate() {
                let score =
                    search_child(bits, mv, hash, color, depth, 0, index, alpha, INF, &mut ctx);
                if ctx.check_deadline() {
                    break;
                }
                scored.push((score, index, mv));
                alpha = alpha.max(score);
            }
            if ctx.aborted || scored.len == 0 {
                break;
            }
            sort_root(&mut scored);
            best = scored.items[0].2;
            completed = depth;
            ordered = scored;
            if alpha >= WIN_SCORE {
                break;
            }
        }
    });
    Some((best, completed))
}

#[cfg(test)]
fn search_best_id(
    board: &[u8; NN],
    my_color: u8,
    level: u8,
    ms_budget: u32,
) -> Option<(Action, u8)> {
    let deadline = now_ms() + ms_budget as f64;
    search_best_id_until(&bitboards(board), full_hash(board, my_color), my_color, level, deadline)
}

fn set(o: &Object, key: &str, value: &JsValue) {
    let _ = Reflect::set(o, &JsValue::from_str(key), value);
}

fn action_to_js(action: Action) -> JsValue {
    fn position(cell: u8) -> JsValue {
        let o = Object::new();
        set(&o, "x", &JsValue::from_f64((cell as usize / N) as f64));
        set(&o, "y", &JsValue::from_f64((cell as usize % N) as f64));
        o.into()
    }
    let o = Object::new();
    let kind = match action {
        Action::Swap => "swap",
        Action::RefuseSwap => "recusar_swap",
        Action::Place { own, neutral } => {
            set(&o, "own", &position(own));
            set(&o, "neutral", &position(neutral));
            "colocar"
        }
        Action::Substitute { n1, n2, sac } => {
            set(&o, "n1", &position(n1));
            set(&o, "n2", &position(n2));
            set(&o, "sacrifice", &position(sac));
            "substituir"
        }
    };
    set(&o, "type", &JsValue::from_str(kind));
    o.into()
}

// N1 and N2 retain their fixed-depth presets. The native duel also drives the
// old move ordering at deeper levels to compare against the tournament engine.
fn search_best_legacy(
    board: &[u8; NN],
    color: u8,
    level: u8,
    budget: u32,
    rng: &mut Rng32,
) -> Option<Action> {
    let deadline = now_ms() + f64::from(budget);
    let bits = bitboards(board);
    if let Some(mv) = placement_win(&bits, color) {
        return Some(mv);
    }
    let moves = gen_moves(&bits, color, level);
    let mut ordered = order_root(&bits, color, &moves, u16::MAX, deadline);
    let &(score, _, mut best) = ordered.as_slice().first()?;
    if level == 1 {
        let count =
            ordered.as_slice().iter().take(5).take_while(|entry| score - entry.0 <= 350).count();
        return Some(ordered.items[rng.gen_range(count)].2);
    }

    let opp = other(color);
    for depth in 2..=level {
        if deadline_reached(deadline) {
            break;
        }
        let mut alpha = -INF;
        let mut chosen = 0;
        for (index, &(_, _, mv)) in ordered.as_slice().iter().enumerate() {
            if deadline_reached(deadline) {
                break;
            }
            let next = play(bits, color, mv);
            let score = -negamax_legacy(&next, opp, depth - 1, -INF, -alpha, level, deadline);
            if score > alpha {
                alpha = score;
                chosen = index;
            }
        }
        if deadline_reached(deadline) {
            break;
        }
        best = ordered.items[chosen].2;
        ordered.as_mut_slice()[..=chosen].rotate_right(1);
    }
    Some(best)
}

/// Dispatcher: N1-N2 usam o motor legado (preserva os presets fracos);
/// N3-N4 usam o motor novo (Zobrist + TT + iterative deepening).
fn search_best(
    board: &[u8; NN],
    my_color: u8,
    level: u8,
    ms_budget: u32,
    rng: &mut Rng32,
) -> Option<Action> {
    if level <= 2 {
        return search_best_legacy(board, my_color, level, ms_budget, rng);
    }
    let deadline = now_ms() + ms_budget as f64;
    search_best_id_until(&bitboards(board), full_hash(board, my_color), my_color, level, deadline)
        .map(|(a, _)| a)
}

fn read_board(board: &Uint8Array) -> Option<[u8; NN]> {
    if board.length() as usize != NN {
        return None;
    }
    let mut cells = [EMPTY; NN];
    board.copy_to(&mut cells);
    cells.iter().all(|&cell| cell <= NEUTRAL).then_some(cells)
}

#[wasm_bindgen]
pub fn choose_move(
    board: Uint8Array,
    to_play: u8,
    flags: u8,
    ms_budget: u32,
    level: u8,
    seed: u32,
) -> JsValue {
    let Some(cells) = read_board(&board) else { return JsValue::NULL };

    let my_color = if to_play == 0 { BLACK } else { WHITE };
    let mut rng = Rng32::new(seed);

    // Swap decision (only makes sense when current player is the one allowed to swap).
    if (flags & FLAG_SWAP_AVAILABLE) != 0 {
        // If the current position favours the opposite color, swap.
        let bits = bitboards(&cells);
        let score_as_current = evaluate(&bits, my_color, u16::MAX);
        let score_as_other = evaluate(&bits, other(my_color), u16::MAX);

        let should_swap = score_as_other > score_as_current + 800;
        let action = if should_swap { Action::Swap } else { Action::RefuseSwap };
        return action_to_js(action);
    }

    search_best(&cells, my_color, level.clamp(1, 4), ms_budget, &mut rng)
        .map_or(JsValue::NULL, action_to_js)
}

#[wasm_bindgen]
pub fn debug_eval(board: Uint8Array, to_play: u8, _flags: u8) -> JsValue {
    let Some(cells) = read_board(&board) else { return JsValue::NULL };
    let my_color = if to_play == 0 { BLACK } else { WHITE };
    let opp = other(my_color);

    let bits = bitboards(&cells);
    let o = Object::new();
    set(&o, "myDist", &JsValue::from_f64(distance(&bits, my_color) as f64));
    set(&o, "oppDist", &JsValue::from_f64(distance(&bits, opp) as f64));
    set(&o, "score", &JsValue::from_f64(evaluate(&bits, my_color, u16::MAX) as f64));
    o.into()
}

#[cfg(test)]
mod tests;
