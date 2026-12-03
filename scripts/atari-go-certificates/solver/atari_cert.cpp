// Solver táctico exato e independente do Atari Go 9x9 (regras crjm-2027 / legado).
//
// Independente dos motores TS, Rust e Python do projeto: bitboards de 81 bits,
// grupos por componentes de raiz, procura minimax exata até 7 meios-lances,
// emissão de certificados verificáveis pelo verificador Python (verify_certs.py).
//
// Linha de pedido (stdin, uma por linha, campos separados por espaço):
//   ID BOARD81 STM RULES HMAX CAP CERT HSTAR
//   BOARD81: 81 caracteres '.', 'X' (preta), 'O' (branca); linha 0 = rank 9 (topo).
//   STM: B|W.  RULES: 2027|legacy.  HMAX: 1..7.  CAP: teto de nós.
//   CERT: 0|1.  HSTAR: 0, ou horizonte antes do qual uma vitória forçada aborta.
// Resposta: uma linha JSON por pedido.
//
// Semântica (da raiz, com ply 1 = lance da raiz):
//   canWin(Q,h): o jogador a mover em Q força a captura em <= h meios-lances
//                (h ímpar; h par equivale a h-1).
//   WIN_m(h):    após o lance m da raiz, nenhuma resposta evita a captura do
//                jogador da raiz em <= h meios-lances (inclui m capturar).
//   LOSE_m(h):   após m, o adversário força a captura em <= h meios-lances.
// Empate terminal (sem lance legal ou reserva esgotada em crjm-2027) não é captura.
#include <bits/stdc++.h>
using namespace std;
typedef unsigned __int128 u128;
typedef uint64_t u64;

static u128 ALL, COL0, COL8;
static int NB[81][4], NBN[81], DEG[81];
static u128 NBM[81];
static bool g_rules2027 = true;
static bool g_lemma = true;   // ATARI_CERT_NOLEMMA=1 desliga
static bool g_closed = true;  // ATARI_CERT_NOCLOSED=1 desliga o atalho exato de h=3

static inline u128 bit(int i) { return (u128)1 << i; }
static inline int pc(u128 x) { return __builtin_popcountll((u64)x) + __builtin_popcountll((u64)(x >> 64)); }
static inline int ctz128(u128 x) {
  u64 lo = (u64)x;
  if (lo) return __builtin_ctzll(lo);
  return 64 + __builtin_ctzll((u64)(x >> 64));
}
static inline u128 nbrs(u128 x) {
  return ((x >> 9) | (x << 9) | ((x >> 1) & ~COL8) | ((x << 1) & ~COL0)) & ALL;
}
static void initTables() {
  ALL = (((u128)1) << 81) - 1;
  COL0 = COL8 = 0;
  for (int r = 0; r < 9; r++) {
    COL0 |= bit(r * 9);
    COL8 |= bit(r * 9 + 8);
  }
  for (int r = 0; r < 9; r++)
    for (int c = 0; c < 9; c++) {
      int p = r * 9 + c, n = 0;
      NBM[p] = 0;
      if (r > 0) NB[p][n++] = p - 9;
      if (c > 0) NB[p][n++] = p - 1;
      if (c < 8) NB[p][n++] = p + 1;
      if (r < 8) NB[p][n++] = p + 9;
      NBN[p] = n;
      DEG[p] = n;
      for (int k = 0; k < n; k++) NBM[p] |= bit(NB[p][k]);
    }
}

struct Pos {
  u128 s[2];  // 0 preta, 1 branca
  int stm;
};
struct GI {
  int ng;
  u128 st[81], lb[81];
  int col[81];
  int gid[81];
  u128 occ;
};
struct Mv {
  int8_t p;
  bool cap;
};

