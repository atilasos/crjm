// Regras do Atari Go (primeira captura, 9×9) e solver de sequências forçadas.
// Usado por verify.mjs para confirmar todos os esquemas do guia «Vencer o Mestre».
//
// Convenções (iguais às do portal): colunas A–I da esquerda para a direita (a letra I
// é usada), linhas 1–9 de baixo para cima; índice = linha*9+coluna com linha 0 = fila 9.
// Cores: 0 vazio, 1 Pretas (X), 2 Brancas (O).

export const N = 9;
const COLS = 'ABCDEFGHI';

export function idx(coord) {
  const col = COLS.indexOf(coord[0]);
  const rank = Number(coord.slice(1));
  if (col < 0 || !(rank >= 1 && rank <= 9)) throw new Error(`coordenada inválida: ${coord}`);
  return (9 - rank) * 9 + col;
}

export function name(i) {
  return COLS[i % 9] + (9 - Math.floor(i / 9));
}

export const NB = Array.from({ length: 81 }, (_, i) => {
  const r = Math.floor(i / 9), c = i % 9, out = [];
  if (r > 0) out.push(i - 9);
  if (r < 8) out.push(i + 9);
  if (c > 0) out.push(i - 1);
  if (c < 8) out.push(i + 1);
  return out;
});

/** rows: 9 strings (fila 9 primeiro) com '.', 'X', 'O'. */
export function parseBoard(rows) {
  if (rows.length !== 9 || rows.some((r) => r.length !== 9)) throw new Error('tabuleiro tem de ter 9×9');
  const b = new Int8Array(81);
  rows.forEach((row, r) => [...row].forEach((ch, c) => {
    if (ch === 'X') b[r * 9 + c] = 1;
    else if (ch === 'O') b[r * 9 + c] = 2;
    else if (ch !== '.') throw new Error(`símbolo inválido: ${ch}`);
  }));
  return b;
}

export function from81(s) {
  const b = new Int8Array(81);
  for (let i = 0; i < 81; i++) b[i] = Number(s[i]);
  return b;
}

export const to81 = (b) => Array.from(b).join('');
export const colorOf = (ch) => (ch === 'X' ? 1 : 2);

export function groupAt(b, i) {
  const color = b[i];
  if (!color) return null;
  const stones = [i], seen = new Set([i]), libs = new Set();
  for (let k = 0; k < stones.length; k++) {
    for (const n of NB[stones[k]]) {
      if (b[n] === 0) libs.add(n);
      else if (b[n] === color && !seen.has(n)) { seen.add(n); stones.push(n); }
    }
  }
  return { color, stones, libs };
}

export function groups(b, color) {
  const seen = new Set(), out = [];
  for (let i = 0; i < 81; i++) {
    if (b[i] === color && !seen.has(i)) {
      const g = groupAt(b, i);
      g.stones.forEach((s) => seen.add(s));
      out.push(g);
    }
  }
  return out;
}

/** Devolve null se a jogada for ilegal; senão { board, captured }. */
export function play(b, i, color) {
  if (b[i] !== 0) return null;
  const nb = Int8Array.from(b);
  nb[i] = color;
  const captured = [];
  for (const n of NB[i]) {
    if (nb[n] === 3 - color) {
      const g = groupAt(nb, n);
      if (g.libs.size === 0) for (const s of g.stones) { if (nb[s]) { nb[s] = 0; captured.push(s); } }
    }
  }
  if (captured.length === 0 && groupAt(nb, i).libs.size === 0) return null; // suicídio
  return { board: nb, captured };
}

export function legalMoves(b, color) {
  const out = [];
  for (let i = 0; i < 81; i++) if (b[i] === 0 && play(b, i, color)) out.push(i);
  return out;
}

/** Jogadas de `color` que capturam já. */
export function captures(b, color) {
  const out = new Set();
  for (const g of groups(b, 3 - color)) if (g.libs.size === 1) out.add([...g.libs][0]);
  return [...out];
}

// ---------------------------------------------------------------------------
// Solver de cadeias de atari: o atacante só joga capturas ou ataris; o defensor
// experimenta TODAS as respostas legais. É correto (uma vitória encontrada é
// mesmo forçada) mas incompleto (não vê vitórias que exijam jogadas calmas).
// plies = meios-lances até à captura, incluindo-a (1 = captura já; 3 = atari,
// resposta, captura; uma escada com k ataris precisa de 2k+1).
// ---------------------------------------------------------------------------

function atariMoves(b, att) {
  const out = new Set();
  for (const g of groups(b, 3 - att)) if (g.libs.size === 2) for (const l of g.libs) out.add(l);
  return [...out];
}

export function attackerWins(b, att, plies, memo = new Map()) {
  if (plies < 1) return false;
  if (captures(b, att).length) return true;
  if (plies < 3) return false;
  const key = `a${att}${plies}${to81(b)}`;
  if (memo.has(key)) return memo.get(key);
  let res = false;
  for (const m of atariMoves(b, att)) {
    const r = play(b, m, att);
    if (!r) continue;
    if (!defenderEscapes(r.board, att, plies - 1, memo)) { res = true; break; }
  }
  memo.set(key, res);
  return res;
}

