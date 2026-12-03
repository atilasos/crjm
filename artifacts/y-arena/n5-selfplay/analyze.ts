// Estatísticas das autopartidas N5 contra N5. Lê raw/*.jsonl e escreve summary.json.
// Uso: bun artifacts/y-arena/n5-selfplay/analyze.ts
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { VirtualConnection } from '../../../src/games/y/ai/virtual-connection';
import { bridges, classes, classOf, distancesFrom, edgeBridges, ids, index, neighbors, sideDistance, sideMask, size } from './geometry';

const dir = 'artifacts/y-arena/n5-selfplay/';
export interface Game {
  mode: string; id: string; seed: number; opening?: string; actions: string[];
  winnerSeat: string; winnerColor: 'azul' | 'vermelho'; placements: number; clockCuts: number; maxMs: number;
}
export const load = (prefix: string): Game[] => readdirSync(dir + 'raw').filter(f => f.startsWith(prefix)).sort()
  .flatMap(f => readFileSync(dir + 'raw/' + f, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));

export const ring = ids.map((_, node) => Math.min(...sideDistance.map(d => d[node]!)) + 1);
/** Colocações pela ordem jogada: Azul, Vermelho, Azul… (a troca não coloca peça). */
export const placementsOf = (game: Game) => game.actions.filter(a => a !== 'swap').map(a => index.get(a)!);

/** Peças em falta: mínimo de colocações para um grupo da cor tocar nos três lados. */
export function missing(board: Uint8Array, color: number): number {
  const cost = (node: number) => board[node] === color ? 0 : board[node] === 0 ? 1 : Infinity;
  const tables = [0, 1, 2].map(side => {
    const dist = new Float64Array(size).fill(Infinity);
    const done = new Uint8Array(size);
    for (let node = 0; node < size; node++) if (sideMask[node]! & (1 << side)) dist[node] = cost(node);
    for (;;) {
      let current = -1, best = Infinity;
      for (let node = 0; node < size; node++) if (!done[node] && dist[node]! < best) { best = dist[node]!; current = node; }
      if (current < 0) break;
      done[current] = 1;
      for (const next of neighbors[current]!) dist[next] = Math.min(dist[next]!, best + cost(next));
    }
    return dist;
  });
  let best = Infinity;
  for (let node = 0; node < size; node++) {
    const own = cost(node);
    if (own === Infinity) continue;
    best = Math.min(best, tables[0]![node]! + tables[1]![node]! + tables[2]![node]! - 2 * own);
  }
  return best;
}

/** Espinha: menor árvore dentro do grupo vencedor que toca nos três lados. */
export function spine(board: Uint8Array, color: number) {
  const inGroup = (node: number) => board[node] === color;
  const tables = [0, 1, 2].map(side => distancesFrom(
    ids.flatMap((_, node) => sideMask[node]! & (1 << side) && inGroup(node) ? [node] : []), node => !inGroup(node)));
  let junction = -1, best = Infinity;
  for (let node = 0; node < size; node++) {
    if (!inGroup(node) || tables.some(t => t[node]! < 0)) continue;
    const total = tables[0]![node]! + tables[1]![node]! + tables[2]![node]!;
    if (total < best) { best = total; junction = node; }
  }
  if (junction < 0) throw new Error('Sem grupo vencedor');
  const nodes = new Set([junction]);
  for (const table of tables) {
    let current = junction;
    while (table[current]! > 0) {
      current = neighbors[current]!.find(next => table[next] === table[current]! - 1)!;
      nodes.add(current);
    }
  }
  return { junction, nodes: [...nodes], length: best + 1 };
}

