// Escada de heurísticas H1–H4 para Atari Go 9×9 (regras crjm-2027).
// Cada bot é determinístico dado o seed. Captura = vitória imediata, por isso
// as pesquisas não precisam de remover pedras: "capturar" termina o jogo.
export const N = 9;
export const NB = Array.from({ length: 81 }, (_, p) => {
  const r = Math.floor(p / 9), c = p % 9, a = [];
  if (r > 0) a.push(p - 9);
  if (r < 8) a.push(p + 9);
  if (c > 0) a.push(p - 1);
  if (c < 8) a.push(p + 1);
  return a;
});
const NB8 = Array.from({ length: 81 }, (_, p) => {
  const r = Math.floor(p / 9), c = p % 9, a = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && rr < 9 && cc >= 0 && cc < 9) a.push(rr * 9 + cc);
  }
  return a;
});
const cheb = (a, b) => Math.max(Math.abs(Math.floor(a / 9) - Math.floor(b / 9)), Math.abs((a % 9) - (b % 9)));

// ---- grupos -------------------------------------------------------------
export function analyse(board) {
  const gid = new Int16Array(81).fill(-1);
  const groups = [];
  for (let p = 0; p < 81; p++) {
    if (!board[p] || gid[p] >= 0) continue;
    const color = board[p];
    const g = { id: groups.length, color, stones: [p], libs: new Set() };
    gid[p] = g.id;
    for (let i = 0; i < g.stones.length; i++) {
      for (const q of NB[g.stones[i]]) {
        if (!board[q]) g.libs.add(q);
        else if (board[q] === color && gid[q] < 0) { gid[q] = g.id; g.stones.push(q); }
      }
    }
    groups.push(g);
  }
  return { gid, groups, board };
}

// Jogar p por `side`. Devolve null (ilegal), 'capture' (vitória) ou o novo tabuleiro.
export function tryPlay(board, side, p) {
  if (board[p]) return null;
  const opp = 3 - side;
  const b = board.slice();
  b[p] = side;
  // captura: algum grupo adversário vizinho sem liberdades
  for (const q of NB[p]) {
    if (b[q] === opp && libCount(b, q) === 0) return 'capture';
  }
  if (libCount(b, p) === 0) return null;
  return b;
}
function libCount(b, p) {
  const color = b[p], seen = [p], mark = new Set([p]), libs = new Set();
  for (let i = 0; i < seen.length; i++) {
    for (const q of NB[seen[i]]) {
      if (!b[q]) libs.add(q);
      else if (b[q] === color && !mark.has(q)) { mark.add(q); seen.push(q); }
    }
  }
  return libs.size;
}
export const key = (b) => String.fromCharCode(...b);

// ---- pesquisa de cadeias de ataris (atacante existencial / defensor universal)
export class Searcher {
  constructor(nodeCap = 60000) { this.nodeCap = nodeCap; this.nodes = 0; this.capped = false; this.capHits = 0; this.memo = new Map(); }
  reset() { this.nodes = 0; this.capped = false; this.memo.clear(); }
  // `side` joga; plies inclui o lance de captura final.
  wins(board, side, att, plies) {
    const k = key(board) + side + att + plies;
    const hit = this.memo.get(k);
    if (hit !== undefined) return hit;
    if (++this.nodes > this.nodeCap) { if (!this.capped) this.capHits++; this.capped = true; return false; }
    const r = this._wins(board, side, att, plies);
    this.memo.set(k, r);
    return r;
  }
  _wins(board, side, att, plies) {
    const A = analyse(board);
    const opp = 3 - side;
    const canCapture = A.groups.some((g) => g.color === opp && g.libs.size === 1);
    if (side === att) {
      if (canCapture) return true;
      if (plies < 3) return false;
      const tried = new Set();
      for (const g of A.groups) {
        if (g.color !== opp || g.libs.size !== 2) continue;
        for (const p of g.libs) {
          if (tried.has(p)) continue;
          tried.add(p);
          const nb = tryPlay(board, side, p);
          if (!nb || nb === 'capture') continue;
          if (this.wins(nb, opp, att, plies - 1)) return true;
        }
      }
      return false;
    }
    // defensor
    if (canCapture) return false;
    const atari = A.groups.filter((g) => g.color === side && g.libs.size === 1);
    if (!atari.length) return false;
    if (plies < 2) return false;
    const replies = new Set();
    for (const g of atari) for (const p of g.libs) replies.add(p);
    for (const p of replies) {
      const nb = tryPlay(board, side, p);
      if (!nb || nb === 'capture') continue;
      if (!this.wins(nb, opp, att, plies - 1)) return false;
    }
    return true;
  }
  // Primeiro lance da cadeia vencedora mais curta (profundidade iterativa), ou -1.
  chainMove(board, att, maxPlies) {
    const A = analyse(board);
    const opp = 3 - att;
    for (const g of A.groups) if (g.color === opp && g.libs.size === 1) return [...g.libs][0];
    for (let d = 3; d <= maxPlies; d += 2) {
      const tried = new Set();
      for (const g of A.groups) {
        if (g.color !== opp || g.libs.size !== 2) continue;
        for (const p of g.libs) {
          if (tried.has(p)) continue;
          tried.add(p);
          const nb = tryPlay(board, att, p);
          if (!nb || nb === 'capture') continue;
          if (this.wins(nb, opp, att, d - 1)) return p;
        }
      }
    }
    return -1;
  }
}

