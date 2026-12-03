#!/usr/bin/env node
// CLI reprodutível para consultar motores WASM (histórico/candidato) e servidores HTTP com as
// posições do corpus táctico. Escreve decisões brutas + identidades (hashes, health) + resumo.
// Não corre arenas; consultas serializadas. Para evidência oficial usar o runner
// scripts/atari-go-tactical-evaluation (verifica certificados, compromissos e journal).
//
//   node scripts/atari-go-certificates/query-engines.mjs \
//     --items artifacts/atari-go-2027/corpus/dev/items.jsonl \
//     --engine "id=historical,kind=wasm,pkg=/tmp/crjm-atari-dec/baseline/local/wasm/pkg,core5=4" \
//     --engine "id=candidate,kind=wasm,pkg=/abs/dist/ai/atari-go/HASH/wasm/pkg,rules=crjm-2027" \
//     --engine "id=server,kind=http,url=http://127.0.0.1:18101,rules=crjm-2027,levels=6" \
//     --levels 1,2,3,4,5 --motifs immediate-capture,ladder --limit 24 --out decisions.json
//
// Opções do motor: kind=wasm|http; pkg=<dir com atari_go_ai.js + atari_go_ai_bg.wasm>; url=<base>;
// rules=crjm-2027 (omitir = regras legadas); core5=<nível central usado no UI N5> (histórico = 4);
// levels=<lista> (por omissão --levels; http por omissão 6); budget=<ms> (por omissão tabela UI).
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const BUDGET = [0, 100, 250, 500, 1000, 2000, 2000]; // N1..N6 (UI)
const sha = (b) => createHash('sha256').update(b).digest('hex');
const label = (p) => 'ABCDEFGHI'[p % 9] + (9 - Math.floor(p / 9));

