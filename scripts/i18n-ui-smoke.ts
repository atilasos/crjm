/** Run with node (native TS support), using an Agent Browser Hub session's CDP URL. */
import { type Page } from 'playwright';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { assertNoOverflow, launchBrowser, SMOKE_CATALOGS, startBunServer, type SmokeLocale } from './lib/browser-smoke.ts';

if (!process.env.HUB_CDP_URL) throw new Error('Set HUB_CDP_URL to the CDP URL of your Agent Browser Hub session.');
const directory = await mkdtemp(join(tmpdir(), 'crjm-i18n-')), port = 5200 + process.pid % 300, tournamentPort = port + 400;
const base = `http://127.0.0.1:${port}`, tournament = `http://127.0.0.1:${tournamentPort}`, classFile = join(directory, 'classes.json'), code = 'ABC234';
await writeFile(classFile, JSON.stringify({ classes: [{ id: 'test-class', name: '4.º A', createdAt: new Date().toISOString(), students: [{ id: 'test-pupil', name: 'Mestre', code }] }] }));
const app = await startBunServer({ script: 'src/index.ts', env: { PORT: String(port), CRJM_LEARNER_DB_PATH: join(directory, 'learner.sqlite'), NODE_ENV: 'production' }, healthUrl: `${base}/api/health`, stdio: 'ignore', useGateBun: false });
const server = await startBunServer({ script: 'src/server/tournament-server.ts', env: { PORT: String(tournamentPort), CLASS_STORE_PATH: classFile, ADMIN_KEY: 'local-i18n-test-only' }, healthUrl: `${tournament}/health`, stdio: 'ignore', useGateBun: false });
const browser = await launchBrowser('i18n-ui-smoke');
const reports: string[] = [], errors: string[] = [];

async function language(page: Page, locale: SmokeLocale) {
  await page.locator('[data-language-selector]').selectOption(locale);
  await page.waitForFunction(exp => document.documentElement.lang === exp, locale);
  const catalog = SMOKE_CATALOGS[locale], initialTheme = await page.locator('html').getAttribute('data-theme');
  for (let i = 0; i < 2; i++) {
    const theme = await page.locator('html').getAttribute('data-theme');
    await page.getByRole('button', { name: catalog[theme === 'claro' ? 'Ativar modo noite' : 'Ativar modo dia'], exact: true }).click();
    await assertNoOverflow(page, `${locale}/${theme}`);
  }
  assert.equal(await page.locator('html').getAttribute('data-theme'), initialTheme);
}

const boardState = (page: Page) => page.locator('.game-container').evaluate(el => ({
  disabled: Array.from(el.querySelectorAll('button')).map(b => b.disabled),
  circles: Array.from(el.querySelectorAll('circle')).map(c => [c.getAttribute('cx'), c.getAttribute('cy'), c.getAttribute('fill')]),
  polygons: Array.from(el.querySelectorAll('polygon')).map(p => p.getAttribute('fill')),
  pieces: Array.from(el.querySelectorAll('.grid button')).map(b => b.innerHTML),
}));

async function play(page: Page, game: string) {
  const squares = page.locator('.game-container .grid button');
  if (game === 'gatos-caes' || game === 'atari-go') await page.locator('.game-container .grid button:not([disabled])').first().click();
  else if (game === 'dominorio') await squares.first().click();
  else if (game === 'quelhas') { await squares.nth(0).click(); await squares.nth(10).click(); }
  else if (game === 'produto') await page.locator('.game-container svg g').first().click();
  else if (game === 'nex') {
    await page.getByRole('button', { name: 'Placement', exact: true }).click();
    const cells = page.locator('.game-container svg g > polygon:first-child');
    await cells.nth(0).click(); await page.getByRole('button', { name: 'Neutral', exact: true }).click(); await cells.nth(1).click();
    await cells.nth(1).and(page.locator('[fill="#9ca3af"]')).waitFor();
  }
}

