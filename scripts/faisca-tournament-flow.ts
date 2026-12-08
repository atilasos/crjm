import type { Browser } from 'playwright';
import { smokeScreenshotPath } from './gate-runtime';
import { assertMinBoxes, assertNoOverflow, localeHelpers, runTournamentViewports, SMOKE_LOCALES } from './lib/browser-smoke';
import { FAISCA_EXAMPLE_MOVES } from './faisca-browser-flow';

export const checkFaiscaTournament = (browser: Browser, app: string, server: string, adminKey: string) =>
  runTournamentViewports(
    browser, app, server, adminKey,
    { gameId: 'faisca', boardSelector: '.faisca-board', screenshotPrefix: 'artifacts/faisca-tournament' },
    async ({ width, observer, pupils, contexts, connect }) => {
      const blue = await pupils[0]!.locator('.faisca').getByText('Jogar como: Azul', { exact: true }).count() ? pupils[0]! : pupils[1]!;
      let red = blue === pupils[0] ? pupils[1]! : pupils[0]!;
      for (const locale of SMOKE_LOCALES) {
        const { t, msg } = localeHelpers(locale);
        for (const p of [blue, red, observer]) await p.locator('[data-language-selector]').selectOption(locale);
        for (const theme of ['escuro', 'claro'] as const) {
          for (const p of [blue, red, observer]) {
            await p.getByRole('button', { name: t(theme === 'escuro' ? 'Ativar modo noite' : 'Ativar modo dia'), exact: true }).click();
            await p.getByRole('group', { name: t('Tabuleiro de Faísca'), exact: true }).waitFor();
            await p.getByRole('status').filter({ hasText: msg('Vez de {0}', [t('Azul')]) }).waitFor();
            await assertNoOverflow(p, `Tournament overflow: ${width}/${locale}/${theme}`);
          }
          await observer.getByText(t('Modo espectador - apenas a observar'), { exact: true }).waitFor();
          if (await observer.locator('.faisca button:enabled').count()) throw new Error('Spectator can act');
          await assertMinBoxes(blue.locator('.faisca-control, .faisca-cell, .faisca .btn'), 48, 'Tournament controls are smaller than 48×48px');
        }
      }
      for (const p of [blue, red, observer]) await p.locator('[data-language-selector]').selectOption('pt-PT');
      await blue.getByRole('button', { name: /^f3:/ }).focus();
      await blue.keyboard.press('Enter');
      for (const [turn, [distance, direction]] of FAISCA_EXAMPLE_MOVES.entries()) {
        const page = turn % 2 === 0 ? blue : red;
        await page.getByRole('button', { name: `Distância ${distance}`, exact: true }).click();
        await page.getByRole('group', { name: 'Direção da peça', exact: true }).getByRole('button', { name: new RegExp(direction) }).click();
        await page.getByRole('button', { name: 'Confirmar jogada', exact: true }).click();
        await observer.waitForFunction(count => document.querySelectorAll('.faisca-cell[data-player]').length === count, turn + 1);
        if (turn === 0) {
          const before = await observer.locator('.faisca').innerText();
          const ctx = red.context();
          const index = ctx === contexts[0] ? 0 : 1;
          await red.close();
          red = await ctx.newPage();
          await connect(red, index);
          await red.getByText('Casa obrigatória: c3', { exact: true }).waitFor();
          if (!(await red.locator('.faisca').innerText()).includes('Vez de Vermelho')) throw new Error('Reconnect lost turn');
          if (!(await observer.locator('.faisca').innerText()).includes(before)) throw new Error('Disconnect changed board');
        }
      }
      await observer.getByRole('status').filter({ hasText: 'Venceu Vermelho!' }).waitFor();
      for (const p of [blue, red]) await p.getByRole('button', { name: '▶️ Próxima Partida', exact: true }).waitFor();
      await observer.screenshot({ path: smokeScreenshotPath(`artifacts/faisca-tournament/spectator-${width}.png`), fullPage: true });
      for (const p of [blue, red]) await p.getByRole('button', { name: '▶️ Próxima Partida', exact: true }).click();
      await blue.getByText('Jogar como: Vermelho', { exact: true }).waitFor();
      await red.getByText('Jogar como: Azul', { exact: true }).waitFor();
      console.log(`Faísca tournament: ${width}px, PT/EN/NE, both themes, teacher/participants/spectator/reconnect/result/alternating roles passed`);
    },
  );
