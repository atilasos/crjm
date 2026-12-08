import type { Page } from 'playwright';
import { browserGatePort } from './gate-runtime';
import { expectMainText, fetchDashboard, launchBrowser, startBunServer } from './lib/browser-smoke';
import { checkYLaboratory } from './y-laboratory-flow';
import { checkFaiscaLaboratory } from './faisca-laboratory-flow';
import { playYAgainstComputer, playYLocalExample, checkYTutor, checkYReview, Y_WORKER_ROUTE } from './y-browser-flow';
import { checkFaiscaTutor, playFaiscaAgainstComputer, playFaiscaLocalExample } from './faisca-browser-flow';
import { Y_MAX_DIFFICULTY_LEVEL } from '../src/ai-core/difficulty';
import { evaluateDesafioGoals, getTrainingPath } from '../src/ai-core/training-paths';
import type { LevelProgressSnapshot } from '../src/types/learner-core';

const Y_N2_STEPS = getTrainingPath('y')!.steps.slice(2);
const yN2Done = (lp: Record<number, LevelProgressSnapshot> | undefined) => Y_N2_STEPS.map(s => evaluateDesafioGoals(s.desafioGoals, lp)!.done);
const PORT = browserGatePort({ gate: 'learner' }), BASE_URL = `http://127.0.0.1:${PORT}`, DB_PATH = `/tmp/crjm-e2e-learner-core-${process.pid}.sqlite`;
const LEGACY_KEY = 'crjm.gamification.v1', ZERO = { played: 0, wins: 0, reviews: 0, rules: 0, strategy: 0, mastery: 0 };
const legacyProfile = {
  totalXp: 42, sessionXp: 0, streakDays: 3, lastActiveDate: '2026-04-06', achievements: {},
  gameProgress: { 'gatos-caes': { played: 4, wins: 2, reviews: 1, rules: 2, strategy: 1, mastery: 1 }, dominorio: { played: 2, wins: 1, reviews: 1, rules: 1, strategy: 1, mastery: 1 }, quelhas: ZERO, produto: ZERO, 'atari-go': ZERO, nex: { played: 3, wins: 1, reviews: 1, rules: 2, strategy: 1, mastery: 1 } },
  recentEvents: [{ type: 'game_completed', gameId: 'dominorio', at: '2026-04-06T10:00:00.000Z', won: true }, { type: 'review_completed', gameId: 'dominorio', at: '2026-04-06T10:10:00.000Z' }],
};

const assertEq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg); };
const assertUnchanged = (after: any, before: any, games: readonly string[], label: string) => games.forEach(g => assertEq(after.gameProgress[g], before.gameProgress[g], `${label} alterou ${g}.`));
const postJson = (page: Page, path: string, body: unknown) => page.evaluate(async ({ path, body }) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'include' });
  return { status: r.status, body: await r.json() };
}, { path, body });
const waitPlayed = (page: Page, game: string, count: number) => page.waitForFunction(async ([g, c]: [string, number]) => (await (await fetch('/api/learner/dashboard')).json()).gameProgress[g].played === c, [game, count] as [string, number]);

async function retryReviewOnce(page: Page, review: import('playwright').Locator) {
  const url = '**/api/learner/events/review-completed';
  await page.route(url, async r => { await r.fetch(); await r.fulfill({ status: 503, body: '{}' }); });
  await review.getByRole('button', { name: 'Marcar revisão concluída (+10 XP)', exact: true }).click();
  await review.getByRole('alert').waitFor();
  await page.unroute(url);
  await review.getByRole('button', { name: 'Marcar revisão concluída (+10 XP)', exact: true }).click();
  await review.getByRole('button', { name: 'Revisão registada', exact: true }).waitFor();
}