async function login(page: Page) {
  await page.goto(`${base}/#/entrar`);
  const form = page.locator('form');
  await form.locator('input').nth(0).fill(tournament.replace('http:', 'ws:'));
  await form.locator('input').nth(1).fill(code);
  await form.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('heading', { name: /Mestre/ }).waitFor();
}

try {
  const { 'pt-PT': pt, en, ne } = SMOKE_CATALOGS;
  await mkdir('artifacts/i18n', { recursive: true });
  for (const width of [1440, 1024, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    assert.equal(await page.locator('html').getAttribute('lang'), 'pt-PT');
    await language(page, 'en'); await page.getByRole('heading', { name: 'CRJM practice' }).waitFor();
    await assertNoOverflow(page, `${width}px home`);
    await page.reload(); await page.getByRole('heading', { name: 'CRJM practice' }).waitFor();
    for (const game of ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex']) {
      await page.goto(`${base}/#/${game}`);
      await page.getByRole('button', { name: /vs Computer/ }).click();
      const localMode = page.getByRole('button', { name: /2 players/ });
      await localMode.waitFor();
      if (game === 'nex') await localMode.click();
      await play(page, game);
      const before = await boardState(page);
      await language(page, 'ne');
      assert.deepEqual(await boardState(page), before, `${game}: NE changed board`);
      assert.ok((await page.locator('.rules-panel').innerText()).includes('नियम:'), `${game}: Nepali rules missing`);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.fonts.check('16px "Noto Sans Devanagari"', 'नेपाली')));
      await assertNoOverflow(page, `${width}px ${game} ne`);
      await writeFile(`artifacts/i18n/${game}-ne-${width}.txt`, await page.locator('body').innerText());
      if (width === 390 && game === 'produto') await page.screenshot({ path: 'artifacts/i18n/produto-ne-mobile.png', fullPage: true });
      for (const loc of ['pt-PT', 'en'] as const) { await language(page, loc); assert.deepEqual(await boardState(page), before, `${game}: ${loc} changed board`); }
      await assertNoOverflow(page, `${width}px ${game} en`);
      const rules = await page.locator('.rules-panel').innerText();
      assert.ok(rules.includes('Rules for'), `${game}: English rules missing`);
      if (game === 'quelhas') assert.ok(rules.includes('last move loses'));
      if (game === 'atari-go') assert.ok(rules.includes('capture WINS'));
      await writeFile(`artifacts/i18n/${game}-${width}.txt`, await page.locator('body').innerText());
      reports.push(`${width}px ${game}: state preserved in PT/EN/NE`);
    }
    await page.goto(`${base}/#/puzzles`);
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.locator('[data-puzzle-option="centro"]').click();
    await page.getByRole('article').getByRole('button', { name: 'Ask for a hint', exact: true }).click();
    await language(page, 'pt-PT'); await page.getByRole('button', { name: 'Confirmar resposta' }).click();
    await page.getByRole('article').getByText(pt['✓ Boa leitura — ideia praticada'], { exact: true }).waitFor();
    for (const [loc, hintTxt, shot] of [['en', 'The first piece cannot start near the edge.', 'lab-en-mobile.png'], ['ne', 'पहिलो गोटी किनारामा राख्न मिल्दैन।', 'lab-ne-mobile.png']] as const) {
      await language(page, loc);
      await page.getByText(hintTxt, { exact: true }).waitFor();
      await page.getByRole('article').getByText(SMOKE_CATALOGS[loc]['✓ Boa leitura — ideia praticada'], { exact: true }).waitFor();
      await assertNoOverflow(page, `${width}px lab ${loc}`);
      if (width === 390) await page.screenshot({ path: `artifacts/i18n/${shot}`, fullPage: true });
    }
    await page.reload(); assert.equal(await page.locator('html').getAttribute('lang'), 'ne');
    await language(page, 'en');
    await page.goto(`${base}/#/gatos-caes`); await page.getByRole('button', { name: /^L1,/ }).click();
    const tutor = page.locator('[data-thinking-tutor]');
    assert.equal(await tutor.locator('[data-tutor-solution]').count(), 0);
    for (const k of ['Pedir uma pista', 'Ajudar a comparar', 'Ver um exemplo de jogada'] as const) await tutor.getByRole('button', { name: en[k], exact: true }).click();
    await page.getByText('Prefer a safe centre square that keeps several legal options for the next cycle.', { exact: false }).waitFor();
    const tutorBoard = await boardState(page);
    for (const [loc, text] of [['pt-PT', 'Privilegia uma casa central segura que te mantenha várias saídas legais para o ciclo seguinte.'], ['en', 'Prefer a safe centre square that keeps several legal options for the next cycle.'], ['ne', 'अर्को पालोका लागि धेरै मान्य विकल्प जोगाउने बीचको सुरक्षित कोठा रोज।']] as const) {
      await language(page, loc); await page.getByText(text, { exact: false }).waitFor();
    }
    assert.deepEqual(await boardState(page), tutorBoard);
    await assertNoOverflow(page, `${width}px tutor`);
    reports.push(`${width}px puzzles: answer, hint and feedback preserved`);
    await context.close();
  }
  assert.equal((await fetch(`${tournament}/api/student/locale`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, locale: 'fr' }) })).status, 400);
  const waitLocaleOk = (p: Page) => p.waitForResponse(r => r.url().endsWith('/api/student/locale') && r.ok());
  const anonymous = await browser.newContext(), first = await anonymous.newPage();
  await login(first);
  let p = waitLocaleOk(first); await language(first, 'en'); await p;
  assert.ok((await first.getByRole('heading', { name: /signed in as/ }).innerText()).includes('Mestre'));
  await first.route('**/api/student/locale', r => r.abort());
  await language(first, 'pt-PT'); await first.getByRole('status').filter({ hasText: 'Não foi possível atualizar o perfil.' }).waitFor();
  await first.unroute('**/api/student/locale');
  p = waitLocaleOk(first); await first.getByRole('button', { name: 'Tentar novamente' }).click(); await p;
  p = waitLocaleOk(first); await language(first, 'ne'); await p;
  await anonymous.close();
  const secondDevice = await browser.newContext({ locale: 'en-GB' }), second = await secondDevice.newPage();
  await login(second);
  await second.getByRole('heading', { name: /प्रवेश गरेको नाम:.*Mestre/ }).waitFor();
  assert.equal(await second.locator('html').getAttribute('lang'), 'ne');
  await language(second, 'en');
  let connections = 0, disconnections = 0;
  second.on('websocket', s => { if (s.url().includes(String(tournamentPort))) { connections++; s.on('close', () => { disconnections++; }); } });
  await second.goto(`${base}/#/campeonato`); await second.getByRole('button', { name: /Enter the championship/ }).click();
  await second.getByText('Welcome to the', { exact: false }).waitFor();
  const codeBefore = await second.locator('.font-mono').allTextContents();
  for (const [loc, txt] of [['pt-PT', 'Bem-vindo ao campeonato de'], ['en', 'Welcome to the'], ['ne', 'प्रतियोगितामा स्वागत छ!']] as const) { await language(second, loc); await second.getByText(txt, { exact: false }).waitFor(); }
  await language(second, 'en');
  assert.equal(connections, 1); assert.equal(disconnections, 0);
  assert.deepEqual(await second.locator('.font-mono').allTextContents(), codeBefore);
  await second.getByRole('button', { name: /Leave championship/ }).click();
  await second.goto(`${base}/#/entrar`); await second.getByRole('button', { name: 'Sign out', exact: true }).click();
  await second.getByRole('button', { name: 'Entrar', exact: true }).waitFor();
  assert.equal(await second.locator('html').getAttribute('lang'), 'pt-PT');
  await secondDevice.close();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ pass: true, checks: reports }, null, 2));
} finally {
  await browser.close(); await app.stop(); await server.stop(); await rm(directory, { recursive: true, force: true });
}
