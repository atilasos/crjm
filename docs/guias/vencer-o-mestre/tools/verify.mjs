#!/usr/bin/env node
// Verifica todos os esquemas e exercícios do guia «Vencer o Mestre».
//   node docs/guias/vencer-o-mestre/tools/verify.mjs [--sem-oraculo] [--json saida.json]
// Duas provas independentes:
//   1. solver de cadeias de atari deste diretório (rules.mjs) — o atacante só joga ataris, o defensor tenta tudo;
//   2. solver exato de largura total do repositório (scripts/atari-go-certificates/oracle.py) — «oráculo»,
//      até ao horizonte indicado em cada item (7 ou 9 meios-lances).
// Também confirma que o HTML publicado contém exatamente estes dados.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as R from './rules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const repo = path.resolve(root, '../../..');
const args = process.argv.slice(2);
const useOracle = !args.includes('--sem-oraculo');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const data = JSON.parse(fs.readFileSync(path.join(root, 'dados.json'), 'utf8'));

const names = (a) => [...a].map(R.name).sort();
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const report = [];
let failures = 0;

function oracle(b, side, h) {
  const board = Array.from(b, (v) => '.XO'[v]).join('');
  const out = execFileSync('python3', ['-I', path.join(repo, 'scripts/atari-go-certificates/oracle.py'), 'analyze',
    '--board', board, '--to-move', side === 1 ? 'B' : 'W', '--hmax', String(h), '--cap', '80000000'],
    { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, encoding: 'utf8', maxBuffer: 1 << 24 });
  const r = JSON.parse(out);
  if (r.capHit) throw new Error('oráculo: teto de nós atingido');
  const W = Object.entries(r.moves).filter(([, sig]) => sig.includes('W')).map(([m]) => m);
  const L = Object.entries(r.moves).filter(([, sig]) => sig.includes('L')).map(([m]) => m);
  return { W, L, nodes: r.nodes, sigs: r.moves };
}

