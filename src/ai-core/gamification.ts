import type { GameId } from './types';

export type AchievementCategory = 'onboarding' | 'aprendizagem' | 'consistencia' | 'por-jogo';
export interface AchievementDefinition { id: string; title: string; description: string; category: AchievementCategory; xp: number; gameId?: GameId; }
export interface MissionDefinition { id: string; title: string; description: string; frequency: 'daily' | 'weekly'; targetLabel: string; rewardXp: number; gameId?: GameId; }
export interface PatternCardDefinition { id: string; gameId: GameId; title: string; description: string; minimumPhase: 'A' | 'B' | 'C' | 'D'; }

export const STARTER_ACHIEVEMENTS: AchievementDefinition[] = (
  [
    ['first_game', 'Primeiro Jogo', 'Completa a tua primeira partida.', 'onboarding', 10],
    ['first_win', 'Primeira Vitória', 'Ganha a tua primeira partida contra o desafio proposto.', 'onboarding', 12],
    ['first_review', 'Primeira Revisão', 'Termina uma revisão pós-jogo completa.', 'aprendizagem', 15],
    ['first_puzzle', 'Primeiro Desafio', 'Resolve o teu primeiro puzzle estratégico.', 'onboarding', 10],
    ['top3_move', 'Pensador', 'Usa sozinho um padrão estratégico numa decisão concreta.', 'aprendizagem', 10],
    ['after_hint_recovery', 'Sem Medo', 'Resolve corretamente um puzzle depois de consultar a pista.', 'aprendizagem', 12],
    ['three_clean_games', 'Estratega', 'Completa três partidas respeitando todas as regras.', 'aprendizagem', 15],
    ['review_streak_3', 'Refletor', 'Faz 3 revisões completas em sequência.', 'consistencia', 20],
    ['pattern_collector_5', 'Colecionador de Estratégias', 'Descobre cinco padrões estratégicos.', 'aprendizagem', 15],
    ['comeback_win', 'Recuperação', 'Vence num jogo em que já tinhas registado uma derrota.', 'aprendizagem', 18],
    ['explain_move', 'Explicador', 'Escolhe a decisão certa e confirma a explicação sem recorrer à pista.', 'aprendizagem', 15],
    ['improvement_streak', 'Em Crescimento', 'Domina um padrão usando-o sozinho em três contextos diferentes.', 'aprendizagem', 20],
    ['daily_streak_3', '3 Dias', 'Treina em três dias seguidos, usando o escudo quando precisares.', 'consistencia', 12],
    ['daily_streak_7', 'Semana Completa', 'Mantém uma sequência de sete dias de treino.', 'consistencia', 20],
    ['weekly_mission', 'Missão Cumprida', 'Conclui e reclama uma missão semanal.', 'consistencia', 15],
    ['atari_hunter', 'Caçador de Liberdades', 'Reconhece e executa uma captura imediata em Atari Go.', 'por-jogo', 12, 'atari-go'],
    ['double_atari', 'Duplo Atari', 'Reconhece duas ameaças de captura simultâneas.', 'por-jogo', 15, 'atari-go'],
    ['ladder_spotter', 'Leitor de Escadas', 'Lê corretamente uma sequência forçada em escada.', 'por-jogo', 15, 'atari-go'],
    ['center_keeper', 'Dono do Centro', 'Usa o centro para preservar mobilidade em Gatos & Cães.', 'por-jogo', 12, 'gatos-caes'],
    ['block_master', 'Mestre do Bloqueio', 'Reconhece e guarda uma jogada garantida.', 'por-jogo', 15, 'gatos-caes'],
    ['parity_guardian', 'Guardião da Paridade', 'Usa contagem par/ímpar para controlar uma região.', 'por-jogo', 15, 'dominorio'],
    ['last_move_master', 'Última Peça', 'Lê corretamente um corredor forçado até ao fim.', 'por-jogo', 15, 'dominorio'],
    ['opening_reader', 'Leitor de Aberturas', 'Reconhece uma estrutura de espelhamento na abertura.', 'por-jogo', 15, 'dominorio'],
    ['misere_mind', 'Mestre Misère', 'Planeia um final sem ficar com a última jogada.', 'por-jogo', 15, 'quelhas'],
    ['endgame_architect', 'Arquiteto do Fim', 'Controla um isolamento forçado em Quelhas.', 'por-jogo', 18, 'quelhas'],
    ['balanced_builder', 'Equilíbrio Perfeito', 'Fecha uma partida de Produto com dois grupos fortes e equilibrados.', 'por-jogo', 12, 'produto'],
    ['elegant_saboteur', 'Sabotador Elegante', 'Usa uma fusão adversária para alterar os fatores do produto.', 'por-jogo', 15, 'produto'],
    ['bridge_builder', 'Construtor de Pontes', 'Cria uma ligação decisiva em Nex sem ajuda forte.', 'por-jogo', 12, 'nex'],
    ['triple_threat', 'Tripla Ameaça', 'Reconhece três rotas de ligação que não podem ser todas bloqueadas.', 'por-jogo', 18, 'nex'],
  ] as const
).map(([id, title, description, category, xp, gameId]) => ({ id, title, description, category, xp, ...(gameId ? { gameId } : {}) }));

