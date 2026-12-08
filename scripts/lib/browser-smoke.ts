import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pt from '../../src/i18n/pt-PT.json' with { type: 'json' };
import en from '../../src/i18n/en.json' with { type: 'json' };
import ne from '../../src/i18n/ne.json' with { type: 'json' };
import { gateBunExecutable, smokeScreenshotPath } from '../gate-runtime.ts';
import { evaluateDesafioGoals, getTrainingPath } from '../../src/ai-core/training-paths.ts';
import type { GameId } from '../../src/ai-core/types.ts';

export type SmokeLocale = 'pt-PT' | 'en' | 'ne';
export type MsgKey = keyof typeof pt;
export const SMOKE_CATALOGS: Record<SmokeLocale, Record<MsgKey, string>> = { 'pt-PT': pt, en, ne };
export const SMOKE_LOCALES: readonly SmokeLocale[] = ['pt-PT', 'en', 'ne'];
export const SMOKE_THEMES = ['claro', 'escuro'] as const;

export function findProjectRoot(fromUrl = import.meta.url): string {
  let dir = dirname(fileURLToPath(fromUrl));
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dir;
}

export const localeHelpers = (locale: SmokeLocale) => {
  const catalog = SMOKE_CATALOGS[locale];
  const t = (key: MsgKey) => catalog[key];
  const msg = (key: MsgKey, values: readonly (string | number)[]) => catalog[key].replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)]));
  return { catalog, t, msg };
};

export async function launchBrowser(tag = 'browser-smoke'): Promise<Browser> {
  if (process.env.HUB_CDP_URL) return chromium.connectOverCDP(process.env.HUB_CDP_URL);
  const channel = process.env.PLAYWRIGHT_BROWSER_CHANNEL;
  if (channel) return chromium.launch({ headless: true, channel });
  try { return await chromium.launch({ headless: true }); }
  catch (err) {
    if (err instanceof Error && err.message.includes("Executable doesn't exist")) {
      console.warn(`[${tag}] Chromium Playwright ausente; a usar channel=chrome.`);
      return chromium.launch({ headless: true, channel: 'chrome' });
    }
    throw err;
  }
}

export async function waitForHealth(url: string, label = url, attempts = 60, intervalMs = 250): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await delay(intervalMs);
  }
  throw new Error(`${label}: não ficou pronto (${url}).`);
}

export interface ManagedServer { proc: ChildProcess; stop: () => Promise<void>; }

export async function startBunServer(opts: {
  script: string; env: Record<string, string>; healthUrl: string; label?: string; cleanupPaths?: string[]; stdio?: 'pipe' | 'ignore'; useGateBun?: boolean;
}): Promise<ManagedServer> {
  const paths = opts.cleanupPaths ?? [];
  for (const p of paths) await rm(p, { force: true });
  const proc = spawn(opts.useGateBun === false ? 'bun' : gateBunExecutable(), [opts.script], {
    cwd: findProjectRoot(), env: { ...process.env, ...opts.env }, stdio: opts.stdio ?? 'pipe',
  });
  let stopped = false;
  const stop = async () => { if (stopped) return; stopped = true; proc.kill('SIGTERM'); for (const p of paths) await rm(p, { force: true }); };
  try { await waitForHealth(opts.healthUrl, opts.label ?? opts.script); } catch (e) { await stop(); throw e; }
  return { proc, stop };
}

export async function assertNoOverflow(page: Page, label: string) {
  const d = await page.evaluate(() => ({ viewport: window.innerWidth, page: document.documentElement.scrollWidth }));
  if (d.page > d.viewport + 1) throw new Error(`${label}: overflow horizontal ${d.page}px > ${d.viewport}px.`);
  return d;
}

export async function assertViewport(page: Page, label: string, selector = '.game-container'): Promise<void> {
  const d = await assertNoOverflow(page, label);
  const box = await page.locator(selector).first().boundingBox();
  if (!box || box.width < 250) throw new Error(`${label}: tabuleiro ausente ou demasiado estreito.`);
  if (box.x < -1 || box.x + box.width > d.viewport + 1) throw new Error(`${label}: tabuleiro fora do viewport.`);
}

export async function assertMinBoxes(locator: Locator, minPx: number, label: string): Promise<void> {
  const ok = await locator.evaluateAll((els, min) => els.every(el => { const r = el.getBoundingClientRect(); return r.width >= min && r.height >= min; }), minPx);
  if (!ok) throw new Error(label);
}

