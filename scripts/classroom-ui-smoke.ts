import { browserGatePort, smokeScreenshotPath } from './gate-runtime';
import {
  assertMinBoxes, assertNoOverflow, assertViewport, delayWorkerRoute, expectCountAtLeast,
  launchBrowser, localeHelpers, setLocaleAndTheme, SMOKE_LOCALES, SMOKE_THEMES, startBunServer,
} from './lib/browser-smoke';
import { checkYTournament, checkMixedTournamentSpectator } from './y-tournament-flow';
import { checkWinnerAnnouncement } from './winner-browser-check';
import { checkFaiscaTournament } from './faisca-tournament-flow';
import { checkYTutor, checkYReview, checkYHintCancellation, playYLocalExample, Y_EXAMPLE_PATH, Y_EXAMPLE_REPLIES, Y_WORKER_ROUTE } from './y-browser-flow';
import { checkFaiscaHintCancellation, checkFaiscaTutor, playFaiscaLocalExample } from './faisca-browser-flow';
import type { Browser, Locator, Page } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
import { getMaxDifficultyLevel } from '../src/ai-core/difficulty';
import { getTrainingPath } from '../src/ai-core/training-paths';
import { LOCALES } from '../src/i18n/locale';

const PORT = browserGatePort({ gate: 'classroom' }), BASE_URL = `http://127.0.0.1:${PORT}`;
const TOURNAMENT_PORT = PORT + 10000, TOURNAMENT_URL = `http://127.0.0.1:${TOURNAMENT_PORT}`;
const ADMIN_KEY = 'archive-smoke-local-only', DB_PATH = `/tmp/crjm-classroom-ui-${process.pid}.sqlite`, CLASSES_PATH = `/tmp/crjm-archive-classes-${process.pid}.json`;
const VIEWPORTS = [{ name: 'desktop', width: 1440, height: 900 }, { name: 'tablet', width: 1024, height: 768 }, { name: 'mobile', width: 390, height: 844 }] as const;
const btn = (p: Page, name: string | RegExp, exact = true) => p.getByRole('button', typeof name === 'string' ? { name, exact } : { name });

const GAMES: ReadonlyArray<{ title: string; play: (p: Page) => Promise<void> }> = [
  { title: 'Gatos & Cães', play: async p => { await p.locator('.game-container .grid button:not([disabled])').first().click(); await expectCountAtLeast(p.locator('.game-container .grid button span'), 1, 'Gatos & Cães'); } },
  { title: 'Dominório', play: async p => { await p.locator('.game-container .grid button').first().click(); await expectCountAtLeast(p.locator('.game-container .grid button > div'), 2, 'Dominório'); } },
  { title: 'Quelhas', play: async p => { const c = p.locator('.game-container .grid button'); await c.nth(0).click(); await c.nth(10).click(); await p.waitForFunction(() => document.querySelectorAll('.game-container .grid button:disabled').length >= 2); } },
  { title: 'Produto', play: async p => { await p.locator('.game-container svg g').first().click(); await expectCountAtLeast(p.locator('.game-container svg circle'), 1, 'Produto'); } },
  { title: 'Atari Go', play: async p => { await p.locator('.game-container .grid button:not([disabled])').first().click(); await expectCountAtLeast(p.locator('.game-container .grid button .z-20'), 1, 'Atari Go'); } },
  { title: 'Nex', play: async p => {
    await btn(p, 'Colocação').click();
    const cells = p.locator('.game-container svg g > polygon:first-child');
    await cells.first().click(); await btn(p, 'Neutra').click(); await cells.nth(1).click();
    await p.waitForFunction(() => Array.from(document.querySelectorAll<SVGPolygonElement>('.game-container svg g > polygon:first-child')).filter(el => el.getAttribute('fill') !== '#fef3c7').length >= 2);
  } },
];

