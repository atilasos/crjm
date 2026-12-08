use super::position::{BOARD_MASK, NEIGHBORS};
use super::*;

struct Pos {
    idx: u8,
}

impl Pos {
    fn from_xy(x: usize, y: usize) -> Self {
        Self { idx: (x * N + y) as u8 }
    }
}

fn neighbours(idx: usize, out: &mut [u8; 6]) -> usize {
    let (cells, count) = NEIGHBORS[idx];
    *out = cells;
    count
}

fn has_win(board: &[u8; NN], color: u8) -> bool {
    has_connection(&bitboards(board), color)
}

fn dist_min(board: &[u8; NN], color: u8) -> u16 {
    distance(&bitboards(board), color)
}

#[test]
#[ignore = "fixed-depth release benchmark"]
fn bench_release_throughput() {
    let iterations = 12;
    let start = std::time::Instant::now();
    let mut nodes = 0;
    for _ in 0..iterations {
        let (mut position, color) = random_position(4242, 16);
        let mut tt = vec![TT_EMPTY_ENTRY; TT_SIZE];
        let mut ctx = SearchCtx {
            tt: &mut tt,
            age: 1,
            killers: [[0; 2]; MAX_PLY],
            history: [[0; NN]; 2],
            nodes: 0,
            deadline: f64::INFINITY,
            aborted: false,
        };
        let hash = full_hash(&position, color);
        std::hint::black_box(negamax_tt(&mut position, hash, color, 3, 0, -INF, INF, &mut ctx));
        assert!(!ctx.aborted);
        nodes += u64::from(ctx.nodes);
    }
    let elapsed = start.elapsed().as_nanos();
    println!("throughput\tnex depth 3\t{nodes}\t{elapsed}\t{iterations}");
}

use super::*;

fn apply_action(board: &mut [u8; NN], color: u8, action: Action) {
    let next = play(bitboards(board), color, action);
    for (stone, &mask) in next.iter().enumerate() {
        for cell in cells(mask) {
            board[cell as usize] = stone as u8;
        }
    }
}

fn undo_action(board: &mut [u8; NN], color: u8, action: Action) {
    match action {
        Action::Place { own, neutral } => {
            board[own as usize] = EMPTY;
            board[neutral as usize] = EMPTY;
        }
        Action::Substitute { n1, n2, sac } => {
            board[n1 as usize] = NEUTRAL;
            board[n2 as usize] = NEUTRAL;
            board[sac as usize] = color;
        }
        _ => {}
    }
}

fn make_sub(board: &mut [u8; NN], color: u8, n1: u8, n2: u8, sac: u8) {
    apply_action(board, color, Action::Substitute { n1, n2, sac });
}

fn negamax_tt(
    board: &mut [u8; NN],
    hash: u64,
    color: u8,
    depth: u8,
    ply: usize,
    alpha: i32,
    beta: i32,
    ctx: &mut SearchCtx,
) -> i32 {
    negamax_position(&bitboards(board), hash, color, depth, ply, alpha, beta, ctx)
}

fn action_is_legal(board: &[u8; NN], my_color: u8, a: Action) -> bool {
    match a {
        Action::Place { own, neutral } => {
            own != neutral && board[own as usize] == EMPTY && board[neutral as usize] == EMPTY
        }
        Action::Substitute { n1, n2, sac } => {
            n1 != n2
                && board[n1 as usize] == NEUTRAL
                && board[n2 as usize] == NEUTRAL
                && board[sac as usize] == my_color
        }
        _ => true,
    }
}

/// Gera uma posição pseudo-aleatória legal com `plies` jogadas de colocação.
fn random_position(seed: u32, plies: usize) -> ([u8; NN], u8) {
    let mut rng = Rng32::new(seed);
    let mut board = [EMPTY; NN];
    let mut color = BLACK;
    for _ in 0..plies {
        let empties: Vec<u8> = (0..NN).filter(|&i| board[i] == EMPTY).map(|i| i as u8).collect();
        if empties.len() < 2 {
            break;
        }
        let own = empties[rng.gen_range(empties.len())];
        let mut neutral = empties[rng.gen_range(empties.len())];
        while neutral == own {
            neutral = empties[rng.gen_range(empties.len())];
        }
        let action = Action::Place { own, neutral };
        apply_action(&mut board, color, action);
        if has_win(&board, color) {
            undo_action(&mut board, color, action);
            break;
        }
        color = other(color);
    }
    (board, color)
}