export function defenderEscapes(b, att, plies, memo = new Map()) {
  const def = 3 - att;
  if (captures(b, def).length) return true; // o defensor captura primeiro
  const moves = legalMoves(b, def);
  if (moves.length === 0) return true; // sem lance legal: empate, não é vitória do atacante
  for (const m of moves) {
    const r = play(b, m, def);
    if (!attackerWins(r.board, att, plies - 1, memo)) return true;
  }
  return false;
}

/** Primeiras jogadas (captura ou atari) que ganham à força em ≤ plies. */
export function winningChainMoves(b, att, plies) {
  const caps = captures(b, att);
  if (caps.length) return caps.sort((x, y) => x - y);
  if (plies < 3) return [];
  const memo = new Map(), out = [];
  for (const m of atariMoves(b, att)) {
    const r = play(b, m, att);
    if (r && !defenderEscapes(r.board, att, plies - 1, memo)) out.push(m);
  }
  return out.sort((x, y) => x - y);
}

/** Menor n.º de meios-lances em que `att` (a jogar) ganha por cadeia; null se não ganhar até max. */
export function chainDepth(b, att, max = 15) {
  for (let p = 1; p <= max; p += 2) if (attackerWins(b, att, p)) return p;
  return null;
}

/**
 * Jogada calma `m` de `att` que ganha: não captura nem dá atari; depois dela, o adversário não captura e,
 * contra QUALQUER resposta legal, `att` tem cadeia de atari vencedora em ≤ chainPlies.
 */
export function quietMoveWins(b, att, m, chainPlies) {
  const r = play(b, m, att);
  if (!r || r.captured.length) return false;
  if (groups(r.board, 3 - att).some((g) => g.libs.size === 1)) return false; // dá atari: não é uma jogada calma
  return !defenderEscapes(r.board, att, chainPlies + 1);
}

/** Todas as jogadas calmas vencedoras (ver quietMoveWins), excluindo capturas/ataris vencedores. */
export function winningQuietMoves(b, att, chainPlies) {
  return legalMoves(b, att).filter((m) => quietMoveWins(b, att, m, chainPlies));
}

/** Jogadas de `def` (a jogar) depois das quais `att` não tem cadeia vencedora em ≤ plies e `def` não fica capturável. */
export function defencesAgainstChain(b, def, plies) {
  const att = 3 - def;
  const caps = captures(b, def);
  if (caps.length) return caps; // capturar ganha já
  return legalMoves(b, def).filter((m) => {
    const r = play(b, m, def);
    return !attackerWins(r.board, att, plies);
  });
}

export function stoneCount(b) {
  let x = 0, o = 0;
  for (const v of b) { if (v === 1) x++; else if (v === 2) o++; }
  return { x, o };
}

export function ascii(b) {
  const rows = [];
  for (let r = 0; r < 9; r++) {
    let s = `${9 - r} `;
    for (let c = 0; c < 9; c++) s += ' .XO'[b[r * 9 + c] + 1];
    rows.push(s);
  }
  rows.push('  ABCDEFGHI');
  return rows.join('\n');
}

/**
 * Linha principal de uma vitória por cadeia: o atacante joga o lance vencedor mais rápido,
 * o defensor a resposta que mais prolonga. Devolve lista de índices (acaba na captura) ou null.
 */
export function chainLine(b, att, max = 15) {
  const d = chainDepth(b, att, max);
  if (d === null) return null;
  const caps = captures(b, att);
  if (caps.length) return [caps[0]];
  for (const m of atariMoves(b, att)) {
    const r = play(b, m, att);
    if (!r || defenderEscapes(r.board, att, d - 1)) continue;
    let best = null;
    for (const dm of legalMoves(r.board, 3 - att)) {
      const r2 = play(r.board, dm, 3 - att);
      const rest = chainLine(r2.board, att, d - 2);
      if (rest && (!best || rest.length > best.rest.length)) best = { dm, rest };
    }
    return best ? [m, best.dm, ...best.rest] : [m];
  }
  return null;
}

/** Jogadas de `color` que não deixam nenhum grupo próprio em atari (legais, sem captura). */
export function safeMoves(b, color) {
  return legalMoves(b, color).filter((m) => {
    const r = play(b, m, color);
    return r.captured.length === 0 && groups(r.board, color).every((g) => g.libs.size >= 2);
  });
}

/**
 * Pontos seguros de `color` (a definição da lição 7): depois da jogada nenhum grupo próprio fica em atari
 * e o adversário não tem captura forçada em 3 meios-lances (atari sem fuga).
 */
export function solidMoves(b, color) {
  return safeMoves(b, color).filter((m) => !attackerWins(play(b, m, color).board, 3 - color, 3));
}
