use super::board::{adjacent, take_point, Board, FULL_MASK};

const STONE_RESERVE: u32 = 40;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Color {
    #[default]
    Black,
    White,
}

impl Color {
    pub fn other(self) -> Self {
        match self {
            Color::Black => Color::White,
            Color::White => Color::Black,
        }
    }
}

#[derive(Clone, Copy, Default)]
pub enum RulesVersion {
    #[default]
    Legacy,
    Crjm2027,
}

impl RulesVersion {
    fn exhausted(self, stones: u128) -> bool {
        matches!(self, Self::Crjm2027) && stones.count_ones() >= STONE_RESERVE
    }
}

#[derive(Clone, Copy, Default)]
pub struct State {
    pub black: u128,
    pub white: u128,
    pub to_play: Color,
    pub rules: RulesVersion,
    pub captured: bool,
}

impl State {
    pub fn empty(self) -> u128 {
        FULL_MASK & !(self.black | self.white)
    }

    pub fn stones(self, color: Color) -> u128 {
        match color {
            Color::Black => self.black,
            Color::White => self.white,
        }
    }

    pub fn place(self, point: u8) -> Self {
        let bit = 1u128 << point;
        let mut next = self;
        match self.to_play {
            Color::Black => next.black |= bit,
            Color::White => next.white |= bit,
        }
        next.to_play = self.to_play.other();
        next
    }

    pub fn apply_move(self, point: u8) -> Option<(Self, u8)> {
        let turn = Turn::new(self);
        let bit = 1u128 << point;
        if turn.legal & bit == 0 {
            return None;
        }
        let mut next = self.place(point);
        let mut captured = 0;
        if turn.captures & bit != 0 {
            for group in Groups::new(self.stones(next.to_play), self.empty()) {
                if group.liberties == bit {
                    captured |= group.stones;
                }
            }
            match next.to_play {
                Color::Black => next.black &= !captured,
                Color::White => next.white &= !captured,
            }
            next.captured = true;
        }
        // The final placement can win. The reserve is checked on the following turn.
        Some((next, captured.count_ones() as u8))
    }
}

#[derive(Clone, Copy)]
pub struct Group {
    pub stones: u128,
    pub liberties: u128,
}

pub fn connected(stones: u128, start: u128) -> u128 {
    let mut group = start;
    let mut frontier = adjacent(start) & stones & !start;
    while frontier != 0 {
        group |= frontier;
        frontier = adjacent(frontier) & stones & !group;
    }
    group
}

pub struct Groups {
    remaining: u128,
    empty: u128,
}

impl Groups {
    pub fn new(stones: u128, empty: u128) -> Self {
        Self {
            remaining: stones,
            empty,
        }
    }
}

impl Iterator for Groups {
    type Item = Group;

    fn next(&mut self) -> Option<Group> {
        if self.remaining == 0 {
            return None;
        }
        let start = self.remaining & self.remaining.wrapping_neg();
        let stones = connected(self.remaining, start);
        self.remaining ^= stones;
        Some(Group {
            stones,
            liberties: adjacent(stones) & self.empty,
        })
    }
}

#[derive(Default)]
struct Liberties {
    atari: u128,
    two: u128,
    connected_legal: u128,
}

impl Liberties {
    fn new(stones: u128, empty: u128) -> Self {
        let mut result = Self::default();
        for group in Groups::new(stones, empty) {
            match group.liberties.count_ones() {
                0 => (),
                1 => result.atari |= group.liberties,
                2 => {
                    result.two |= group.liberties;
                    result.connected_legal |= group.liberties;
                }
                _ => result.connected_legal |= group.liberties,
            }
        }
        result
    }
}

#[derive(Default)]
pub struct Turn {
    pub legal: u128,
    pub captures: u128,
    pub attacks: u128,
    pub own_atari: u128,
    pub next_player_exhausted: bool,
}

impl Turn {
    pub fn new(state: State) -> Self {
        let own = state.stones(state.to_play);
        if state.captured || state.rules.exhausted(own) {
            return Self::default();
        }
        let enemy = state.stones(state.to_play.other());
        let empty = state.empty();
        let enemy_libs = Liberties::new(enemy, empty);
        let own_libs = Liberties::new(own, empty);
        Self {
            // With a neighbouring empty point the new stone can breathe. Otherwise it
            // needs to capture or join a group that has a second liberty.
            legal: empty & adjacent(empty) | own_libs.connected_legal | enemy_libs.atari,
            captures: enemy_libs.atari,
            attacks: enemy_libs.two,
            own_atari: own_libs.atari,
            next_player_exhausted: state.rules.exhausted(enemy),
        }
    }

    pub fn safe_moves(&self, state: State, board: &Board) -> u128 {
        if self.captures != 0 {
            return self.captures;
        }
        if self.next_player_exhausted {
            return self.legal;
        }
        let mut candidates = match self.own_atari.count_ones() {
            0 => self.legal,
            1 => self.legal & self.own_atari,
            _ => 0,
        };
        let empty = state.empty();
        let own = state.stones(state.to_play);
        let mut safe = 0;
        while candidates != 0 {
            let point = take_point(&mut candidates);
            let bit = 1u128 << point;
            let neighbours = board.neigh[point as usize];
            let after = empty ^ bit;
            let mut liberties = neighbours & after;
            if liberties.count_ones() < 2 && neighbours & own != 0 {
                liberties |= adjacent(connected(own | bit, bit)) & after;
            }
            if liberties.count_ones() >= 2 {
                safe |= bit;
            }
        }
        safe
    }
}
