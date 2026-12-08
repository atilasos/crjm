import type { Page } from 'playwright';
import { checkWinnerAnnouncement } from './winner-browser-check';
import { checkDelayedHintRequest, checkGradualTutor, delayWorkerRoute } from './lib/browser-smoke';
import { criarEstadoInicial, colocarPeca } from '../src/games/faisca/logic';
import { computeFaisca, type FaiscaLevel } from '../src/games/faisca/ai/engine';
import type { Direcao, Distancia, Jogada } from '../src/games/faisca/types';
import type { Player } from '../src/types';

export const FAISCA_EXAMPLE_MOVES = [
  [3, 'Esquerda'], [2, 'Baixo'], [3, 'Direita'], [1, 'Cima'], [3, 'Esquerda'], [3, 'Cima'], [3, 'Direita'], [1, 'Baixo'],
  [3, 'Esquerda'], [2, 'Esquerda'], [2, 'Baixo'], [3, 'Cima'], [1, 'Direita'], [1, 'Baixo'], [2, 'Direita'], [3, 'Baixo'],
  [1, 'Direita'], [3, 'Esquerda'], [1, 'Cima'], [1, 'Cima'], [1, 'Esquerda'], [2, 'Baixo'],
] as const;

export async function playFaiscaLocalExample(page: Page, t: (text: string) => string = x => x): Promise<void> {
  await page.getByRole('button', { name: t('Dois jogadores no mesmo dispositivo'), exact: true }).click();
  await page.getByRole('group', { name: t('Tabuleiro de Faísca') }).getByRole('button', { name: /^f3:/ }).click();
  for (const [d, dir] of FAISCA_EXAMPLE_MOVES) {
    await page.getByRole('button', { name: t('Distância {0}').replace('{0}', String(d)), exact: true }).click();
    await page.getByRole('group', { name: t('Direção da peça') }).getByRole('button', { name: new RegExp(t(dir)) }).click();
    await page.getByRole('button', { name: t('Confirmar jogada'), exact: true }).click();
  }
  await checkWinnerAnnouncement(page, t('{0} ganhou!').replace('{0}', t('Vermelho')), t);
}

export const checkFaiscaTutor = (page: Page, t?: (text: string) => string) => checkGradualTutor(page, {
  t, leakPattern: /[a-f][1-5]/, prefix: 'Faísca',
  assertSolution: async sol => { if (!/[a-f][1-5]/.test(await sol.innerText())) throw new Error('Example has no move'); },
});

export async function checkFaiscaHintCancellation(page: Page): Promise<void> {
  const workerUrl = '**/ai/faisca/faisca.worker.js';
  const changeTurn = async () => {
    await page.getByRole('group', { name: 'Tabuleiro de Faísca' }).getByRole('button', { name: /^f3:/ }).click();
    await page.getByRole('button', { name: 'Distância 3', exact: true }).click();
    await page.getByRole('button', { name: 'Esquerda', exact: false }).click();
    await page.getByRole('button', { name: 'Confirmar jogada', exact: true }).click();
  };
  for (const a of ['turn', 'restart'] as const) {
    await checkDelayedHintRequest(page, () => page.getByRole('button', { name: 'Dois jogadores no mesmo dispositivo', exact: true }).click(),
      () => a === 'turn' ? changeTurn() : page.getByRole('button', { name: 'Nova partida', exact: true }).click(), true);
  }
  await delayWorkerRoute(page, workerUrl);
  for (const a of ['turn', 'restart'] as const) {
    await page.getByRole('button', { name: 'Nova partida', exact: true }).click();
    for (const l of ['Pedir uma pista', 'Ajudar a comparar', 'Ver um exemplo de jogada']) await page.getByRole('button', { name: l, exact: true }).click();
    await page.locator('[data-tutor-solution]').waitFor();
    if (a === 'turn') await changeTurn(); else await page.getByRole('button', { name: 'Nova partida', exact: true }).click();
    await page.waitForTimeout(800);
    if (await page.locator('[data-tutor-solution]').count()) throw new Error('Delayed example crossed a turn/restart');
  }
  await page.unroute(workerUrl);
}

export async function playFaiscaAgainstComputer(page: Page, human: Player, level: FaiscaLevel): Promise<boolean> {
  await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^N${level},`) }).click();
  await page.getByLabel('Jogar como:', { exact: true }).selectOption(human);
  let state = criarEstadoInicial();
  const names: Record<Direcao, string> = { cima: 'Cima', direita: 'Direita', baixo: 'Baixo', esquerda: 'Esquerda' };
  for (let turn = 0; turn < 30; turn++) {
    await page.waitForFunction(() => { const g = document.querySelector('.faisca'); return g?.querySelector('[role="alert"]') || !g?.querySelector('[role="status"]')?.textContent?.includes('Computador'); });
    if (await page.locator('.faisca [role="alert"]').count()) throw new Error(`Faísca failed: ${await page.locator('.faisca [role="alert"]').allTextContents()}`);
    for (const label of await page.locator('.faisca-cell[data-player]').evaluateAll(cs => cs.map(c => c.getAttribute('aria-label')!))) {
      const m = /^([a-f])([1-5]): (Azul|Vermelho), distância ([123]), (Cima|Direita|Baixo|Esquerda)$/.exec(label);
      if (!m) throw new Error(`Unknown piece: ${label}`);
      const casa = { linha: 5 - Number(m[2]), coluna: m[1]!.charCodeAt(0) - 97 };
      if (state.tabuleiro[casa.linha]![casa.coluna]) continue;
      const move: Jogada = { casa, distancia: Number(m[4]) as Distancia, direcao: (Object.keys(names) as Direcao[]).find(k => names[k] === m[5])! };
      const next = colocarPeca(state, move);
      if (next === state) throw new Error(`Browser AI made an illegal move: ${label}`);
      state = next;
    }
    if (state.estado !== 'a-jogar') {
      await page.getByRole('status').filter({ hasText: `Venceu ${state.estado === 'vitoria-jogador1' ? 'Azul' : 'Vermelho'}!` }).waitFor();
      if (!await page.getByRole('button', { name: 'Confirmar jogada', exact: true }).isDisabled()) throw new Error('Finished match accepts moves');
      const won = state.estado === `vitoria-${human}`;
      await checkWinnerAnnouncement(page, won ? 'Ganhaste!' : 'O computador ganhou!');
      return won;
    }
    if (state.jogadorAtual !== human) throw new Error('Wrong turn in browser');
    const move = computeFaisca({ version: '1.0', gameId: 'faisca', requestId: `human-${turn}`, mode: 'competitive', state, level: 2, timeBudgetMs: 20, seed: turn + 300 }).bestMove!;
    if (!state.casaObrigatoria) {
      await page.getByRole('group', { name: 'Tabuleiro de Faísca' }).getByRole('button', { name: new RegExp(`^${String.fromCharCode(97 + move.casa.coluna)}${5 - move.casa.linha}:`) }).click();
    }
    await page.getByRole('button', { name: `Distância ${move.distancia}`, exact: true }).click();
    await page.getByRole('group', { name: 'Direção da peça' }).getByRole('button', { name: new RegExp(names[move.direcao]) }).click();
    await page.getByRole('button', { name: 'Confirmar jogada', exact: true }).click();
    state = colocarPeca(state, move);
  }
  throw new Error('Faísca match did not finish');
}