function checkItem(id, d, kind) {
  const notes = [];
  const fail = (msg) => { failures++; notes.push(`FALHA: ${msg}`); };
  const ok = (msg) => notes.push(msg);
  let b;
  try { b = R.parseBoard(d.t); } catch (e) { fail(e.message); report.push({ id, kind, notes }); return; }
  const side0 = d.vez ? R.colorOf(d.vez) : null;
  const { x, o } = R.stoneCount(b);
  if (x > 40 || o > 40) fail('mais de 40 pedras de uma cor');
  for (const c of [1, 2]) for (const g of R.groups(b, c)) if (g.libs.size === 0) fail(`grupo sem liberdades em ${R.name(g.stones[0])}`);
  if (!d.frag) {
    if (!side0) fail('posição completa sem indicação de quem joga');
    else if (side0 === 1 ? x !== o : x !== o + 1) fail(`paridade errada (X=${x}, O=${o}, joga ${d.vez})`);
    else ok(`paridade certa (X=${x}, O=${o})`);
    if (side0 && R.captures(b, 3 - side0).length && R.captures(b, side0).length === 0 && kind === 'problema') ok('nota: quem joga tem um grupo em atari');
  }

  const applyChecks = (v, bd, side, where) => {
    if (!v) return;
    for (const [c, n] of Object.entries(v.libs || {})) {
      const g = R.groupAt(bd, R.idx(c));
      if (!g || g.libs.size !== n) fail(`${where}: ${c} tem ${g ? g.libs.size : 'nenhuma pedra'} liberdades, esperado ${n}`);
      else ok(`${where}: ${c} tem ${n} liberdade(s)`);
    }
    for (const c of v.ilegal || []) (R.play(bd, R.idx(c), side) ? fail(`${where}: ${c} devia ser ilegal`) : ok(`${where}: ${c} é ilegal`));
    for (const c of v.legal || []) (R.play(bd, R.idx(c), side) ? ok(`${where}: ${c} é legal`) : fail(`${where}: ${c} devia ser legal`));
    if (v.semCadeia) {
      const s = R.colorOf(v.semCadeia.por);
      if (R.attackerWins(bd, s, v.semCadeia.max)) fail(`${where}: ${v.semCadeia.por} tem cadeia vencedora em ≤${v.semCadeia.max}`);
      else ok(`${where}: ${v.semCadeia.por} não tem cadeia de ataris vencedora em ≤${v.semCadeia.max} meios-lances`);
    }
    if (v.cadeia) {
      const s = R.colorOf(v.cadeia.por);
      const w = names(R.winningChainMoves(bd, s, v.cadeia.max));
      if (!same(w, v.cadeia.jogadas)) fail(`${where}: jogadas de cadeia vencedoras em ≤${v.cadeia.max} = [${w}], esperado [${v.cadeia.jogadas}]`);
      else ok(`${where}: cadeia vencedora em ≤${v.cadeia.max} só com [${w}]`);
    }
    if (v.calma) {
      const s = R.colorOf(v.calma.por);
      if (!R.quietMoveWins(bd, s, R.idx(v.calma.jogada), v.calma.cadeia)) fail(`${where}: ${v.calma.jogada} não ganha contra todas as respostas`);
      else ok(`${where}: depois de ${v.calma.jogada}, todas as respostas legais perdem em ≤${v.calma.cadeia} meios-lances`);
      if (v.calma.unicas) {
        const q = names(R.winningQuietMoves(bd, s, v.calma.cadeia));
        if (!same(q, v.calma.unicas)) fail(`${where}: jogadas calmas vencedoras = [${q}], esperado [${v.calma.unicas}]`);
        else ok(`${where}: única(s) jogada(s) calma(s) vencedora(s): [${q}]`);
      }
    }
    if (v.semDefesa) {
      const s = R.colorOf(v.semDefesa.de);
      if (s !== side) fail(`${where}: semDefesa pede ${v.semDefesa.de} a jogar`);
      const defs = names(R.defencesAgainstChain(bd, s, v.semDefesa.max));
      if (defs.length) fail(`${where}: ${v.semDefesa.de} ainda tem defesas [${defs}]`);
      else ok(`${where}: ${v.semDefesa.de} perde contra qualquer jogada (cadeia ≤${v.semDefesa.max})`);
    }
    if (v.seguras) {
      for (const [k, n] of Object.entries(v.seguras)) {
        const m = R.solidMoves(bd, R.colorOf(k)).length;
        if (m !== n) fail(`${where}: ${k} tem ${m} pontos seguros, esperado ${n}`); else ok(`${where}: ${k} tem ${n} pontos seguros (sem atari próprio nem captura forçada em 3)`);
      }
    }
    for (const [k, n] of Object.entries(v.semAtari || {})) {
      const m = R.safeMoves(bd, R.colorOf(k)).length;
      if (m !== n) fail(`${where}: ${k} tem ${m} jogadas que não deixam um grupo seu em atari, esperado ${n}`); else ok(`${where}: ${k} tem ${n} jogadas que não deixam um grupo seu em atari`);
    }
    if (v.oraculo && v.oraculo.W && useOracle) {
      const r = oracle(bd, side, v.oraculo.h);
      if (!same(r.W, v.oraculo.W)) fail(`${where}: oráculo (h=${v.oraculo.h}) dá vitória forçada a [${r.W}], esperado [${v.oraculo.W}]`);
      else ok(`${where}: oráculo exato (h=${v.oraculo.h}, ${r.nodes} nós) confirma vitória forçada só com [${r.W}]`);
    }
  };

  const v = d.ver || {};
  if (kind === 'diagrama') applyChecks(v, b, side0 ?? 1, 'início');

  // sequências: a principal e, nos exercícios com várias soluções, uma por solução
  const tipo = v.tipo;
  const replay = (seq, label) => {
    let bd = b, side = side0, capturedBy = null;
    const boards = [b];
    for (let i = 0; i < seq.length; i++) {
      const [c] = seq[i];
      if (capturedBy) { fail(`${label}: jogada ${c} depois de uma captura`); break; }
      const r = R.play(bd, R.idx(c), side);
      if (!r) { fail(`${label}: jogada ${i + 1} (${c}) ilegal`); break; }
      bd = r.board; boards.push(bd);
      if (r.captured.length) capturedBy = side;
      side = 3 - side;
    }
    return { bd, side, capturedBy, boards };
  };
  const seq = d.seq || [];
  const main = replay(seq, 'sequência');
  if (seq.length) {
    if (kind === 'problema' && tipo === 'defesa') {
      if (main.capturedBy && main.capturedBy !== side0) fail('a sequência de defesa acaba com captura do adversário');
      else ok(`sequência legal de ${seq.length} jogadas${main.capturedBy ? ', acaba em captura de quem defende' : ', sem captura'}`);
    } else if (v.captura || kind === 'problema') {
      const want = kind === 'problema' ? side0 : R.colorOf(v.captura);
      if (main.capturedBy !== want) fail('a sequência não acaba com a captura esperada'); else ok(`sequência legal de ${seq.length} jogadas, acaba em captura`);
    } else if (main.capturedBy) fail('captura inesperada na sequência');
    else ok(`sequência legal de ${seq.length} jogadas, sem captura`);
  }
  // a linha mostrada é forçada: cada jogada do atacante mantém a vitória
  const forced = (sq, boards, quietFirst, label) => {
    for (let i = quietFirst ? 2 : 0; i < sq.length; i += 2) {
      const left = sq.length - i;
      if (!R.winningChainMoves(boards[i], side0, left).includes(R.idx(sq[i][0]))) fail(`${label}: jogada ${i + 1} (${sq[i][0]}) não mantém a vitória forçada`);
    }
    if (quietFirst && !R.quietMoveWins(boards[0], side0, R.idx(sq[0][0]), sq.length - 1)) fail(`${label}: a primeira jogada (${sq[0][0]}) não ganha contra todas as respostas em ≤${sq.length - 1}`);
  };
  const forcedBy = kind === 'problema' ? (tipo === 'defesa' ? null : side0) : (v.cadeia ? R.colorOf(v.cadeia.por) : v.calma ? R.colorOf(v.calma.por) : null);
  if (forcedBy && seq.length && forcedBy === side0) {
    forced(seq, main.boards, kind === 'problema' ? tipo === 'calma' : !!v.calma, 'sequência');
    ok('cada jogada do atacante na linha mostrada mantém a vitória forçada');
  }
  for (const a of v.apos || []) applyChecks(a, main.boards[a.n], a.n % 2 === 0 ? side0 : 3 - side0, `após ${a.n} jogadas`);
  if (v.fim) applyChecks(v.fim, main.bd, main.side, 'fim');

  if (kind === 'problema') {
    const sol = d.sol, lentas = Object.keys(d.lentas || {});
    if (!sol.includes(seq[0][0])) fail('a sequência principal não começa por uma solução');
    for (const [c, sq] of Object.entries(d.seqs || {})) {
      if (!sol.includes(c) || sq[0][0] !== c) fail(`variante ${c}: não começa pela solução ${c}`);
      const rp = replay(sq, `variante ${c}`);
      if (tipo === 'defesa') { if (rp.capturedBy && rp.capturedBy !== side0) fail(`variante ${c}: acaba com captura do adversário`); else ok(`variante ${c}: sequência legal de ${sq.length} jogadas`); }
      else if (rp.capturedBy !== side0) fail(`variante ${c}: não acaba com a captura esperada`);
      else { forced(sq, rp.boards, tipo === 'calma', `variante ${c}`); ok(`variante ${c}: sequência legal de ${sq.length} jogadas, forçada, acaba em captura`); }
    }
    for (const c of sol) if (c !== seq[0][0] && sol.length > 1 && !(d.seqs || {})[c]) fail(`a solução ${c} não tem sequência própria`);
    let r = null;
    if (v.oraculo && useOracle) r = oracle(b, side0, v.oraculo.h);
    if (tipo === 'defesa') {
      const att = 3 - side0;
      for (const c of sol) {
        const p = R.play(b, R.idx(c), side0);
        if (!p) { fail(`solução ${c} ilegal`); continue; }
        if (R.attackerWins(p.board, att, v.max)) fail(`depois de ${c} o adversário tem cadeia vencedora em ≤${v.max}`);
        else if (R.winningQuietMoves(p.board, att, v.cadeia).length) fail(`depois de ${c} o adversário tem jogada calma vencedora`);
        else ok(`solver de cadeias: depois de ${c} o adversário não tem cadeia (≤${v.max}) nem jogada calma vencedora (≤${v.cadeia})`);
      }
      if (r) {
        const notL = Object.entries(r.sigs).filter(([, sig]) => !sig.includes('L')).map(([m]) => m);
        if (!same(notL, sol)) fail(`oráculo (h=${v.oraculo.h}): jogadas que não perdem à força = [${notL}], esperado [${sol}]`);
        else ok(`oráculo exato (h=${v.oraculo.h}, ${r.nodes} nós): só [${notL}] não perdem à força; as outras ${Object.keys(r.sigs).length - notL.length} jogadas legais perdem em ≤${Math.max(...Object.values(r.sigs).map((sig) => sig.indexOf('L') + 1))} meios-lances`);
      }
    } else {
      let found;
      if (tipo === 'cadeia') found = names(R.winningChainMoves(b, side0, v.max));
      else {
        const chain = R.winningChainMoves(b, side0, v.cadeia + 2);
        found = names(new Set([...chain, ...R.winningQuietMoves(b, side0, v.cadeia)]));
      }
      if (!same(found, sol)) fail(`solver de cadeias: soluções = [${found}], esperado [${sol}]`);
      else ok(`solver de cadeias: solução(ões) [${found}], mais nenhuma no prazo do exercício`);
      const justificadas = new Set();
      if (v.lentasCadeia) {
        const slow = names(R.winningChainMoves(b, side0, v.lentasCadeia)).filter((m) => !sol.includes(m));
        for (const m of slow) { if (!lentas.includes(m)) fail(`cadeia mais lenta (≤${v.lentasCadeia}) com ${m} não está assinalada em «lentas»`); justificadas.add(m); }
        ok(`solver de cadeias (≤${v.lentasCadeia}): vitórias mais lentas [${slow}]`);
      }
      if (r) {
        const first = (m) => r.sigs[m].indexOf('W') + 1;
        const fast = Math.max(...sol.map(first));
        for (const m of sol) if (!r.W.includes(m)) fail(`oráculo (h=${v.oraculo.h}): a solução ${m} não ganha à força`);
        for (const m of r.W) {
          if (sol.includes(m)) continue;
          if (!lentas.includes(m)) fail(`oráculo (h=${v.oraculo.h}): ${m} também ganha à força (em ${first(m)}) e não está em «lentas»`);
          else if (first(m) <= fast) fail(`oráculo: a jogada «lenta» ${m} ganha tão depressa como a solução`);
          justificadas.add(m);
        }
        const slowTxt = r.W.filter((m) => !sol.includes(m)).map((m) => `${m} em ${first(m)}`);
        ok(`oráculo exato (h=${v.oraculo.h}, ${r.nodes} nós, todas as jogadas legais dos dois lados): [${sol.map((m) => `${m} em ${first(m)}`)}] ganha(m) à força${slowTxt.length ? `; mais lentas e assinaladas: [${slowTxt}]` : '; mais nenhuma jogada ganha neste horizonte'}`);
        for (const e of Object.keys(d.erros || {})) notes.push(`  erro ${e}: assinatura do oráculo ${r.sigs[e]}`);
        for (const m of lentas) if (!justificadas.has(m)) fail(`«lenta» ${m} sem prova de que ganha`);
      }
    }
    for (const e of [...Object.keys(d.erros || {}), ...lentas]) {
      if (sol.includes(e)) fail(`${e} é uma solução e está em erros/lentas`);
      if (!R.play(b, R.idx(e), side0)) fail(`${e} (erros/lentas) é ilegal`);
    }
    for (const e of Object.keys(d.erros || {})) if (lentas.includes(e)) fail(`${e} está em erros e em lentas`);
  }
  report.push({ id, kind, notes });
}

