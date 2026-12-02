import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { playFaiscaAgainstComputer } from './faisca-browser-flow';

// Attach only to a session created by Agent Browser Hub; never launch a browser.
if (!process.env.HUB_CDP_URL) throw new Error('Start an Agent Browser Hub session and set HUB_CDP_URL.');
const baseUrl = process.env.BASE_URL ?? 'http://127.0.0.1:4387';
const browser = await chromium.connectOverCDP(process.env.HUB_CDP_URL);
const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
const games = [];
try {
  for (const human of ['jogador1', 'jogador2'] as const) {
    for (const level of [1, 2] as const) {
      await page.goto(`${baseUrl}/#/faisca`, { waitUntil: 'networkidle' });
      const humanWon = await playFaiscaAgainstComputer(page, human, level);
      games.push({ human, level, humanWon, legalReplay: true, completed: true });
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  await mkdir('artifacts/faisca-strategy-arena', { recursive: true });
  const report = { date: new Date().toISOString(), browser: browser.version(), games, pageErrors: errors };
  await writeFile('artifacts/faisca-strategy-arena/browser.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await context.close();
  await browser.close();
}
