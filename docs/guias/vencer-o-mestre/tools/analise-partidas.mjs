#!/usr/bin/env node
// Análise das partidas da prova final V7 que sustenta os números do guia «Vencer o Mestre».
//   node docs/guias/vencer-o-mestre/tools/analise-partidas.mjs <pasta com os .jsonl da promoção> <saida.json>
// Lê os diários (só leitura), reproduz cada partida com rules.mjs e mede:
//   1. quantas capturas finais atingem um grupo com pedra na 1.ª linha (todas / só aberturas sem pedra na 1.ª linha);
//   2. como o N6 candidato perdeu cada uma das suas derrotas (adjacent-6 e historical-6), com o solver de cadeias.
import fs from 'node:fs';
import path from 'node:path';
import * as R from './rules.mjs';

const [dir, outPath] = process.argv.slice(2);
if (!dir || !outPath) { console.error('uso: analise-partidas.mjs <pasta> <saida.json>'); process.exit(2); }
const line = (i) => { const r = Math.floor(i / 9), c = i % 9; return Math.min(r, 8 - r, c, 8 - c) + 1; };
const games = (f) => fs.readFileSync(path.join(dir, `${f}.jsonl`), 'utf8').trim().split('\n').slice(1).map((l) => JSON.parse(l)).filter((g) => g.type === 'game');

// 1. Borda
const edge = { ficheiros: ['adjacent-4', 'adjacent-5', 'adjacent-6', 'historical-6'], partidas: 0, replayMismatches: 0, capturaToca1aLinha: 0, aberturaCom1aLinha: 0,
  aberturaSem1aLinha: { partidas: 0, capturaToca1aLinha: 0, linhaMaisBaixaDoGrupoCapturado: {} } };
for (const f of edge.ficheiros) for (const g of games(f)) {
  if (g.result.reason !== 'capture') continue;
  let b = new Int8Array(81), side = 1, bad = false;
  for (const m of g.opening.moves) { b = R.play(b, m, side).board; side = 3 - side; }
  for (const mv of g.moves) { if (R.to81(b) !== mv.position) { bad = true; break; } b = R.play(b, mv.move, mv.side).board; }
  if (bad || R.to81(b) !== g.finalPosition) edge.replayMismatches++;
  edge.partidas++;
  const low = Math.min(...g.result.removed.map(line));
  if (low === 1) edge.capturaToca1aLinha++;
  if (g.opening.moves.some((m) => line(m) === 1)) { edge.aberturaCom1aLinha++; continue; }
  const c = edge.aberturaSem1aLinha; c.partidas++; if (low === 1) c.capturaToca1aLinha++;
  c.linhaMaisBaixaDoGrupoCapturado[low] = (c.linhaMaisBaixaDoGrupoCapturado[low] || 0) + 1;
}

// 2. Derrotas do N6 candidato
const CHAIN = 13, QUIET = 11;
const classes = {}, exemplos = [];
let derrotas = 0;
for (const f of ['adjacent-6', 'historical-6']) for (const g of games(f)) {
  if (g.result.reason !== 'capture' || g.result.winner === g.subjectColor) continue;
  derrotas++;
  const winner = g.result.winner, nOpen = g.opening.moves.length;
  const all = [...g.opening.moves, ...g.moves.map((m) => m.move)];
  let b = new Int8Array(81), side = 1; const boards = [b], sides = [1];
  for (const m of all) { b = R.play(b, m, side).board; side = 3 - side; boards.push(b); sides.push(side); }
  // primeira posição, com o vencedor a jogar, em que ele já tem uma cadeia de ataris vencedora
  let p0 = null;
  for (let p = nOpen; p < all.length; p++) if (sides[p] === winner && R.chainDepth(boards[p], winner, CHAIN) !== null) { p0 = p; break; }
  let klass;
  if (p0 === null) klass = 'sem cadeia detetada';
  else if (p0 - 2 < nOpen) klass = 'abertura sorteada';
  else if (R.quietMoveWins(boards[p0 - 2], winner, all[p0 - 2], QUIET)) klass = 'jogada calma imparável';
  else if (R.defencesAgainstChain(boards[p0 - 1], 3 - winner, CHAIN).length === 0) klass = 'sem defesa (perdido antes)';
  else klass = 'resposta errada do N6';
  classes[klass] = (classes[klass] || 0) + 1;
  exemplos.push({ ficheiro: f, chave: g.key, classe: klass, jogadas: all.map(R.name).join(' '), abertura: nOpen,
    jogadaDecisiva: p0 !== null && p0 - 2 >= nOpen ? R.name(all[p0 - 2]) : null, plyDecisivo: p0 !== null ? p0 - 2 : null,
    capturaToca1aLinha: g.result.removed.some((i) => line(i) === 1) });
}
const out = {
  gerado: new Date().toISOString(),
  metodo: {
    borda: 'linha = distância à margem mais próxima + 1; conta-se a partida se alguma pedra capturada está na 1.ª linha',
    derrotas: `p0 = primeira posição (depois da abertura sorteada) em que o vencedor, a jogar, tem cadeia de ataris vencedora em ≤${CHAIN} meios-lances. `
      + `"abertura sorteada": p0 chega antes da 2.ª jogada livre do vencedor. "jogada calma imparável": a jogada anterior do vencedor não capturava nem dava atari e, contra qualquer resposta legal, deixava cadeia vencedora em ≤${QUIET}. `
      + '"resposta errada do N6": havia resposta que evitava todas as cadeias. O solver é correto mas incompleto (só vê cadeias de ataris), por isso estas classes são limites inferiores de "forçado".',
  },
  borda: edge,
  derrotasN6: { total: derrotas, classes, porClasseTocando1aLinha: Object.fromEntries(Object.keys(classes).map((k) => [k, exemplos.filter((e) => e.classe === k && e.capturaToca1aLinha).length])) },
  partidas: exemplos,
};
fs.writeFileSync(outPath, JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ borda: out.borda, derrotasN6: out.derrotasN6 }, null, 1));