#[test]
fn neighbours_corner_and_center() {
    let mut out = [0u8; 6];
    assert_eq!(neighbours(0, &mut out), 2);
    assert_eq!(neighbours(Pos::from_xy(5, 5).idx as usize, &mut out), 6);
}

#[test]
fn win_black_vertical_chain() {
    let mut b = [EMPTY; NN];
    for y in 0..N {
        b[Pos::from_xy(5, y).idx as usize] = BLACK;
    }
    assert!(has_win(&b, BLACK));
    assert!(!has_win(&b, WHITE));
}

#[test]
fn bucketed_distances_match_dijkstra() {
    for seed in 0..50 {
        let (board, _) = random_position(seed, (seed as usize * 7) % 55);
        let bits = bitboards(&board);
        for color in [BLACK, WHITE] {
            let (start, end) = edges(color);
            let mut dist = [u16::MAX; NN];
            let entry = |cell: usize| match board[cell] {
                stone if stone == color => Some(0),
                EMPTY => Some(1),
                NEUTRAL => Some(2),
                _ => None,
            };
            for cell in cells(start) {
                dist[cell as usize] = entry(cell as usize).unwrap_or(u16::MAX);
            }
            let mut unseen = BOARD_MASK;
            while let Some(cell) = cells(unseen).min_by_key(|&cell| dist[cell as usize]) {
                let distance = dist[cell as usize];
                if distance == u16::MAX || (1 << cell) & end != 0 {
                    break;
                }
                unseen ^= 1 << cell;
                let (neighbors, count) = NEIGHBORS[cell as usize];
                for &neighbor in &neighbors[..count] {
                    let index = neighbor as usize;
                    if let Some(step) = entry(index) {
                        dist[index] = dist[index].min(distance + step);
                    }
                }
            }
            let shortest = cells(end).map(|cell| dist[cell as usize]).min().unwrap();
            assert_eq!(distance(&bits, color), shortest, "seed {seed}, color {color}");
        }
    }
}

#[test]
fn dist_empty_board_is_finite() {
    let b = [EMPTY; NN];
    assert_eq!(dist_min(&b, BLACK), 11);
    assert_eq!(dist_min(&b, WHITE), 11);
}

#[test]
fn zobrist_incremental_matches_full_rehash() {
    // Aplica jogadas (place e substitute) com delta incremental e compara
    // com o rehash completo; verifica também que unmake repõe o hash.
    for seed in [1u32, 7, 42, 1234] {
        let (mut board, mut color) = random_position(seed, 12);
        let mut hash = full_hash(&board, color);
        let mut rng = Rng32::new(seed ^ 0xDEAD);

        for _ in 0..30 {
            let moves = gen_moves_new(&board, color, true);
            if moves.is_empty() {
                break;
            }
            let mv = moves[rng.gen_range(moves.len())];
            assert!(action_is_legal(&board, color, mv));

            let h_before = hash;
            let delta = hash_delta(mv, color);
            apply_action(&mut board, color, mv);
            hash ^= delta;
            assert_eq!(
                hash,
                full_hash(&board, other(color)),
                "hash incremental difere do rehash completo (seed {seed})"
            );

            // Unmake repõe exatamente o hash anterior.
            undo_action(&mut board, color, mv);
            assert_eq!(hash ^ delta, h_before);
            assert_eq!(h_before, full_hash(&board, color));

            // Reaplica e continua o jogo.
            apply_action(&mut board, color, mv);
            if has_win(&board, color) {
                break;
            }
            color = other(color);
        }
    }
}

#[test]
fn zobrist_side_to_move_distinguishes() {
    let (board, _) = random_position(9, 8);
    assert_ne!(full_hash(&board, BLACK), full_hash(&board, WHITE));
}