/** Lados tocados pelo melhor grupo: só ligações reais, ou também pontes livres e pontes de bordo. */
export function sidesReached(board: Uint8Array, color: number, withBridges: boolean): number {
  const parent = Array.from({ length: size }, (_, i) => i);
  const mask = sideMask.slice();
  const find = (node: number): number => parent[node] === node ? node : (parent[node] = find(parent[node]!));
  const join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) { parent[b] = a; mask[a] = mask[a]! | mask[b]!; } };
  for (let node = 0; node < size; node++) if (board[node] === color) for (const next of neighbors[node]!) if (next < node && board[next] === color) join(node, next);
  if (withBridges) {
    const claimed = new Uint8Array(size);
    for (const b of bridges) {
      if (board[b.a] !== color || board[b.b] !== color || board[b.carriers[0]] || board[b.carriers[1]] || claimed[b.carriers[0]] || claimed[b.carriers[1]]) continue;
      if (find(b.a) === find(b.b)) continue;
      claimed[b.carriers[0]] = claimed[b.carriers[1]] = 1; join(b.a, b.b);
    }
    for (const e of edgeBridges) {
      if (board[e.node] !== color || board[e.carriers[0]] || board[e.carriers[1]] || claimed[e.carriers[0]] || claimed[e.carriers[1]]) continue;
      const root = find(e.node);
      if (mask[root]! & (1 << e.side)) continue;
      claimed[e.carriers[0]] = claimed[e.carriers[1]] = 1; mask[root] = mask[root]! | (1 << e.side);
    }
  }
  let best = 0;
  for (let node = 0; node < size; node++) if (board[node] === color && find(node) === node) {
    const m = mask[node]!; best = Math.max(best, (m & 1) + (m >> 1 & 1) + (m >> 2 & 1));
  }
  return best;
}

const wilson = (wins: number, n: number) => {
  if (!n) return [0, 1];
  const z = 1.96, p = wins / n, d = 1 + z * z / n;
  const c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.round(1000 * (c - h) / d) / 1000, Math.round(1000 * (c + h) / d) / 1000];
};
const pct = (a: number, b: number) => b ? Math.round(1000 * a / b) / 10 : null;
const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]!; };

