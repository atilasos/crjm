//! Bitboard search for 8×8 Dominório with iterative deepening and a transposition table.

mod bitboard;
mod engine;
mod eval;
mod tt;
mod zobrist;

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(s: &str);
    
    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen(js_namespace = Date)]
    fn now() -> f64;
}

#[cfg(not(target_arch = "wasm32"))]
fn now() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64() * 1000.0
}

/// Initialize panic hook for better error messages
#[wasm_bindgen(start)]
pub fn init() {
    #[cfg(feature = "console_error_panic_hook")]
    console_error_panic_hook::set_once();
}

/// Search result returned to JavaScript
#[wasm_bindgen]
pub struct SearchResult {
    pub best_move: i32,
    pub depth_reached: u32,
    pub nodes_searched: u64,
    pub elapsed_ms: f64,
    pub tt_hits: u64,
    pub tt_probes: u64,
    pub score: i32,
}

#[wasm_bindgen]
impl SearchResult {
    #[wasm_bindgen(getter)]
    pub fn pv(&self) -> Vec<i32> {
        vec![self.best_move]
    }
    
    #[wasm_bindgen(getter)]
    pub fn tt_hit_rate(&self) -> f64 {
        if self.tt_probes == 0 {
            0.0
        } else {
            self.tt_hits as f64 / self.tt_probes as f64
        }
    }
}

/// The AI engine instance (persistent across calls)
#[wasm_bindgen]
pub struct DominorioEngine {
    tt: tt::TranspositionTable,
    zobrist: zobrist::ZobristKeys,
    search_age: u8,
}

#[wasm_bindgen]
impl DominorioEngine {
    /// Create a new engine with specified TT size (in entries, power of 2)
    #[wasm_bindgen(constructor)]
    pub fn new(tt_size_bits: u32) -> DominorioEngine {
        let tt_size = 1usize << tt_size_bits.min(20); // Max 1M entries
        DominorioEngine {
            tt: tt::TranspositionTable::new(tt_size),
            zobrist: zobrist::ZobristKeys::new(),
            search_age: 0,
        }
    }
    
    /// Clear the transposition table
    pub fn clear_tt(&mut self) {
        self.tt.clear();
        self.search_age = 0;
    }
    
    pub fn search(
        &mut self,
        occupied_low: u32,
        occupied_high: u32,
        side: u8,
        time_budget_ms: f64,
        max_depth: u32,
        top_n: u32,
        score_delta: i32,
    ) -> SearchResult {
        let (occupied, side) = decode_position(occupied_low, occupied_high, side);
        self.search_age = self.search_age.wrapping_add(1);
        
        let deadline = now() + time_budget_ms;
        
        let mut searcher = engine::Searcher::new(
            &mut self.tt,
            &self.zobrist,
            self.search_age,
            deadline,
            max_depth,
        );
        
        let result = searcher.iterative_deepening(occupied, side, top_n, score_delta);
        
        SearchResult {
            best_move: result.best_move.map(|m| m as i32).unwrap_or(-1),
            depth_reached: result.depth_reached,
            nodes_searched: result.nodes_searched,
            elapsed_ms: now() - (deadline - time_budget_ms),
            tt_hits: result.tt_hits,
            tt_probes: result.tt_probes,
            score: result.score,
        }
    }
    
    /// Get the number of legal moves for a position
    pub fn count_moves(&self, occupied_low: u32, occupied_high: u32, side: u8) -> u32 {
        let (occupied, side) = decode_position(occupied_low, occupied_high, side);
        bitboard::count_moves(occupied, side)
    }
    
    /// Check if position is terminal (side to move has no moves)
    pub fn is_game_over(&self, occupied_low: u32, occupied_high: u32, side: u8) -> bool {
        self.count_moves(occupied_low, occupied_high, side) == 0
    }
    
    /// Evaluate position statically
    pub fn evaluate(&self, occupied_low: u32, occupied_high: u32, side: u8) -> i32 {
        let (occupied, side) = decode_position(occupied_low, occupied_high, side);
        eval::evaluate(occupied, side)
    }
}

fn decode_position(low: u32, high: u32, side: u8) -> (u64, bitboard::Side) {
    let occupied = (u64::from(high) << 32) | u64::from(low);
    let side = if side == 0 { bitboard::Side::Vertical } else { bitboard::Side::Horizontal };
    (occupied, side)
}

#[cfg(test)]
mod tests {
    #[test]
    #[ignore = "fixed-depth release benchmark"]
    fn bench_release_throughput() {
        let iterations = 40;
        let start = std::time::Instant::now();
        let mut nodes = 0;
        for _ in 0..iterations {
            let occupied = 0x0510_001a_3230_7080u64;
            let mut engine = DominorioEngine::new(14);
            let result = engine.search(occupied as u32, (occupied >> 32) as u32, 0, f64::INFINITY, 6, 0, 0);
            assert_eq!(result.depth_reached, 6);
            nodes += result.nodes_searched;
        }
        let elapsed = start.elapsed().as_nanos();
        println!("throughput\tdominorio depth 6\t{nodes}\t{elapsed}\t{iterations}");
    }

    use super::*;
    
    #[test]
    fn test_engine_creation() {
        let engine = DominorioEngine::new(16);
        assert_eq!(engine.count_moves(0, 0, 0), 56); // Vertical has 56 moves on empty board
        assert_eq!(engine.count_moves(0, 0, 1), 56); // Horizontal has 56 moves on empty board
    }
    
    #[test]
    fn test_game_over() {
        let engine = DominorioEngine::new(16);
        // Empty board is not game over
        assert!(!engine.is_game_over(0, 0, 0));
        assert!(!engine.is_game_over(0, 0, 1));
    }
}