#[test]
fn tt_store_probe_roundtrip() {
    let mut tt = vec![TT_EMPTY_ENTRY; TT_SIZE];
    let hash = 0x1234_5678_9ABC_DEF0u64;
    let mv = encode_move(Action::Place { own: 60, neutral: 61 });
    tt_store(&mut tt, hash, 5, BOUND_EXACT, 321, mv, 1);

    let e = tt_probe(&tt, hash).expect("entrada TT em falta");
    assert_eq!(e.score, 321);
    assert_eq!(e.depth, 5);
    assert_eq!(e.bound, BOUND_EXACT);
    assert_eq!(e.mv, mv);

    // Hash diferente com o mesmo índice não devolve entrada (key check).
    let other_hash = hash ^ (1u64 << 40); // mesmo índice nos bits baixos
    assert!(tt_probe(&tt, other_hash).is_none());

    // Depth-preferred: profundidade inferior com o mesmo age e hash de célula
    // diferente não substitui.
    tt_store(&mut tt, other_hash, 2, BOUND_LOWER, -50, 0, 1);
    let e = tt_probe(&tt, hash).expect("entrada substituída indevidamente");
    assert_eq!(e.depth, 5);
    // Age diferente substitui sempre.
    tt_store(&mut tt, other_hash, 1, BOUND_UPPER, -7, 0, 2);
    let e = tt_probe(&tt, other_hash).expect("aging não substituiu");
    assert_eq!(e.score, -7);
}

#[test]
fn tt_search_produces_sane_root_entry_and_legal_move() {
    let (mut board, color) = random_position(21, 10);
    let (mv, depth) = search_best_id(&mut board, color, 4, 150).expect("sem jogada");
    assert!(depth >= 1, "nenhuma profundidade completa em 150ms");
    assert!(action_is_legal(&board, color, mv));

    // Após a pesquisa, os filhos da raiz devem ter entradas TT com jogadas
    // legais (o TT move é usado apenas para ordenação, mas deve ser são).
    TT.with(|tt_cell| {
        let tt = tt_cell.borrow();
        let root_hash = full_hash(&board, color);
        let child_hash = root_hash ^ hash_delta(mv, color);
        let mut child = board;
        apply_action(&mut child, color, mv);
        if let Some(e) = tt_probe(&tt, child_hash) {
            assert!(e.bound <= BOUND_UPPER);
            assert!(e.score.abs() <= INF);
        }
    });
}

#[test]
fn id_always_returns_legal_move() {
    // Vários budgets, incluindo minúsculos (aborto quase imediato), e
    // posições variadas: a jogada devolvida tem de ser sempre legal.
    for seed in [3u32, 11, 99, 500, 777] {
        for plies in [0usize, 4, 15, 30] {
            for budget in [1u32, 10, 60] {
                let (mut board, color) = random_position(seed.wrapping_add(plies as u32), plies);
                let before = board;
                if let Some((mv, _)) = search_best_id(&mut board, color, 4, budget) {
                    assert_eq!(board, before, "pesquisa não repôs o tabuleiro");
                    assert!(
                        action_is_legal(&board, color, mv),
                        "jogada ilegal (seed {seed}, plies {plies}, budget {budget})"
                    );
                }
            }
        }
    }
}

#[test]
fn dispatcher_finds_immediate_win() {
    // Preto com cadeia quase completa: falta (5,10). O motor novo tem de a ver.
    let mut b = [EMPTY; NN];
    for y in 0..(N - 1) {
        b[Pos::from_xy(5, y).idx as usize] = BLACK;
    }
    let mut rng = Rng32::new(1);
    let mv = search_best(&mut b, BLACK, 4, 100, &mut rng).expect("sem jogada");
    match mv {
        Action::Place { own, .. } => {
            let mut after = b;
            after[own as usize] = BLACK;
            assert!(has_win(&after, BLACK), "não jogou a vitória imediata");
        }
        _ => panic!("esperava colocação vencedora, veio {mv:?}"),
    }
}