export async function expectCountAtLeast(locator: Locator, min: number, label: string): Promise<void> {
  await locator.first().waitFor({ state: 'attached', timeout: 5_000 });
  const n = await locator.count();
  if (n < min) throw new Error(`${label}: esperado >= ${min}, obtido ${n}.`);
}

export async function expectMainText(page: Page, text: string): Promise<void> {
  try { await page.waitForFunction(exp => document.querySelector('main')?.innerText.includes(exp) ?? false, text, { timeout: 30_000 }); }
  catch (err) { console.error(`Texto E2E em falta: ${JSON.stringify(text)}\n--- <main> ---\n${await page.locator('main').innerText().catch(() => '<main> indisponível')}`); throw err; }
}

export const fetchDashboard = (page: Page): Promise<any> => page.evaluate(async () => (await fetch('/api/learner/dashboard')).json());

export async function setLocaleAndTheme(page: Page, url: string, locale: SmokeLocale, theme: 'claro' | 'escuro'): Promise<void> {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.locator('[data-language-selector]').selectOption(locale);
  await page.evaluate(v => localStorage.setItem('crjm-tema', v), theme);
  await page.reload({ waitUntil: 'networkidle' });
}

export async function delayWorkerRoute(page: Page, routePattern: string | RegExp, ms = 600): Promise<() => number> {
  let hits = 0;
  await page.route(routePattern, async route => {
    hits++;
    const response = await route.fetch();
    await route.fulfill({ response, body: `const send = self.postMessage.bind(self); self.postMessage = data => setTimeout(() => send(data), ${ms});\n${await response.text()}` });
  });
  return () => hits;
}

export async function checkGradualTutor(page: Page, opts: {
  t?: (text: string) => string; leakPattern: RegExp; prefix: string; assertSolution: (solution: Locator, t: (text: string) => string) => Promise<void>;
}): Promise<void> {
  const t = opts.t ?? (x => x), tutor = page.locator('[data-thinking-tutor]');
  await tutor.waitFor({ timeout: 5000 });
  for (const [level, label] of ['Pedir uma pista', 'Ajudar a comparar', 'Ver um exemplo de jogada'].entries()) {
    if (await tutor.getAttribute('data-hint-level') !== String(level)) throw new Error(`${opts.prefix}: unexpected help stage`);
    if (await page.locator('[data-tutor-solution]').count() || opts.leakPattern.test(await tutor.innerText())) throw new Error(`${opts.prefix}: premature solution`);
    await tutor.getByRole('button', { name: t(label), exact: true }).click();
    await page.waitForFunction(exp => document.querySelector('[data-thinking-tutor]')?.getAttribute('data-hint-level') === String(exp), level + 1);
  }
  const sol = page.locator('[data-tutor-solution]');
  await sol.getByText(t('Pista do computador: este exemplo não garante vitória.'), { exact: true }).waitFor();
  await opts.assertSolution(sol, t);
}