async function checkGameSelection(page: Page): Promise<void> {
  const titles = ['Dominório', 'Quelhas', 'Produto', 'Atari Go', 'Faísca', 'Y'];
  const assertTitles = async (loc: Locator, label: string) => {
    await loc.first().waitFor({ state: 'attached' });
    const actual = (await loc.allTextContents()).map(s => s.trim());
    if (JSON.stringify(actual) !== JSON.stringify(titles)) throw new Error(`${label}: ${JSON.stringify(actual)}`);
  };
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await assertTitles(page.locator('button.game-card h2'), '11.º CRJM: seleção pública');
  if (JSON.stringify(await page.locator('button.game-card ul').allTextContents()) !== JSON.stringify(['1.º Ciclo', '1.º Ciclo2.º Ciclo3.º Ciclo', '2.º Ciclo3.º CicloSecundário', '3.º CicloSecundário', '1.º Ciclo2.º Ciclo', 'Secundário'])) throw new Error('11.º CRJM: ciclos incorretos.');
  await page.getByText('11.º CRJM — 2026/27', { exact: true }).waitFor();
  await page.goto(`${BASE_URL}/?integracao=1`, { waitUntil: 'networkidle' });
  await assertTitles(page.locator('button.game-card h2'), 'Ligação antiga de pré-visualização');
  await page.goto(`${BASE_URL}/#/campeonato`, { waitUntil: 'networkidle' });
  await assertTitles(page.locator('#tournament-game option'), 'Jogos do campeonato');
  await page.goto(`${BASE_URL}/#/puzzles`, { waitUntil: 'networkidle' });
  const tabs = page.locator('[data-puzzle-lab] nav button');
  if (await tabs.count() !== 6) throw new Error('Laboratório: esperados seis jogos atuais.');
  for (const title of titles) { await tabs.filter({ hasText: title }).last().click(); await page.locator('[data-percurso]').filter({ hasText: title }).waitFor(); await page.locator('[data-puzzle-option]').first().waitFor(); }
  await page.goto(`${BASE_URL}/#/perfil`, { waitUntil: 'networkidle' });
  for (const title of [...titles, 'Gatos & Cães', 'Nex']) await page.getByText(title, { exact: true }).first().waitFor();
}

async function checkWorkerCancellation(page: Page, cfg: {
  slug: string; workerRoute: string | RegExp; actions: readonly string[]; pieceSelector: string; expectedStatus: string;
  assertBusy: () => Promise<void>; triggerAction: (action: string) => Promise<void>; minHits?: number; extraAbortCheck?: () => Promise<void>;
}): Promise<void> {
  await page.goto(`${BASE_URL}/#/${cfg.slug}`, { waitUntil: 'networkidle' });
  const hits = await delayWorkerRoute(page, cfg.workerRoute);
  for (const action of cfg.actions) {
    await btn(page, '🤖 vs Computador').click();
    await page.getByLabel('Jogar como:', { exact: true }).selectOption('jogador2');
    await page.getByRole('status').filter({ hasText: 'Computador' }).waitFor();
    await cfg.assertBusy();
    await cfg.triggerAction(action);
    await page.waitForTimeout(800);
    if (await page.locator(cfg.pieceSelector).count()) throw new Error(`${cfg.slug}: obsolete AI response changed a new match`);
    await page.getByRole('status').filter({ hasText: cfg.expectedStatus }).waitFor();
  }
  await page.unroute(cfg.workerRoute);
  if (cfg.minHits && hits() < cfg.minHits) throw new Error(`${cfg.slug}: worker interception triggered ${hits()} times, expected ${cfg.minHits}`);
  let aborted = 0;
  await page.route(cfg.workerRoute, r => { aborted++; return r.abort(); });
  await btn(page, '🤖 vs Computador').click();
  await page.getByLabel('Jogar como:', { exact: true }).selectOption('jogador2');
  await page.getByRole('alert').filter({ hasText: 'Não foi possível calcular a jogada.' }).waitFor();
  if (aborted < 1) throw new Error(`${cfg.slug}: worker abort did not trigger`);
  if (cfg.extraAbortCheck) await cfg.extraAbortCheck();
  await page.unroute(cfg.workerRoute);
  await btn(page, 'Tentar novamente').click();
  await page.waitForFunction(sel => document.querySelectorAll(sel).length === 1, cfg.pieceSelector);
}