#[test]
fn finds_winning_substitution_outside_heuristic_topk() {
    // Brancas ligam x=0 -> x=10. Cadeia branca em (1..=9, 2); as duas pontas
    // (0,2) e (10,2) são neutras — a ÚNICA vitória imediata é a substituição
    // que converte ambas. 10 neutras "isco" junto ao centro, adjacentes a
    // brancas, pontuam acima das pontas na heurística, empurrando o par
    // vencedor para fora do top-8 de candidatos a substituição.
    let mut b = [EMPTY; NN];
    for x in 1..=9usize {
        b[Pos::from_xy(x, 2).idx as usize] = WHITE;
    }
    b[Pos::from_xy(0, 2).idx as usize] = NEUTRAL;
    b[Pos::from_xy(10, 2).idx as usize] = NEUTRAL;
    // Aglomerado branco central (candidatos a sacrifício fora do caminho).
    for (x, y) in [(4usize, 5usize), (6, 5), (4, 7), (6, 7)] {
        b[Pos::from_xy(x, y).idx as usize] = WHITE;
    }
    // Iscos: neutras centrais adjacentes a brancas do aglomerado.
    for (x, y) in
        [(3usize, 5usize), (5, 5), (4, 4), (4, 6), (7, 5), (6, 4), (6, 6), (3, 7), (5, 7), (7, 7)]
    {
        b[Pos::from_xy(x, y).idx as usize] = NEUTRAL;
    }

    let end1 = Pos::from_xy(0, 2).idx;
    let end2 = Pos::from_xy(10, 2).idx;

    // Nenhuma colocação única vence (ambas as pontas estão ocupadas por neutras).
    {
        let mut tmp = b;
        assert!(find_immediate_win(&mut tmp, WHITE).is_none());
    }

    // A poda heurística exclui qualquer jogada imediatamente vencedora da
    // lista de candidatos da raiz (é este o cenário do finding).
    for mv in gen_moves_new(&b, WHITE, true) {
        let mut tmp = b;
        apply_action(&mut tmp, WHITE, mv);
        assert!(
            !has_win(&tmp, WHITE),
            "cenário inválido: geração top-k incluiu jogada vencedora {mv:?}"
        );
    }

    // O motor (dispatcher N4) tem de encontrar a substituição vencedora.
    let mut rng = Rng32::new(7);
    let mut work = b;
    let mv = search_best(&mut work, WHITE, 4, 200, &mut rng).expect("sem jogada");
    match mv {
        Action::Substitute { n1, n2, sac } => {
            let pair = [n1.min(n2), n1.max(n2)];
            assert_eq!(pair, [end1.min(end2), end1.max(end2)], "par errado: {mv:?}");
            let mut after = b;
            make_sub(&mut after, WHITE, n1, n2, sac);
            assert!(has_win(&after, WHITE), "substituição não vence");
        }
        _ => panic!("esperava substituição vencedora, veio {mv:?}"),
    }
}

#[test]
fn internal_node_finds_immediate_substitution_outside_topk() {
    // Mesmo tipo de ameaça, mas pesquisada diretamente num ply interno:
    // o par vencedor fica fora do top-k e tem de ser injetado antes da poda.
    let mut b = [EMPTY; NN];
    for x in 1..=9usize {
        b[Pos::from_xy(x, 2).idx as usize] = WHITE;
    }
    b[Pos::from_xy(0, 2).idx as usize] = NEUTRAL;
    b[Pos::from_xy(10, 2).idx as usize] = NEUTRAL;
    for (x, y) in [(4usize, 5usize), (6, 5), (4, 7), (6, 7)] {
        b[Pos::from_xy(x, y).idx as usize] = WHITE;
    }
    for (x, y) in
        [(3usize, 5usize), (5, 5), (4, 4), (4, 6), (7, 5), (6, 4), (6, 6), (3, 7), (5, 7), (7, 7)]
    {
        b[Pos::from_xy(x, y).idx as usize] = NEUTRAL;
    }

    for mv in gen_moves_new(&b, WHITE, false) {
        let mut tmp = b;
        apply_action(&mut tmp, WHITE, mv);
        assert!(!has_win(&tmp, WHITE), "top-k interno incluiu {mv:?}");
    }

    let before = b;
    let mut tt = vec![TT_EMPTY_ENTRY; TT_SIZE];
    let mut ctx = SearchCtx {
        tt: &mut tt,
        age: 1,
        killers: [[0u32; 2]; MAX_PLY],
        history: [[0i32; NN]; 2],
        nodes: 0,
        deadline: now_ms() + 10_000.0,
        aborted: false,
    };
    let hash = full_hash(&b, WHITE);
    let score = negamax_tt(&mut b, hash, WHITE, 1, 3, -INF, INF, &mut ctx);

    assert!(!ctx.aborted);
    assert_eq!(score, WIN_SCORE);
    assert_eq!(b, before, "o scan tático interno alterou o tabuleiro");
}