static void computeGI(const Pos& q, GI& g) {
  g.ng = 0;
  g.occ = q.s[0] | q.s[1];
  u128 emp = ~g.occ & ALL;
  for (int i = 0; i < 81; i++) g.gid[i] = -1;
  for (int c = 0; c < 2; c++) {
    u128 rem = q.s[c];
    while (rem) {
      u128 seed = rem & (~rem + 1);
      u128 grp = seed;
      for (;;) {
        u128 ngp = (grp | nbrs(grp)) & q.s[c];
        if (ngp == grp) break;
        grp = ngp;
      }
      g.st[g.ng] = grp;
      g.lb[g.ng] = nbrs(grp) & emp;
      g.col[g.ng] = c;
      u128 t = grp;
      while (t) {
        int i = ctz128(t);
        g.gid[i] = g.ng;
        t &= t - 1;
      }
      rem &= ~grp;
      g.ng++;
    }
  }
}

static int genMoves(const Pos& q, const GI& g, Mv* out) {
  int me = q.stm;
  if (g_rules2027 && pc(q.s[me]) >= 40) return 0;
  u128 emp = ~g.occ & ALL;
  int n = 0;
  while (emp) {
    int p = ctz128(emp);
    emp &= emp - 1;
    bool cap = false;
    u128 lib = 0;
    for (int k = 0; k < NBN[p]; k++) {
      int nb = NB[p][k];
      int id = g.gid[nb];
      if (id < 0) lib |= bit(nb);
      else if (g.col[id] == me) lib |= g.lb[id];
      else if (g.lb[id] == bit(p)) cap = true;
    }
    lib &= ~bit(p);
    if (cap || lib) out[n++] = {(int8_t)p, cap};
  }
  return n;
}

static inline Pos after(const Pos& q, int p) {
  Pos c = q;
  c.s[q.stm] |= bit(p);
  c.stm = 1 - q.stm;
  return c;
}

// ---------- TT ----------
struct Key {
  u128 b, w;
  uint8_t stm, h;
  bool operator==(const Key& o) const { return b == o.b && w == o.w && stm == o.stm && h == o.h; }
  bool operator<(const Key& o) const {
    if (b != o.b) return b < o.b;
    if (w != o.w) return w < o.w;
    if (stm != o.stm) return stm < o.stm;
    return h < o.h;
  }
};
struct KeyHash {
  size_t operator()(const Key& k) const {
    auto mix = [](u64 x) {
      x ^= x >> 33; x *= 0xff51afd7ed558ccdULL; x ^= x >> 33; x *= 0xc4ceb9fe1a85ec53ULL; x ^= x >> 33;
      return x;
    };
    u64 a = mix((u64)k.b ^ mix((u64)(k.b >> 64) + 0x9e3779b97f4a7c15ULL));
    u64 c = mix((u64)k.w ^ mix((u64)(k.w >> 64) + 0x7f4a7c159e3779b9ULL));
    return (size_t)mix(a ^ (c * 31) ^ ((u64)k.stm << 8) ^ k.h);
  }
};
static inline Key keyOf(const Pos& q, int h) { return Key{q.s[0], q.s[1], (uint8_t)q.stm, (uint8_t)h}; }

struct Solver {
  u64 nodes = 0, evals = 0, cap = 200000, evalCap = 0;
  bool capHit = false;
  unordered_map<Key, int16_t, KeyHash> tt;  // valor: bit 8 = vitória; bits 0..7 = lance (p+1) quando vitória
  u64 lemmaHits = 0;

  bool over() {
    if (nodes > cap || (evalCap && evals > evalCap)) { capHit = true; return true; }
    return false;
  }

  // ---- Lema R: limite de liberdades com tenuki em pontos livres (h = 3, 5, 7) ----
  // Se todos os grupos do defensor têm >= r+1 liberdades (r = lances do atacante)
  // e há pontos livres suficientes para o defensor jogar r-1 tenuki independentes,
  // o atacante não força captura em h meios-lances. Prova em docs/ (LEMA-R).
  bool lemmaApplies(const Pos& q, const GI& g, int h) {
    if (!g_lemma) return false;
    int r = (h + 1) / 2;
    if (r < 2 || r > 4) return false;
    int d = 1 - q.stm;
    for (int i = 0; i < g.ng; i++)
      if (g.col[i] == d && pc(g.lb[i]) < r + 1) return false;
    int cnt[5] = {0, 0, 0, 0, 0};
    u128 emp = ~g.occ & ALL;
    while (emp) {
      int p = ctz128(emp);
      emp &= emp - 1;
      if ((NBM[p] & g.occ) == 0) cnt[DEG[p]]++;
    }
    for (int j = 1; j <= r - 1; j++) {
      int need = 5 * (2 * j - 1) + 1, have = 0;
      for (int dg = r - j + 1; dg <= 4; dg++) have += cnt[dg];
      if (have < need) return false;
    }
    return true;
  }

