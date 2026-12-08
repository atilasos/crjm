import type { GameId } from './types';

export type ThinkingLevel = 0 | 1 | 2 | 3;
export interface ThinkingState { turn: string; level: ThinkingLevel }

export function thinkingTurnKey(state: {
  tabuleiro: unknown; modo: string; jogadorAtual: string; estado: string;
  jogadaEmCurso?: { pos1: { q: number; r: number } | null }; swapDisponivel?: boolean; trocaDisponivel?: boolean;
}, player: string, difficulty: number): string {
  const pos1 = state.jogadaEmCurso?.pos1;
  const board = pos1 ? { ...(state.tabuleiro as Record<string, unknown>), [`${pos1.q},${pos1.r}`]: 'vazia' } : state.tabuleiro;
  return JSON.stringify([board, state.modo, state.jogadorAtual, state.estado, player, difficulty, state.swapDisponivel, state.trocaDisponivel]);
}

export const thinkingLevel = (state: ThinkingState, turn: string): ThinkingLevel => (state.turn === turn ? state.level : 0);
export const advanceThinking = (state: ThinkingState, turn: string): ThinkingState =>
  ({ turn, level: Math.min(3, thinkingLevel(state, turn) + 1) as ThinkingLevel });

const PROMPT_ROWS: ReadonlyArray<[GameId, string, string, string]> = [
  ['y', 'Que lados pode alcançar um único grupo da tua cor?', 'Segue apenas as linhas desenhadas. Um canto toca dois lados; grupos separados não somam os seus lados.', 'Imagina duas escolhas e a resposta do adversário. Que grupos unem? Se puderes trocar, compara as cores que cada participante terá.'],
  ['faisca', 'Que opções terá o adversário na próxima casa?', 'A distância e a direção escolhem a próxima casa. Confirma as peças disponíveis dos dois jogadores.', 'Imagina duas escolhas e conta as respostas legais do adversário em cada destino. Menos respostas não garante vitória.'],
  ['gatos-caes', 'Escolhe uma casa. Onde poderá o adversário jogar depois?', 'Conta as casas legais de cada espécie. Uma casa exclusiva pode ficar guardada.', 'Imagina duas escolhas tuas e uma resposta do adversário a cada uma. Em qual conservas mais casas legais?'],
  ['dominorio', 'Escolhe um dominó. Que espaço deixas à outra orientação?', 'Procura corredores onde só caiba a tua orientação e zonas que ambos podem usar.', 'Compara dois dominós. Depois de cada um, conta uma resposta tua e uma do adversário.'],
  ['quelhas', 'Escolhe um segmento. Quem poderá ser obrigado a jogar o último?', 'Aqui perde quem faz a última jogada. Confirma quais os segmentos que restam para cada orientação.', 'Experimenta mentalmente um segmento curto e um comprido. Alterna as respostas até ao fim, se forem forçadas.'],
  ['produto', 'Planeia as duas peças. Como ficam os dois maiores grupos de cada cor?', 'A pontuação é o produto dos dois maiores grupos. As duas peças podem ter qualquer cor.', 'Calcula a pontuação antes e depois de duas escolhas. Confirma se alguma peça junta grupos que querias separados.'],
  ['atari-go', 'Escolhe uma interseção. O adversário poderá capturar logo a seguir?', 'Conta as liberdades dos grupos em contacto. A primeira captura termina a partida.', 'Compara atacar e proteger. Depois de cada escolha, verifica se algum grupo fica com uma só liberdade.'],
  ['nex', 'Planeia a ação completa. Que ligação pode o adversário ameaçar depois?', 'A peça própria e a neutra têm efeitos diferentes. Confirma também se uma substituição ajuda a ligar as margens.', 'Compara duas ações completas. Em cada uma, segue o teu caminho e procura um corte ou uma ligação imediata do adversário.'],
];

export const THINKING_PROMPTS: Partial<Record<GameId, { question: string; principle: string; compare: string }>> =
  Object.fromEntries(PROMPT_ROWS.map(([id, question, principle, compare]) => [id, { question, principle, compare }]));