function parseEngine(spec) {
  const o = Object.fromEntries(spec.split(',').map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
  if (!o.id || !['wasm', 'http'].includes(o.kind)) throw new Error(`motor inválido: ${spec}`);
  return o;
}

async function makeWasm(o) {
  const pkg = resolve(o.pkg);
  const glue = readFileSync(join(pkg, 'atari_go_ai.js'));
  const bytes = readFileSync(join(pkg, 'atari_go_ai_bg.wasm'));
  // wasm-bindgen guarda a instância no módulo: importar a cola num caminho privado por motor.
  const dir = mkdtempSync(join(tmpdir(), 'atari-oracle-glue-'));
  let api;
  try {
    const file = join(dir, 'atari_go_ai.mjs');
    writeFileSync(file, glue, { mode: 0o600 });
    api = await import(pathToFileURL(file).href);
    api.initSync({ module: bytes });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const rules2027 = o.rules === 'crjm-2027';
  if (rules2027) {
    if (typeof api.set_rules_version !== 'function') throw new Error(`${o.id}: o WASM não suporta set_rules_version`);
    api.set_rules_version(1);
  }
  return {
    identity: { kind: 'wasm', pkg, glueSha256: sha(glue), wasmSha256: sha(bytes), rules: o.rules ?? 'legacy' },
    choose(item, level, budgetMs, seed) {
      api.init(seed);
      api.set_position(Uint8Array.from(item.boardArray), item.toPlay - 1);
      const coreLevel = level === 5 && o.core5 ? Number(o.core5) : level;
      const move = api.best_move(budgetMs, coreLevel);
      return { move, stats: api.stats?.(), coreLevel };
    },
  };
}

async function makeHttp(o) {
  const url = o.url.replace(/\/$/, '');
  const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) })).json();
  return {
    identity: { kind: 'http', url, health, rules: o.rules ?? 'legacy' },
    async choose(item, level, budgetMs) {
      const res = await fetch(`${url}/move`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(2500),
        // `seed` é omitido de propósito: o servidor real não o recebe.
        body: JSON.stringify({ board: item.boardArray, toPlay: item.toPlay, lastMove: item.lastMove, timeBudgetMs: budgetMs,
          ...(o.rules && { rulesVersion: o.rules }) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = await res.json();
      return { move: body.move, stats: body.stats, coreLevel: level };
    },
  };
}

async function main() {
  const { values: v } = parseArgs({ options: {
    items: { type: 'string' }, engine: { type: 'string', multiple: true }, levels: { type: 'string', default: '1,2,3,4,5' },
    motifs: { type: 'string' }, limit: { type: 'string' }, 'budget-ms': { type: 'string' }, seed: { type: 'string', default: '20270219' },
    out: { type: 'string' }, 'dry-run': { type: 'boolean', default: false },
  } });
  if (!v.items || !v.engine?.length || !v.out) throw new Error('uso: --items F --engine SPEC... --out F (ver cabeçalho)');
  const raw = readFileSync(v.items);
  let items = raw.toString().trim().split('\n').map((l) => JSON.parse(l));
  if (v.motifs) { const keep = new Set(v.motifs.split(',')); items = items.filter((i) => keep.has(i.motif)); }
  if (v.limit) {
    const per = new Map(); const n = Number(v.limit);
    items = items.filter((i) => { const c = per.get(i.motif) ?? 0; per.set(i.motif, c + 1); return c < n; });
  }
  const engines = [];
  for (const spec of v.engine) {
    const o = parseEngine(spec);
    engines.push({ o, impl: o.kind === 'wasm' ? await makeWasm(o) : await makeHttp(o) });
  }
  const rows = [];
  for (const { o, impl } of engines) {
    const levels = (o.levels ?? (o.kind === 'http' ? '6' : v.levels)).split(',').map(Number);
    for (const level of levels) {
      const budget = Number(o.budget ?? v['budget-ms'] ?? BUDGET[level]);
      for (const item of items) {
        if (item.level > level) continue; // cada nível herda os motivos dos anteriores
        const seed = (Number(v.seed) + level * 1009 + item.proposal.index * 31) >>> 0;
        const legal = new Set(item.moves.map((m) => m.m));
        const t0 = performance.now();
        let rec;
        try {
          const r = v['dry-run'] ? { move: item.correctMoves[0], stats: null, coreLevel: level } : await impl.choose(item, level, budget, seed);
          rec = { move: r.move, stats: r.stats ?? null, coreLevel: r.coreLevel };
        } catch (error) {
          rec = { move: null, error: String(error?.message ?? error) };
        }
        const elapsedMs = performance.now() - t0;
        const legalMove = rec.move !== null && legal.has(rec.move);
        rows.push({
          engine: o.id, level, budgetMs: budget, seed: o.kind === 'http' ? null : seed, item: item.id, family: item.family, motif: item.motif,
          move: rec.move, label: legalMove ? label(rec.move) : null, legal: legalMove, correct: legalMove && item.correctMoves.includes(rec.move),
          safe: legalMove && item.inherited.safeMoves.includes(rec.move), elapsedMs: Math.round(elapsedMs * 10) / 10,
          coreLevel: rec.coreLevel ?? null, error: rec.error ?? null, stats: rec.stats ?? null,
        });
      }
    }
  }
  const summary = {};
  for (const r of rows) {
    const k = `${r.engine}|N${r.level}|${r.motif}`;
    const s = (summary[k] ??= { n: 0, correct: 0, illegal: 0, errors: 0, maxMs: 0 });
    s.n += 1; s.correct += r.correct ? 1 : 0; s.illegal += !r.legal && !r.error ? 1 : 0; s.errors += r.error ? 1 : 0;
    s.maxMs = Math.max(s.maxMs, r.elapsedMs);
  }
  writeFileSync(v.out, JSON.stringify({
    schema: 1, tool: 'atari-go-certificates/query-engines.mjs', itemsFile: resolve(v.items), itemsSha256: sha(raw),
    node: process.version, startedAt: new Date().toISOString(), levels: v.levels, engines: engines.map(({ o, impl }) => ({ ...o, identity: impl.identity })),
    summary, rows,
  }, null, 1));
  console.log(`${rows.length} decisões → ${v.out}`);
  for (const [k, s] of Object.entries(summary)) console.log(`${k}: ${s.correct}/${s.n}${s.illegal ? ` ilegais=${s.illegal}` : ''}${s.errors ? ` erros=${s.errors}` : ''}`);
}

await main();