export async function checkDelayedHintRequest(page: Page, setup: () => Promise<void>, interrupt: () => Promise<void>, waitHiddenStatus?: boolean): Promise<void> {
  const hintUrl = '**/api/learner/events/pattern-progress';
  await setup();
  let release!: () => void, received!: () => void;
  const blocked = new Promise<void>(r => { release = r; }), requested = new Promise<void>(r => { received = r; });
  await page.route(hintUrl, async route => { const res = await route.fetch(); received(); await blocked; await route.fulfill({ response: res }); });
  await page.getByRole('button', { name: 'Pedir uma pista', exact: true }).click();
  await requested;
  if (await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0') throw new Error('Hint revealed before durable acknowledgement');
  await interrupt();
  const done = page.waitForResponse(hintUrl);
  release();
  await done;
  if (waitHiddenStatus) await page.getByText('A guardar a ajuda…', { exact: true }).waitFor({ state: 'hidden' });
  await page.waitForTimeout(100);
  await page.unroute(hintUrl);
  if (await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0') throw new Error('Delayed hint crossed turn/restart/swap');
}

export async function checkLaboratoryFlow(page: Page, baseUrl: string, cfg: {
  gameId: GameId; gameLabel: string; tabFilter: string | RegExp; patternId: string; hintText: string;
  firstAnswer: [string, string]; wrongAnswer: [string, string]; soloAnswers: [string, string][];
  wrongPuzzleOption: string; puzzleOptions: string[]; otherGames: string[];
}): Promise<void> {
  const before = await fetchDashboard(page);
  const open = async () => {
    await page.goto(`${baseUrl}/#/puzzles`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-puzzle-lab] nav button').filter({ hasText: cfg.tabFilter }).last().click();
    await page.locator('[data-strategy-practice] input').first().waitFor();
  };
  await open();
  const practice = page.locator('[data-strategy-practice]');
  const answer = async (choice: string, pred: string) => {
    await practice.getByRole('button', { name: 'Conferir a minha previsão', exact: true }).waitFor();
    await practice.locator(`input[name^="answer-"][value="${choice}"]`).check();
    await practice.locator(`input[name^="prediction-"][value="${pred}"]`).check();
    await practice.getByRole('button', { name: 'Conferir a minha previsão', exact: true }).click();
    await practice.getByRole('status').waitFor();
  };
  await practice.getByRole('button', { name: 'Pedir uma pista', exact: true }).click();
  await practice.getByText(cfg.hintText, { exact: true }).waitFor();
  const attemptName = await practice.locator('input[name^="answer-"]').first().getAttribute('name');
  await open();
  if (await practice.locator('input[name^="answer-"]').first().getAttribute('name') !== attemptName) throw new Error(`${cfg.gameLabel}: reload discarded the pending attempt`);
  await practice.getByText(cfg.hintText, { exact: true }).waitFor();
  await answer(...cfg.firstAnswer);
  await practice.getByText('Boa leitura com prática.', { exact: true }).waitFor();
  await practice.getByRole('button', { name: 'Experimentar outra situação', exact: true }).click();
  await answer(...cfg.wrongAnswer);
  await practice.getByText('Vamos comparar com o que acontece.', { exact: true }).waitFor();
  await open();
  for (const pair of cfg.soloAnswers) {
    await answer(...pair);
    await practice.getByText('Boa escolha e boa previsão, sem ajuda.', { exact: true }).waitFor();
    await practice.getByRole('button', { name: 'Experimentar outra situação', exact: true }).click();
  }
  await practice.locator('[data-strategy-progress="independent"]').waitFor();
  await page.locator(`[data-puzzle-option="${cfg.wrongPuzzleOption}"]`).click();
  await page.getByRole('button', { name: 'Confirmar resposta', exact: true }).click();
  await page.getByText('Ainda não — tenta outra vez', { exact: true }).waitFor();
  await page.locator('[data-puzzle-lab] article').getByRole('button', { name: 'Pedir uma pista', exact: true }).click();
  await open();
  for (const choice of cfg.puzzleOptions) {
    await page.locator(`[data-puzzle-option="${choice}"]`).click();
    await page.getByRole('button', { name: 'Confirmar resposta', exact: true }).click();
    await page.getByRole('button', { name: 'Próximo exercício', exact: true }).click();
  }
  await page.getByText(`${cfg.gameLabel}: 6/6 resolvidos`, { exact: true }).waitFor();
  const after = await fetchDashboard(page);
  const expectedXp = before.profile.totalXp + 36 + (before.achievements.first_puzzle ? 0 : 10) + (before.achievements.after_hint_recovery ? 0 : 12) + (before.patterns[cfg.patternId] ? 0 : 3);
  if (after.profile.totalXp !== expectedXp) throw new Error(`${cfg.gameLabel}: puzzle XP was not recorded exactly once`);
  if (after.patterns[cfg.patternId].state !== 'used_with_help' || after.patterns[cfg.patternId].soloContextIds.length) throw new Error(`${cfg.gameLabel}: guided puzzles became autonomous evidence`);
  for (const g of cfg.otherGames) if (JSON.stringify(after.gameProgress[g]) !== JSON.stringify(before.gameProgress[g])) throw new Error(`${cfg.gameLabel} laboratory changed ${g}`);
  for (const step of getTrainingPath(cfg.gameId)!.steps) {
    const ev = evaluateDesafioGoals(step.desafioGoals, after.levelProgress[cfg.gameId])!;
    await page.locator('[data-percurso]').getByText(ev.progress.join(' · '), { exact: true }).waitFor();
    await page.locator('[data-percurso]').getByText(`${ev.done ? '✓ ' : ''}Desafio no tabuleiro: ${step.desafio}`, { exact: true }).waitFor();
  }
  await open();
  await page.getByText(`${cfg.gameLabel}: 6/6 resolvidos`, { exact: true }).waitFor();
  await page.locator(`[data-puzzle-option="${cfg.puzzleOptions[0]}"]`).click();
  await page.getByRole('button', { name: 'Confirmar resposta', exact: true }).click();
  if ((await fetchDashboard(page)).profile.totalXp !== after.profile.totalXp) throw new Error(`${cfg.gameLabel}: repeating a puzzle duplicated XP`);
  await page.goto(`${baseUrl}/#/perfil`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'O que já consigo fazer sem ajuda', exact: true }).locator('..').getByRole('heading', { name: cfg.gameLabel, exact: true }).locator('..').locator('[data-strategy-progress="independent"]').waitFor();
}

export interface TournamentSession {
  width: number; teacher: Page; observer: Page; pupils: Page[]; contexts: BrowserContext[];
  players: { name: string; reconnectionCode: string }[]; errors: string[]; monitor: (p: Page) => void; connect: (p: Page, i: number) => Promise<void>;
}

export async function runTournamentViewports(
  browser: Browser, app: string, server: string, adminKey: string,
  cfg: { gameId: string; boardSelector: string; screenshotPrefix: string; onErrorScreenshot?: (w: number) => string },
  body: (s: TournamentSession) => Promise<void>,
): Promise<void> {
  await mkdir(dirname(smokeScreenshotPath(`${cfg.screenshotPrefix}/x.png`)), { recursive: true });
  for (const width of [1440, 1024, 390]) {
    const admin = await browser.newContext({ viewport: { width, height: 900 }, httpCredentials: { username: 'admin', password: adminKey } });
    const contexts = await Promise.all([0, 1].map(() => browser.newContext({ viewport: { width, height: 900 } })));
    const teacher = await admin.newPage(), observer = await admin.newPage();
    const pupils = await Promise.all(contexts.map(c => c.newPage()));
    const errors: string[] = [];
    const monitor = (p: Page) => { p.on('pageerror', e => errors.push(e.message)); };
    for (const p of [teacher, observer, ...pupils]) monitor(p);
    teacher.on('dialog', d => { void d.accept().catch(e => { if (!String(e).includes('No dialog is showing')) errors.push(String(e)); }); });
    try {
      await teacher.goto(`${server}/admin`);
      await teacher.getByRole('button', { name: '➕ Criar', exact: true }).click();
      const modal = teacher.locator('#createTournamentModal');
      await modal.locator('#gameSelect').selectOption(cfg.gameId);
      await modal.locator('#playerList').fill('Ana\nBeto');
      const created = teacher.waitForResponse(r => r.url().endsWith(`/${cfg.gameId}/create-with-players`));
      await modal.getByRole('button', { name: 'Criar Torneio', exact: true }).click();
      const payload = (await (await created).json()) as { players?: { name: string; reconnectionCode: string }[] };
      if (!Array.isArray(payload?.players) || payload.players.length < 2) throw new Error('Invalid tournament participants');
      const players = payload.players;
      const connect = async (page: Page, index: number) => {
        await page.goto(`${app}/#/campeonato`);
        await page.locator('#tournament-game').selectOption(cfg.gameId);
        await page.locator('select').filter({ has: page.locator('option[value="custom"]') }).selectOption('custom');
        await page.getByPlaceholder('wss://torneio.exemplo.com ou ws://192.168.1.100:4000').fill(server);
        await page.getByPlaceholder('ABC234').fill(players[index]!.reconnectionCode);
        await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
        await page.getByRole('button', { name: '❌ Sair do Campeonato', exact: true }).waitFor();
      };
      for (const [i, p] of pupils.entries()) await connect(p, i);
      if (!(await teacher.request.post(`${server}/api/tournaments/${cfg.gameId}/start`)).ok()) throw new Error(`Teacher could not start ${cfg.gameId} tournament`);
      for (const p of pupils) await p.getByRole('button', { name: '✅ Estou pronto!', exact: true }).click();
      for (const p of pupils) await p.locator(cfg.boardSelector).waitFor();
      await observer.goto(`${server}/admin/spectator?gameId=${cfg.gameId}`);
      await observer.locator(cfg.boardSelector).waitFor();
      await body({ width, teacher, observer, pupils, contexts, players, errors, monitor, connect });
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      if (cfg.onErrorScreenshot) await observer.screenshot({ path: cfg.onErrorScreenshot(width), fullPage: true }).catch(() => {});
      throw error;
    } finally { await Promise.all([...contexts, admin].map(c => c.close())); }
  }
}