async function checkFaisca(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/#/faisca`, { waitUntil: 'networkidle' });
  await page.locator('.game-container.faisca').waitFor();
  for (const locale of SMOKE_LOCALES) {
    const { t, msg } = localeHelpers(locale);
    for (const theme of SMOKE_THEMES) {
      await setLocaleAndTheme(page, BASE_URL, locale, theme);
      await page.locator('button.game-card').filter({ has: page.getByRole('heading', { name: t('Faísca'), exact: true }) }).click();
      await page.getByText(t('Faísca joga-se num tabuleiro de cinco linhas e seis colunas. Azul começa.'), { exact: true }).waitFor();
      await checkFaiscaTutor(page, k => t(k as any));
      const board = page.getByRole('group', { name: t('Tabuleiro de Faísca') });
      if (await board.getByRole('button').count() !== 30) throw new Error('Faísca: tabuleiro deve ter 30 casas.');
      await board.getByRole('button', { name: /^f3:/ }).focus(); await page.keyboard.press('Enter');
      await btn(page, msg('Distância {0}', [3])).click(); await btn(page, t('Confirmar jogada')).click();
      await page.getByRole('alert').filter({ hasText: t('Jogada inválida. Escolhe uma peça disponível e um destino vazio dentro do tabuleiro.') }).waitFor();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0}', [t('Azul')]) }).waitFor();
      await btn(page, t('Esquerda'), false).click(); await btn(page, t('Confirmar jogada')).click();
      await page.getByText(msg('Casa obrigatória: {0}', ['c3']), { exact: true }).waitFor();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0}', [t('Vermelho')]) }).waitFor();
      if (await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0' || await page.locator('[data-tutor-solution]').count()) throw new Error('New turn inherited a hint');
      await board.getByRole('button', { name: msg('{0}: {1}, distância {2}, {3}', ['f3', t('Azul'), 3, t('Esquerda')]), exact: true }).waitFor();
      if (await btn(page, /^N[1-6],/).count()) throw new Error('Faísca expõe dificuldades não implementadas.');
      await btn(page, t('🤖 vs Computador')).click();
      const levels = page.getByRole('group', { name: t('Desafio da IA'), exact: true }).getByRole('button');
      if (await levels.count() !== 2) throw new Error(`Faísca ${locale}: esperados 2 níveis.`);
      await levels.nth(1).click();
      await page.getByLabel(t('Jogar como:'), { exact: true }).selectOption('jogador2');
      await page.waitForFunction(() => document.querySelectorAll('.faisca-cell[data-player="jogador1"]').length === 1);
      await page.getByRole('status').filter({ hasText: msg('Vez de {0}', [t('Vermelho')]) }).waitFor();
      await page.getByText(t('Níveis avaliados em Faísca; não equivalem aos de outros jogos.'), { exact: true }).waitFor();
      await assertViewport(page, `Faísca ${locale} ${theme}`, '.faisca-board');
      await assertMinBoxes(page.locator('.faisca-control, .faisca-cell'), 48, 'Faísca: controlos < 48px.');
      for (const label of ['Confirmar jogada', 'Nova partida'] as const) {
        const b = await btn(page, t(label)).boundingBox();
        if (!b || b.height < 48 || b.width < 48) throw new Error(`Faísca: controlo ${label} < 48px.`);
      }
      const vp = page.viewportSize();
      if (vp?.width === 390 && locale === 'pt-PT' && theme === 'claro') {
        try {
          for (const width of [375, 320]) { await page.setViewportSize({ ...vp, width }); await assertNoOverflow(page, `Faísca ${width}px`); await assertMinBoxes(board.getByRole('button'), 48, `Faísca ${width}px: casas < 48px.`); }
        } finally { await page.setViewportSize(vp); }
      }
      await playFaiscaLocalExample(page, k => t(k as any));
      const review = page.getByRole('region', { name: t('Revisão rápida pós-jogo') });
      await review.getByText(t('Ver a posição antes da decisão'), { exact: true }).click();
      await review.getByRole('img', { name: msg('{0}: {1}', ['a3', t('Casa obrigatória')]), exact: true }).waitFor();
      await review.getByText(t('Sem resposta legal: esta jogada termina a partida e vence quem a fez.'), { exact: true }).waitFor();
      await assertViewport(page, `Faísca revisão ${locale} ${theme}`);
      const save = review.getByRole('button', { name: t('Marcar revisão concluída (+10 XP)'), exact: true });
      const b = await save.boundingBox();
      if (!b || b.height < 48 || b.width < 48) throw new Error('Review touch target is too small');
      await save.click();
      await review.getByRole('button', { name: t('Revisão registada'), exact: true }).waitFor();
      if (process.env.FAISCA_SCREENSHOT_PATH && locale === 'pt-PT' && theme === 'escuro' && vp?.width === 390) await page.screenshot({ path: process.env.FAISCA_SCREENSHOT_PATH, fullPage: true });
    }
  }
  await page.locator('[data-language-selector]').selectOption('pt-PT');
}

