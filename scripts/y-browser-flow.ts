import type { Page } from 'playwright';
import { checkWinnerAnnouncement } from './winner-browser-check';
import { checkDelayedHintRequest, checkGradualTutor, delayWorkerRoute } from './lib/browser-smoke';
import type { Player } from '../src/types';
import { criarEstadoInicial, aplicarJogada } from '../src/games/y/logic';
import { computeY, type YLevel } from '../src/games/y/ai/engine';

export const Y_WORKER_ROUTE = /\/ai\/y\/y\.worker\.js(\?|$)/;
export const Y_EXAMPLE_PATH = ['B1', 'C1', 'D3', 'E3', 'E4', 'E5', 'E6', 'E7', 'D8', 'C7', 'B8', 'A9'] as const;
export const Y_EXAMPLE_REPLIES = ['M1', 'L1', 'K1', 'J1', 'I1', 'G1', 'E1', 'D1', 'I9', 'J7', 'K5', 'L3'] as const;

export async function playYAgainstComputer(page: Page, human: Player, level: YLevel): Promise<boolean> {
  await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^N${level},`) }).click();
  await page.getByLabel('Jogar como:', { exact: true }).selectOption(human);
  let state = criarEstadoInicial();
  for (let turn = 0; turn < 94; turn++) {
    await page.waitForFunction(() => {
      const g = document.querySelector('.y-game'), s = g?.querySelector('[role="status"]')?.textContent ?? '';
      return Boolean(g?.querySelector('[role="alert"]')) || s.startsWith('Venceu ') || (s.startsWith('Vez de ') && !s.includes('Computador'));
    });
    if (await page.locator('.y-game [role="alert"]').count()) throw new Error('Y AI failed in browser');
    if (state.podeTrocar && (await page.locator('.y-identities').innerText()).includes('Jogador 1: Vermelho')) state = aplicarJogada(state, { type: 'swap' });
    for (const label of await page.locator('.y-node:not([data-color="empty"])').evaluateAll(cs => cs.map(c => c.getAttribute('aria-label')!))) {
      const [id, desc] = label.split(': ');
      if (state.tabuleiro[id!]) continue;
      if (state.cores[state.jogadorAtual] !== (desc!.startsWith('Azul') ? 'azul' : 'vermelho')) throw new Error(`Wrong computer color: ${label}`);
      const next = aplicarJogada(state, { type: 'place', node: id! });
      if (next === state) throw new Error(`Illegal computer placement: ${label}`);
      state = next;
    }
    if (state.estado !== 'a-jogar') {
      const w = state.estado === 'vitoria-jogador1' ? 'jogador1' : 'jogador2';
      await page.getByRole('status').filter({ hasText: `Venceu Jogador ${w === 'jogador1' ? 1 : 2} com ${state.cores[w] === 'azul' ? 'Azul' : 'Vermelho'}!` }).waitFor();
      if (await page.locator('.y-node:enabled').count()) throw new Error('Finished Y match accepts moves');
      const won = w === human;
      await checkWinnerAnnouncement(page, won ? 'Ganhaste!' : 'O computador ganhou!');
      return won;
    }
    if (state.jogadorAtual !== human) throw new Error('Wrong Y turn in browser');
    const move = state.podeTrocar ? { type: 'swap' as const } : state.colocacoes === 0 ? { type: 'place' as const, node: 'A1' }
      : computeY({ version: '1.0', gameId: 'y', requestId: `human-${turn}`, mode: 'competitive', state, level: 2, seed: turn + 310 }).bestMove!;
    if (move.type === 'swap') await page.getByRole('button', { name: 'Trocar de cores', exact: true }).click();
    else await page.getByRole('button', { name: new RegExp(`^${move.node}:`) }).click();
    state = aplicarJogada(state, move);
  }
  throw new Error('Y match did not finish');
}

export const checkYTutor = (page: Page, t?: (text: string) => string) => checkGradualTutor(page, {
  t, leakPattern: /\b[A-M][1-9][0-9]?\b/, prefix: 'Y',
  assertSolution: async (sol, tr) => { await sol.getByText(tr('Consequência verificada pelas regras'), { exact: true }).waitFor(); },
});

export async function playYLocalExample(page: Page, participant: Player, swap: boolean, t: (text: string) => string = x => x): Promise<void> {
  await page.getByRole('button', { name: t('Dois jogadores no mesmo dispositivo'), exact: true }).click();
  await page.getByLabel(t('O meu perfil corresponde a:')).selectOption(participant);
  const place = (node: string) => page.getByRole('group', { name: t('Intersecções de Y'), exact: true }).getByRole('button', { name: new RegExp(`^${node}:`) }).click();
  await place('A1');
  if (swap) await page.getByRole('button', { name: t('Trocar de cores'), exact: true }).click();
  for (let i = 0; i < Y_EXAMPLE_PATH.length; i++) { await place(Y_EXAMPLE_REPLIES[i]!); await place(Y_EXAMPLE_PATH[i]!); }
  await checkWinnerAnnouncement(page, t('{0} ganhou!').replace('{0}', t(swap ? 'Jogador 2' : 'Jogador 1')), t);
}

export async function checkYReview(page: Page, participant: Player, swap: boolean, t: (text: string) => string = x => x): Promise<void> {
  const msg = (text: string, values: (string | number)[]) => t(text).replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)]));
  const blue = participant === (swap ? 'jogador2' : 'jogador1'), name = t(participant === 'jogador1' ? 'Jogador 1' : 'Jogador 2'), color = t(blue ? 'Azul' : 'Vermelho');
  const review = page.getByRole('region', { name: t('Revisão rápida pós-jogo'), exact: true });
  await review.getByText(msg('A tua decisão: turno {0}, {1}, com {2}.', [(blue ? 25 : 24) + Number(swap), name, color]), { exact: true }).waitFor();
  const played = review.getByRole('region', { name: t('Jogada realizada'), exact: true });
  await played.getByText(msg('{0} coloca {1} em {2}.', [name, color, blue ? 'A9' : 'L3']), { exact: true }).waitFor();
  await review.getByText(t('Explica que grupos e lados esta decisão ligou e o que ficou por ligar. Esta revisão é prática orientada.'), { exact: true }).waitFor();
  if (blue) {
    await played.getByText(msg('Grupo ligado à peça colocada: {0}.', ['A1, A9, B1, B8, C1, C7, D3, D8, E3, E4, E5, E6, E7']), { exact: true }).waitFor();
    await played.getByText(msg('Vitória demonstrada: {0}, com {1}, ligou os três lados num único grupo.', [name, color]), { exact: true }).waitFor();
  } else {
    await review.getByText(t('Esta ação não termina a partida. A recomendação não prova uma vitória futura.'), { exact: true }).first().waitFor();
    if ((await played.innerText()).includes(t('Vitória demonstrada: {0}, com {1}, ligou os três lados num único grupo.').split('{0}')[0]!)) throw new Error('Y: review credits opponent win');
  }
  await review.getByText(t('Ver a posição antes da decisão'), { exact: true }).click();
  await review.getByRole('img', { name: new RegExp(`^${blue ? 'A9' : 'L3'}: ${t('Vazia')}`) }).waitFor();
  await review.getByRole('img', { name: new RegExp(`^A1: ${t('Azul')}`) }).waitFor();
  if (await page.locator('[data-thinking-tutor]').count()) throw new Error('Y: tutor remains after match');
  await review.getByText(t('Ver a posição antes da decisão'), { exact: true }).click();
  await review.getByRole('button', { name: t('Marcar revisão concluída (+10 XP)'), exact: true }).waitFor();
}

export async function checkYHintCancellation(page: Page): Promise<void> {
  const place = (n: string) => page.getByRole('group', { name: 'Intersecções de Y', exact: true }).getByRole('button', { name: new RegExp(`^${n}:`) }).click();
  const setup = async (a: string) => {
    await page.getByRole('button', { name: 'Dois jogadores no mesmo dispositivo', exact: true }).click();
    await page.getByLabel('O meu perfil corresponde a:').selectOption(a === 'swap' || a === 'mode' ? 'jogador2' : 'jogador1');
    if (a === 'level') await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
    if (a === 'swap' || a === 'mode') await place('A1');
  };
  const interrupt = async (a: string) => {
    if (a === 'turn') { await place('A1'); await place('M1'); }
    else if (a === 'swap') { await page.getByRole('button', { name: 'Trocar de cores', exact: true }).click(); await place('M1'); }
    else if (a === 'mode') await page.getByRole('button', { name: '🤖 vs Computador', exact: true }).click();
    else if (a === 'participant') await page.getByLabel('O meu perfil corresponde a:').selectOption('jogador2');
    else if (a === 'level') await page.getByRole('button', { name: /^N2,/ }).click();
    else await page.getByRole('button', { name: 'Nova partida', exact: true }).click();
  };
  for (const a of ['turn', 'restart', 'swap'] as const) await checkDelayedHintRequest(page, () => setup(a), () => interrupt(a));
  const hits = await delayWorkerRoute(page, Y_WORKER_ROUTE);
  for (const a of ['turn', 'restart', 'swap', 'mode', 'participant', 'level'] as const) {
    await setup(a);
    for (const l of ['Pedir uma pista', 'Ajudar a comparar', 'Ver um exemplo de jogada']) await page.getByRole('button', { name: l, exact: true }).click();
    await page.locator('[data-tutor-solution]').waitFor();
    await interrupt(a); await page.waitForTimeout(800);
    if (await page.locator('[data-tutor-solution]').count()) throw new Error(`Y: delayed example crossed ${a}`);
  }
  await page.unroute(Y_WORKER_ROUTE);
  if (hits() < 1) throw new Error('Y: worker interception was not triggered (?v= route)');
}
