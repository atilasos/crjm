use crate::core::board::{take_point, Board, CELLS, SIZE};
use crate::core::engine::Engine;
use crate::core::rng::SplitMix64;
use crate::core::rules::{Color, Groups, State, Turn};
use std::cell::Cell;
use std::collections::BTreeSet;

fn board(rows: &str, to_play: Color) -> State {
    let mut state = State {
        to_play,
        ..State::default()
    };
    let mut cells = 0;
    for cell in rows.bytes().filter(u8::is_ascii_digit) {
        match cell {
            b'0' => (),
            b'1' => state.black |= 1u128 << cells,
            b'2' => state.white |= 1u128 << cells,
            _ => panic!("invalid test board cell"),
        }
        cells += 1;
    }
    assert_eq!(cells, CELLS);
    state
}

fn choose(state: State, level: u8, seed: u64) -> i32 {
    let mut engine = Engine::new(seed);
    engine.state = state;
    let calls = Cell::new(0);
    engine.best_move(100, level, || {
        calls.set(calls.get() + 1);
        if calls.get() > 32_768 {
            100.0
        } else {
            0.0
        }
    })
}

#[test]
fn edge_neighbours_do_not_wrap() {
    let board = Board::new();
    for row in 0..SIZE {
        for col in 0..SIZE {
            let at = row * SIZE + col;
            let expected = (0..CELLS)
                .filter(|&other| row.abs_diff(other / SIZE) + col.abs_diff(other % SIZE) == 1)
                .fold(0, |mask, other| mask | (1u128 << other));
            assert_eq!(board.neigh[at], expected);
        }
    }
}

#[test]
fn opening_seed_repeats_and_varies_across_symmetry_classes() {
    let state = State::default();
    let mut classes = BTreeSet::new();
    for seed in 0..20 {
        let point = choose(state, 1, seed);
        assert_eq!(point, choose(state, 1, seed));
        let x = (point / 9 - 4).abs();
        let y = (point % 9 - 4).abs();
        classes.insert((x.min(y), x.max(y)));
    }
    assert!(classes.len() >= 3);
}

#[test]
fn all_levels_capture_before_defending_and_win_even_on_suicide() {
    let state = State {
        black: (1 << 2) | (1 << 10) | (1 << 27),
        white: (1 << 1) | (1 << 9) | (1 << 18) | (1 << 28) | (1 << 37),
        ..State::default()
    };
    let turn = Turn::new(state);
    assert_eq!(turn.captures, 1);
    assert_ne!(turn.own_atari, 0);
    for level in 1..=5 {
        assert_eq!(choose(state, level, 42), 0);
    }
    let (end, captured) = state.apply_move(0).unwrap();
    assert_eq!(captured, 1);
    assert!(end.captured);
    assert_eq!(Turn::new(end).legal, 0);
    assert!(end.apply_move(4).is_none());
    for level in 1..=5 {
        assert_eq!(choose(end, level, 42), -1);
    }
}

#[test]
fn n2_and_up_defend_a_far_corner_and_n3_and_up_keep_moves_safe() {
    let board = Board::new();
    let threatened = State {
        black: 1 << 80,
        white: 1 << 79,
        ..State::default()
    };
    for level in 2..=5 {
        assert_eq!(choose(threatened, level, 42), 71);
    }

    let quiet = State {
        white: (1 << 1) | (1 << 79),
        ..State::default()
    };
    let turn = Turn::new(quiet);
    assert_eq!(turn.own_atari, 0);
    let safe = turn.safe_moves(quiet, &board);
    assert_eq!(turn.legal & 1, 1);
    assert_eq!(safe & 1, 0);
    for level in 3..=5 {
        assert_ne!(safe & (1u128 << choose(quiet, level, 42)), 0);
    }
}

#[test]
fn short_deadline_falls_back_to_a_safe_legal_move() {
    let mut engine = Engine::new(42);
    engine.set_position(1 << 40, 1 << 31, Color::Black);
    let clock = Cell::new(0.0);
    let tick = || {
        let now = clock.get();
        clock.set(now + 0.25);
        now
    };
    let point = engine.best_move(1, 5, tick);
    let turn = Turn::new(engine.state);
    assert_ne!(
        turn.safe_moves(engine.state, &engine.board) & (1u128 << point),
        0
    );
    assert!(clock.get() <= 2.0);
    assert!(engine.last_stats.depth < 5);
}

#[test]
fn final_stone_can_capture_and_exhausted_side_cannot() {
    let mut engine = Engine::new(42);
    let black = ((1u128 << 39) - 1) << 9;
    engine.set_position(black, 1, Color::Black);
    assert_eq!(engine.best_move(100, 5, || 0.0), 1);
    engine.set_rules_version(1);
    assert_eq!(engine.best_move(100, 5, || 0.0), 1);
    assert_eq!(engine.state.apply_move(1).unwrap().1, 1);

    // Keep the immediate capture available, while exhausting Black's reserve.
    engine.set_position(black | (1 << 48), 1, Color::Black);
    assert_eq!(engine.best_move(100, 5, || 0.0), -1);
    assert!(engine.state.apply_move(1).is_none());
    engine.set_rules_version(0);
    assert_eq!(engine.best_move(100, 5, || 0.0), 1);
}

