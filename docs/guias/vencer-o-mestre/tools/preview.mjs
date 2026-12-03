#!/usr/bin/env node
// Abre o guia num Chrome sem interface, tal como o artefacto o serve (esqueleto doctype + reset), e:
//  - tira capturas (computador/telemóvel, claro/escuro) para revisão visual;
//  - percorre todas as figuras e resolve todos os exercícios, falhando se houver erros de consola ou transbordo.
//   node docs/guias/vencer-o-mestre/tools/preview.mjs <pasta de saída>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2];
if (!outDir) { console.error('uso: preview.mjs <pasta>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const body = fs.readFileSync(path.join(root, 'vencer-o-mestre.html'), 'utf8');
const data = JSON.parse(fs.readFileSync(path.join(root, 'dados.json'), 'utf8'));
const doc = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>${body}</body></html>`;
const wrapped = path.join(outDir, 'pagina.html');
fs.writeFileSync(wrapped, doc);
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
let problems = 0;
for (const [name, viewport, scheme] of [['desktop-claro', { width: 1280, height: 900 }, 'light'], ['telemovel-claro', { width: 390, height: 800 }, 'light'], ['desktop-escuro', { width: 1280, height: 900 }, 'dark'], ['telemovel-escuro', { width: 390, height: 800 }, 'dark']]) {
  const page = await browser.newPage({ viewport, colorScheme: scheme, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('file://' + wrapped);
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const figs = await page.locator('figure.fig svg.bd').count();
  const probs = await page.locator('.prob svg.bd').count();
  await page.screenshot({ path: path.join(outDir, `${name}-topo.png`) });
  for (const id of ['borda', 'duas-ameacas', 'exercicios', 'bolso']) {
    await page.locator('#' + id).scrollIntoViewIfNeeded();
    await page.evaluate((i) => document.getElementById(i).scrollIntoView(), id);
    await page.screenshot({ path: path.join(outDir, `${name}-${id}.png`) });
  }
  if (name === 'desktop-claro') {
    // percorre todas as figuras até ao fim
    for (const f of await page.locator('figure.fig').all()) {
      const next = f.locator('button.pri');
      if (!(await next.count())) continue;
      for (let i = 0; i < 100 && !(await next.isDisabled()); i++) await next.click();
      if (!(await next.isDisabled())) { problems++; console.log('FALHA: figura não chegou ao fim', await f.getAttribute('data-d')); }
    }
    await page.evaluate(() => document.getElementById('ler').scrollIntoView());
    await page.screenshot({ path: path.join(outDir, 'figuras-no-fim.png') });
    // exercícios: uma resposta errada e depois a certa, em cada um
    for (const [id, p] of Object.entries(data.problemas)) {
      const host = page.locator(`.prob[data-p="${id}"]`);
      const wrong = Object.keys(p.erros || {})[0];
      if (wrong) { await host.locator('input').fill(wrong); await host.locator('button.pri').click(); if (!(await host.locator('.fb.no').count())) { problems++; console.log('FALHA: sem feedback de erro em', id); } }
      await host.locator('input').fill(p.sol[0]); await host.locator('button[type=submit]').click();
      if (!(await host.locator('.fb.ok').count())) { problems++; console.log('FALHA: solução não aceite em', id); }
      const next = host.locator('button.pri');
      for (let i = 0; i < 100 && !(await next.isDisabled()); i++) await next.click();
      if (!(await next.isDisabled())) { problems++; console.log('FALHA: sequência do exercício não chegou ao fim', id); }
    }
    const placar = await page.locator('#placar').textContent();
    console.log('placar:', placar);
    if (!placar.includes(`${Object.keys(data.problemas).length} de ${Object.keys(data.problemas).length}`)) { problems++; console.log('FALHA: placar'); }
    await page.evaluate(() => document.getElementById('exercicios').scrollIntoView());
    await page.screenshot({ path: path.join(outDir, 'exercicios-resolvidos.png') });
    // clique direto no tabuleiro (primeiro exercício, depois de «Tentar outra vez»)
    const h0 = page.locator('.prob[data-p="p-capturar"]');
    await h0.getByText('Tentar outra vez').click();
    await h0.locator('svg.bd rect.hit').first().click();
    if (!(await h0.locator('.fb').count())) { problems++; console.log('FALHA: clique no tabuleiro sem resposta'); }
  }
  console.log(`${name}: figuras=${figs} exercícios=${probs} transbordo=${overflow}px erros=${errors.length}`, errors.slice(0, 3));
  if (overflow > 0 || errors.length) problems++;
  await page.close();
}
await browser.close();
console.log(problems ? `${problems} problema(s)` : 'sem problemas');
process.exit(problems ? 1 : 0);
