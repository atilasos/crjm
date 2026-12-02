import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { playYAgainstComputer, Y_WORKER_ROUTE } from './y-browser-flow';
import { Y_MAX_DIFFICULTY_LEVEL } from '../src/ai-core/difficulty';
import type { LearnerDashboardPayload } from '../src/types/learner-core';

const endpoint = process.env.HUB_CDP_URL;
const base = process.env.Y_RELEASE_URL;
const output = process.env.Y_RELEASE_REPORT;
if (!endpoint || !base || !output) throw new Error('Provide HUB_CDP_URL, Y_RELEASE_URL and Y_RELEASE_REPORT');
const level = Y_MAX_DIFFICULTY_LEVEL;
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const buildDigest = digest(readFileSync('dist/ai/y/y.worker.js'));
const browser = await chromium.connectOverCDP(endpoint);
const context = await browser.newContext({ locale: 'pt-PT', viewport: { width: 390, height: 844 } });
try {
  const page = await context.newPage();
  const workerUrls = new Set<string>();
  page.on('worker', worker => { if (Y_WORKER_ROUTE.test(worker.url())) workerUrls.add(worker.url()); });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const health = await context.request.get(new URL('/api/health', base).href);
  if (!health.ok() || !(await health.json()).ok) throw new Error('Public API unavailable');
  const expectedLabels = ['Explorar', 'Antecipar', 'Tática', 'Estratégia', 'Final'];
  const games = [];
  for (const seat of ['jogador1', 'jogador2'] as const) {
    await page.goto(new URL('/#/y', base).href);
    await page.reload();
    await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
    const selector = page.getByRole('group', { name: 'Desafio da IA', exact: true });
    const levels = await selector.getByRole('button').allTextContents();
    if (levels.length !== expectedLabels.length) throw new Error('Unexpected public level selector: ' + JSON.stringify(levels));
    for (const [index, label] of expectedLabels.entries()) {
      await selector.getByRole('button', { name: new RegExp(`^N${index + 1}, ${label},`) }).waitFor();
    }
    const baselineResponse = await context.request.get(new URL('/api/learner/dashboard', base).href);
    if (!baselineResponse.ok()) throw new Error('Unable to read learner progress before the match');
    const before: LearnerDashboardPayload = await baselineResponse.json();
    const { [level]: prior, ...otherLevels } = before.levelProgress.y ?? {};
    const humanWin = await playYAgainstComputer(page, seat, level);
    games.push({ seat, humanWin, levels });
    await page.waitForFunction(async ({ level, played, wins, totalPlayed, totalWins, otherLevels }) => {
      const response = await fetch('/api/learner/dashboard');
      if (!response.ok) return false;
      const { levelProgress, gameProgress }: LearnerDashboardPayload = await response.json();
      const { [level]: stats, ...currentOthers } = levelProgress.y ?? {};
      return JSON.stringify(currentOthers) === JSON.stringify(otherLevels) && stats?.played === played && stats.wins === wins &&
        gameProgress.y.played === totalPlayed && gameProgress.y.wins === totalWins;
    }, { level, otherLevels, played: (prior?.played ?? 0) + 1, wins: (prior?.wins ?? 0) + Number(humanWin),
      totalPlayed: before.gameProgress.y.played + 1, totalWins: before.gameProgress.y.wins + Number(humanWin) });
  }
  if (errors.length || workerUrls.size !== 1) throw new Error('Unexpected browser errors or workers: ' + JSON.stringify([errors, [...workerUrls]]));
  const workerUrl = [...workerUrls][0]!;
  if (!new URL(workerUrl).searchParams.has('v')) throw new Error('Unversioned worker');
  const response = await context.request.get(workerUrl);
  const servedDigest = digest(await response.body());
  if (!response.ok() || buildDigest !== servedDigest) throw new Error('Worker digest differs from approved build');
  writeFileSync(output, JSON.stringify({ base, checkedAt: new Date().toISOString(), level, games, workerUrl, servedDigest, buildDigest, errors }, null, 2));
} finally { await context.close(); await browser.close(); }