// ---- PRNG ---------------------------------------------------------------
export function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let v = Math.imul(s ^ (s >>> 15), s | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- posição estática ---------------------------------------------------
function posScore(board, side, p) {
  const r = Math.floor(p / 9), c = p % 9;
  const d = Math.min(r, c, 8 - r, 8 - c); // 0 = 1.ª linha
  let s = -(Math.abs(r - 4) + Math.abs(c - 4));
  s += d === 0 ? -100 : d === 1 ? -3 : 3; // 3.ª–5.ª linha preferidas
  for (const q of NB[p]) if (board[q] === side) s += 2;           // ligação sólida
  for (const q of NB8[p]) if (board[q] === side && !NB[p].includes(q)) s += 2; // diagonal
  return s;
}

export const BOT_RULES = {
  H1: [
    '1. Se podes capturar, captura.',
    '2. Se um grupo teu está em atari, salva-o (a extensão que lhe dá mais liberdades).',
    '3. Nunca jogues um lance após o qual o adversário possa capturar (auto-atari ou outro grupo teu em atari), salvo se não houver outro lance legal.',
    '4. Caso contrário, joga um lance seguro à sorte (seed registado).',
  ],
  H2: [
    'H1 passos 1–3 +',
    '4. Contar liberdades: encontra o grupo mais fraco de cada lado (menos liberdades; empate: o maior).',
    '   Se o teu mais fraco tem ≤ liberdades que o do adversário: joga o lance seguro que dá mais liberdades ao teu grupo mais fraco.',
    '   Senão: joga o lance seguro que deixa o grupo mais fraco do adversário com menos liberdades, de preferência com a pedra jogada com ≥3 liberdades.',
    '   Desempates/aberturas: 3.ª–5.ª linha, perto do centro, ligado ou na diagonal das tuas pedras; evita a 1.ª linha.',
  ],
  H3: [
    'H2 +',
    'a. Antes do passo 4: lê cadeias de ataris (só joga ataris; o defensor tenta todas as respostas; ≤9 meios-lances incl. a captura). Se ganhas, joga-a.',
    'b. Se o adversário tem uma cadeia vencedora (≤9), joga um lance seguro após o qual essa cadeia deixa de existir (verificado por nova pesquisa).',
    'c. «Não dês atari à toa»: no passo 4 exclui ataris que deixem a pedra jogada (ou um grupo teu vizinho) com ≤2 liberdades.',
  ],
  H4: [
    'H3 +',
    'd. Ameaça dupla: se não há cadeia vencedora, procura um lance calmo e seguro (a ≤2 casas de pedras existentes) que crie uma cadeia vencedora (≤7 meios-lances) tal que, após QUALQUER resposta do adversário, ainda tenho uma cadeia (≤7). Joga-o.',
    'e. Evita lances calmos que dêem ao adversário uma ameaça dupla igual (olhar 1 lance à frente nos 8 melhores candidatos), se houver alternativa.',
  ],
};

// ---- bot ----------------------------------------------------------------
export class Bot {
  constructor(level, seed, opts = {}) {
    this.level = level; // 1..4
    this.rng = mulberry(seed);
    this.search = new Searcher(opts.nodeCap ?? 60000);
    this.stats = { moves: 0, rule: {}, capped: 0, maxMs: 0, totalMs: 0 };
    this.msCap = opts.msCap ?? 4000;
    this.D = { chain: opts.chain ?? 9, threat: opts.threat ?? 7, top: opts.top ?? 8 };
    this.t0 = 0;
  }
  note(rule) { this.stats.rule[rule] = (this.stats.rule[rule] ?? 0) + 1; }
  pick(arr) { return arr[Math.floor(this.rng() * arr.length)]; }

  // state: {board, side, spent?}. legalMoves: lista de lances legais (do referee).
  choose(state, legalMoves) {
    this.t0 = performance.now();
    const m = this._choose(state, legalMoves);
    const ms = performance.now() - this.t0;
    this.stats.moves++; this.stats.totalMs += ms; this.stats.maxMs = Math.max(this.stats.maxMs, ms);
    this.stats.capped = this.search.capHits;
    return m;
  }
  timeUp() { return performance.now() - this.t0 > this.msCap; }

  _choose(state, legalMoves) {
    const { board, side } = state;
    const me = side, opp = 3 - side;
    const A = analyse(board);
    const legalSet = new Set(legalMoves);
    // 1. capturar
    const caps = [...new Set(A.groups.filter((g) => g.color === opp && g.libs.size === 1).map((g) => [...g.libs][0]))].filter((p) => legalSet.has(p));
    if (caps.length) { this.note('1-capturar'); return this.pick(caps); }
    // lances seguros: após o lance o adversário não pode capturar
    const after = new Map();
    const safe = [];
    for (const p of legalMoves) {
      const nb = tryPlay(board, me, p);
      if (!nb || nb === 'capture') continue;
      const B = analyse(nb);
      after.set(p, { nb, B });
      if (!B.groups.some((g) => g.color === me && g.libs.size === 1)) safe.push(p);
    }
    const myAtari = A.groups.filter((g) => g.color === me && g.libs.size === 1);
    // 2. salvar
    if (myAtari.length && safe.length) {
      let best = [], bl = -1;
      for (const p of safe) {
        const { nb, B } = after.get(p);
        const lib = B.groups[B.gid[p]].libs.size;
        if (lib > bl) { bl = lib; best = [p]; } else if (lib === bl) best.push(p);
      }
      this.note('2-salvar');
      return this.pick(best);
    }
    if (!safe.length) { this.note('3-nada-seguro'); return this.pick(legalMoves); }
    if (this.level === 1) { this.note('4-aleatorio'); return this.pick(safe); }

    // H3+: cadeias
    if (this.level >= 3) {
      this.search.reset();
      const mv = this.search.chainMove(board, me, this.D.chain);
      if (mv >= 0 && legalSet.has(mv)) { this.note('a-cadeia-minha'); return mv; }
      // cadeia do adversário: simular que ele joga a seguir
      const oppChain = this.search.chainMove(board, opp, this.D.chain) >= 0;
      if (oppChain) {
        const fixes = safe.filter((p) => {
          this.search.reset();
          return !this.search.wins(after.get(p).nb, opp, opp, this.D.chain);
        });
        if (fixes.length) {
          this.note('b-cortar-cadeia');
          return this.rank(state, A, fixes, after)[0];
        }
        this.note('b-sem-defesa');
      }
    }
    // H4: ameaça dupla
    if (this.level >= 4) {
      const dt = this.doubleThreat(state, A, safe, after);
      if (dt >= 0) { this.note('d-ameaca-dupla'); return dt; }
    }
    // passo 4 (H2/H3/H4)
    let cands = safe;
    if (this.level >= 3) {
      const calm = safe.filter((p) => !this.silly(state, after.get(p), p));
      if (calm.length) cands = calm; else this.note('c-sem-alternativa');
    }
    const ranked = this.rank(state, A, cands, after);
    if (this.level >= 4) {
      for (const p of ranked.slice(0, this.D.top)) {
        if (this.timeUp()) break;
        if (!this.allowsDouble(state, after.get(p).nb)) {
          if (p !== ranked[0]) this.note('e-evitar-ameaca-dupla');
          this.note('4-contar-liberdades');
          return p;
        }
      }
      this.note('e-sem-alternativa');
    }
    this.note('4-contar-liberdades');
    return ranked[0];
  }

  // atari desnecessário: o lance dá atari mas deixa a pedra/grupo vizinho com ≤2 liberdades
  silly(state, a, p) {
    const { B } = a;
    const opp = 3 - state.side;
    if (!B.groups.some((g) => g.color === opp && g.libs.size === 1)) return false;
    const mine = new Set([B.gid[p]]);
    for (const q of NB8[p]) if (B.board[q] === state.side) mine.add(B.gid[q]);
    return [...mine].some((id) => B.groups[id].libs.size <= 2);
  }

  // Ordena os lances seguros por «contar liberdades» (melhor primeiro; empates aleatórios, semeados).
  rank(state, A, cands, after) {
    const me = state.side, opp = 3 - me;
    const weak = (color) => {
      let w = null;
      for (const g of A.groups) {
        if (g.color !== color) continue;
        if (!w || g.libs.size < w.libs.size || (g.libs.size === w.libs.size && g.stones.length > w.stones.length)) w = g;
      }
      return w;
    };
    const mw = weak(me), ow = weak(opp);
    const opening = !mw || !ow;
    const defend = !opening && mw.libs.size <= ow.libs.size;
    const hasOther = cands.some((p) => Math.min(Math.floor(p / 9), p % 9, 8 - Math.floor(p / 9), 8 - (p % 9)) > 0);
    const scored = cands.map((p) => {
      const { B } = after.get(p);
      const line1 = Math.min(Math.floor(p / 9), p % 9, 8 - Math.floor(p / 9), 8 - (p % 9)) === 0;
      const pl = B.groups[B.gid[p]].libs.size;
      const pos = posScore(B.board, me, p) + (hasOther && line1 ? -1000 : 0);
      let primary;
      if (opening) primary = [0, 0];
      else if (defend) primary = [B.groups[B.gid[mw.stones[0]]].libs.size, 0];
      else primary = [pl >= 3 ? 1 : 0, -B.groups[B.gid[ow.stones[0]]].libs.size];
      return { p, s: [...primary, pos, this.rng()] };
    });
    scored.sort((x, y) => { for (let i = 0; i < x.s.length; i++) if (x.s[i] !== y.s[i]) return y.s[i] - x.s[i]; return 0; });
    return scored.map((x) => x.p);
  }

  // Lances calmos candidatos: ≤2 casas de pedras (de qualquer cor), seguros, sem dar atari.
  quietCandidates(board, side, legalSet = null) {
    const stones = [];
    for (let p = 0; p < 81; p++) if (board[p]) stones.push(p);
    const out = [];
    const A = analyse(board);
    for (let p = 0; p < 81; p++) {
      if (board[p]) continue;
      if (!stones.some((s) => cheb(s, p) <= 2)) continue;
      if (legalSet && !legalSet.has(p)) continue;
      const nb = tryPlay(board, side, p);
      if (!nb || nb === 'capture') continue;
      const B = analyse(nb);
      if (B.groups.some((g) => g.color === side && g.libs.size === 1)) continue; // inseguro
      if (B.groups.some((g) => g.color !== side && g.libs.size === 1)) continue; // não é calmo (atari)
      out.push({ p, nb });
    }
    return out;
  }

  // «atacante» ameaça cadeia ≤plies após o lance quieto q (nb = tabuleiro após q, adversário a jogar) de tal modo
  // que qualquer resposta do adversário deixa ainda uma cadeia.
  undefendable(nb, att, plies) {
    const def = 3 - att;
    this.search.reset();
    if (!this.search.wins(nb, att, att, plies)) return false; // sem ameaça (se o adversário passasse)
    for (let r = 0; r < 81; r++) {
      if (nb[r]) continue;
      const nb2 = tryPlay(nb, def, r);
      if (!nb2) continue;
      if (nb2 === 'capture') return false;
      if (!this.search.wins(nb2, att, att, plies)) return false;
    }
    return true;
  }

  doubleThreat(state, A, safe, after) {
    const me = state.side;
    const safeSet = new Set(safe);
    for (const { p, nb } of this.quietCandidates(state.board, me, safeSet)) {
      if (this.timeUp()) return -1;
      if (this.undefendable(nb, me, this.D.threat)) return p;
    }
    return -1;
  }

  // Após o meu lance `nb` (adversário a jogar), o adversário tem um lance calmo que cria ameaça dupla?
  allowsDouble(state, nb) {
    const opp = 3 - state.side;
    for (const { nb: nb2 } of this.quietCandidates(nb, opp)) {
      if (this.timeUp()) return false;
      if (this.undefendable(nb2, opp, this.D.threat)) return true;
    }
    return false;
  }
}