// ------------------------------------------------------------------
// Duelo motor novo vs legado + latência + profundidade efetiva.
// Correr com: cargo test --release -- --ignored --nocapture
// ------------------------------------------------------------------

const DUEL_BUDGET_MS: u32 = 200;

/// Joga um jogo completo; devolve (pontos do motor novo, overshoot máx em ms).
fn play_duel_game(new_plays_black: bool, seed: u32) -> (f64, f64) {
    let mut board = [EMPTY; NN];
    let mut color = BLACK;
    let mut rng = Rng32::new(seed);
    let mut max_overshoot: f64 = 0.0;
    let mut moves_played = 0usize;

    loop {
        let is_new = (color == BLACK) == new_plays_black;
        let mut work = board;
        let t0 = now_ms();
        let action = if is_new {
            search_best(&mut work, color, 4, DUEL_BUDGET_MS, &mut rng)
        } else {
            search_best_legacy(&mut work, color, 4, DUEL_BUDGET_MS, &mut rng)
        };
        let dt = now_ms() - t0;
        max_overshoot = max_overshoot.max(dt - DUEL_BUDGET_MS as f64);

        let Some(mv) = action else {
            return (0.5, max_overshoot); // sem jogadas: empate
        };
        assert!(
            action_is_legal(&board, color, mv),
            "jogada ilegal no duelo ({})",
            if is_new { "novo" } else { "legado" }
        );
        apply_action(&mut board, color, mv);
        if has_win(&board, color) {
            return (if is_new { 1.0 } else { 0.0 }, max_overshoot);
        }
        moves_played += 1;
        if moves_played > 200 {
            return (0.5, max_overshoot);
        }
        color = other(color);
    }
}

/// Replay instrumentado de jogos do duelo: NEX_DUEL_GAMES="4,11" (índices
/// 0-based) imprime cada lance com as distâncias 0-1 de ambos os lados.
#[test]
#[ignore = "replay de diagnóstico; correr explicitamente com NEX_DUEL_GAMES"]
fn duel_replay_dump() {
    let spec = std::env::var("NEX_DUEL_GAMES").unwrap_or_default();
    for g in spec.split(',').filter_map(|s| s.trim().parse::<usize>().ok()) {
        let new_black = g % 2 == 0;
        let seed = 0xC0FFEE ^ (g as u32 * 2654435761);
        println!(
            "=== jogo {} (novo com {}) seed {seed} ===",
            g + 1,
            if new_black { "pretas" } else { "brancas" }
        );

        let mut board = [EMPTY; NN];
        let mut color = BLACK;
        let mut rng = Rng32::new(seed);
        let mut ply = 0usize;
        loop {
            let is_new = (color == BLACK) == new_black;
            let mut work = board;
            let action = if is_new {
                search_best(&mut work, color, 4, DUEL_BUDGET_MS, &mut rng)
            } else {
                search_best_legacy(&mut work, color, 4, DUEL_BUDGET_MS, &mut rng)
            };
            let Some(mv) = action else {
                println!("ply {ply}: sem jogadas — empate");
                break;
            };
            apply_action(&mut board, color, mv);
            let db = dist_min(&board, BLACK);
            let dw = dist_min(&board, WHITE);
            let desc = match mv {
                Action::Place { own, neutral } => format!(
                    "coloca própria ({},{}) neutra ({},{})",
                    own as usize / N,
                    own as usize % N,
                    neutral as usize / N,
                    neutral as usize % N
                ),
                Action::Substitute { n1, n2, sac } => format!(
                    "substitui n1 ({},{}) n2 ({},{}) sac ({},{})",
                    n1 as usize / N,
                    n1 as usize % N,
                    n2 as usize / N,
                    n2 as usize % N,
                    sac as usize / N,
                    sac as usize % N
                ),
                _ => "swap".into(),
            };
            println!(
                "ply {ply:3} {} ({}): {desc} | dB={db} dW={dw}",
                if is_new { "NOVO" } else { "LEG " },
                if color == BLACK { "pretas" } else { "brancas" },
            );
            if has_win(&board, color) {
                println!(
                    ">>> vence {} ({})",
                    if is_new { "NOVO" } else { "LEGADO" },
                    if color == BLACK { "pretas" } else { "brancas" }
                );
                break;
            }
            ply += 1;
            if ply > 200 {
                println!(">>> empate por limite de lances");
                break;
            }
            color = other(color);
        }
    }
}

