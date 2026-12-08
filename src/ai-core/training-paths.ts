import type { GameId } from './types';
import type { LevelProgressSnapshot } from '../types/learner-core';

export interface DesafioGoal { level: number; wins?: number; streak?: number; half?: boolean; upTo?: number; }
export interface TrainingPathStep { title: string; checkpoints: string[]; puzzleIds?: string[]; desafio?: string; desafioGoals?: DesafioGoal[]; }
export interface DesafioEvaluation { done: boolean; progress: string[]; }
export interface TrainingPath { focusNow: string; commonMistake: string; steps: TrainingPathStep[]; orientacaoAvancada?: string; }

export function evaluateDesafioGoals(
  goals: DesafioGoal[] | undefined,
  levelProgress: Record<number, LevelProgressSnapshot> | undefined,
): DesafioEvaluation | null {
  if (!goals?.length) return null;
  const levels = levelProgress ?? {};
  let done = true;
  const progress: string[] = [];
  for (const goal of goals) {
    let wins = 0, played = 0, bestStreak = 0;
    const max = goal.upTo ?? Infinity;
    for (const [k, s] of Object.entries(levels)) {
      if (Number(k) < goal.level || Number(k) > max) continue;
      wins += s.wins; played += s.played; bestStreak = Math.max(bestStreak, s.bestWinStreak);
    }
    const scope = goal.upTo === undefined ? `N${goal.level}+` : `N${goal.level}`;
    if (goal.streak !== undefined) {
      done &&= bestStreak >= goal.streak;
      progress.push(`${scope}: ${Math.min(bestStreak, goal.streak)}/${goal.streak} seguidas`);
    } else if (goal.half) {
      done &&= played >= 4 && wins * 2 >= played;
      progress.push(`${scope}: ${wins} vitórias em ${played} jogos (meta: ≥50% em ≥4)`);
    } else {
      const target = goal.wins ?? 1;
      done &&= wins >= target;
      progress.push(`${scope}: ${Math.min(wins, target)}/${target} vitórias`);
    }
  }
  return { done, progress };
}

type StepSpec = readonly [string, string[], string[], string, DesafioGoal[]];
const step = ([title, checkpoints, puzzleIds, desafio, desafioGoals]: StepSpec): TrainingPathStep => ({ title, checkpoints, puzzleIds, desafio, desafioGoals });
const path = (focusNow: string, commonMistake: string, steps: readonly StepSpec[], orientacaoAvancada?: string): TrainingPath => ({
  focusNow, commonMistake, steps: steps.map(step), ...(orientacaoAvancada ? { orientacaoAvancada } : {}),
});

const D1: DesafioGoal[] = [{ level: 1, wins: 1 }];
const D2S: DesafioGoal[] = [{ level: 2, streak: 2 }];
const D34: DesafioGoal[] = [{ level: 3, wins: 1 }, { level: 4, wins: 1 }];
const D4H: DesafioGoal[] = [{ level: 4, half: true }];
const T1 = 'Vence o N1 uma vez.', T2S = 'Vence o N2 duas vezes seguidas.', T34 = 'Vence o N3 e depois o N4, uma vez cada.', T4H = 'Ganha pelo menos metade dos jogos contra o N4.';