export const PATTERN_CARDS: PatternCardDefinition[] = (
  [
    ['y', 'tres-lados', 'Três lados, um grupo', 'Seguir as ligações desenhadas e reconhecer os lados tocados por um único grupo.', 'A'],
    ['faisca', 'proxima-casa', 'Próxima casa', 'Antecipar as opções do adversário usando a próxima casa e as reservas.', 'A'],
    ['gatos-caes', 'centro', 'Centro', 'Controlar casas centrais na abertura.', 'A'],
    ['gatos-caes', 'casa-em-disputa', 'Casa em disputa', 'Reconhecer uma casa útil para os dois lados.', 'B'],
    ['gatos-caes', 'jogada-garantida', 'Jogada garantida', 'Guardar uma casa que só o teu lado pode ocupar.', 'C'],
    ['dominorio', 'paridade', 'Paridade', 'Controlar o par e o ímpar nas regiões livres.', 'A'],
    ['dominorio', 'corte', 'Corte', 'Dividir o tabuleiro em zonas independentes.', 'B'],
    ['dominorio', 'corredor', 'Corredor', 'Ler uma sequência forçada de dominós.', 'C'],
    ['dominorio', 'espelhamento', 'Espelhamento', 'Usar simetria para preservar respostas.', 'D'],
    ['quelhas', 'misere-final', 'Final misère', 'Planear de trás para a frente para não jogar por último.', 'A'],
    ['quelhas', 'simetria', 'Simetria', 'Espelhar sem entregar a última jogada.', 'B'],
    ['quelhas', 'fratura', 'Fratura', 'Separar o tabuleiro em componentes.', 'C'],
    ['quelhas', 'isolamento-forcado', 'Isolamento forçado', 'Obrigar o adversário a jogar sozinho numa região.', 'D'],
    ['produto', 'equilibrio', 'Equilíbrio', 'Manter os dois maiores grupos com tamanhos próximos.', 'A'],
    ['produto', 'fusao-adversaria', 'Fusão adversária', 'Unir grupos rivais para reduzir o produto.', 'B'],
    ['produto', 'grupo-isolado', 'Grupo isolado', 'Proteger um segundo grupo com potencial.', 'C'],
    ['atari-go', 'atari', 'Atari', 'Reconhecer um grupo com uma liberdade.', 'A'],
    ['atari-go', 'ladder', 'Escada', 'Ler uma sequência forçada de ameaças.', 'B'],
    ['atari-go', 'net', 'Rede', 'Capturar por envolvimento sem atari direto.', 'C'],
    ['atari-go', 'double-atari', 'Duplo atari', 'Ameaçar dois grupos ao mesmo tempo.', 'C'],
    ['atari-go', 'snapback', 'Snapback', 'Usar um sacrifício para recuperar a captura.', 'D'],
    ['atari-go', 'abertura', 'Abertura', 'Começar nas casas com apoio junto ao centro.', 'A'],
    ['atari-go', 'conexao', 'Conexão', 'Ligar grupos antes de o corte os separar.', 'C'],
    ['nex', 'ponte', 'Ponte', 'Criar uma ligação virtual com duas rotas.', 'A'],
    ['nex', 'ameaca-dupla', 'Ameaça dupla', 'Abrir dois caminhos de ligação.', 'B'],
    ['nex', 'tripla-ameaca', 'Tripla ameaça', 'Criar três respostas que não podem ser bloqueadas.', 'C'],
    ['nex', 'bloqueio-central', 'Bloqueio central', 'Cortar o caminho mínimo rival no centro.', 'C'],
  ] as const
).map(([gameId, slug, title, description, minimumPhase]) => ({ id: `${gameId}:${slug}`, gameId, title, description, minimumPhase }));

export const STARTER_MISSIONS: MissionDefinition[] = (
  [
    ['daily-play-2', 'Joga 2 partidas', 'Mantém o ritmo de treino com duas partidas completas.', 'daily', '2 partidas', 6],
    ['daily-review-1', 'Faz 1 revisão', 'Consolida um erro ou padrão logo após jogar.', 'daily', '1 revisão', 8],
    ['daily-puzzle-2', 'Resolve 2 puzzles', 'Pratica duas decisões estratégicas curtas.', 'daily', '2 puzzles', 8],
    ['daily-hints-2', 'Treina com poucas pistas', 'Completa atividade hoje usando no máximo duas pistas.', 'daily', 'até 2 pistas', 6],
    ['weekly-review-5', 'Completa 5 revisões', 'Cria um hábito semanal de reflexão pós-jogo.', 'weekly', '5 revisões', 18],
    ['weekly-two-game-wins', 'Ganha em 2 jogos diferentes', 'Transfere o teu raciocínio entre dois jogos.', 'weekly', '2 jogos', 18],
    ['weekly-three-patterns', 'Descobre 3 padrões', 'Avança três cartões de estratégia durante a semana.', 'weekly', '3 padrões', 18],
    ['weekly-strategy-up', 'Faz crescer a estratégia', 'Avança pelo menos um cartão ou barra de estratégia.', 'weekly', '1 progresso', 12],
  ] as const
).map(([id, title, description, frequency, targetLabel, rewardXp]) => ({ id, title, description, frequency, targetLabel, rewardXp }));