async function checkY(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
  await checkYHintCancellation(page);
  await page.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
  await page.locator('.y-game').waitFor();
  for (const locale of SMOKE_LOCALES) {
    const { t, msg } = localeHelpers(locale);
    for (const theme of SMOKE_THEMES) {
      await setLocaleAndTheme(page, BASE_URL, locale, theme);
      await page.locator('button.game-card').filter({ has: page.getByRole('heading', { name: 'Y', exact: true }) }).click();
      await page.getByText(t('Cada canto pertence aos dois lados adjacentes. Ligar um canto ao lado oposto pode vencer; grupos separados não se somam.'), { exact: true }).waitFor();
      const board = page.getByRole('group', { name: t('Intersecções de Y') });
      if (await board.getByRole('button').count() !== 93) throw new Error('Y: esperadas 93 intersecções.');
      await board.getByRole('button', { name: /^A1:/ }).focus(); await page.keyboard.press('Enter');
      if (await page.getByLabel(t('O meu perfil corresponde a:')).isEnabled()) throw new Error('Y: identidade alterável a meio.');
      await btn(page, t('Trocar de cores')).click();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [t('Jogador 1'), t('Vermelho')]) }).waitFor();
      const first = board.getByRole('button', { name: new RegExp(`^A1: ${t('Azul')};`) });
      if (await first.isEnabled() || await btn(page, t('Trocar de cores')).count()) throw new Error('Y: estado inválido após troca.');
      await board.getByRole('button', { name: /^M1:/ }).click();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [t('Jogador 2'), t('Azul')]) }).waitFor();
      if (await btn(page, /^N[1-6],/).count()) throw new Error('Y: expõe IA não implementada.');
      await assertViewport(page, `Y ${locale} ${theme}`, '.y-board-viewport');
      const bounds = await first.boundingBox();
      if (!bounds || bounds.width < 44 || bounds.height < 44) throw new Error('Y: alvo tátil < 44px.');
      await btn(page, t('🤖 vs Computador')).click();
      const levels = page.getByRole('group', { name: t('Desafio da IA'), exact: true }).getByRole('button');
      if (await levels.count() !== getMaxDifficultyLevel('y')) throw new Error('Y: unexpected level count');
      const competence = page.locator('[data-y-competencia]');
      await levels.nth(2).click();
      await competence.and(page.getByText(t('Tática: joga para vencer já, bloqueia a ameaça de uma jogada e procura ameaças duplas. Ainda não planeia várias respostas seguidas.'), { exact: true })).waitFor();
      for (const [level, label, budget, guidance] of [
        [4, 'Estratégia', 450, 'Estratégia. Antecipa respostas do adversário e procura caminhos alternativos para ligar os três lados.'],
        [5, 'Final', 800, 'Final. Treina para a final do CRJM. Antes de jogar, imagina como o adversário pode responder e escolhe uma jogada que te deixe outra forma de ligar os três lados.'],
      ] as const) {
        const dur = await page.evaluate(({ l, b }) => new Intl.NumberFormat(l, { style: 'unit', unit: 'millisecond', unitDisplay: 'long' }).format(b), { l: LOCALES[locale].numberLocale, b: budget });
        const b = levels.nth(level - 1).and(btn(page, msg('N{0}, {1}, até {2}', [String(level), t(label), dur])));
        await b.click();
        if (await b.getAttribute('aria-pressed') !== 'true') throw new Error(`Y: N${level} não selecionado.`);
        await competence.and(page.getByText(t(guidance), { exact: true })).waitFor();
      }
      await assertViewport(page, `Y Final ${locale} ${theme}`, '.y-board-viewport');
      await levels.nth(1).click();
      await board.getByRole('button', { name: /^A1:/ }).click();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [t('Jogador 1'), t('Vermelho')]) }).waitFor();
      await page.getByText(t('Níveis avaliados em Y; não equivalem aos de outros jogos.'), { exact: true }).waitFor();
      await page.getByLabel(t('Jogar como:'), { exact: true }).selectOption('jogador2');
      await btn(page, t('Trocar de cores')).click();
      await page.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [t('Jogador 2'), t('Azul')]) }).waitFor();
      await assertViewport(page, `Y IA ${locale} ${theme}`, '.y-board-viewport');
      await checkYTutor(page, k => t(k as any));
      await playYLocalExample(page, 'jogador2', true, k => t(k as any));
      await checkYReview(page, 'jogador2', true, k => t(k as any));
      await assertViewport(page, `Y revisão ${locale} ${theme}`, '.y-board-viewport');
      if (process.env.Y_SCREENSHOT_PATH && locale === 'pt-PT' && theme === 'escuro' && page.viewportSize()?.width === 390) await page.screenshot({ path: process.env.Y_SCREENSHOT_PATH, fullPage: true });
    }
  }
  await page.locator('[data-language-selector]').selectOption('pt-PT');
  let played = 6, wins = 6;
  for (const participant of ['jogador1', 'jogador2'] as const) {
    for (const swap of [false, true]) {
      await page.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
      await btn(page, 'Dois jogadores no mesmo dispositivo').click();
      await btn(page, 'Nova partida').click();
      await page.getByLabel('O meu perfil corresponde a:').selectOption(participant);
      const board = page.getByRole('group', { name: 'Intersecções de Y' });
      const place = (id: string) => board.getByRole('button', { name: new RegExp(`^${id}:`) }).click();
      await place('A1');
      if (swap) await btn(page, 'Trocar de cores').click();
      for (let i = 0; i < Y_EXAMPLE_PATH.length; i++) { await place(Y_EXAMPLE_REPLIES[i]!); await place(Y_EXAMPLE_PATH[i]!); }
      await page.getByRole('status').filter({ hasText: `Venceu Jogador ${swap ? 2 : 1} com Azul!` }).waitFor();
      await checkWinnerAnnouncement(page, `Jogador ${swap ? 2 : 1} ganhou!`);
      if (await board.locator('button:not(:disabled)').count()) throw new Error('Y: permite continuar após vitória.');
      await checkYReview(page, participant, swap);
      played++; if (participant === (swap ? 'jogador2' : 'jogador1')) wins++;
      await page.getByRole('link', { name: /ver perfil e progresso/i }).click();
      const card = page.getByText('Y', { exact: true }).locator('../..');
      for (const reload of [false, true]) { if (reload) await page.reload({ waitUntil: 'networkidle' }); await card.getByText(`${played} partidas · 0 revisões`, { exact: true }).waitFor(); await card.getByText(`Vitórias: ${wins}`, { exact: true }).waitFor(); }
    }
  }
}