  // ---- sobrevivência do defensor com um único lance do atacante em falta ----
  // c: posição após o lance do atacante, defensor a mover. true = A não captura no ply seguinte.
  // kind: 0 sem lance legal (empate), 1 captura do defensor, 2 resposta segura. r = lance.
  bool survive3(const Pos& c, const GI& gc, int& r, int& kind) {
    int d = c.stm, me = 1 - d;
    if (g_rules2027 && pc(c.s[d]) >= 40) { kind = 0; r = -1; return true; }
    // caso 1: o defensor captura
    int capP = 100;
    for (int i = 0; i < gc.ng; i++)
      if (gc.col[i] == me && pc(gc.lb[i]) == 1) capP = min(capP, ctz128(gc.lb[i]));
    if (capP < 100) { kind = 1; r = capP; return true; }
    u128 atariLibs = 0;
    for (int i = 0; i < gc.ng; i++)
      if (gc.col[i] == d && pc(gc.lb[i]) == 1) atariLibs |= gc.lb[i];
    u128 emp = ~gc.occ & ALL;
    auto libsNew = [&](int p) {
      u128 lib = 0;
      for (int k = 0; k < NBN[p]; k++) {
        int nb = NB[p][k], id = gc.gid[nb];
        if (id < 0) lib |= bit(nb);
        else if (gc.col[id] == d) lib |= gc.lb[id];
      }
      return lib & ~bit(p);
    };
    auto hasLegal = [&]() {
      u128 e = emp;
      while (e) {
        int p = ctz128(e);
        e &= e - 1;
        if (libsNew(p)) return true;
      }
      return false;
    };
    if (atariLibs) {
      if (pc(atariLibs) > 1) {
        if (hasLegal()) return false;
        kind = 0; r = -1; return true;
      }
      int x = ctz128(atariLibs);
      u128 nl = libsNew(x);
      if (pc(nl) >= 2) { kind = 2; r = x; return true; }
      if (nl != 0) return false;
      if (hasLegal()) return false;
      kind = 0; r = -1; return true;
    }
    bool any = false;
    u128 e = emp;
    while (e) {
      int p = ctz128(e);
      e &= e - 1;
      u128 nl = libsNew(p);
      if (nl) any = true;
      if (pc(nl) >= 2) { kind = 2; r = p; return true; }
    }
    if (any) return false;
    kind = 0; r = -1; return true;
  }

  // Ordenação das respostas do defensor (c: defensor a mover).
  int orderReplies(const Pos& c, const GI& gc, const Mv* mv, int n, int* ord) {
    int d = c.stm, me = 1 - d;
    u128 atariSole = 0, two = 0;
    for (int i = 0; i < gc.ng; i++) {
      if (gc.col[i] == d) {
        int l = pc(gc.lb[i]);
        if (l == 1) atariSole |= gc.lb[i];
        else if (l == 2) two |= gc.lb[i];
      }
    }
    (void)me;
    int sc[81];
    for (int i = 0; i < n; i++) {
      int p = mv[i].p, s;
      if (mv[i].cap) s = 10000;
      else if (atariSole & bit(p)) s = 9000;
      else if ((NBM[p] & gc.occ) == 0) s = 8000 - p;
      else if (two & bit(p)) s = 5000;
      else {
        s = 1000;
        for (int k = 0; k < NBN[p]; k++) {
          int id = gc.gid[NB[p][k]];
          if (id >= 0 && gc.col[id] == d) s = 3000;
        }
      }
      sc[i] = s * 128 + (127 - i);
      ord[i] = i;
    }
    sort(ord, ord + n, [&](int a, int b) { return sc[a] > sc[b]; });
    return n;
  }