export const TRAINING_PATHS = {
  y: path(
    'Ligar um único grupo aos três lados e acompanhar as cores após a troca.',
    'Somar lados de grupos separados ou confundir proximidade com ligação.',
    [
      ['Descobrir', ['Seguir os traços e reconhecer os lados dos cantos.'], ['y-adjacency-1', 'y-corner-1'], T1, D1],
      ['Táticas', ['Distinguir grupos separados e encontrar uma ligação que os una.'], ['y-separate-1', 'y-join-1'], 'Vence o N1 duas vezes seguidas.', [{ level: 1, streak: 2 }]],
      ['Estratégia', ['Prever a cor e o turno de cada participante após a troca.'], ['y-swap-1'], 'Vence o N2 uma vez.', [{ level: 2, wins: 1 }]],
      ['Campeonato', ['Completar e verificar um único grupo que toque os três lados.'], ['y-win-1'], 'Ganha pelo menos metade das partidas contra o N2.', [{ level: 2, half: true, upTo: 2 }]],
    ],
    'No N3 Tática, começa por procurar vitórias imediatas, bloqueios de uma jogada e ameaças duplas. No N4 Estratégia, procura duas casas que possam ligar os mesmos grupos. Imagina o adversário a ocupar uma delas e verifica se ainda podes ligar pela outra. No N5 Final, compara duas jogadas tuas. Para cada uma, imagina a resposta do adversário e decide por onde continuarias a ligar os três lados.',
  ),
  faisca: path(
    'Antecipar a próxima casa, os destinos vazios e as peças que ainda restam.',
    'Escolher uma seta sem verificar as reservas e a resposta do adversário.',
    [
      ['Descobrir', ['Respeitar o destino da abertura e a casa obrigatória.'], ['fa-abertura-1', 'fa-obrigatoria-1'], T1, D1],
      ['Táticas', ['Distinguir saltos permitidos de destinos ocupados.'], ['fa-salto-1', 'fa-destino-1'], 'Vence o N1 duas vezes seguidas.', [{ level: 1, streak: 2 }]],
      ['Estratégia', ['Relacionar a distância exata com as reservas de cada jogador.'], ['fa-reservas-1'], 'Vence o N2 uma vez.', [{ level: 2, wins: 1 }]],
      ['Campeonato', ['Prever quando a próxima casa deixa o adversário sem resposta.'], ['fa-final-1'], 'Ganha pelo menos metade das partidas contra o N2.', [{ level: 2, half: true }]],
    ],
  ),
  'gatos-caes': path(
    'Preservar mobilidade: joga para continuares com mais casas legais do que o adversário.',
    'Fechar cedo as casas centrais ou encostar peças que bloqueiam demasiadas respostas.',
    [
      ['Descobrir', ['Aprender as regras especiais das primeiras jogadas.', 'Perceber que perde quem ficar sem casa legal.'], ['gc-centro-1'], T1, D1],
      ['Táticas', ['Comparar o valor de casas pelas respostas que preservam.', 'Distinguir casas exclusivas de reservas que o adversário não consegue bloquear.'], ['gc-mobilidade-1', 'gc-bloqueio-1'], T2S, D2S],
      ['Estratégia', ['Comparar casas em disputa com reservas seguras para decidir a ordem.', 'Contar reservas de ambos os lados para ler o final.'], ['gc-tempo-1', 'gc-parede-1', 'gc-contagem-1'], T34, D34],
      ['Campeonato', ['Jogar com as duas espécies e gerir o relógio.', 'Rever duas derrotas e identificar a jogada que perdeu mobilidade.'], ['gc-final-1'], T4H, D4H],
    ],
  ),
  dominorio: path(
    'Controlar o espaço útil e guardar o ritmo do fim de jogo.',
    'Gastar cedo corredores completos sem garantir vantagem no número de respostas.',
    [
      ['Descobrir', ['Ver imediatamente se a posição pede dominó vertical ou horizontal.', 'Perceber que perde quem ficar sem jogada legal.'], ['do-paridade-1'], T1, D1],
      ['Táticas', ['Analisar zonas separadas de forma independente.', 'Reconhecer corredores exclusivos como reservas de jogadas.'], ['do-corte-1', 'do-corredor-1'], T2S, D2S],
      ['Estratégia', ['Saber quando o espelho funciona e onde quebra.', 'Contar reservas exclusivas e decidir cortes pelo total de respostas.'], ['do-espelho-1', 'do-paridade-2', 'do-corte-2'], T34, D34],
      ['Campeonato', ['Jogar com as duas orientações e gerir o relógio.', 'Rever duas derrotas e encontrar o corte ou corredor mal avaliado.'], ['do-final-1'], T4H, D4H],
    ],
  ),
  quelhas: path(
    'Contar o mínimo e o máximo de turnos dos dois lados e prever quem fica sem jogar primeiro.',
    'Jogar sempre duas casas sem comparar um segmento curto com um comprido.',
    [
      ['Descobrir', ['Visualizar segmentos válidos na horizontal e na vertical.', 'Interiorizar a regra misère: quem faz a última jogada perde.'], ['qu-misere-1'], T1, D1],
      ['Táticas', ['Antes de imitar uma jogada, confirmar a legalidade e prever a resposta seguinte.', 'Avaliar componentes fraturadas pelos seus intervalos de jogadas.'], ['qu-simetria-1', 'qu-fratura-1'], T2S, D2S],
      ['Estratégia', ['Distinguir faixas que só tu podes gastar de faixas que o adversário pode cortar.', 'Contar sequências forçadas e quebrar espelhos pelo eixo.'], ['qu-isolamento-1', 'qu-paridade-1', 'qu-tempo-1'], T34, D34],
      ['Campeonato', ['Entrar em finais com plano misère definido.', 'Rever duas derrotas e localizar onde a contagem de turnos mudou.'], ['qu-final-1'], T4H, D4H],
    ],
  ),
  produto: path(
    'Criar dois grupos fortes teus e, sempre que possível, estragar o produto do adversário.',
    'Fazer um grupo gigante único e ficar com produto zero.',
    [
      ['Descobrir', ['Perceber que cada turno coloca duas peças e que as cores são livres.', 'Saber que a pontuação multiplica os dois maiores grupos.'], ['pr-equilibrio-1'], T1, D1],
      ['Táticas', ['Avaliar fusões adversárias comparando os produtos antes e depois.', 'Proteger o segundo grupo — sem ele o produto cai para zero.'], ['pr-fusao-1', 'pr-grupo-1'], T2S, D2S],
      ['Estratégia', ['Preferir jogadas com dois efeitos (crescer e ameaçar).', 'No fim, reforçar o fator mais pequeno e usar a cor rival como muro.'], ['pr-dupla-1', 'pr-fim-1', 'pr-cores-1'], T34, D34],
      ['Campeonato', ['Equilibrar os dois maiores grupos até ao último turno.', 'Rever duas derrotas e encontrar a fusão ou separação decisiva.'], ['pr-final-1'], T4H, D4H],
    ],
  ),
  'atari-go': path(
    'Contar liberdades e reagir primeiro às ameaças de captura imediata.',
    'Atacar sem confirmar se o teu grupo fica em atari no lance seguinte.',
    [
      ['Descobrir', ['Contar liberdades de grupos pequenos antes de jogar.', 'Saber que a primeira captura vence a partida.'], ['ag-atari-1'], T1, D1],
      ['Táticas', ['Ler escadas até à borda e procurar pedras de apoio.', 'Capturar com redes quando o contacto direto não chega.'], ['ag-escada-1', 'ag-rede-1'], T2S, D2S],
      ['Estratégia', ['Criar ataris duplos e escolher sempre capturar quando é possível.', 'Não confiar em sacrifícios do Go clássico: aqui a primeira captura fecha o jogo.'], ['ag-duplo-1', 'ag-snapback-1', 'ag-defesa-1'], T34, D34],
      ['Campeonato', ['Aproveitar a iniciativa: quem começa tem vantagem real — disputa-a.', 'Resolver os puzzles do Mestre: posições reais do treino AlphaZero.', 'Rever duas derrotas e encontrar o atari ignorado.'], ['ag-mestre-abertura-1', 'ag-mestre-defesa-1', 'ag-mestre-contra-1', 'ag-mestre-conexao-1'], 'Ganha metade dos jogos contra o N4 e desafia o N6 «Mestre».', D4H],
    ],
  ),
  nex: path(
    'Reduzir a tua distância de ligação e usar a peça neutra para bloquear o caminho rival.',
    'Colocar a peça própria bem, mas desperdiçar a neutra sem bloquear a melhor rota adversária.',
    [
      ['Descobrir', ['Entender as margens que cada cor liga.', 'Separar o papel da peça própria e da peça neutra numa jogada.'], ['nx-ponte-1'], T1, D1],
      ['Táticas', ['Construir pontes e ameaças duplas de ligação.', 'Colocar neutras nas casas de corte do caminho rival.'], ['nx-ameaca-1', 'nx-bloqueio-1'], T2S, D2S],
      ['Estratégia', ['Montar ameaças triplas: uma jogada rival só cobre duas casas.', 'Usar a substituição quando as neutras convertidas completam a ligação.'], ['nx-tripla-1', 'nx-substituicao-1', 'nx-defesa-1'], T34, D34],
      ['Campeonato', ['Decidir entre colocação e substituição pela ligação disponível.', 'Rever duas derrotas e encontrar a neutra desperdiçada.'], ['nx-ligacao-1'], T4H, D4H],
    ],
  ),
} satisfies Partial<Record<GameId, TrainingPath>>;

export const getTrainingPath = (gameId: GameId): TrainingPath | undefined =>
  (TRAINING_PATHS as Partial<Record<GameId, TrainingPath>>)[gameId];