#[test]
fn interior_draw_takes_precedence_over_a_hypothetical_capture() {
    let mut state = board(
        "
        111111111
        111111111
        111111111
        111111111
        111020222
        222222222
        222222222
        222222222
        222222222",
        Color::Black,
    );
    let board = Board::new();
    let placement = 39;
    assert_eq!(state.black.count_ones(), 39);
    assert_eq!(state.white.count_ones(), 40);

    let (next, count) = state.apply_move(placement).unwrap();
    assert_eq!(count, 0);
    assert_ne!(Turn::new(next).captures, 0);
    assert_eq!(
        Turn::new(state).safe_moves(state, &board) & (1 << placement),
        0
    );

    state.rules = crate::core::rules::RulesVersion::Crjm2027;
    let (draw, count) = state.apply_move(placement).unwrap();
    assert_eq!(count, 0);
    assert_eq!(draw.black.count_ones(), 40);
    assert_ne!(
        Turn::new(state).safe_moves(state, &board) & (1 << placement),
        0
    );
    assert_eq!(Turn::new(draw).legal, 0);
    assert_eq!(choose(draw, 5, 42), -1);
}

// Independent coordinate-based group flood fill for validating the bitboard
// move and safety masks on generated, reachable positions.
fn oracle_place(cells: [u8; CELLS], side: u8, point: u8) -> Option<([u8; CELLS], u32)> {
    let point = point as usize;
    if cells[point] != 0 {
        return None;
    }
    let mut next = cells;
    next[point] = side;
    let mut visited = [false; CELLS];
    let mut captured = 0;
    let mut suicide = false;
    for start in 0..CELLS {
        let color = next[start];
        if color == 0 || visited[start] {
            continue;
        }
        let mut group = vec![start];
        let mut liberty = false;
        visited[start] = true;
        let mut i = 0;
        while i < group.len() {
            let row = group[i] as i32 / 9;
            let col = group[i] as i32 % 9;
            for (r, c) in [
                (row - 1, col),
                (row + 1, col),
                (row, col - 1),
                (row, col + 1),
            ] {
                if !(0..9).contains(&r) || !(0..9).contains(&c) {
                    continue;
                }
                let near = (r * 9 + c) as usize;
                if next[near] == 0 {
                    liberty = true;
                } else if next[near] == color && !visited[near] {
                    visited[near] = true;
                    group.push(near);
                }
            }
            i += 1;
        }
        if !liberty {
            if color != side {
                captured += group.len() as u32;
            } else if group.contains(&point) {
                suicide = true;
            }
        }
    }
    if suicide && captured == 0 {
        None
    } else {
        Some((next, captured))
    }
}

#[test]
fn generated_positions_match_independent_capture_and_safety_masks() {
    let board = Board::new();
    let mut rng = SplitMix64::new(409);
    for _ in 0..12 {
        let mut state = State::default();
        for _ in 0..35 {
            let turn = Turn::new(state);
            let safe = turn.safe_moves(state, &board);
            let cells = std::array::from_fn(|i| {
                let bit = 1u128 << i;
                if state.black & bit != 0 {
                    1
                } else if state.white & bit != 0 {
                    2
                } else {
                    0
                }
            });
            let side = state.to_play as u8 + 1;
            for point in 0..81 {
                let bit = 1u128 << point;
                let found = oracle_place(cells, side, point);
                assert_eq!(turn.legal & bit != 0, found.is_some());
                if let Some((after, captured)) = found {
                    assert_eq!(turn.captures & bit != 0, captured != 0);
                    if turn.captures == 0 {
                        let enemy_can_capture = (0..81).any(|reply| {
                            oracle_place(after, 3 - side, reply)
                                .is_some_and(|(_, count)| count != 0)
                        });
                        assert_eq!(safe & bit != 0, !enemy_can_capture);
                    }
                }
            }
            if turn.captures != 0 || safe == 0 {
                break;
            }
            let mut candidates = safe;
            for _ in 0..rng.next_u64() % u64::from(safe.count_ones()) {
                take_point(&mut candidates);
            }
            state = state.place(take_point(&mut candidates));
        }
    }
}

// Horizon draws stand for an open position at the cutoff. This reference
// walks all legal placements (with ordinary alpha-beta bounds).
fn horizon(state: State, depth: u8, mut alpha: i8, beta: i8) -> i8 {
    if depth == 0 {
        return 0;
    }
    let turn = Turn::new(state);
    if turn.captures != 0 {
        return 1;
    }
    let mut moves = turn.legal;
    if moves == 0 {
        return 0;
    }
    let mut best = -1;
    while moves != 0 {
        let point = take_point(&mut moves);
        let score = -horizon(state.place(point), depth - 1, -beta, -alpha);
        best = best.max(score);
        alpha = alpha.max(best);
        if alpha >= beta || best == 1 {
            break;
        }
    }
    best
}