  // WIN_m(h) para m não-captura: após m (c, defensor a mover) o defensor não evita a captura em h meios-lances.
  // h >= 3 ímpar. Devolve 1 sim, 0 não, -1 desconhecido.
  int winAfter(const Pos& c, int h) {
    GI gc;
    computeGI(c, gc);
    evals++;
    if (h == 3 && g_closed) {
      int r, kind;
      return survive3(c, gc, r, kind) ? 0 : 1;
    }
    Mv mv[81];
    int n = genMoves(c, gc, mv);
    if (n == 0) return 0;  // empate
    int ord[81];
    orderReplies(c, gc, mv, n, ord);
    bool unk = false;
    for (int oi = 0; oi < n; oi++) {
      const Mv& rm = mv[ord[oi]];
      if (rm.cap) return 0;  // o defensor captura
      Pos nx = after(c, rm.p);
      int v = canWin(nx, h - 2);
      if (v == 0) return 0;
      if (v < 0) unk = true;
      if (capHit) return -1;
    }
    return unk ? -1 : 1;
  }

  // O jogador a mover em q força a captura em <= h meios-lances?
  int canWin(const Pos& q, int h) {
    if (h % 2 == 0) h--;
    if (h <= 0) return 0;
    GI g;
    computeGI(q, g);
    evals++;
    Mv mv[81];
    int n = genMoves(q, g, mv);
    for (int i = 0; i < n; i++)
      if (mv[i].cap) {
        if (h >= 3) { /* captura imediata: não precisa de TT */ }
        return 1;
      }
    if (h < 3 || n == 0) return 0;
    Key k = keyOf(q, h);
    auto it = tt.find(k);
    if (it != tt.end()) return (it->second & 256) ? 1 : 0;
    if (over()) return -1;
    nodes++;
    if (over()) return -1;
    if (lemmaApplies(q, g, h)) {
      lemmaHits++;
      tt[k] = 0;
      return 0;
    }
    // ordenação dos lances do atacante
    int d = 1 - q.stm;
    u128 libs1 = 0, libs2 = 0, libs3 = 0;
    for (int i = 0; i < g.ng; i++)
      if (g.col[i] == d) {
        int l = pc(g.lb[i]);
        if (l == 2) libs2 |= g.lb[i];
        else if (l == 3) libs3 |= g.lb[i];
        else if (l == 1) libs1 |= g.lb[i];
      }
    (void)libs1;
    int sc[81], ord[81];
    for (int i = 0; i < n; i++) {
      int p = mv[i].p, s = 100;
      if (libs2 & bit(p)) s = 9000;
      else if (libs3 & bit(p)) s = 5000;
      else {
        for (int kk = 0; kk < NBN[p]; kk++) {
          int id = g.gid[NB[p][kk]];
          if (id >= 0 && g.col[id] == d) s = 3000;
        }
      }
      sc[i] = s * 128 + (127 - i);
      ord[i] = i;
    }
    sort(ord, ord + n, [&](int a, int b) { return sc[a] > sc[b]; });
    bool unk = false;
    for (int oi = 0; oi < n; oi++) {
      int p = mv[ord[oi]].p;
      Pos c = after(q, p);
      int v = winAfter(c, h);
      if (v == 1) {
        tt[k] = (int16_t)(256 | (p + 1));
        return 1;
      }
      if (v < 0) unk = true;
      if (capHit) return -1;
    }
    if (unk) return -1;
    tt[k] = 0;
    return 0;
  }
};

// ---------- certificados ----------
struct CertBuilder {
  Solver& S;
  vector<string> nodes;
  map<string, int> idOf;
  map<pair<Key, int>, int> memo;  // (chave, tipo) -> id
  CertBuilder(Solver& s) : S(s) {}

