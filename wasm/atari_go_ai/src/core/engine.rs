use super::board::Board;
use super::rng::SplitMix64;
use super::rules::{Color, RulesVersion, State};
use super::search::{search_best_move, SearchStats};

pub struct Engine {
    pub board: Board,
    pub state: State,
    pub last_stats: SearchStats,
    rng: SplitMix64,
}

impl Engine {
    pub fn new(seed: u64) -> Self {
        Self {
            board: Board::new(),
            state: State::default(),
            last_stats: SearchStats::default(),
            rng: SplitMix64::new(seed ^ 0xC001_D00D_1234_5678),
        }
    }

    pub fn set_seed(&mut self, seed: u64) {
        self.rng = SplitMix64::new(seed ^ 0xC001_D00D_1234_5678);
    }

    pub fn set_rules_version(&mut self, version: u8) {
        self.state.rules = match version {
            1 => RulesVersion::Crjm2027,
            _ => RulesVersion::Legacy,
        };
    }

    pub fn set_position(&mut self, black: u128, white: u128, to_play: Color) {
        self.state = State {
            black,
            white,
            to_play,
            captured: false,
            ..self.state
        };
    }

    pub fn best_move(&mut self, time_ms: u32, level: u8, now_ms: impl Fn() -> f64) -> i32 {
        let (point, stats) = search_best_move(
            self.state,
            time_ms,
            level.clamp(1, 5),
            &self.board,
            &now_ms,
            &mut self.rng,
        );
        self.last_stats = stats;
        point.map_or(-1, i32::from)
    }
}
