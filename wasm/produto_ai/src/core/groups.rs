use super::board::{bit, Board, CELLS};

fn visit_components(mut remaining: u64, board: &Board, mut visit: impl FnMut(u64)) {
    while remaining != 0 {
        let start = remaining & remaining.wrapping_neg();
        let mut stack = start;
        let mut group = start;
        remaining ^= start;
        while stack != 0 {
            let neighbours = board.neighbours[stack.trailing_zeros() as usize] & remaining;
            stack = (stack & (stack - 1)) | neighbours;
            group |= neighbours;
            remaining ^= neighbours;
        }
        visit(group);
    }
}

pub(super) fn visit_group_sizes(mask: u64, board: &Board, mut visit: impl FnMut(u8)) {
    visit_components(mask, board, |group| visit(group.count_ones() as u8));
}

pub(super) fn update_top_two((first, second): &mut (u8, u8), size: u8) {
    if size > *first {
        *second = *first;
        *first = size;
    } else {
        *second = (*second).max(size);
    }
}

#[cfg(test)]
fn group_sizes(mask: u64, board: &Board) -> Vec<u8> {
    let mut sizes = Vec::new();
    visit_group_sizes(mask, board, |size| sizes.push(size));
    sizes
}

/// Grupos incrementais por union-find para uma cor.
/// Uniões por tamanho mantêm caminhos curtos e permitem desfazer uma colocação.
/// Evita recomputar o flood-fill completo em cada nó da pesquisa.
#[derive(Clone, Debug)]
pub struct GroupsInc {
    parent: [u8; CELLS],
    size: [u8; CELLS],
    pub mask: u64,
    pub groups: u8,
    roots: u64,
}

pub(super) struct GroupUndo {
    roots: u64,
    index: u8,
    merges: [(u8, u8, u8); 6],
    len: usize,
}

impl GroupsInc {
    pub fn new() -> Self {
        Self {
            parent: std::array::from_fn(|i| i as u8),
            size: [0u8; CELLS],
            mask: 0,
            groups: 0,
            roots: 0,
        }
    }

    pub fn from_mask(mask: u64, board: &Board) -> Self {
        let mut g = Self::new();
        let mut tmp = mask;
        while tmp != 0 {
            let idx = tmp.trailing_zeros() as usize;
            tmp &= !bit(idx);
            g.add(idx, board);
        }
        g
    }

    fn find(&self, mut i: usize) -> usize {
        while self.parent[i] as usize != i {
            i = self.parent[i] as usize;
        }
        i
    }

    /// Adiciona uma pedra desta cor na casa `idx` (tem de estar fora de `mask`).
    pub fn add(&mut self, idx: usize, board: &Board) {
        self.add_reversible(idx, board);
    }

    pub(super) fn add_reversible(&mut self, idx: usize, board: &Board) -> GroupUndo {
        debug_assert!((self.mask & bit(idx)) == 0);
        let mut undo = GroupUndo { roots: self.roots, index: idx as u8, merges: [(0, 0, 0); 6], len: 0 };
        let mut neigh = board.neighbours[idx] & self.mask;
        self.mask |= bit(idx);
        self.roots |= bit(idx);
        self.parent[idx] = idx as u8;
        self.size[idx] = 1;
        self.groups += 1;
        let mut root = idx;
        while neigh != 0 {
            let j = neigh.trailing_zeros() as usize;
            neigh &= neigh - 1;
            let other = self.find(j);
            if root == other {
                continue;
            }
            let (big, small) = if self.size[root] >= self.size[other] { (root, other) } else { (other, root) };
            undo.merges[undo.len] = (big as u8, small as u8, self.size[big]);
            undo.len += 1;
            self.parent[small] = big as u8;
            self.size[big] += self.size[small];
            self.roots &= !bit(small);
            self.groups -= 1;
            root = big;
        }
        undo
    }

    pub(super) fn undo(&mut self, undo: GroupUndo) {
        for &(big, small, size) in undo.merges[..undo.len].iter().rev() {
            self.size[big as usize] = size;
            self.parent[small as usize] = small;
        }
        self.roots = undo.roots;
        self.mask &= !bit(undo.index as usize);
        self.groups = self.roots.count_ones() as u8;
    }

    pub fn count(&self) -> u32 {
        self.mask.count_ones()
    }

    /// Tamanhos dos dois maiores grupos (0 quando não existem).
    pub fn top2(&self) -> (u8, u8) {
        let mut top = (0, 0);
        let mut roots = self.roots;
        while roots != 0 {
            update_top_two(&mut top, self.size[roots.trailing_zeros() as usize]);
            roots &= roots - 1;
        }
        top
    }

    pub fn product(&self) -> u32 {
        let (first, second) = self.top2();
        u32::from(first) * u32::from(second)
    }
}

impl Default for GroupsInc {
    fn default() -> Self {
        Self::new()
    }
}

pub fn component_ids(mask: u64, board: &Board) -> [u8; CELLS] {
    let mut ids = [0; CELLS];
    let mut next = 1;
    visit_components(mask, board, |mut group| {
        while group != 0 {
            ids[group.trailing_zeros() as usize] = next;
            group &= group - 1;
        }
        next += 1;
    });
    ids
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::board::FULL_MASK;

    fn splitmix(state: &mut u64) -> u64 {
        *state = state.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = *state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    fn top2_ref(mask: u64, board: &Board) -> (u8, u8, usize) {
        let mut sizes = group_sizes(mask, board);
        sizes.sort_unstable_by(|a, b| b.cmp(a));
        let n = sizes.len();
        (
            sizes.first().copied().unwrap_or(0),
            sizes.get(1).copied().unwrap_or(0),
            n,
        )
    }

    #[test]
    fn groups_inc_matches_flood_fill_on_random_masks() {
        let board = Board::new();
        let mut rng = 0xdead_beefu64;
        for _ in 0..500 {
            let mask = splitmix(&mut rng) & FULL_MASK;
            let g = GroupsInc::from_mask(mask, &board);
            let (t1, t2, n) = top2_ref(mask, &board);
            assert_eq!(g.top2(), (t1, t2), "top2 divergente para mask={mask:#x}");
            assert_eq!(g.groups as usize, n, "nº grupos divergente para mask={mask:#x}");
            assert_eq!(g.count(), mask.count_ones());
        }
    }

    #[test]
    fn groups_inc_incremental_add_matches_rebuild() {
        let board = Board::new();
        let mut rng = 42u64;
        for _ in 0..50 {
            let mut g = GroupsInc::new();
            let mut mask = 0u64;
            for _ in 0..40 {
                let idx = (splitmix(&mut rng) % 61) as usize;
                if (mask & bit(idx)) != 0 {
                    continue;
                }
                mask |= bit(idx);
                g.add(idx, &board);
                let rebuilt = GroupsInc::from_mask(mask, &board);
                assert_eq!(g.top2(), rebuilt.top2());
                assert_eq!(g.groups, rebuilt.groups);
            }
        }
    }
}