if (import.meta.main) {
  const natural = load('natural'), forced = load('forced');
  const swapRows = readdirSync(dir + 'raw').filter(f => f.startsWith('swap')).flatMap(f =>
    readFileSync(dir + 'raw/' + f, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));
  const all = [...natural, ...forced];
  const virtual = new VirtualConnection();

  // --- Partidas livres: lugares, troca, primeira peça.
  const firstMoves: Record<string, { n: number; swapped: number; firstSeatWins: number }> = {};
  for (const g of natural) {
    const e = firstMoves[g.actions[0]!] ??= { n: 0, swapped: 0, firstSeatWins: 0 };
    e.n++; e.swapped += Number(g.actions[1] === 'swap'); e.firstSeatWins += Number(g.winnerSeat === 'jogador1');
  }
  const naturalStats = {
    games: natural.length,
    firstSeatWins: natural.filter(g => g.winnerSeat === 'jogador1').length,
    firstSeatCI: wilson(natural.filter(g => g.winnerSeat === 'jogador1').length, natural.length),
    blueWins: natural.filter(g => g.winnerColor === 'azul').length,
    swaps: natural.filter(g => g.actions[1] === 'swap').length,
    blueWinsWhenSwapped: natural.filter(g => g.actions[1] === 'swap' && g.winnerColor === 'azul').length,
    blueWinsWhenKept: natural.filter(g => g.actions[1] !== 'swap' && g.winnerColor === 'azul').length,
    blueCI: wilson(natural.filter(g => g.winnerColor === 'azul').length, natural.length),
    openingByRing: [1, 2, 3, 4, 5, 6].map(r => natural.filter(g => ring[index.get(g.actions[0]!)!] === r).length),
    firstMoves,
    placements: { min: Math.min(...natural.map(g => g.placements)), median: median(natural.map(g => g.placements)), max: Math.max(...natural.map(g => g.placements)) },
  };

  // --- Valor de cada abertura (Azul fica com a peça, Vermelho joga a seguir).
  const openingCell = ids.map(id => {
    const games = forced.filter(g => g.opening === id);
    const wins = games.filter(g => g.winnerColor === 'azul').length;
    const swaps = swapRows.filter(r => r.opening === id);
    return { id, n: games.length, blueWins: wins, swapN: swaps.length, swapYes: swaps.filter(r => r.action === 'swap').length };
  });
  const openingClass = classes.map(({ rep, members }) => {
    const cells = members.map(node => openingCell[node]!);
    const n = cells.reduce((s, c) => s + c.n, 0), wins = cells.reduce((s, c) => s + c.blueWins, 0);
    const swapN = cells.reduce((s, c) => s + c.swapN, 0), swapYes = cells.reduce((s, c) => s + c.swapYes, 0);
    return { rep: ids[rep]!, members: members.map(node => ids[node]!), ring: ring[rep]!, n, blueWins: wins, blueRate: pct(wins, n), ci: wilson(wins, n), swapN, swapYes, swapRate: pct(swapYes, swapN) };
  });

  // --- Por partida: corrida das peças em falta, vitória virtual, espinha.
  const checkpoints = [4, 8, 12, 16, 20, 24, 30, 36];
  const race = Object.fromEntries(checkpoints.map(p => [p, { ahead: 0, aheadWins: 0, tie: 0, n: 0, lead2: 0, lead2Wins: 0 }]));
  const cellInSpine = new Float64Array(size), cellWinnerStone = new Float64Array(size), cellLoserStone = new Float64Array(size);
  const spineLengths: number[] = [], groupSizes: number[] = [], junctionRing = [0, 0, 0, 0, 0, 0, 0], virtualLead: number[] = [];
  const spineRingShare = [0, 0, 0, 0, 0, 0, 0];
  let spineUsesCorner = 0, virtualSeen = 0;
  const kind = { adjacent: 0, bridge: 0, edgeOnly: 0, apart: 0, total: 0 };
  const kindEarly = { adjacent: 0, bridge: 0, edgeOnly: 0, apart: 0, total: 0 };
  const reply = { adjacent: 0, bridgeShape: 0, far: 0, total: 0 };
  // Respostas vizinhas da última peça do adversário, por faixa e por quem veio a ganhar.
  const replyBands = [0, 1, 2, 3, 4].map(() => ({ winnerAdjacent: 0, winnerTotal: 0, loserAdjacent: 0, loserTotal: 0 }));
  const intrusion = { seen: 0, repaired: 0, repairedLater: 0, wonAnyway: 0 };
  const ringByPhase = [0, 1, 2, 3, 4].map(() => [0, 0, 0, 0, 0, 0, 0]);
  const lengths: number[] = [];
  const milestone = { real2: { n: 0, firstWins: 0, plies: [] as number[] }, virtual2: { n: 0, firstWins: 0, plies: [] as number[] } };
  const armShape = { arc: 0, short: 0, star: 0, cornerBased: 0, centre: 0, oneSide: 0, cornerCell: 0, longArm: [] as number[] };
  // Forma da vitória pela posição, no tabuleiro, do ponto onde os três braços se encontram.
  const junctionPlace = { corner: 0, interior: 0, side: 0 };
  // Partidas com várias cadeias mínimas: `min` conta só as que caem sempre na mesma forma, `max` as que podem cair nela.
  const junctionRange = { ambiguous: 0, min: { corner: 0, interior: 0, side: 0 }, max: { corner: 0, interior: 0, side: 0 } };
  // Zona dos cantos: casas a dois traços ou menos de um canto. Quem tem mais peças lá após 10 colocações?
  const cornerDistance = distancesFrom(ids.flatMap((_, n) => [3, 5, 6].includes(sideMask[n]!) ? [n] : []));
  const cornerLead = { games: 0, withLead: 0, leaderWins: 0 };
  // Faixas de colocações (a contar da 2.ª peça): 2–6, 7–12, 13–24, 25–40, 41 ou mais.
  const bandOf = (ply: number) => ply < 6 ? 0 : ply < 12 ? 1 : ply < 24 ? 2 : ply < 40 ? 3 : 4;
  const ringBands = [0, 1, 2, 3, 4].map(() => [0, 0, 0, 0, 0, 0, 0]);
  const ringByPly = Array.from({ length: 12 }, () => [0, 0, 0, 0, 0, 0, 0]);
  const secondStone = { adjacent: 0, bridgeShape: 0, far: 0, ring: [0, 0, 0, 0, 0, 0, 0], n: 0 };
  const noRepair = { n: 0, cutNext: 0, moverWon: 0 }, didRepair = { n: 0, moverWon: 0 };
  const sideContact = Array.from({ length: 9 }, () => 0);
  const bridgesAt: Record<number, { a: number; b: number; carriers: [number, number] }[]> = {};
  for (const b of bridges) for (const c of b.carriers) (bridgesAt[c] ??= []).push(b);

  for (const game of all) {
    const moves = placementsOf(game);
    const board = new Uint8Array(size);
    const winner = game.winnerColor === 'azul' ? 1 : 2;
    lengths.push(moves.length);
    let firstVirtual = -1, real2 = 0, virtual2 = 0;
    for (let ply = 0; ply < moves.length; ply++) {
      const node = moves[ply]!, color = ply % 2 === 0 ? 1 : 2, enemy = 3 - color;
      // Só as partidas livres entram no estilo de jogo; a primeira peça forçada não é escolha do N5.
      if (ply > 0 || game.mode === 'natural') {
        const own = neighbors[node]!.some(next => board[next] === color);
        const viaBridge = bridges.some(b => (b.a === node && board[b.b] === color || b.b === node && board[b.a] === color) && !board[b.carriers[0]] && !board[b.carriers[1]]);
        const viaEdge = edgeBridges.some(e => e.node === node && !board[e.carriers[0]] && !board[e.carriers[1]]) || sideMask[node]! > 0;
        const k = own ? 'adjacent' : viaBridge ? 'bridge' : viaEdge ? 'edgeOnly' : 'apart';
        kind[k]++; kind.total++;
        // Peças 3 a 12: antes disso o jogador ainda não tem peça própria a que se colar.
        if (ply >= 2 && ply < 12) { kindEarly[k]++; kindEarly.total++; }
        ringByPhase[Math.min(4, Math.floor(ply / 10))]![ring[node]!]!++;
        if (ply < 12) ringByPly[ply]![ring[node]!]!++;
        if (ply > 0) ringBands[bandOf(ply)]![ring[node]!]!++;
        if (ply === 1) {
          const first = moves[0]!;
          secondStone.n++; secondStone.ring[ring[node]!]!++;
          secondStone[neighbors[node]!.includes(first) ? 'adjacent' : bridges.some(b => (b.a === node && b.b === first) || (b.b === node && b.a === first)) ? 'bridgeShape' : 'far']++;
        }
        if (ply > 0) {
          const last = moves[ply - 1]!;
          const near = neighbors[node]!.includes(last);
          const shape = bridges.some(b => (b.a === node && b.b === last) || (b.b === node && b.a === last));
          reply[near ? 'adjacent' : shape ? 'bridgeShape' : 'far']++; reply.total++;
          const rb = replyBands[bandOf(ply)]!;
          if (color === winner) { rb.winnerAdjacent += Number(near); rb.winnerTotal++; } else { rb.loserAdjacent += Number(near); rb.loserTotal++; }
          // Intrusão: o adversário acabou de ocupar uma das duas casas de uma ponte nossa.
          const cut = (bridgesAt[last] ?? []).filter(b => board[b.a] === color && board[b.b] === color && !board[b.carriers[0] === last ? b.carriers[1] : b.carriers[0]]);
          const needed = cut.filter(b => !connected(board, b.a, b.b, color));
          if (needed.length) {
            intrusion.seen++;
            const others = needed.map(b => b.carriers[0] === last ? b.carriers[1] : b.carriers[0]);
            const moverWon = Number(color === winner);
            if (others.includes(node)) { intrusion.repaired++; didRepair.n++; didRepair.moverWon += moverWon; }
            else { noRepair.n++; noRepair.moverWon += moverWon; noRepair.cutNext += Number(others.includes(moves[ply + 1] ?? -1)); }
          }
        }
      }
      board[node] = color;
      if (firstVirtual < 0 && color === winner && virtual.provesWin(board, color as 1 | 2)) firstVirtual = ply;
      if (!real2 && sidesReached(board, color, false) >= 2 && !(ply === 0)) {
        // Um canto sozinho toca dois lados; conta só quando o grupo tem mais de uma peça ou não é canto.
        real2 = color;
        milestone.real2.n++; milestone.real2.firstWins += Number(color === winner); milestone.real2.plies.push(ply + 1);
      }
      if (!virtual2 && ply > 0 && sidesReached(board, color, true) >= 2) {
        virtual2 = color;
        milestone.virtual2.n++; milestone.virtual2.firstWins += Number(color === winner); milestone.virtual2.plies.push(ply + 1);
      }
      if (ply === 9) {
        let blue = 0, red = 0;
        for (let n = 0; n < size; n++) if (cornerDistance[n]! <= 2) { blue += Number(board[n] === 1); red += Number(board[n] === 2); }
        cornerLead.games++;
        if (blue !== red) { cornerLead.withLead++; cornerLead.leaderWins += Number((blue > red ? 1 : 2) === winner); }
      }
      const cp = race[ply + 1];
      if (cp) {
        // Depois de (ply+1) colocações joga a outra cor: quem joga a seguir é `enemy`.
        const mine = missing(board, winner), theirs = missing(board, 3 - winner);
        cp.n++;
        if (mine === theirs) cp.tie++;
        else { cp.ahead++; cp.aheadWins += Number(mine < theirs); }
        if (Math.abs(mine - theirs) >= 2) { cp.lead2++; cp.lead2Wins += Number(mine < theirs); }
      }
      void enemy;
    }
    if (firstVirtual >= 0) { virtualSeen++; virtualLead.push(moves.length - 1 - firstVirtual); }
    const s = spine(board, winner);
    spineLengths.push(s.length);
    {
      const tables = [0, 1, 2].map(side => distancesFrom(ids.flatMap((_, n) => sideMask[n]! & (1 << side) && board[n] === winner ? [n] : []), n => board[n] !== winner));
      const arms = tables.map(t => t[s.junction]!).sort((a, b) => a - b);
      armShape[arms[0] === 0 ? 'arc' : arms[0] === 1 ? 'short' : 'star']++;
      // Apoiada num canto: dois dos três braços têm no máximo dois traços.
      if (arms[1]! <= 2) { armShape.cornerBased++; armShape.longArm.push(arms[2]!); }
      // Três formas que não se sobrepõem: apoiada num canto; Y com o ponto de encontro a dois
      // traços ou mais de todos os lados; ponto de encontro junto a um só lado.
      else if (arms[0]! >= 2) armShape.centre++;
      else armShape.oneSide++;
      armShape.cornerCell += Number(s.nodes.some(node => [3, 5, 6].includes(sideMask[node]!)));
      // Junto a um canto: a dois traços ou menos de dois lados. Interior: fora disso e a dois
      // traços ou mais de qualquer lado. Junto a um só lado: o resto.
      const placeOf = (junction: number) => { const toSides = sideDistance.map(t => t[junction]!).sort((a, b) => a - b); return toSides[1]! <= 2 ? 'corner' : toSides[0]! >= 2 ? 'interior' : 'side'; };
      junctionPlace[placeOf(s.junction)]++;
      // Todas as junções que dão uma cadeia do mesmo tamanho mínimo.
      const tied = ids.flatMap((_, n) => board[n] === winner && tables.every(t => t[n]! >= 0) && tables[0]![n]! + tables[1]![n]! + tables[2]![n]! === s.length - 1 ? [n] : []);
      const places = new Set(tied.map(placeOf));
      if (places.size > 1) junctionRange.ambiguous++;
      for (const place of places) { junctionRange.max[place]++; if (places.size === 1) junctionRange.min[place]++; }
      for (const node of s.nodes) if (sideMask[node]) {
        // Posição ao longo do lado: 0 = canto, 4 = meio.
        for (let side = 0; side < 3; side++) if (sideMask[node]! & (1 << side)) {
          const along = ids.flatMap((_, n) => sideMask[n]! & (1 << side) ? [n] : []);
          const corners = along.filter(n => [3, 5, 6].includes(sideMask[n]!));
          const d = Math.min(...corners.map(c => distancesFrom([c], n => !(sideMask[n]! & (1 << side)))[node]!));
          sideContact[d]!++;
        }
      }
    }
    junctionRing[ring[s.junction]!]!++;
    spineUsesCorner += Number(s.nodes.some(node => [3, 5, 6].includes(sideMask[node]!)));
    for (const node of s.nodes) { cellInSpine[node]!++; spineRingShare[ring[node]!]!++; }
    let group = 0;
    for (let node = 0; node < size; node++) {
      if (board[node] === winner) { cellWinnerStone[node]!++; group++; } else if (board[node]) cellLoserStone[node]!++;
    }
    groupSizes.push(group);
  }

  function connected(board: Uint8Array, a: number, b: number, color: number) {
    const seen = new Uint8Array(size); seen[a] = 1;
    const queue = [a];
    for (const node of queue) for (const next of neighbors[node]!) {
      if (seen[next] || board[next] !== color) continue;
      if (next === b) return true;
      seen[next] = 1; queue.push(next);
    }
    return false;
  }

  // Onde investir as primeiras peças: nas colocações 2 a 15 (a peça de abertura fica de fora e
  // cada cor joga sete), que cor pôs mais peças em cada zona, e quantas vezes ganhou. Os empates
  // não contam. Como Azul ganha mais vezes à partida, compara-se cada cor com a sua própria taxa
  // de vitória (`lift`, em pontos percentuais, média das duas cores). Calcula-se também por lote
  // (partidas livres e de abertura fixada) para ver se o sinal se mantém. É uma associação, não
  // uma prova de causa.
  const zones: [string, (node: number) => boolean][] = [
    ['corners', node => cornerDistance[node]! <= 2], ['line1', node => ring[node] === 1], ['line2', node => ring[node] === 2],
    ['lines34', node => ring[node] === 3 || ring[node] === 4], ['lines56', node => ring[node]! >= 5],
  ];
  const lastEarly = 15;
  const investment = (games: Game[]) => {
    const base = games.filter(g => g.winnerColor === 'azul').length / games.length;
    return Object.fromEntries(zones.map(([name, inZone]) => {
      const c = { blueLead: 0, blueLeadWins: 0, redLead: 0, redLeadWins: 0 };
      for (const g of games) {
        const moves = placementsOf(g);
        let blue = 0, red = 0;
        for (let ply = 1; ply < lastEarly; ply++) if (inZone(moves[ply]!)) { if (ply % 2 === 0) blue++; else red++; }
        const blueWon = g.winnerColor === 'azul';
        if (blue > red) { c.blueLead++; c.blueLeadWins += Number(blueWon); }
        else if (red > blue) { c.redLead++; c.redLeadWins += Number(!blueWon); }
      }
      const lift = 100 * ((c.blueLeadWins / c.blueLead - base) + (c.redLeadWins / c.redLead - (1 - base))) / 2;
      return [name, { ...c, lift: Math.round(lift * 10) / 10 }];
    }));
  };
  const earlyGames = all.filter(g => g.placements >= lastEarly);
  const earlyInvestment = investment(earlyGames);
  const earlyByBatch = { natural: investment(earlyGames.filter(g => g.mode === 'natural')), forced: investment(earlyGames.filter(g => g.mode === 'forced')) };

  const classAverage = (values: Float64Array) => classes.map(({ rep, members }) => ({
    rep: ids[rep]!, perGame: Math.round(1000 * members.reduce((s, node) => s + values[node]!, 0) / members.length / all.length) / 1000 }));
  const histogram = (values: number[]) => Object.fromEntries([...new Set(values)].sort((a, b) => a - b).map(v => [v, values.filter(x => x === v).length]));
  const totalSpine = spineRingShare.reduce((a, b) => a + b, 0);

  // Regra do mapa aplicada às aberturas escolhidas pelo N5 nas partidas livres: o segundo
  // jogador troca quando a classe da casa deu maioria a Azul nas partidas de abertura fixada.
  // Em cada partida livre a posição após a abertura é a mesma com ou sem troca (peça azul,
  // joga Vermelho), por isso o resultado da cor serve de amostra para as duas decisões.
  const classRate = new Map(openingClass.flatMap(c => c.members.map(id => [id, c.n ? c.blueWins / c.n : 0.5] as const)));
  // `expected*` é o que o mapa prevê para as mesmas aberturas; serve para confrontar as duas amostras.
  const rule = { n: 0, wins: 0, swaps: 0, sameAsN5: 0, expectedWins: 0, expectedBlueWins: 0, alwaysSwapWins: 0 };
  for (const g of natural) {
    const swap = classRate.get(g.actions[0]!)! >= 0.5;
    rule.n++; rule.swaps += Number(swap); rule.sameAsN5 += Number(swap === (g.actions[1] === 'swap'));
    rule.wins += Number(swap ? g.winnerColor === 'azul' : g.winnerColor === 'vermelho');
    const p = classRate.get(g.actions[0]!)!;
    rule.expectedWins += Math.max(p, 1 - p); rule.expectedBlueWins += p; rule.alwaysSwapWins += Number(g.winnerColor === 'azul');
  }
  // `swaps`: partidas em que o N5 decidiu trocar (a troca não vinha no prefixo); `keptBlueWins`: vitórias de Azul nas restantes.
  const experiments: Record<string, { prefix: string[]; noswap: boolean; n: number; blueWins: number; firstSeatWins: number; swaps: number; keptBlueWins: number; ci: number[]; seatCI: number[] }> = {};
  for (const g of load('x-') as (Game & { label: string; prefix: string[]; noswap: boolean })[]) {
    const e = experiments[g.label] ??= { prefix: g.prefix, noswap: g.noswap, n: 0, blueWins: 0, firstSeatWins: 0, swaps: 0, keptBlueWins: 0, ci: [], seatCI: [] };
    const swapped = g.actions.includes('swap') && !g.prefix.includes('swap');
    e.n++; e.blueWins += Number(g.winnerColor === 'azul'); e.firstSeatWins += Number(g.winnerSeat === 'jogador1'); e.swaps += Number(swapped); e.keptBlueWins += Number(!swapped && g.winnerColor === 'azul');
  }
  for (const e of Object.values(experiments)) { e.ci = wilson(e.blueWins, e.n); e.seatCI = wilson(e.firstSeatWins, e.n); }
  // X2: a regra do mapa jogada em partidas novas contra as aberturas escolhidas pelo N5.
  const x2 = Object.entries(experiments).filter(([label]) => label.startsWith('x2-')).map(([, e]) => e);
  const mapRuleCheck = { n: x2.reduce((s, e) => s + e.n, 0), secondSeatWins: x2.reduce((s, e) => s + e.n - e.firstSeatWins, 0), swaps: x2.filter(e => e.prefix.includes('swap')).reduce((s, e) => s + e.n, 0), ci: [] as number[] };
  mapRuleCheck.ci = wilson(mapRuleCheck.secondSeatWins, mapRuleCheck.n);
  // Casas que valem exatamente 50% no mapa: a regra ensinada trata-as como indiferentes, o lote X2 trocou.
  const tie = Object.entries(experiments).filter(([label]) => label.startsWith('x2-') && classRate.get(label.slice(3)) === 0.5).map(([, e]) => e);
  const tieN = tie.reduce((s, e) => s + e.n, 0), tieWins = tie.reduce((s, e) => s + e.n - e.firstSeatWins, 0);
  const mapRuleTies = { n: tieN, secondSeatWins: tieWins, restN: mapRuleCheck.n - tieN, restWins: mapRuleCheck.secondSeatWins - tieWins, restCI: wilson(mapRuleCheck.secondSeatWins - tieWins, mapRuleCheck.n - tieN) };
  // Segunda peça (a resposta do Vermelho à abertura) nas casas testadas em X1: com a pesquisa
  // normal (partidas de abertura fixada, sem troca possível) e com a rotina de abertura (X1,
  // quando o N5 podia trocar e não trocou). Conta-se quantas respostas caíram no bordo.
  const x1Cells = Object.entries(experiments).filter(([label]) => label.startsWith('x1-')).map(([label]) => label.slice(3));
  const x1Classes = new Set(x1Cells.map(id => classOf[index.get(id)!]!));
  const normalReplies = forced.filter(g => x1Classes.has(classOf[index.get(g.opening!)!]!)).map(g => index.get(g.actions[1]!)!);
  const openingReplies = (load('x-') as (Game & { label: string })[]).filter(g => g.label.startsWith('x1-') && !g.actions.includes('swap')).map(g => index.get(g.actions[1]!)!);
  const onEdge = (nodes: number[]) => nodes.filter(node => ring[node] === 1).length;
  const secondReply = { normal: { n: normalReplies.length, edge: onEdge(normalReplies) }, openingRoutine: { n: openingReplies.length, edge: onEdge(openingReplies) } };
  // Partidas livres em que o N5 não trocou: a resposta do Vermelho vem da rotina de abertura
  // (strategic-opening.ts) e não da pesquisa normal. `expectedBlueWins` é o que o mapa,
  // medido com a pesquisa normal, prevê para as mesmas casas.
  const keptGames = natural.filter(g => g.actions[1] !== 'swap'), swappedGames = natural.filter(g => g.actions[1] === 'swap');
  const expectedBlue = (games: Game[]) => Math.round(10 * games.reduce((s, g) => s + classRate.get(g.actions[0]!)!, 0)) / 10;
  const keptVersusMap = {
    kept: { n: keptGames.length, blueWins: keptGames.filter(g => g.winnerColor === 'azul').length, expectedBlueWins: expectedBlue(keptGames) },
    swapped: { n: swappedGames.length, blueWins: swappedGames.filter(g => g.winnerColor === 'azul').length, expectedBlueWins: expectedBlue(swappedGames) },
  };
  const summary = {
    generatedFrom: { natural: natural.length, forced: forced.length, swapDecisions: swapRows.length },
    clock: { experimentCuts: (load('x-') as Game[]).reduce((s, g) => s + g.clockCuts, 0), experimentGamesWithCuts: (load('x-') as Game[]).filter(g => g.clockCuts).length, decisions: all.reduce((s, g) => s + g.actions.length - (g.mode === 'forced' ? 1 : 0), 0), cuts: all.reduce((s, g) => s + g.clockCuts, 0), gamesWithCuts: all.filter(g => g.clockCuts).length, maxMs: Math.max(...all.map(g => g.maxMs)) },
    natural: naturalStats,
    experiments,
    secondSeatRule: { ...rule, ci: wilson(rule.wins, rule.n) }, mapRuleCheck, mapRuleTies, secondReply, keptVersusMap,
    openingClass, openingCell,
    forcedOverall: { n: forced.length, blueWins: forced.filter(g => g.winnerColor === 'azul').length },
    placements: { median: median(lengths), min: Math.min(...lengths), max: Math.max(...lengths), p10: [...lengths].sort((a, b) => a - b)[Math.floor(lengths.length / 10)], p90: [...lengths].sort((a, b) => a - b)[Math.floor(lengths.length * 9 / 10)] },
    race: Object.fromEntries(Object.entries(race).map(([p, r]) => [p, { ...r, aheadWinRate: pct(r.aheadWins, r.ahead), lead2WinRate: pct(r.lead2Wins, r.lead2) }])),
    virtual: { games: all.length, seenBeforeEnd: virtualSeen, medianPliesBeforeEnd: virtualLead.length ? median(virtualLead) : null, histogram: histogram(virtualLead) },
    spine: {
      medianLength: median(spineLengths), lengthHistogram: histogram(spineLengths), medianWinnerStones: median(groupSizes),
      junctionRing: junctionRing.slice(1), usesCornerPct: pct(spineUsesCorner, all.length),
      ringSharePct: spineRingShare.slice(1).map(v => pct(v, totalSpine)),
      cellPerGame: classAverage(cellInSpine),
    },
    occupancy: { winner: classAverage(cellWinnerStone), loser: classAverage(cellLoserStone) },
    style: { kind, kindEarly, reply, replyBands, intrusion, noRepair, didRepair, secondStone: { ...secondStone, ring: secondStone.ring.slice(1) },
      ringByPhase: ringByPhase.map(r => r.slice(1)), ringByPly: ringByPly.map(r => r.slice(1)), ringBands: ringBands.map(r => r.slice(1)) },
    milestone: {
      real2: { n: milestone.real2.n, firstWins: milestone.real2.firstWins, rate: pct(milestone.real2.firstWins, milestone.real2.n), ci: wilson(milestone.real2.firstWins, milestone.real2.n), medianPlacement: median(milestone.real2.plies) },
      virtual2: { n: milestone.virtual2.n, firstWins: milestone.virtual2.firstWins, rate: pct(milestone.virtual2.firstWins, milestone.virtual2.n), ci: wilson(milestone.virtual2.firstWins, milestone.virtual2.n), medianPlacement: median(milestone.virtual2.plies) },
    },
    cornerLead: { ...cornerLead, ci: wilson(cornerLead.leaderWins, cornerLead.withLead) },
    earlyInvestment: { lastPlacement: lastEarly, games: earlyGames.length, blueBaseRate: pct(earlyGames.filter(g => g.winnerColor === 'azul').length, earlyGames.length), zones: earlyInvestment, byBatch: earlyByBatch },
    shape: { ...armShape, junctionPlace, junctionRange, longArm: undefined, cornerBasedPct: pct(armShape.cornerBased, all.length), medianLongArm: armShape.longArm.length ? median(armShape.longArm) : null, sideContactByDistanceFromCorner: sideContact.slice(0, 5) },
    classOf: Object.fromEntries(ids.map((id, node) => [id, ids[classOf[node]!]!])),
  };
  writeFileSync(dir + 'summary.json', JSON.stringify(summary, null, 1));
  console.log(JSON.stringify({ ...summary, openingCell: undefined, classOf: undefined, openingClass: summary.openingClass.map(c => `${c.rep}(r${c.ring}) azul ${c.blueWins}/${c.n} troca ${c.swapYes}/${c.swapN}`) }, null, 1));
}