async function main() {
  const server = await startBunServer({ script: 'src/index.ts', env: { PORT: String(PORT), CRJM_LEARNER_DB_PATH: DB_PATH, CRJM_SESSION_SECRET: 'e2e-learner-core-secret' }, healthUrl: `${BASE_URL}/api/health`, label: 'learner-core test server', cleanupPaths: [DB_PATH] });
  try {
    const browser = await launchBrowser('e2e:learner-core');
    const context = await browser.newContext({ locale: 'pt-PT', viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(([k, v]: string[]) => { if (k && v !== undefined) localStorage.setItem(k, v); }, [LEGACY_KEY, JSON.stringify(legacyProfile)]);

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByRole('link', { name: /ver perfil e progresso/i }).click();
    for (const t of ['42 XP total', '6/29', '2 partidas', '1 revisões', 'Atividade Recente', 'Partida jogada', 'Revisão concluída', '0/27']) await expectMainText(page, t);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('link', { name: /ver perfil e progresso/i }).click();
    for (const t of ['42 XP total', '6/29']) await expectMainText(page, t);

    const gameCmd = (await postJson(page, '/api/learner/events/game-completed', { gameId: 'dominorio', won: true, difficultyLevel: 2 })).body;
    const revCmd = (await postJson(page, '/api/learner/events/review-completed', { gameId: 'dominorio' })).body;
    if (gameCmd.dashboard.profile.totalXp !== 60 || revCmd.dashboard.profile.totalXp !== 70) throw new Error('unexpected XP after game/review');
    const ls = gameCmd.dashboard.levelProgress?.dominorio?.[2];
    if (!ls || ls.wins !== 1 || ls.played !== 1 || ls.bestWinStreak !== 1) throw new Error(`unexpected N2 progress: ${JSON.stringify(ls)}`);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('link', { name: /ver perfil e progresso/i }).click();
    for (const t of ['70 XP total', '3 partidas', '2 revisões', '5/29', 'Atividade Recente']) await expectMainText(page, t);
    if (await page.evaluate(k => localStorage.getItem(k), LEGACY_KEY) !== null) throw new Error('legacy local profile not cleared');
    const archivedProgress = await fetchDashboard(page);
    assertUnchanged(archivedProgress, legacyProfile, ['gatos-caes', 'nex'], 'Migração');

    await page.goto(`${BASE_URL}/#/faisca`, { waitUntil: 'networkidle' });
    await checkFaiscaTutor(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Já praticaste a próxima casa com ajuda. Esse registo mantém-se entre sessões e não conta como resolução autónoma.', { exact: true }).waitFor();
    if (await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0') throw new Error('Reload revealed a solution');
    const assisted = await fetchDashboard(page);
    if (assisted.patterns['faisca:proxima-casa'].state !== 'used_with_help' || assisted.patterns['faisca:proxima-casa'].soloContextIds.length) throw new Error('Hint became independent evidence');
    await playFaiscaLocalExample(page);
    await page.getByRole('status').filter({ hasText: 'Venceu Vermelho!' }).waitFor();
    if (!await page.getByRole('button', { name: 'Confirmar jogada', exact: true }).isDisabled()) throw new Error('Partida terminada ainda permite jogar.');
    await waitPlayed(page, 'faisca', 1);
    const afterFaisca = await fetchDashboard(page);
    if (afterFaisca.profile.totalXp !== 83 || afterFaisca.gameProgress.faisca.wins !== 0) throw new Error('Resultado local de Faísca inválido.');
    assertUnchanged(afterFaisca, archivedProgress, ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex'], 'Faísca');
    if (await page.locator('[data-thinking-tutor]').count()) throw new Error('Tutor remains active after match');
    const review = page.getByRole('region', { name: 'Revisão rápida pós-jogo' });
    for (const t of ['Decisão da partida: turno 22, Vermelho.', 'Colocar em a3: distância 2, Baixo → a1.', 'Consequência verificada pelas regras: 0 respostas legais para o adversário.', 'Colocar em a3: distância 3, Direita → d3.', 'Consequência verificada pelas regras: 3 respostas legais para o adversário.', 'Jogada realizada', 'Alternativa legal']) await review.getByText(t, { exact: true }).waitFor();
    await review.getByText('Ver a posição antes da decisão', { exact: true }).click();
    await review.getByRole('img', { name: 'a3: Casa obrigatória', exact: true }).waitFor();
    if (await review.getByRole('group', { name: 'Posição antes da decisão' }).locator('[data-player]').count() < 1) throw new Error('Review lost position');
    await retryReviewOnce(page, review);
    if (!await review.getByRole('button', { name: 'Revisão registada', exact: true }).isDisabled()) throw new Error('Review can be rewarded twice');
    const reviewed = await fetchDashboard(page);
    if (reviewed.gameProgress.faisca.reviews !== 1 || reviewed.profile.totalXp !== afterFaisca.profile.totalXp + 10 || reviewed.patterns['faisca:proxima-casa'].state !== 'used_with_help') throw new Error('Review reward/pattern mismatch');
    Object.assign(afterFaisca, reviewed);
    await page.getByRole('button', { name: 'Nova partida', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Vez de Azul' }).waitFor();
    if (await page.getByRole('region', { name: 'Revisão rápida pós-jogo' }).count() || await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0') throw new Error('Restart retained review or hints');

    await page.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`^N${Y_MAX_DIFFICULTY_LEVEL},`) }).click();
    await page.route(Y_WORKER_ROUTE, async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: `${await res.text()}\nconst h=self.onmessage;self.onmessage=e=>{if(e.data.type!=='compute'||e.data.payload.mode!=='tutor'||e.data.payload.level!==2)throw new Error('Expected a Y tutor request at N2');h.call(self,e);};` }); });
    try { await checkYTutor(page); } finally { await page.unroute(Y_WORKER_ROUTE); }
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Já praticaste os três lados com ajuda. Esse registo mantém-se entre sessões e não conta como resolução autónoma.', { exact: true }).waitFor();
    if (await page.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0') throw new Error('Y: reload revealed solution');
    await playYLocalExample(page, 'jogador2', true);
    await page.getByRole('status').filter({ hasText: 'Venceu Jogador 2 com Azul!' }).waitFor();
    await waitPlayed(page, 'y', 1);
    const afterY = await fetchDashboard(page);
    if (afterY.profile.totalXp !== 114 || afterY.gameProgress.y.wins !== 1) throw new Error('Y não atribuiu a vitória após troca.');
    assertUnchanged(afterY, afterFaisca, ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex', 'faisca'], 'Y');
    await checkYReview(page, 'jogador2', true);
    await retryReviewOnce(page, page.getByRole('region', { name: 'Revisão rápida pós-jogo' }));
    const yReviewed = await fetchDashboard(page);
    if (yReviewed.profile.totalXp !== afterY.profile.totalXp + 10 || yReviewed.gameProgress.y.reviews !== 1 || yReviewed.patterns['y:tres-lados'].state !== 'used_with_help' || yReviewed.patterns['y:tres-lados'].soloContextIds.length) throw new Error('Y: review reward/evidence mismatch');
    Object.assign(afterY, yReviewed);
    await page.getByRole('button', { name: 'Nova partida', exact: true }).click();
    if (await page.getByRole('region', { name: 'Revisão rápida pós-jogo' }).count() || await page.locator('[data-tutor-solution]').count()) throw new Error('Y: restart retained review/example');

    let seededY = afterY;
    for (const [difficultyLevel, won] of [[2, true], [2, true], [2, true], [2, false], [3, true], [3, true], [3, false], [4, true], [4, false]] as const) {
      const res = await postJson(page, '/api/learner/events/game-completed', { gameId: 'y', won, difficultyLevel });
      if (res.status !== 200) throw new Error(`Y: falha ao registar N${difficultyLevel}`);
      seededY = res.body.dashboard;
    }
    for (const [l, w, p] of [[2, 3, 4], [3, 2, 3], [4, 1, 2]] as const) if (seededY.levelProgress.y?.[l]?.wins !== w || seededY.levelProgress.y?.[l]?.played !== p) throw new Error(`Y: N${l} seed mismatch`);
    if (yN2Done(seededY.levelProgress.y).includes(false)) throw new Error('Y: etapas N2 não cumpridas.');

    let faiscaWins = 0, faiscaPlayed = 1;
    const fWins = { 1: 0, 2: 0 };
    for (const level of [1, 2] as const) {
      for (const human of ['jogador1', 'jogador2'] as const) {
        await page.goto(`${BASE_URL}/#/faisca`, { waitUntil: 'networkidle' });
        const won = await playFaiscaAgainstComputer(page, human, level);
        faiscaWins += Number(won); fWins[level] += Number(won); faiscaPlayed++;
        await waitPlayed(page, 'faisca', faiscaPlayed);
      }
    }
    const afterTraining = await fetchDashboard(page);
    if (afterTraining.gameProgress.faisca.wins !== faiscaWins) throw new Error('Faísca wins mismatch');
    for (const l of [1, 2] as const) if (afterTraining.levelProgress.faisca[l].played !== 2 || afterTraining.levelProgress.faisca[l].wins !== fWins[l]) throw new Error(`Faísca N${l} progress mismatch`);
    assertUnchanged(afterTraining, afterY, ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex'], 'IA de Faísca');
    assertUnchanged(afterTraining, seededY, ['y'], 'IA de Faísca');

    let yPlayed = afterTraining.gameProgress.y.played, yWins = afterTraining.gameProgress.y.wins;
    const yLevels = [Y_MAX_DIFFICULTY_LEVEL, 4, 3, 1, 2] as const, yWinsByLevel = new Map<number, number>();
    const yTopLevelMatches: { participant: 'jogador1' | 'jogador2'; won: boolean; workerVersion: string }[] = [];
    for (const level of yLevels) {
      let levelWins = 0;
      for (const human of ['jogador1', 'jogador2'] as const) {
        await page.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
        const [worker, won] = await Promise.all([
          level === Y_MAX_DIFFICULTY_LEVEL ? page.waitForEvent('worker', { predicate: w => Y_WORKER_ROUTE.test(w.url()) }) : undefined,
          playYAgainstComputer(page, human, level),
        ]);
        if (worker) {
          const workerVersion = new URL(worker.url()).searchParams.get('v');
          if (!workerVersion) throw new Error(`Y: N${level} worker without version.`);
          yTopLevelMatches.push({ participant: human, won, workerVersion });
        }
        yWins += Number(won); levelWins += Number(won); yPlayed++;
        await waitPlayed(page, 'y', yPlayed);
      }
      yWinsByLevel.set(level, levelWins);
      if (level === Y_MAX_DIFFICULTY_LEVEL) {
        const afterTop = await fetchDashboard(page);
        for (const prev of [2, 3, 4] as const) assertEq(afterTop.levelProgress.y?.[prev], seededY.levelProgress.y?.[prev], `Y: N${level} alterou N${prev}.`);
        const top = afterTop.levelProgress.y?.[level];
        if (top?.played !== 2 || top.wins !== levelWins || yN2Done(afterTop.levelProgress.y).includes(false)) throw new Error(`Y: N${level} progress mismatch.`);
      }
    }
    const afterYTraining = await fetchDashboard(page);
    if (afterYTraining.gameProgress.y.wins !== yWins) throw new Error('Y wins mismatch');
    for (const l of yLevels) {
      const base = seededY.levelProgress.y?.[l] ?? { played: 0, wins: 0 }, p = afterYTraining.levelProgress.y[l];
      if (p?.played !== base.played + 2 || p.wins !== base.wins + (yWinsByLevel.get(l) ?? 0)) throw new Error(`Y N${l} progress mismatch`);
    }
    assertEq(yN2Done(afterYTraining.levelProgress.y), yN2Done(seededY.levelProgress.y), 'Y: etapas N2 alteradas.');
    assertUnchanged(afterYTraining, afterTraining, ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex', 'faisca'], 'IA de Y');
    await checkFaiscaLaboratory(page, BASE_URL);
    await checkYLaboratory(page, BASE_URL);
    Object.assign(afterYTraining, await fetchDashboard(page));

    const storageState = await context.storageState();
    await context.close();
    const resumed = await browser.newContext({ storageState });
    const rp = await resumed.newPage();
    await rp.goto(`${BASE_URL}/#/perfil`, { waitUntil: 'networkidle' });
    await expectMainText(rp, 'Faísca');
    const learning = rp.getByRole('heading', { name: 'O que já consigo fazer sem ajuda', exact: true }).locator('..');
    for (const name of ['Faísca', 'Y']) await learning.getByRole('heading', { name, exact: true }).locator('..').locator('[data-strategy-progress="independent"]').waitFor();
    await expectMainText(rp, `${afterYTraining.profile.totalXp} XP total`);
    const yCard = rp.getByText('Y', { exact: true }).locator('../..');
    await yCard.getByText(`${yPlayed} partidas · 1 revisões`, { exact: true }).waitFor();
    await yCard.getByText(`Vitórias: ${yWins}`, { exact: true }).waitFor();
    if ((await postJson(rp, '/api/learner/import-local-profile', { profile: legacyProfile })).status !== 200) throw new Error('Importação repetida falhou');
    const resumedProfile = await fetchDashboard(rp);
    assertEq(resumedProfile, afterYTraining, 'Nova sessão ou importação repetida alterou o perfil.');
    await rp.goto(`${BASE_URL}/#/faisca`, { waitUntil: 'networkidle' });
    await rp.getByText('Já praticaste a próxima casa com ajuda. Esse registo mantém-se entre sessões e não conta como resolução autónoma.', { exact: true }).waitFor();
    if (resumedProfile.gameProgress.faisca.reviews !== 1 || resumedProfile.patterns['faisca:proxima-casa'].soloContextIds.length) throw new Error('New session lost Faísca evidence');
    await rp.goto(`${BASE_URL}/#/y`, { waitUntil: 'networkidle' });
    await rp.getByText('Já praticaste os três lados com ajuda. Esse registo mantém-se entre sessões e não conta como resolução autónoma.', { exact: true }).waitFor();
    if (await rp.locator('[data-thinking-tutor]').getAttribute('data-hint-level') !== '0' || await rp.locator('[data-tutor-solution]').count() || resumedProfile.gameProgress.y.reviews !== 1 || resumedProfile.patterns['y:tres-lados'].soloContextIds.length) throw new Error('Y: new session state mismatch');
    await resumed.close(); await browser.close();
    console.log(JSON.stringify({ yTopLevel: Y_MAX_DIFFICULTY_LEVEL, yTopLevelMatches, savedYLevels: resumedProfile.levelProgress.y, originalYLevel2: seededY.levelProgress.y[2], originalYLevel3: seededY.levelProgress.y[3], originalYLevel4: seededY.levelProgress.y[4], yN2ChallengesStillComplete: yN2Done(resumedProfile.levelProgress.y) }, null, 2));
    console.log('Learner-core V1 e2e flow passed');
  } finally { await server.stop(); }
}

void main().catch(e => { console.error(e); process.exit(1); });