for (const [id, d] of Object.entries(data.diagramas)) checkItem(id, d, 'diagrama');
for (const [id, d] of Object.entries(data.problemas)) checkItem(id, d, 'problema');

// O HTML publicado tem de conter exatamente estes dados.
const htmlPath = path.join(root, 'vencer-o-mestre.html');
let embedded = 'HTML ainda não gerado';
if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const m = /<script type="application\/json" id="dados">([\s\S]*?)<\/script>/.exec(html);
  if (!m) { failures++; embedded = 'FALHA: bloco de dados não encontrado no HTML'; }
  else if (JSON.stringify(JSON.parse(m[1])) !== JSON.stringify(data)) { failures++; embedded = 'FALHA: os dados do HTML diferem de dados.json'; }
  else embedded = 'os dados embutidos no HTML são iguais a dados.json';
  const used = [...html.matchAll(/data-(?:d|p)="([\w-]+)"/g)].map((x) => x[1]);
  const all = [...Object.keys(data.diagramas), ...Object.keys(data.problemas)];
  const missing = used.filter((u) => !all.includes(u)), unused = all.filter((a) => !used.includes(a));
  if (missing.length) { failures++; embedded += `; FALHA: o HTML usa ids inexistentes [${missing}]`; }
  if (unused.length) embedded += `; aviso: ids não usados no HTML [${unused}]`;
}

for (const r of report) {
  console.log(`\n[${r.kind}] ${r.id}`);
  for (const n of r.notes) console.log(`  ${n}`);
}
console.log(`\n${embedded}`);
console.log(`\n${report.length} itens verificados, ${failures} falha(s)${useOracle ? '' : ' (sem oráculo)'}`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ data: new Date().toISOString(), oraculo: useOracle, falhas: failures, html: embedded, itens: report }, null, 2) + '\n');
process.exit(failures ? 1 : 0);