  int addNode(const string& content) {
    auto it = idOf.find(content);
    if (it != idOf.end()) return it->second;
    int id = (int)nodes.size();
    nodes.push_back(content);
    idOf[content] = id;
    return id;
  }
  static string ints(const vector<int>& v) {
    string s;
    for (size_t i = 0; i < v.size(); i++) {
      if (i) s += ",";
      s += to_string(v[i]);
    }
    return s;
  }
  int emitW(const Pos& q, int h) {
    if (h % 2 == 0) h--;
    Key k = keyOf(q, h);
    auto mk = make_pair(k, 0);
    auto it = memo.find(mk);
    if (it != memo.end()) return it->second;
    GI g;
    computeGI(q, g);
    Mv mv[81];
    int n = genMoves(q, g, mv);
    int id;
    int capIdx = -1;
    for (int i = 0; i < n; i++)
      if (mv[i].cap) { capIdx = mv[i].p; break; }
    if (capIdx >= 0) {
      id = addNode("[0," + to_string(capIdx) + "]");
    } else {
      int v = S.canWin(q, h);
      if (v != 1) { fprintf(stderr, "emitW: reivindicação falsa\n"); exit(3); }
      auto tt = S.tt.find(k);
      int m = (tt != S.tt.end()) ? ((tt->second & 255) - 1) : -1;
      if (m < 0) { fprintf(stderr, "emitW: sem lance\n"); exit(3); }
      Pos c = after(q, m);
      GI gc;
      computeGI(c, gc);
      Mv rm[81];
      int rn = genMoves(c, gc, rm);
      vector<int> ch;
      for (int i = 0; i < rn; i++) {
        Pos nx = after(c, rm[i].p);
        ch.push_back(emitW(nx, h - 2));
      }
      id = addNode("[0," + to_string(m) + (ch.empty() ? "" : "," + ints(ch)) + "]");
    }
    memo[mk] = id;
    return id;
  }
  int emitN(const Pos& q, int h) {
    if (h % 2 == 0) h--;
    if (h <= 2) return addNode("[2]");
    Key k = keyOf(q, h);
    auto mk = make_pair(k, 1);
    auto it = memo.find(mk);
    if (it != memo.end()) return it->second;
    GI g;
    computeGI(q, g);
    Mv mv[81];
    int n = genMoves(q, g, mv);
    int id;
    if (n == 0) {
      id = addNode("[2]");
    } else if (S.lemmaApplies(q, g, h)) {
      id = addNode("[3]");
    } else {
      vector<int> tr;
      for (int i = 0; i < n; i++) {
        if (mv[i].cap) { fprintf(stderr, "emitN: captura disponível\n"); exit(3); }
        Pos c = after(q, mv[i].p);
        GI gc;
        computeGI(c, gc);
        int r = -1, child = -1;
        if (h == 3 && g_closed) {
          int kind;
          if (!S.survive3(c, gc, r, kind)) { fprintf(stderr, "emitN: h=3 sem refutação\n"); exit(3); }
          if (kind == 0) { r = -1; child = -1; }
          else if (kind == 1) { child = -2; }
          else { child = addNode("[2]"); }
        } else {
          Mv rm[81];
          int rn = genMoves(c, gc, rm);
          if (rn == 0) { r = -1; child = -1; }
          else {
            int ord[81];
            S.orderReplies(c, gc, rm, rn, ord);
            bool found = false;
            for (int oi = 0; oi < rn && !found; oi++) {
              const Mv& x = rm[ord[oi]];
              if (x.cap) { r = x.p; child = -2; found = true; break; }
              Pos nx = after(c, x.p);
              int v = S.canWin(nx, h - 2);
              if (v == 0) { r = x.p; child = emitN(nx, h - 2); found = true; }
            }
            if (!found) { fprintf(stderr, "emitN: sem resposta refutadora\n"); exit(3); }
          }
        }
        tr.push_back(mv[i].p);
        tr.push_back(r);
        tr.push_back(child);
      }
      id = addNode("[1,[" + ints(tr) + "]]");
    }
    memo[mk] = id;
    return id;
  }
  // WIN_m(h) verdadeiro (m não captura): nó A = lista de W-nós por resposta.
  int emitA(const Pos& c, int h) {
    GI gc;
    computeGI(c, gc);
    Mv rm[81];
    int rn = genMoves(c, gc, rm);
    vector<int> ch;
    for (int i = 0; i < rn; i++) {
      Pos nx = after(c, rm[i].p);
      ch.push_back(emitW(nx, h - 2));
    }
    return addNode("[5" + (ch.empty() ? string("") : "," + ints(ch)) + "]");
  }
  // WIN_m(h) falso: nó B = [4, r, id].
  int emitB(const Pos& c, int h) {
    if (h < 3) return addNode("[6]");  // h=1: m não captura (verificado pelo verificador)
    GI gc;
    computeGI(c, gc);
    Mv rm[81];
    int rn = genMoves(c, gc, rm);
    if (rn == 0) return addNode("[4,-1,-1]");
    int r = -1, child = -1;
    if (h == 3 && g_closed) {
      int kind;
      if (!S.survive3(c, gc, r, kind)) { fprintf(stderr, "emitB: h=3 sem refutação\n"); exit(3); }
      if (kind == 0) { r = -1; child = -1; }
      else if (kind == 1) child = -2;
      else child = addNode("[2]");
      return addNode("[4," + to_string(r) + "," + to_string(child) + "]");
    }
    int ord[81];
    S.orderReplies(c, gc, rm, rn, ord);
    for (int oi = 0; oi < rn; oi++) {
      const Mv& x = rm[ord[oi]];
      if (x.cap) return addNode("[4," + to_string((int)x.p) + ",-2]");
      Pos nx = after(c, x.p);
      if (S.canWin(nx, h - 2) == 0) {
        int cid = emitN(nx, h - 2);
        return addNode("[4," + to_string((int)x.p) + "," + to_string(cid) + "]");
      }
    }
    fprintf(stderr, "emitB: sem refutação\n");
    exit(3);
  }
};

