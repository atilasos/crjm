import type { Browser, Page } from 'playwright';
import { smokeScreenshotPath } from './gate-runtime';
import { assertMinBoxes, assertNoOverflow, localeHelpers, runTournamentViewports, SMOKE_LOCALES } from './lib/browser-smoke';
import { Y_EXAMPLE_PATH, Y_EXAMPLE_REPLIES } from './y-browser-flow';

export const checkYTournament = (browser: Browser, app: string, server: string, adminKey: string) =>
  runTournamentViewports(
    browser, app, server, adminKey,
    { gameId: 'y', boardSelector: '.y-board', screenshotPrefix: 'artifacts/y-tournament', onErrorScreenshot: w => `/tmp/issue37-failure-${w}.png` },
    async ({ width, observer, pupils, contexts, players, monitor, connect }) => {
      const firstIndex = await pupils[0]!.getByRole('button', { name: /^A1:/ }).isEnabled() ? 0 : 1;
      const secondIndex = 1 - firstIndex;
      let first = pupils[firstIndex]!, second = pupils[secondIndex]!;
      const firstName = players[firstIndex]!.name, secondName = players[secondIndex]!.name;
      for (const locale of ['en', 'ne', 'pt-PT'] as const) {
        const localized = await browser.newContext({ viewport: { width, height: 900 }, httpCredentials: { username: 'admin', password: adminKey } });
        try {
          const panel = await localized.newPage();
          monitor(panel);
          await panel.goto(`${server}/admin?lang=${locale}`);
          await panel.locator('.active-game-item').filter({ hasText: firstName }).click();
          const spectator = panel.frameLocator('#game-viewer-iframe');
          const { t, msg } = localeHelpers(locale);
          await spectator.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [firstName, t('Azul')]) }).waitFor({ timeout: 5_000 });
          if (await spectator.locator('[data-language-selector]').inputValue() !== locale) throw new Error(`Spectator did not inherit the admin language: ${locale}`);
        } finally { await localized.close(); }
      }
      const swapBtn = (p: Page) => p.getByRole('button', { name: 'Trocar de cores', exact: true });
      if (await swapBtn(first).count()) throw new Error('Swap offered before opening');
      await first.getByRole('button', { name: /^A1:/ }).focus();
      await first.keyboard.press('Enter');
      await swapBtn(second).waitFor();
      if (await swapBtn(first).isEnabled()) throw new Error('First participant can swap');
      const reconnect = async (page: Page, index: number) => {
        const before = await observer.locator('.y-tournament').innerText();
        const ctx = page.context();
        await page.close();
        const next = await ctx.newPage();
        monitor(next);
        await connect(next, index);
        await next.locator('.y-board').waitFor();
        if (await observer.locator('.y-tournament').innerText() !== before) throw new Error('Reconnect changed observed board');
        return next;
      };
      second = await reconnect(second, secondIndex);
      if (!await swapBtn(second).isEnabled()) throw new Error('Reconnect lost swap opportunity');
      await swapBtn(second).focus();
      await second.keyboard.press('Enter');
      await observer.getByText(`${secondName}: ● Azul`, { exact: true }).waitFor();
      first = await reconnect(first, firstIndex);
      for (const p of [first, second, observer]) {
        await p.getByText(`${firstName}: ◆ Vermelho`, { exact: true }).waitFor();
        await p.getByText(`${secondName}: ● Azul`, { exact: true }).waitFor();
        if (await swapBtn(p).count()) throw new Error('Swap offered twice');
        if (await p.locator('.y-node[data-color="azul"]').count() !== 1) throw new Error('Swap moved the opening piece');
      }
      if (!await first.getByRole('button', { name: /^M1:/ }).isEnabled() || await second.getByRole('button', { name: /^M1:/ }).isEnabled()) {
        throw new Error('Incorrect turn after swap');
      }
      await first.close();
      await second.close();
      first = await contexts[firstIndex]!.newPage(); monitor(first);
      await connect(first, firstIndex);
      await first.locator('.y-board').waitFor();
      await first.getByText(`${secondName}: ● Azul`, { exact: true }).waitFor();
      if (await first.locator('.y-node:enabled').count()) throw new Error('Paused Y board accepts moves');
      second = await contexts[secondIndex]!.newPage(); monitor(second);
      await connect(second, secondIndex);
      await second.locator('.y-board').waitFor();
      await first.getByRole('button', { name: /^M1:/ }).waitFor({ state: 'visible' });
      for (const locale of SMOKE_LOCALES) {
        const { t, msg } = localeHelpers(locale);
        for (const p of [first, second, observer]) await p.locator('[data-language-selector]').selectOption(locale);
        for (const theme of ['escuro', 'claro'] as const) {
          for (const p of [first, second, observer]) {
            await p.getByRole('button', { name: t(theme === 'escuro' ? 'Ativar modo noite' : 'Ativar modo dia'), exact: true }).click();
            await p.getByRole('region', { name: t('Tabuleiro de Y'), exact: true }).waitFor();
            await p.getByRole('status').filter({ hasText: msg('Vez de {0} — {1}', [firstName, t('Vermelho')]) }).waitFor();
            await p.getByText(t('Após a troca, a peça inicial fica no lugar e pertence ao segundo jogador. O primeiro jogador continua com a outra cor.'), { exact: true }).waitFor();
            await assertNoOverflow(p, `Y overflow: ${width}/${locale}/${theme}`);
          }
          if (await observer.locator('.y-tournament button').count()) throw new Error('Spectator has game controls');
          await assertMinBoxes(first.locator('.y-node'), 44, 'Y touch targets are too small');
          await observer.getByText(t('Modo espectador - apenas a observar'), { exact: true }).waitFor();
        }
      }
      for (const p of [first, second, observer]) await p.locator('[data-language-selector]').selectOption('pt-PT');
      for (const [index, node] of Y_EXAMPLE_PATH.entries()) {
        await first.getByRole('button', { name: new RegExp(`^${Y_EXAMPLE_REPLIES[index]}:`) }).click();
        await second.getByRole('button', { name: new RegExp(`^${node}:`) }).click();
        await observer.waitForFunction(count => document.querySelectorAll('.y-node[data-color="azul"]').length === count, index + 2);
      }
      await observer.getByRole('status').filter({ hasText: `Venceu ${secondName} com Azul!` }).waitFor();
      await first.getByText('Perdeste esta partida...', { exact: true }).waitFor();
      await second.getByText('Ganhaste esta partida!', { exact: true }).waitFor();
      await observer.screenshot({ path: smokeScreenshotPath(`artifacts/y-tournament/spectator-${width}.png`), fullPage: true });
      for (const p of [first, second]) await p.getByRole('button', { name: '▶️ Próxima Partida', exact: true }).click();
      await first.getByText('Jogar como: ◆ Vermelho', { exact: true }).waitFor();
      await second.getByText('Jogar como: ● Azul', { exact: true }).waitFor();
      if (!await second.getByRole('button', { name: /^A1:/ }).isEnabled()) throw new Error('Next game did not alternate starting participant');
      console.log(`Y tournament: ${width}px, PT/EN/NE, both themes, teacher/participants/spectator/swap/reconnect/result/alternating roles passed`);
    },
  );

export async function checkMixedTournamentSpectator(browser: Browser, server: string, adminKey: string): Promise<void> {
  const context = await browser.newContext({ httpCredentials: { username: 'admin', password: adminKey } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`${server}/admin/spectator?gameId=y`);
    await page.locator('.y-board').waitFor();
    const games = page.locator('button').filter({ hasText: ' vs ' });
    await games.nth(1).waitFor();
    if (await games.count() !== 2) throw new Error('Spectator lost a live tournament');
    for (const index of [1, 0, 1, 0]) {
      await games.nth(index).click();
      await page.locator(index === 0 ? '.y-board' : '.faisca-board').waitFor();
    }
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('Spectator: Y/Faísca coexistence and repeated selection passed');
  } finally { await context.close(); }
}