async function checkArchive(page: Page): Promise<void> {
  for (const [locale, archive, back, current] of [['pt-PT', 'Arquivo', 'Voltar ao Arquivo', 'Seleção atual'], ['en', 'Archive', 'Back to Archive', 'Current selection'], ['ne', 'अभिलेख', 'अभिलेखमा फर्कनुहोस्', 'हालको छनोट']] as const) {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.locator('[data-language-selector]').selectOption(locale);
    await btn(page, archive).click(); await page.waitForURL('**/#/arquivo');
    const titles = await page.locator('button.game-card h2').allTextContents();
    if (titles.length !== 2 || !titles.includes('Nex')) throw new Error('Arquivo: esperados dois jogos.');
    for (const theme of SMOKE_THEMES) {
      await page.evaluate(v => localStorage.setItem('crjm-tema', v), theme);
      await page.reload({ waitUntil: 'networkidle' });
      await assertViewport(page, `Arquivo ${locale} ${theme}`, 'main');
      for (const slug of ['gatos-caes', 'nex']) {
        await page.goto(`${BASE_URL}/#/${slug}`, { waitUntil: 'networkidle' });
        await page.getByText(archive, { exact: true }).waitFor();
        await assertViewport(page, `${slug} ${locale} ${theme}`);
        await btn(page, back).click(); await page.waitForURL('**/#/arquivo');
        if (await page.locator('button.game-card').count() !== 2) throw new Error('Regresso fora do Arquivo.');
      }
    }
    await page.goto(`${BASE_URL}/#/puzzles`, { waitUntil: 'networkidle' });
    await btn(page, archive).click(); await page.waitForURL('**/#/puzzles/arquivo');
    const games = page.locator('[data-puzzle-lab] nav button');
    if (await games.count() !== 2) throw new Error('Laboratório: Arquivo incorreto.');
    for (let i = 0; i < 2; i++) { await games.nth(i).click(); await page.locator('[data-percurso]').waitFor(); await page.locator('[data-puzzle-option]').first().waitFor(); }
    await assertViewport(page, `Laboratório Arquivo ${locale}`, '[data-puzzle-lab]');
    await page.reload({ waitUntil: 'networkidle' });
    if (await games.count() !== 2) throw new Error('Recarregar perdeu o Arquivo.');
    await btn(page, back).click(); await page.waitForURL('**/#/arquivo');
    await btn(page, current).click(); await page.goBack(); await page.waitForURL('**/#/arquivo');
    await page.goto(`${BASE_URL}/#/campeonato`, { waitUntil: 'networkidle' });
    await btn(page, archive).click();
    const options = page.locator('#tournament-game option');
    if (await options.count() !== 2) throw new Error('Torneios: Arquivo incorreto.');
    await page.locator('#tournament-game').selectOption('nex');
    await btn(page, current).click();
    if (await options.count() !== 6) throw new Error('Torneios: esperados 6 jogos.');
    await assertViewport(page, `Torneios Arquivo ${locale}`, 'main');
  }
  await page.locator('[data-language-selector]').selectOption('pt-PT');
  await page.goto(`${BASE_URL}/#/campeonato`, { waitUntil: 'networkidle' });
  await btn(page, 'Arquivo').click();
  await page.locator('#tournament-game').selectOption('nex');
  await page.getByPlaceholder('Ex: João Silva').fill('Aluno Arquivo');
  await btn(page, 'Modo de ligação').click(); await btn(page, 'Iniciar Treino', false).click(); await btn(page, '❌ Sair do Campeonato').click();
  if (await btn(page, 'Arquivo').getAttribute('aria-pressed') !== 'true' || await page.locator('#tournament-game').inputValue() !== 'nex') throw new Error('Sair do torneio perdeu Arquivo/Nex.');
}

