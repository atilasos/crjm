import type { Page } from 'playwright';
import { checkLaboratoryFlow } from './lib/browser-smoke';

export const checkFaiscaLaboratory = (page: Page, baseUrl: string) => checkLaboratoryFlow(page, baseUrl, {
  gameId: 'faisca',
  gameLabel: 'Faísca',
  tabFilter: 'Faísca',
  patternId: 'faisca:proxima-casa',
  hintText: 'A casa inicial é livre, mas a seta também tem de terminar dentro do tabuleiro.',
  firstAnswer: ['1', '0'],
  wrongAnswer: ['0', '0'],
  soloAnswers: [['0', '0'], ['2', '0'], ['1', '0']],
  wrongPuzzleOption: 'fora',
  puzzleOptions: ['destino', 'alvo', 'sim', 'nao', 'recusa', 'tu'],
  otherGames: ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex', 'y'],
});