#[test]
fn shared_liberty_can_save_two_groups_or_capture_both() {
    let own = (1u128 << 31) | (1 << 39);
    let enemy = (1u128 << 22) | (1 << 30) | (1 << 32) | (1 << 38) | (1 << 48);
    let state = State {
        black: own,
        white: enemy,
        ..State::default()
    };
    let turn = Turn::new(state);
    assert_eq!(turn.own_atari, 1 << 40);
    assert_eq!(turn.safe_moves(state, &Board::new()), 1 << 40);
    assert_eq!(choose(state, 2, 42), 40);

    let reversed = State {
        to_play: Color::White,
        ..state
    };
    assert_eq!(Turn::new(reversed).captures, 1 << 40);
    assert_eq!(reversed.apply_move(40).unwrap().1, 2);
}

#[test]
fn n4_finds_the_only_move_that_survives_the_fourth_ply() {
    let state = board(
        "
        100000000
        100110200
        012000010
        002210110
        010110000
        020202021
        020020000
        022200020
        000000001",
        Color::Black,
    );
    let turn = Turn::new(state);
    let safe = turn.safe_moves(state, &Board::new());
    assert!(safe.count_ones() > 1);
    let mut legal = turn.legal;
    let mut survives = Vec::new();
    while legal != 0 {
        let point = take_point(&mut legal);
        if horizon(state.place(point), 3, 0, 1) != 1 {
            survives.push(point);
        }
    }
    assert_eq!(survives, vec![71]);
    assert_eq!(choose(state, 4, 42), 71);
    assert_eq!(choose(state, 5, 42), 71);
}

#[test]
fn n5_finds_a_fifth_ply_win_with_a_fork_in_the_line() {
    let state = board(
        "
        010200000
        102010000
        022020000
        100100000
        001002000
        020011000
        000000000
        000000000
        000000000",
        Color::White,
    );
    assert_eq!(horizon(state, 4, -1, 1), 0);
    assert_eq!(horizon(state.place(10), 4, -1, 0), 0);
    assert_eq!(horizon(state.place(18), 4, -1, 0), -1);
    assert_eq!(choose(state, 5, 42), 18);

    let fork = state.place(18).place(2).place(10);
    let ataris = Groups::new(fork.stones(fork.to_play), fork.empty())
        .filter(|group| group.liberties.count_ones() == 1)
        .count();
    assert!(ataris >= 2);
    assert_eq!(horizon(fork, 2, -1, 0), -1);
}

#[test]
fn n5_reads_the_ladder_and_its_refuted_alternative() {
    let state = State {
        black: 1 << 27,
        white: 1,
        ..State::default()
    };
    assert_eq!(horizon(state, 4, -1, 1), 0);
    assert_eq!(horizon(state.place(9), 4, -1, 0), 0);
    assert_eq!(horizon(state.place(1), 4, -1, 0), -1);
    assert_eq!(choose(state, 5, 42), 1);

    let first_atari = state.place(1);
    assert_eq!(Turn::new(first_atari).own_atari, 1 << 9);
    let second_atari = first_atari.place(9).place(10);
    assert_eq!(Turn::new(second_atari).own_atari, 1 << 18);
    assert_eq!(horizon(second_atari, 2, -1, 0), -1);
}

#[test]
fn n3_completes_multiple_iterations_on_a_quiet_opening() {
    let mut engine = Engine::new(42);
    engine.set_position(1 << 40, 1 << 30, Color::Black);
    let point = engine.best_move(500, 3, || 0.0);
    let turn = Turn::new(engine.state);
    assert_ne!(
        turn.safe_moves(engine.state, &engine.board) & (1u128 << point),
        0
    );
    assert_eq!(engine.last_stats.depth, 5);
}

#[test]
fn n5_reads_consecutive_ataris_to_the_seventh_ply() {
    let state = board(
        "
        000220000
        000110000
        002000000
        000010000
        000102000
        000000000
        000000000
        000000000
        000000000",
        Color::Black,
    );
    assert_eq!(horizon(state.place(5), 5, -1, 0), 0);
    assert_eq!(horizon(state.place(5), 6, -1, 0), -1);

    let mut engine = Engine::new(42);
    engine.state = state;
    assert_eq!(engine.best_move(100, 5, || 0.0), 5);
    assert_eq!(engine.last_stats.depth, 7);
}

#[test]
#[ignore = "fixed-depth release benchmark"]
fn bench_release_throughput() {
    let iterations = 12;
    let start = std::time::Instant::now();
    let mut nodes = 0;
    for _ in 0..iterations {
        let mut engine = Engine::new(42);
        engine.set_position(1 << 40, 1 << 30, Color::Black);
        let point = engine.best_move(500, 3, || 0.0);
        assert!(point >= 0);
        nodes += engine.last_stats.nodes;
    }
    let elapsed = start.elapsed().as_nanos();
    println!("throughput\tatari-go depth 5\t{nodes}\t{elapsed}\t{iterations}");
}
