import { aplicarJogada, colocarPeca, criarEstadoInicial, getGrupo } from './logic';
import type { YState } from './types';
import type { StrategySolution } from '../../server/learner-core/strategy-challenges';

function position(blue: string[], red: string[]): YState {
  let state = criarEstadoInicial();
  for (let i = 0; i < blue.length; i++) {
    for (const node of [blue[i], red[i]]) {
      if (!node) continue;
      const next = colocarPeca(state, node);
      if (next === state || next.estado !== 'a-jogar') throw new Error('invalid Y exercise prefix');
      state = next;
    }
  }
  return state;
}

const choices = (labels: readonly string[], variant: number) => {
  const opts = labels.map((label, i) => ({ id: String(i), label }));
  const off = variant % opts.length;
  return [...opts.slice(off), ...opts.slice(0, off)];
};

const SPECS = [
  { family: 'adjacency', blue: ['E3'], red: ['M1'], skill: 'Seguir as ligações desenhadas',
    question: 'Onde colocas Azul para ligar diretamente à peça E3?', labels: ['D3', 'E2', 'A5'],
    prediction: 'Quantas peças terá o grupo de E3 depois dessa colocação?', predictions: ['1', '2', '3'],
    hint: 'Segue os traços entre as intersecções. Estar perto não basta.',
    explanation: 'D3 liga a E3 por um traço: o grupo passa a ter duas peças. E2 está perto de E3, mas não há ligação direta.',
    solve: (s: YState, labels: readonly string[]): [string, string] => {
      const sizes = labels.map(n => getGrupo(colocarPeca(s, n).tabuleiro, 'E3').nos.size);
      const ans = sizes.indexOf(2);
      return [String(ans), String(sizes[ans]! - 1)];
    } },
  { family: 'corner', blue: ['A1'], red: [], skill: 'Reconhecer os lados de um canto',
    question: 'Que lados toca a peça azul em A1?', labels: ['Superior e esquerdo', 'Superior e direito', 'Os três lados'],
    prediction: 'Quantos lados toca este grupo?', predictions: ['1', '2', '3'],
    hint: 'Um canto pertence aos dois lados que aí se encontram.',
    explanation: 'A1 pertence aos lados superior e esquerdo. Tocar dois lados ainda não é vencer.',
    solve: (s: YState): [string, string] => {
      const g = getGrupo(s.tabuleiro, 'A1');
      return [g.lados.has('esquerdo') ? '0' : '1', String(g.lados.size - 1)];
    } },
  { family: 'separate', blue: ['A5', 'G1', 'G9'], red: ['C3', 'C5', 'I5'], skill: 'Distinguir grupos separados',
    question: 'Azul já tem um grupo vencedor nesta posição?', labels: ['Não', 'Sim', 'Basta ter três peças'],
    prediction: 'Quantos grupos azuis separados vês?', predictions: ['1', '2', '3'],
    hint: 'Segue apenas peças da mesma cor ligadas por traços. Não somes lados de grupos separados.',
    explanation: 'Há três grupos azuis separados. Cada um toca um lado; nenhum grupo toca os três lados.',
    solve: (s: YState): [string, string] => {
      const groups = ['A5', 'G1', 'G9'].map(n => getGrupo(s.tabuleiro, n));
      return [groups.some(g => g.lados.size === 3) ? '1' : '0', String(groups.length - 1)];
    } },
  { family: 'join', blue: ['C1', 'E3'], red: ['M1', 'L1'], skill: 'Unir dois grupos',
    question: 'Onde colocas Azul para unir C1 e E3 nesta jogada?', labels: ['E2', 'D3', 'A5'],
    prediction: 'Quantas peças terá o grupo que contém C1?', predictions: ['1', '2', '3'],
    hint: 'Procura uma intersecção vazia com traços para ambos os grupos.',
    explanation: 'D3 tem ligações para C1 e E3. A colocação une as três peças num grupo; a proximidade de E2 não chega.',
    solve: (s: YState, labels: readonly string[]): [string, string] => {
      const ans = labels.findIndex(n => getGrupo(colocarPeca(s, n).tabuleiro, 'C1').nos.has('E3'));
      return [String(ans), String(getGrupo(colocarPeca(s, labels[ans]!).tabuleiro, 'C1').nos.size - 1)];
    } },
  { family: 'swap', blue: ['A5'], red: [], skill: 'Prever a troca de cores',
    question: 'És o segundo participante e queres ficar com Azul. Que ação fazes agora?', labels: ['Colocar em B4', 'Trocar cores', 'Retirar A5'],
    prediction: 'O que acontece imediatamente após a troca?',
    predictions: ['O primeiro joga Vermelho; A5 continua Azul', 'O segundo joga Azul e retira A5', 'O primeiro joga Azul; A5 muda para Vermelho'],
    hint: 'A troca muda a cor de cada participante, sem mover nem repintar a peça inicial.',
    explanation: 'O segundo participante fica com Azul. O primeiro volta a jogar, agora com Vermelho; a peça azul permanece em A5.',
    solve: (s: YState): [string, string] => {
      const sw = aplicarJogada(s, { type: 'swap' });
      return [sw.cores.jogador2 === 'azul' ? '1' : '0', sw.jogadorAtual === 'jogador1' && sw.cores.jogador1 === 'vermelho' && sw.tabuleiro.A5 === 'azul' ? '0' : '1'];
    } },
  { family: 'win', blue: ['A1', 'B1', 'C1', 'D3', 'E3', 'E4', 'E5', 'E6', 'E7', 'D8', 'C7', 'B8'],
    red: ['M1', 'L1', 'K1', 'J1', 'I1', 'G1', 'E1', 'D1', 'I9', 'J7', 'K5', 'L3'],
    skill: 'Completar a ligação aos três lados', question: 'Qual destas colocações vence imediatamente para Azul?', labels: ['A5', 'C4', 'A9'],
    prediction: 'Quem vence após essa colocação?', predictions: ['Primeiro participante (Azul)', 'Segundo participante (Vermelho)', 'A partida continua.'],
    hint: 'O grupo que parte de A1 já toca dois lados. Procura a ligação ao lado direito.',
    explanation: 'Colocar em A9 liga o grupo de A1 ao lado direito. Esse único grupo toca os três lados e o primeiro participante vence já.',
    solve: (s: YState, labels: readonly string[]): [string, string] => {
      const results = labels.map(n => colocarPeca(s, n));
      const ans = results.findIndex(n => n.estado === 'vitoria-jogador1');
      return [String(ans), results[ans]!.estado === 'vitoria-jogador1' ? '0' : '1'];
    } },
] as const;

export function getYChallenge(variant: number): StrategySolution {
  const spec = SPECS[variant % SPECS.length]!;
  const state = position([...spec.blue], [...spec.red]);
  const [answer, predicted] = spec.solve(state, spec.labels);
  return {
    challenge: {
      id: `strategy-v1:y:${variant}`, gameId: 'y', familyId: `y:${spec.family}`, skill: spec.skill,
      prompt: 'Observa o tabuleiro oficial de Y. Escolhe e prevê antes de conferir.',
      facts: [], question: spec.question, options: choices(spec.labels, variant),
      prediction: spec.prediction, predictions: choices(spec.predictions, variant + 1),
      diagram: { yState: state, caption: 'Azul: círculo. Vermelho: losango. Os traços são as ligações; podes deslizar o tabuleiro para ver todas as intersecções.' },
    },
    answer, prediction: predicted, hint: spec.hint, explanation: spec.explanation,
  };
}