static string esc(const string& s) { return s; }

int main(int argc, char** argv) {
  initTables();
  if (getenv("ATARI_CERT_NOLEMMA")) g_lemma = false;
  if (getenv("ATARI_CERT_NOCLOSED")) g_closed = false;
  ios::sync_with_stdio(false);
  string id, board, stm, rules;
  int hmax, cert, hstar;
  u64 cap;
  while (cin >> id >> board >> stm >> rules >> hmax >> cap >> cert >> hstar) {
    g_rules2027 = (rules == "2027");
    Pos q;
    q.s[0] = q.s[1] = 0;
    for (int i = 0; i < 81 && i < (int)board.size(); i++) {
      if (board[i] == 'X') q.s[0] |= bit(i);
      else if (board[i] == 'O') q.s[1] |= bit(i);
    }
    q.stm = (stm == "B") ? 0 : 1;
    Solver S;
    S.cap = cap;
    S.evalCap = cap * 100;
    GI g;
    computeGI(q, g);
    Mv mv[81];
    int n = genMoves(q, g, mv);
    ostringstream out;
    if (n == 0) {
      out << "{\"id\":\"" << id << "\",\"term\":true}\n";
      cout << out.str();
      cout.flush();
      continue;
    }
    // vitórias/derrotas mínimas por lance e primeiro horizonte desconhecido
    vector<int> wD(n, 0), lD(n, 0), wU(n, 0), lU(n, 0);
    string abortReason;
    for (int h = 1; h <= hmax && abortReason.empty(); h++) {
      for (int i = 0; i < n; i++) {
        if (wD[i] && h % 2 == 1) continue;
        Pos c = after(q, mv[i].p);
        if (h % 2 == 1) {
          if (wD[i]) continue;
          int v;
          if (mv[i].cap) v = 1;
          else if (h == 1) v = 0;
          else if (wU[i]) v = -1;
          else v = S.winAfter(c, h);
          if (v == 1) wD[i] = h;
          else if (v < 0 && !wU[i]) wU[i] = h;
        } else {
          if (mv[i].cap || wD[i] || lD[i] || lU[i]) continue;
          int v = S.canWin(c, h - 1);
          if (v == 1) lD[i] = h;
          else if (v < 0) lU[i] = h;
        }
      }
      if (hstar > 0 && h < hstar && h % 2 == 1)
        for (int i = 0; i < n; i++)
          if (wD[i] && wD[i] <= h) { abortReason = "early-win"; break; }
      if (S.capHit) break;
    }
    out << "{\"id\":\"" << id << "\",\"term\":false,\"nodes\":" << S.nodes << ",\"evals\":" << S.evals
        << ",\"lemma\":" << S.lemmaHits << ",\"capHit\":" << (S.capHit ? "true" : "false")
        << ",\"abort\":\"" << abortReason << "\",\"moves\":[";
    for (int i = 0; i < n; i++) {
      if (i) out << ",";
      string sig;
      for (int h = 1; h <= hmax; h++) {
        char ch = 'O';
        if (wD[i] && wD[i] <= h) ch = 'W';
        else if (lD[i] && lD[i] <= h) ch = 'L';
        else if ((wU[i] && wU[i] <= h) || (lU[i] && lU[i] <= h)) ch = 'U';
        sig += ch;
      }
      out << "{\"m\":" << (int)mv[i].p << ",\"cap\":" << (mv[i].cap ? 1 : 0) << ",\"sig\":\"" << sig << "\"}";
    }
    out << "]";
    if (cert && abortReason.empty() && !S.capHit) {
      Solver* sp = &S;
      u64 savedCap = S.cap;
      S.cap = ~(u64)0;
      S.evalCap = 0;
      CertBuilder cb(*sp);
      vector<string> claims;
      int hOdd = (hmax % 2 == 1) ? hmax : hmax - 1;
      int hEven = (hmax % 2 == 0) ? hmax : hmax - 1;
      bool ok = true;
      for (int i = 0; i < n && ok; i++) {
        int m = mv[i].p;
        Pos c = after(q, m);
        // WIN
        if (mv[i].cap) {
          claims.push_back("[0," + to_string(m) + ",1,1,-1]");
        } else {
          if (wD[i]) {
            int a = cb.emitA(c, wD[i]);
            claims.push_back("[0," + to_string(m) + "," + to_string(wD[i]) + ",1," + to_string(a) + "]");
            if (wD[i] >= 3) {
              int hh = wD[i] - 2;
              int b = cb.emitB(c, hh);
              claims.push_back("[0," + to_string(m) + "," + to_string(hh) + ",0," + to_string(b) + "]");
            }
          } else if (hOdd >= 1) {
            int b = cb.emitB(c, hOdd);
            claims.push_back("[0," + to_string(m) + "," + to_string(hOdd) + ",0," + to_string(b) + "]");
          }
          // LOSE
          if (lD[i]) {
            int w = cb.emitW(c, lD[i] - 1);
            claims.push_back("[1," + to_string(m) + "," + to_string(lD[i]) + ",1," + to_string(w) + "]");
            if (lD[i] >= 4) {
              int hh = lD[i] - 2;
              int nn = cb.emitN(c, hh - 1);
              claims.push_back("[1," + to_string(m) + "," + to_string(hh) + ",0," + to_string(nn) + "]");
            } else {
              int nn = cb.addNode("[2]");
              (void)nn;
            }
          } else if (hEven >= 2) {
            int nn = cb.emitN(c, hEven - 1);
            claims.push_back("[1," + to_string(m) + "," + to_string(hEven) + ",0," + to_string(nn) + "]");
          }
        }
      }
      (void)savedCap;
      out << ",\"cert\":{\"nodes\":[";
      for (size_t i = 0; i < cb.nodes.size(); i++) {
        if (i) out << ",";
        out << cb.nodes[i];
      }
      out << "],\"claims\":[";
      for (size_t i = 0; i < claims.size(); i++) {
        if (i) out << ",";
        out << claims[i];
      }
      out << "]}";
    }
    out << "}\n";
    cout << out.str();
    cout.flush();
  }
  return 0;
}