async function checkArchiveAdministration(browser: Browser): Promise<void> {
  const ctx = await browser.newContext({ httpCredentials: { username: 'admin', password: ADMIN_KEY } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { void d.accept().catch(e => { if (!String(e).includes('No dialog is showing')) errors.push(String(e)); }); });
  try {
    for (const gameId of ['gatos-caes', 'nex']) {
      await page.goto(`${TOURNAMENT_URL}/admin`); await btn(page, '➕ Criar').click();
      const modal = page.locator('#createTournamentModal');
      const optVals = () => modal.locator('#gameSelect option').evaluateAll(els => els.map(el => (el as HTMLOptionElement).value));
      if (JSON.stringify(await optVals()) !== JSON.stringify(['dominorio', 'quelhas', 'produto', 'atari-go', 'faisca', 'y'])) throw new Error('Administração: seleção atual incorreta.');
      await modal.getByRole('button', { name: 'Arquivo', exact: true }).click();
      if (JSON.stringify(await optVals()) !== JSON.stringify(['gatos-caes', 'nex'])) throw new Error('Administração: Arquivo incorreto.');
      await modal.locator('#gameSelect').selectOption(gameId);
      await modal.locator('#playerList').fill('Aluno A;4A\nAluno B;4A');
      const created = page.waitForResponse(r => r.url().endsWith(`/api/tournaments/${gameId}/create-with-players`) && r.request().method() === 'POST');
      await modal.getByRole('button', { name: 'Criar Torneio', exact: true }).click();
      const payload = await (await created).json();
      if (!payload.success || payload.gameId !== gameId || payload.players.length !== 2) throw new Error('Criação do torneio do Arquivo falhou.');
      await page.locator('#tournaments .tournament-name').filter({ hasText: gameId === 'nex' ? 'Nex' : 'Gatos & Cães' }).waitFor();
      const sockets: WebSocket[] = [];
      let started = 0, matchId = '';
      try {
        await Promise.all(payload.players.map((p: { reconnectionCode: string }) => new Promise<void>((res, rej) => {
          const ws = new WebSocket(`${TOURNAMENT_URL.replace('http:', 'ws:')}/ws`); sockets.push(ws);
          const timer = setTimeout(() => rej(new Error('Aluno não entrou no torneio.')), 10_000);
          ws.onopen = () => ws.send(JSON.stringify({ type: 'rejoin_tournament', reconnectionCode: p.reconnectionCode }));
          ws.onmessage = ev => {
            const m = JSON.parse(String(ev.data));
            if (m.type === 'welcome') { clearTimeout(timer); res(); }
            if (m.type === 'match_assigned') ws.send(JSON.stringify({ type: 'ready_for_match', matchId: m.match.id, gameNumber: m.match.currentGame }));
            if (m.type === 'game_start') { started++; matchId = m.matchId; }
          };
        })));
        if (!(await page.request.post(`${TOURNAMENT_URL}/api/tournaments/${gameId}/start`)).ok()) throw new Error('Torneio do Arquivo não arrancou.');
        for (let i = 0; i < 50 && started < 2; i++) await delay(100);
        if (started < 2) throw new Error('Os dois alunos não receberam o tabuleiro inicial.');
        await page.goto(`${TOURNAMENT_URL}/admin/spectator?gameId=${gameId}&matchId=${matchId}`);
        await page.getByRole('heading', { name: /Aluno [AB] vs Aluno [AB]/ }).waitFor();
        await page.locator(gameId === 'nex' ? 'svg polygon' : '.grid button').first().waitFor();
      } finally { for (const ws of sockets) ws.close(); }
    }
    for (const [loc, arch] of [['en', 'Archive'], ['ne', 'अभिलेख']] as const) {
      await page.goto(`${TOURNAMENT_URL}/admin?lang=${loc}`);
      await btn(page, arch).first().click();
      await page.locator('#tournaments .tournament-name').filter({ hasText: 'Nex' }).waitFor();
    }
    if (errors.length) throw new Error(`Administração/espectador: ${errors.join('; ')}`);
  } finally { await ctx.close(); }
}

async function checkLabPresentation(page: Page, cfg: {
  name: string; tabText: (t: (k: any) => string) => string | RegExp; firstSkill: string; screenshot: string;
  extraCheck: (t: (k: any) => string, catalog: Record<string, string>) => Promise<void>;
}): Promise<void> {
  for (const locale of SMOKE_LOCALES) {
    const { catalog, t } = localeHelpers(locale);
    for (const theme of SMOKE_THEMES) {
      await setLocaleAndTheme(page, `${BASE_URL}/#/puzzles`, locale, theme);
      await page.locator('[data-puzzle-lab] nav button').filter({ hasText: cfg.tabText(t) }).last().click();
      const practice = page.locator('[data-strategy-practice]');
      await practice.getByText(t(cfg.firstSkill as any), { exact: true }).waitFor();
      await practice.getByRole('radio').first().focus(); await page.keyboard.press('Space');
      if (!(await practice.getByRole('radio').first().isChecked())) throw new Error(`${cfg.name}: keyboard did not select a choice`);
      await page.locator('[data-percurso]').getByText(t('Vence o N2 uma vez.'), { exact: false }).waitFor();
      await cfg.extraCheck(t, catalog);
      await assertViewport(page, `Laboratório ${cfg.name} ${locale} ${theme}`, '[data-puzzle-lab]');
      if (locale === 'ne' && theme === 'escuro' && page.viewportSize()?.width === 390) await page.screenshot({ path: smokeScreenshotPath(cfg.screenshot), fullPage: true });
    }
  }
  await page.locator('[data-language-selector]').selectOption('pt-PT');
}

async function main(): Promise<void> {
  const appServer = await startBunServer({ script: 'src/index.ts', env: { PORT: String(PORT), CRJM_LEARNER_DB_PATH: DB_PATH, CRJM_SESSION_SECRET: 'classroom-ui-local-only-secret', NODE_ENV: 'production' }, healthUrl: `${BASE_URL}/api/health`, label: 'A app', cleanupPaths: [DB_PATH] });
  const tournamentServer = await startBunServer({ script: 'src/server/tournament-server.ts', env: { PORT: String(TOURNAMENT_PORT), ADMIN_KEY, CLASS_STORE_PATH: CLASSES_PATH }, healthUrl: `${TOURNAMENT_URL}/health`, label: 'Servidor de torneios', cleanupPaths: [CLASSES_PATH], stdio: 'ignore' });
  try {
    const browser = await launchBrowser('classroom-ui-smoke');
    const checks: Array<{ viewport: string; game: string }> = [];
    const yGuidance = getTrainingPath('y')?.orientacaoAvancada;
    if (!yGuidance) throw new Error('Y: falta orientação de treino avançado.');
    try {
      const selCtx = await browser.newContext({ locale: 'pt-PT' });
      try { await checkGameSelection(await selCtx.newPage()); } finally { await selCtx.close(); }
      if (process.env.CLASSROOM_SELECTION_ONLY) return;
      await checkYTournament(browser, BASE_URL, TOURNAMENT_URL, ADMIN_KEY); checks.push({ viewport: 'desktop/tablet/mobile', game: 'Y: torneio real' });
      if (process.env.Y_TOURNAMENT_ONLY) return;
      await checkFaiscaTournament(browser, BASE_URL, TOURNAMENT_URL, ADMIN_KEY); checks.push({ viewport: 'desktop/tablet/mobile', game: 'Faísca: torneio real' });
      await checkMixedTournamentSpectator(browser, TOURNAMENT_URL, ADMIN_KEY); checks.push({ viewport: 'desktop', game: 'Espectador: Y/Faísca' });
      if (process.env.FAISCA_TOURNAMENT_ONLY) return;
      await checkArchiveAdministration(browser); checks.push({ viewport: 'desktop', game: 'Arquivo: administração' });
      for (const vp of VIEWPORTS) {
        const ctx = await browser.newContext({ locale: 'pt-PT', viewport: { width: vp.width, height: vp.height } });
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        await checkArchive(page); checks.push({ viewport: vp.name, game: 'Arquivo' });
        await checkGameSelection(page); checks.push({ viewport: vp.name, game: '11.º CRJM' });
        await checkFaisca(page);
        await checkLabPresentation(page, { name: 'Faísca', tabText: t => t('Faísca'), firstSkill: 'Abrir com um destino válido', screenshot: 'artifacts/faisca-laboratory/mobile-ne.png', extraCheck: async t => { await page.getByText(t('A seta da abertura'), { exact: true }).waitFor(); } });
        await checkLabPresentation(page, { name: 'Y', tabText: () => /Y/, firstSkill: 'Seguir as ligações desenhadas', screenshot: 'artifacts/y-laboratory/mobile-ne.png', extraCheck: async (_t, cat) => { if (await page.locator('[data-strategy-practice] .y-node').count() !== 93) throw new Error('Y graph mismatch'); if (!cat[yGuidance]) throw new Error('Y guidance translation missing'); await page.locator('[data-orientacao-avancada]').getByText(cat[yGuidance]!, { exact: true }).waitFor(); } });
        checks.push({ viewport: vp.name, game: 'Laboratório Faísca/Y' });
        await checkWorkerCancellation(page, {
          slug: 'faisca', workerRoute: '**/ai/faisca/faisca.worker.js', actions: ['restart', 'leave'], pieceSelector: '.faisca-cell[data-player]', expectedStatus: 'Vez de Azul',
          assertBusy: async () => { if (!await btn(page, 'Confirmar jogada').isDisabled()) throw new Error('Human can play during AI turn'); },
          triggerAction: async a => { if (a === 'restart') { await btn(page, 'Nova partida').press('Enter', { timeout: 500 }); await btn(page, 'Dois jogadores no mesmo dispositivo').press('Enter', { timeout: 500 }); } else { await btn(page, 'Voltar à página inicial').press('Enter', { timeout: 500 }); await page.locator('button.game-card').filter({ has: page.getByRole('heading', { name: 'Faísca', exact: true }) }).click(); } },
        });
        await checkFaiscaHintCancellation(page); checks.push({ viewport: vp.name, game: 'Faísca' });
        await checkY(page);
        await checkWorkerCancellation(page, {
          slug: 'y', workerRoute: Y_WORKER_ROUTE, actions: ['restart', 'side', 'level', 'leave'], pieceSelector: '.y-node:not([data-color="empty"])', expectedStatus: 'Vez de Jogador 1 — Azul', minHits: 4,
          assertBusy: async () => { if (await page.locator('.y-node:enabled').count()) throw new Error('Y: human can play during AI turn'); },
          triggerAction: async a => { if (a === 'leave') { await btn(page, 'Voltar à página inicial').click({ timeout: 500 }); await page.locator('button.game-card').filter({ has: page.getByRole('heading', { name: 'Y', exact: true }) }).click(); } else { if (a === 'restart') await btn(page, 'Nova partida').click({ timeout: 500 }); if (a === 'level') await btn(page, /^N2,/).click({ timeout: 500 }); await page.getByLabel('Jogar como:', { exact: true }).selectOption('jogador1'); } },
          extraAbortCheck: async () => { if ((await page.locator('.y-game').getByRole('status').innerText()).includes('A pensar')) throw new Error('Y: thinking after worker failure'); },
        });
        checks.push({ viewport: vp.name, game: 'Y' });
        for (const game of GAMES) {
          const archived = game.title === 'Gatos & Cães' || game.title === 'Nex';
          await page.goto(BASE_URL, { waitUntil: 'networkidle' });
          if (archived) await btn(page, 'Arquivo').click();
          await page.locator('button.game-card').filter({ hasText: game.title }).click();
          await page.getByRole('heading', { name: game.title, exact: true }).first().waitFor();
          const n1 = btn(page, /^N1,/).first(); await n1.waitFor({ state: 'visible' }); await n1.click();
          if ((await n1.getAttribute('aria-pressed')) !== 'true') throw new Error('N1 não confirmado.');
          await assertViewport(page, game.title); await game.play(page);
          await btn(page, archived ? 'Voltar ao Arquivo' : 'Voltar à página inicial', false).click();
          await page.getByRole('heading', { name: 'Treino para o CRJM' }).waitFor();
          checks.push({ viewport: vp.name, game: game.title });
        }
        await page.goto(BASE_URL, { waitUntil: 'networkidle' }); await btn(page, 'Resolver exercícios', false).click();
        await page.getByRole('heading', { name: 'Laboratório de Estratégias', exact: true }).first().waitFor();
        await btn(page, 'Arquivo').click(); await page.locator('[data-puzzle-option="centro"]').click(); await btn(page, 'Confirmar resposta', false).click();
        await page.getByText(/Boa leitura|Já dominaste esta ideia/, { exact: false }).waitFor();
        await page.getByText('1/7 resolvidos', { exact: false }).waitFor({ timeout: 10_000 });
        await page.locator('[data-percurso]').waitFor({ state: 'visible' });
        await page.getByText('Percurso para o campeonato', { exact: false }).first().waitFor();
        await assertViewport(page, 'Laboratório de Estratégias', '[data-puzzle-lab]');
        await btn(page, 'Voltar ao Arquivo', false).click(); await page.getByRole('heading', { name: 'Treino para o CRJM' }).waitFor();
        checks.push({ viewport: vp.name, game: 'Laboratório de Estratégias' });
        if (errors.length) throw new Error(`${vp.name}: erros no browser:\n${errors.join('\n')}`);
        await ctx.close();
      }
    } finally { await browser.close(); }
    console.log(JSON.stringify({ pass: true, baseUrl: BASE_URL, checks }, null, 2));
  } finally { await appServer.stop(); await tournamentServer.stop(); }
}

void main().catch(e => { console.error('[classroom-ui-smoke]', e); process.exit(1); });