#[test]
#[ignore = "duelo longo; correr explicitamente em --release"]
fn duel_new_vs_legacy_50_games() {
    let games = 50usize;
    let mut points = 0.0f64;
    let mut max_overshoot: f64 = 0.0;
    for g in 0..games {
        let new_black = g % 2 == 0;
        let (p, ov) = play_duel_game(new_black, 0xC0FFEE ^ (g as u32 * 2654435761));
        points += p;
        max_overshoot = max_overshoot.max(ov);
        println!(
            "jogo {:2}: novo com {} -> {:.1} pts (acum {:.1}), overshoot máx {:.0}ms",
            g + 1,
            if new_black { "pretas" } else { "brancas" },
            p,
            points,
            max_overshoot
        );
    }
    let winrate = points / games as f64;
    println!(
        "RESULTADO DUELO: {points:.1}/{games} pontos = {:.1}% | overshoot máximo {:.0}ms",
        winrate * 100.0,
        max_overshoot
    );
    assert!(winrate >= 0.65, "winrate do motor novo abaixo de 65%: {:.1}%", winrate * 100.0);
    assert!(max_overshoot <= 50.0, "jogada excedeu o budget em {max_overshoot:.0}ms (> 50ms)");
}

#[test]
#[ignore = "bench de nós; correr explicitamente em --release"]
fn bench_nodes_per_second() {
    let (mut board, color) = random_position(4242, 16);
    let mut tt = vec![TT_EMPTY_ENTRY; TT_SIZE];
    for depth in 2..=6u8 {
        let mut ctx = SearchCtx {
            tt: &mut tt,
            age: depth,
            killers: [[0u32; 2]; MAX_PLY],
            history: [[0i32; NN]; 2],
            nodes: 0,
            deadline: now_ms() + 60_000.0,
            aborted: false,
        };
        let hash = full_hash(&board, color);
        let t0 = now_ms();
        let s = negamax_tt(&mut board, hash, color, depth, 0, -INF, INF, &mut ctx);
        let dt = now_ms() - t0;
        println!(
            "depth {depth}: score {s}, nodes {}, {:.0}ms, {:.0} knodes/s",
            ctx.nodes,
            dt,
            ctx.nodes as f64 / dt.max(0.001)
        );
    }
}

#[test]
#[ignore = "medição de profundidade; correr explicitamente em --release"]
fn effective_depth_at_2000ms() {
    // Abertura e meio-jogo: profundidade completada com budget de 2000ms.
    for (label, plies) in [("abertura", 2usize), ("meio-jogo", 16), ("tardio", 30)] {
        let (mut board, color) = random_position(4242, plies);
        let (_, depth) = search_best_id(&mut board, color, 4, 2000).expect("sem jogada");
        println!("profundidade completa a 2000ms ({label}, {plies} plies): {depth}");
        assert!(depth >= 4, "profundidade {depth} < 4 em {label}");
    }
}
