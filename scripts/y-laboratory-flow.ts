import type { Page } from 'playwright';
import { checkLaboratoryFlow } from './lib/browser-smoke';

export const checkYLaboratory = (page: Page, baseUrl: string) => checkLaboratoryFlow(page, baseUrl, {
  gameId: 'y',
  gameLabel: 'Y',
  tabFilter: /Y/,
  patternId: 'y:tres-lados',
  hintText: 'Segue os traços entre as intersecções. Estar perto não basta.',
  firstAnswer: ['0', '1'],
  wrongAnswer: ['1', '1'],
  soloAnswers: [['0', '2'], ['1', '2'], ['1', '0']],
  wrongPuzzleOption: '1',
  puzzleOptions: ['0', '0', '0', '0', '0', '0'],
  otherGames: ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex', 'faisca'],
});
