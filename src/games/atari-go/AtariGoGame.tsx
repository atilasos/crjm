import { getPuzzlesForGame } from '../../ai-core/puzzles';
import { BOARD_COLUMNS, formatMove } from './notation';
import { atariGoWorkerPath } from '../../atari-go-worker-path';
import { ThinkingTutor, useThinkingTutor } from '../../components/tutor/ThinkingTutor';
import { thinkingTurnKey } from '../../ai-core/thinking-tutor';
import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useCallback, useRef } from 'react';
import { buildTutorContextItems } from '../../ai-core/tutor-context';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import {
  clampDifficultyLevel,
  getDifficultyProfile,
  type ExtendedDifficultyLevel,
} from '../../ai-core/difficulty';
import { GameLayout } from '../../components/GameLayout';
import { DifficultySelector } from '../../components/DifficultySelector';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import { HintLegend } from '../../components/tutor/HintLegend';
import { TutorContextBar } from '../../components/tutor/TutorContextBar';
import { WinnerAnnouncement } from '../../components/WinnerAnnouncement';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core';
import { type AtariGoState, type Posicao, REGRAS_CRJM_2027, TAMANHO_TABULEIRO } from './types';
import {
  criarEstadoInicial,
  colocarPedra,
  isJogadaValida,
} from './logic';
import type { GameMode, Player } from '../../types';
import {
  AtariGoAIClient,
  SERVER_AI_WITH_FALLBACK_TIMEOUT_MS,
  idxToPos,
} from './ai/ai-client';
import {
  AtariGoV1Adapter,
  mapLevelToLegacyDifficulty,
  type AtariGoHintEngine,
  type AtariGoHintResponse,
  type AtariGoTutorRequest,
} from './ai/v1-adapter';
import { INITIAL_METRICS, type AIDifficulty, type AIMetrics } from './ai/types';
import { decideAiMove, type AiMoveDecision } from './ai/play-move';
import { LevelCreditTracker } from './ai/level-credit';
import { TutorHintCard } from './components/TutorHintCard';
import { TopMovesRail } from './components/TopMovesRail';

interface AtariGoGameProps {
  onVoltar: () => void;
}

const REGRAS = [
  'Tabuleiro 9×9 (joga-se nas interseções).',
  'Pretas jogam primeiro.',
  'Grupo: pedras da mesma cor ligadas na vertical/horizontal.',
  'Liberdade: interseção vazia ao lado de um grupo.',
  'Se um grupo ficar com 0 liberdades, é capturado e removido.',
  'Suicídio proibido (exceto se captura pedras adversárias).',
  'OBJETIVO: O primeiro a fazer QUALQUER captura VENCE!',
  'Cada cor tem 40 pedras: quem captura com a 40.ª pedra ganha. Se o jogador seguinte já gastou as 40 pedras ou não tem nenhuma jogada legal, a partida termina empatada (convenção do programa).',
];

const transitionPuzzles = {
  2: 'ag-mestre-defesa-1',
  3: 'ag-mestre-conexao-1',
  4: 'ag-mestre-contra-1',
  5: 'ag-escada-1',
  6: 'ag-duplo-1',
} as const;
const practicePuzzles = getPuzzlesForGame('atari-go');

function novoEstado(modo: GameMode): AtariGoState {
  // O portal ativa explicitamente a convenção de treino do 11.º CRJM.
  return criarEstadoInicial(modo, REGRAS_CRJM_2027);
}

function shortModelHash(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 8);
}

export function getAtariGoHintEngineLabel({ engine, assisted }: Pick<AtariGoHintEngine, 'engine' | 'assisted'>) {
  if (assisted) return 'Treino assistido (sem crédito de nível)';
  if (engine === 'ts-fallback') return 'TS fallback';
  return engine === 'server-nn' ? 'Rede neural' : 'WASM';
}

export function getSuggestedAction(
  response: AtariGoHintResponse | null,
  hintLevel: 'H1' | 'H2' | 'H3',
): string {
  if (response?.forcedLoss) {
    return 'Identifica as liberdades dos grupos ameaçados e revê como chegaste a esta posição.';
  }

  if (!response?.bestMove) {
    return 'Mantém grupos com mais de uma liberdade para evitar captura imediata.';
  }

  if (response.bestMoveWinsImmediately) {
    return 'Confirma que a interseção destacada é a última liberdade do grupo adversário. Joga aí para capturar e vencer.';
  }

  if (hintLevel === 'H1') {
    return 'Prioriza a jogada que aumenta as tuas liberdades e reduz as respostas locais do adversário.';
  }

  if (hintLevel === 'H2') {
    return response.criticalThreats?.[0]
      ? 'Defende primeiro o grupo mais exposto e só depois procura contra-atacar.'
      : 'Procura uma jogada que aperte o grupo rival sem deixares o teu em atari.';
  }

  return response.criticalThreats?.[0]
    ? 'Se estiveres em dúvida, começa pela interseção destacada e confirma que o adversário deixa de ter captura imediata.'
    : 'Se estiveres em dúvida, começa pela interseção destacada e verifica se ficas com mais liberdades do que antes.';
}

function getThreatClasses(severity: 'low' | 'medium' | 'high'): string {
  if (severity === 'high') {
    return '[border-color:color-mix(in_srgb,var(--perigo)_45%,var(--linha))] [background:color-mix(in_srgb,var(--perigo)_12%,var(--painel))] [color:var(--tinta)]';
  }

  if (severity === 'medium') {
    return '[border-color:color-mix(in_srgb,var(--ouro)_55%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_12%,var(--painel))] [color:var(--tinta)]';
  }

  return '[border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta)]';
}

function getPostGameTurningPoint(
  history: Array<AtariGoHintResponse>,
): NonNullable<AIResponseV1<Posicao, AtariGoState>['turningPoints']>[number] | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const response = history[i];
    if (response === undefined) throw new TypeError('Tutor history is missing a response.');
    const point = response.turningPoints?.[0];
    if (point) return point;
  }
  return null;
}

export function AtariGoGame({ onVoltar }: AtariGoGameProps) {
  const { t, msg } = useTranslation();
  const {
    acceptDifficultyRecommendation,
    getDifficultyRecommendation,
    recordAdaptiveDecision,
    recordGameCompleted,
    recordPatternProgress,
    recordReviewCompleted,
    resetAdaptiveSession,
  } = useGamification();
  const [state, setState] = useState<AtariGoState>(() => novoEstado('vs-computador'));
  const [mostrarVencedor, setMostrarVencedor] = useState(false);
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [difficultyLevel, setDifficultyLevel] = useState<ExtendedDifficultyLevel>(3);
  const adaptiveDifficultyLevel: DifficultyLevel = clampDifficultyLevel(difficultyLevel);
  const aiDifficulty: AIDifficulty = mapLevelToLegacyDifficulty(adaptiveDifficultyLevel);
  const [aiMetrics, setAiMetrics] = useState<AIMetrics>({ ...INITIAL_METRICS });
  const [tutorResponse, setTutorResponse] = useState<AtariGoHintResponse | null>(null);
  const [tutorLoading, setTutorLoading] = useState(false);
  const [tutorHistory, setTutorHistory] = useState<Array<AtariGoHintResponse>>([]);
  const [lastAiMove, setLastAiMove] = useState<AiMoveDecision | null>(null);
  const levelCreditRef = useRef(new LevelCreditTracker());
  const aiMoveHistory = useRef<AiMoveDecision[]>([]);
  const tutorTurn = thinkingTurnKey(state, humanPlayer, difficultyLevel);
  const thinking = useThinkingTutor(tutorTurn);
  const hintLevel = 'H3' as const;
  const [tutorPosition, setTutorPosition] = useState<string | null>(null);
  const showTutorSolution = thinking.showSolution && tutorPosition === tutorTurn && !tutorLoading
    && state.modo === 'vs-computador' && state.estado === 'a-jogar' && state.jogadorAtual === humanPlayer;
  const aiRef = useRef<AtariGoAIClient | null>(null);
  const tutorAdapterRef = useRef<AtariGoV1Adapter | null>(null);
  const aiTurnRef = useRef(0);
  const tutorRequestSeqRef = useRef(0);
  const awardedResultRef = useRef<string | null>(null);
  const [reviewRewarded, setReviewRewarded] = useState(false);

  useEffect(() => {
    aiRef.current = new AtariGoAIClient({
      onMetricsUpdate: m => setAiMetrics(m),
    });
    return () => aiRef.current?.terminate();
  }, []);

  useEffect(() => {
    const adapter = new AtariGoV1Adapter();
    tutorAdapterRef.current = adapter;

    return () => {
      adapter.terminate();
    };
  }, []);

  const isVezDaIA =
    state.modo === 'vs-computador' &&
    state.estado === 'a-jogar' &&
    state.jogadorAtual !== humanPlayer;

  useEffect(() => {
    const adapter = tutorAdapterRef.current;
    if (!adapter) return;

    if (state.estado !== 'a-jogar') {
      setTutorLoading(false);
      return;
    }

    if (isVezDaIA) {
      setTutorLoading(false);
      return;
    }

    const requestId = `atari-tutor-${Date.now()}-${++tutorRequestSeqRef.current}`;
    const request: AtariGoTutorRequest = {
      version: '1.0',
      requestId,
      gameId: 'atari-go',
      mode: 'tutor',
      level: difficultyLevel,
      state,
      locale: 'pt-PT',
    };

    let cancelled = false;
    setTutorLoading(true);

    adapter
      .compute(request)
      .then((response) => {
        if (cancelled) return;
        setTutorResponse(response);
        setTutorPosition(tutorTurn);
        setTutorHistory((prev) => [...prev.slice(-11), response]);
      })
      .catch(() => {
        if (cancelled) return;
        setTutorResponse(null);
      })
      .finally(() => {
        if (!cancelled) {
          setTutorLoading(false);
        }
      });

    return () => {
      cancelled = true;
      adapter.cancel();
    };
  }, [
    state,
    isVezDaIA,
    difficultyLevel,
    tutorTurn,
  ]);

  // Efeito para jogada do computador
  useEffect(() => {
    if (
      state.modo === 'vs-computador' &&
      state.jogadorAtual !== humanPlayer &&
      state.estado === 'a-jogar'
    ) {
      let cancelled = false;
      const turn = aiTurnRef.current;
      const isCancelled = () => cancelled || aiTurnRef.current !== turn;
      const client = aiRef.current;
      let finished = false;
      const timeBudgetMs = getDifficultyProfile(difficultyLevel, 'atari-go').timeBudgetMs;
      const maxWaitMs =
        difficultyLevel === 6 ? SERVER_AI_WITH_FALLBACK_TIMEOUT_MS : timeBudgetMs + 250;

      const run = async () => {
        // Qualquer falha do motor (null, timeout, erro, ilegal) recua para a
        // política TS local, identificada como assistida e sem crédito de nível.
        const decision = await decideAiMove({
          client,
          state,
          difficulty: aiDifficulty,
          level: difficultyLevel,
          timeBudgetMs,
          maxWaitMs,
          isCancelled,
        });
        if (isCancelled() || decision === null) return;

        finished = true;
        levelCreditRef.current.record(decision);
        aiMoveHistory.current.push(decision);
        setLastAiMove(decision);
        setState(prev => {
          if (
            prev !== state ||
            prev.modo !== 'vs-computador' ||
            prev.estado !== 'a-jogar' ||
            prev.jogadorAtual === humanPlayer
          ) {
            return prev;
          }
          return colocarPedra(prev, idxToPos(decision.move));
        });
      };

      // Dá tempo ao tabuleiro para mostrar a jogada humana.
      const start = setTimeout(() => { void run(); }, 80);

      return () => {
        cancelled = true;
        clearTimeout(start);
        if (!finished) client?.cancel();
      };
    }
  }, [state, humanPlayer, aiDifficulty, difficultyLevel]);

  // Mostrar anúncio de vencedor quando o jogo termina
  useEffect(() => {
    if (state.estado !== 'a-jogar') {
      setMostrarVencedor(true);
    }
  }, [state.estado]);

  useEffect(() => {
    if (state.estado === 'a-jogar') {
      awardedResultRef.current = null;
      setReviewRewarded(false);
      return;
    }
    if (awardedResultRef.current === state.estado) return;

    const humanWon =
      state.modo === 'vs-computador' &&
      ((state.estado === 'vitoria-jogador1' && humanPlayer === 'jogador1') ||
        (state.estado === 'vitoria-jogador2' && humanPlayer === 'jogador2'));

    // Crédito = menor nível efetivamente enfrentado; TS sem prova (assistido) não credita nível.
    recordGameCompleted(
      'atari-go',
      humanWon,
      state.modo === 'vs-computador' ? levelCreditRef.current.credit() : undefined,
    );
    if (state.modo === 'vs-computador') {
      try {
        sessionStorage.setItem('crjm.atari-go.last-game', JSON.stringify({
          rulesVersion: state.rulesVersion,
          result: state.estado,
          humanPlayer,
          creditedLevel: levelCreditRef.current.credit() ?? null,
          localWorker: atariGoWorkerPath,
          aiMoves: aiMoveHistory.current,
        }));
      } catch {
        // Browsers with session storage disabled can still record learner progress.
      }
    }
    awardedResultRef.current = state.estado;
  }, [humanPlayer, recordGameCompleted, state.estado, state.modo, state.rulesVersion]);

  const handleCellClick = useCallback((pos: Posicao) => {
    if (state.estado !== 'a-jogar') return;
    if (state.modo === 'vs-computador' && state.jogadorAtual !== humanPlayer) return;

    if (isJogadaValida(state, pos)) {
      if (tutorResponse && !tutorResponse.forcedLoss && tutorPosition === tutorTurn &&
          !tutorLoading && state.modo === 'vs-computador') {
        recordAdaptiveDecision('atari-go', {
          successful: tutorResponse.topMoves.some(({ move }) =>
            move.linha === pos.linha && move.coluna === pos.coluna
          ),
          usedHint: thinking.usedHint,
        });
      }
      tutorAdapterRef.current?.cancel();
      setState(prev => colocarPedra(prev, pos));
    }
  }, [state, humanPlayer, tutorResponse, recordAdaptiveDecision, thinking.usedHint, tutorPosition, tutorTurn, tutorLoading]);

  const cancelTurn = useCallback(() => {
    aiTurnRef.current++;
    aiRef.current?.cancel();
    tutorAdapterRef.current?.cancel();
  }, []);

  const changeDifficulty = useCallback((level: ExtendedDifficultyLevel) => {
    if (level === difficultyLevel) return;
    cancelTurn();
    setDifficultyLevel(level);
  }, [cancelTurn, difficultyLevel]);

  const resetAiProgress = useCallback(() => {
    cancelTurn();
    levelCreditRef.current.reset();
    aiMoveHistory.current = [];
    setLastAiMove(null);
  }, [cancelTurn]);

  const novoJogo = useCallback(() => {
    resetAiProgress();
    setState(novoEstado(state.modo));
    setMostrarVencedor(false);
    setTutorResponse(null);
    setTutorLoading(false);
    setTutorHistory([]);
    thinking.reset();
    resetAdaptiveSession('atari-go');
  }, [resetAdaptiveSession, resetAiProgress, state.modo]);

  const trocarModo = useCallback(() => {
    const novoModo: GameMode = state.modo === 'vs-computador' ? 'dois-jogadores' : 'vs-computador';
    resetAiProgress();
    setState(novoEstado(novoModo));
    setMostrarVencedor(false);
    setHumanPlayer('jogador1');
    setTutorResponse(null);
    setTutorLoading(false);
    setTutorHistory([]);
    thinking.reset();
  }, [resetAiProgress, state.modo]);

  const handleChangeHumanPlayer = useCallback((player: Player) => {
    resetAiProgress();
    setHumanPlayer(player);
    setState(novoEstado('vs-computador'));
    setMostrarVencedor(false);
    setTutorResponse(null);
    setTutorLoading(false);
    setTutorHistory([]);
    thinking.reset();
  }, [resetAiProgress]);

  // Verificar se é última jogada
  const isUltimaJogada = (linha: number, coluna: number): boolean => {
    return state.ultimaJogada !== null &&
           state.ultimaJogada.linha === linha &&
           state.ultimaJogada.coluna === coluna;
  };

  // Verificar se é jogada válida
  const isJogadaValidaPos = (linha: number, coluna: number): boolean => {
    return state.jogadasValidas.some(j => j.linha === linha && j.coluna === coluna);
  };

  // Renderizar uma interseção do tabuleiro
  const renderIntersecao = (linha: number, coluna: number) => {
    const row = state.tabuleiro[linha];
    if (row === undefined) throw new TypeError('Atari Go board is missing a row.');
    const celula = row[coluna];
    const ultimaJogada = isUltimaJogada(linha, coluna);
    const jogadaValida = isJogadaValidaPos(linha, coluna);
    const isVezDoHumano = state.modo === 'dois-jogadores' || state.jogadorAtual === humanPlayer;
    const recommended =
      showTutorSolution && tutorResponse?.bestMove?.linha === linha && tutorResponse.bestMove.coluna === coluna;
    const threatened =
      criticalThreat?.counterMove?.linha === linha && criticalThreat.counterMove.coluna === coluna;

    // Calcular posição das linhas do grid
    const isTop = linha === 0;
    const isBottom = linha === TAMANHO_TABULEIRO - 1;
    const isLeft = coluna === 0;
    const isRight = coluna === TAMANHO_TABULEIRO - 1;

    return (
      <button
        key={`${linha}-${coluna}`}
        aria-label={formatMove({ linha, coluna })}
        title={formatMove({ linha, coluna })}
        onClick={() => handleCellClick({ linha, coluna })}
        className={`
          relative w-full aspect-square
          ${jogadaValida && isVezDoHumano && state.estado === 'a-jogar' ? 'cursor-pointer' : 'cursor-default'}
        `}
        disabled={!jogadaValida || state.estado !== 'a-jogar'}
      >
        {/* Linhas do grid */}
        <div className="absolute inset-0 flex items-center justify-center">
          {/* Linha horizontal */}
          <div
            className={`absolute h-[2px] bg-gray-800 top-1/2 -translate-y-1/2
              ${isLeft ? 'left-1/2 right-0' : isRight ? 'left-0 right-1/2' : 'left-0 right-0'}
            `}
          />
          {/* Linha vertical */}
          <div
            className={`absolute w-[2px] bg-gray-800 left-1/2 -translate-x-1/2
              ${isTop ? 'top-1/2 bottom-0' : isBottom ? 'top-0 bottom-1/2' : 'top-0 bottom-0'}
            `}
          />
        </div>

        {/* Pontos de referência (hoshi) */}
        {((linha === 2 || linha === 4 || linha === 6) && (coluna === 2 || coluna === 4 || coluna === 6)) && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 bg-gray-800 rounded-full z-10" />
        )}

        {/* Pedra */}
        {celula !== 'vazia' && (
          <div
            className={`
              absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
              w-[85%] h-[85%] rounded-full z-20
              ${celula === 'preta'
                ? 'bg-gradient-to-br from-gray-700 via-gray-900 to-black shadow-lg'
                : 'bg-gradient-to-br from-white via-gray-100 to-gray-200 shadow-lg border border-gray-300'
              }
              ${ultimaJogada ? 'ring-4 ring-yellow-400 ring-opacity-75' : ''}
            `}
          >
            {/* Brilho da pedra */}
            <div
              className={`absolute top-1 left-1 w-3 h-3 rounded-full
                ${celula === 'preta' ? 'bg-gray-600' : 'bg-white'}
                opacity-60
              `}
            />
            {/* Marcador de última jogada */}
            {ultimaJogada && (
              <div
                className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
                  w-3 h-3 rounded-full
                  ${celula === 'preta' ? 'bg-white' : 'bg-black'}
                `}
              />
            )}
          </div>
        )}

        {/* Indicador de jogada válida */}
        {celula === 'vazia' && jogadaValida && isVezDoHumano && state.estado === 'a-jogar' && (
          <div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
              w-[40%] h-[40%] rounded-full bg-green-400 opacity-40 z-10
              hover:opacity-70 transition-opacity"
          />
        )}

        {celula === 'vazia' && recommended && (
          <div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
              w-[62%] h-[62%] rounded-full border-4 border-amber-400 z-10"
          />
        )}

        {celula === 'vazia' && !recommended && threatened && (
          <div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
              w-[62%] h-[62%] rounded-full border-4 border-rose-400 z-10"
          />
        )}
      </button>
    );
  };

  const criticalThreat = showTutorSolution ? tutorResponse?.criticalThreats?.[0] : undefined;
  const engineText = lastAiMove === null
    ? null
    : lastAiMove.assisted
      ? t('Treino assistido (sem crédito de nível)')
      : lastAiMove.engine === 'server-nn'
        ? (lastAiMove.deviceName ?? lastAiMove.device
          ? msg('Rede neural · {0}', [lastAiMove.deviceName ?? lastAiMove.device ?? ''])
          : t('Rede neural'))
        : lastAiMove.engine === 'ts-fallback'
          ? `${t('TS fallback')} · N${lastAiMove.effectiveLevel}`
          : msg('WASM · N{0}', [lastAiMove.effectiveLevel]);
  const modelNote = lastAiMove?.engine === 'server-nn' && lastAiMove.modelHash
    ? msg('Modelo {0}', [shortModelHash(lastAiMove.modelHash)])
    : null;
  const levelNote = lastAiMove
    ? [
        lastAiMove.effectiveLevel !== difficultyLevel
          ? msg('Nível efetivo N{0} (escolhido N{1})', [lastAiMove.effectiveLevel, difficultyLevel])
          : null,
        modelNote,
      ].filter(Boolean).join(' • ') || null
    : null;
  const { assisted: matchAssisted, minEffectiveLevel } = levelCreditRef.current.snapshot;
  const matchCreditNote = matchAssisted
    ? t('Partida sem crédito de nível por treino assistido.')
    : minEffectiveLevel !== null && minEffectiveLevel < difficultyLevel
      ? msg('Crédito desta partida limitado a N{0}.', [minEffectiveLevel])
      : null;
  const targetLevel = difficultyLevel === 1 ? 2 : difficultyLevel;
  const practice = practicePuzzles.find(puzzle => puzzle.id === transitionPuzzles[targetLevel]);
  const hintEngine = tutorResponse?.hintEngine;
  const hintEngineLabel = hintEngine === undefined ? '' : t(getAtariGoHintEngineLabel(hintEngine));
  const hintEngineNote = hintEngine === undefined
    ? undefined
    : hintEngine.effectiveLevel === hintEngine.requestedLevel
      ? msg('Dica calculada no nível N{0} · {1}', [hintEngine.effectiveLevel, hintEngineLabel])
      : msg('Dica calculada no nível N{0} (o nível jogado é N{1}) · {2}', [
        hintEngine.effectiveLevel, hintEngine.requestedLevel, hintEngineLabel,
      ]);
  const drawNote = state.estado === 'empate' && state.motivoEmpate
    ? t(state.motivoEmpate === 'reserva-esgotada'
      ? 'Empate por convenção do programa: o jogador seguinte já gastou as 40 pedras.'
      : 'Empate por convenção do programa: o jogador seguinte não tem nenhuma jogada legal.')
    : null;
  const postGameTurningPoint = getPostGameTurningPoint(tutorHistory);
  const reviewPattern = selectReviewPattern('atari-go', tutorHistory.at(-1) ?? tutorResponse);
  const difficultyRecommendation = getDifficultyRecommendation('atari-go', adaptiveDifficultyLevel);

  return (
    <GameLayout titulo="Atari Go" regras={REGRAS} onVoltar={onVoltar}>
      <div className="flex flex-col gap-4">
        {/* Info do jogador — em mobile passa para depois do tabuleiro */}
        <div className="order-3 md:order-none">
          <PlayerInfo
            modo={state.modo}
            jogadorAtual={state.jogadorAtual}
            estado={state.estado}
            nomeJogador1="Pretas"
            nomeJogador2="Brancas"
            corJogador1="bg-gray-900"
            corJogador2="bg-gray-100"
            humanPlayer={humanPlayer}
            onChangeHumanPlayer={handleChangeHumanPlayer}
            onNovoJogo={novoJogo}
            onTrocarModo={trocarModo}
          />
        </div>

        <div className="order-4 md:order-none">
          <TrainingPathCard gameId="atari-go" />
        </div>

        {/* Aviso de vitória na primeira captura — faixa compacta acima do tabuleiro */}
        <div className="order-1 md:order-none border-2 rounded-xl p-2 md:p-3 text-center [border-color:var(--perigo)] [background:color-mix(in_srgb,var(--perigo)_10%,var(--painel))]">
          <p className="font-semibold text-sm [color:var(--tinta)]">{t("⚔️ OBJETIVO: A primeira captura VENCE o jogo!")}</p>
        </div>

        {/* Configuração da IA — em mobile passa para depois do tabuleiro */}
        {state.modo === 'vs-computador' && (
          <div className="order-5 md:order-none space-y-2">
            <DifficultySelector
              level={difficultyLevel}
              maxLevel={6}
              onChange={changeDifficulty}
              disabled={aiMetrics.isThinking}
              recommendation={difficultyRecommendation}
              canAcceptRecommendation={state.estado !== 'a-jogar'}
              onAcceptRecommendation={(level) => {
                changeDifficulty(level);
                acceptDifficultyRecommendation('atari-go');
              }}
            />
            {practice && (
              <a className="block text-sm underline [color:var(--tinta)]" href={`?exercicio=${practice.id}#/puzzles`} target="_blank" rel="noopener noreferrer">
                {msg('Preparar o N{0} · {1}', [targetLevel, t(practice.title)])}
              </a>
            )}
            <div className="rounded-xl border p-2 text-center text-xs [border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta-suave)]">
                {t(aiMetrics.isThinking ? 'IA a pensar…' : 'IA pronta')}
                {engineText && <>{t(' • ')}{engineText}</>}
                {t(' • ')}
                {t(aiMetrics.lastTimeMs.toFixed(0))}{t("ms")}
                {levelNote && <p className="mt-1">{levelNote}</p>}
                {matchCreditNote && <p className="mt-1 font-medium">{matchCreditNote}</p>}
            </div>
          </div>
        )}

        {/* Tabuleiro */}
        <div className="game-container order-2 md:order-none">
          <div className="aspect-square max-w-md mx-auto">
            <div
              className="relative w-full h-full bg-amber-200 p-4 rounded-xl shadow-inner"
              style={{
                backgroundImage: 'linear-gradient(135deg, #f5d89a 0%, #e8c76b 100%)',
              }}
            >
              <div aria-hidden="true" className="absolute grid grid-cols-9 inset-x-4 bottom-0 text-center text-xs text-stone-700">
                {[...BOARD_COLUMNS].map(letter => <span key={letter}>{letter}</span>)}
              </div>
              <div aria-hidden="true" className="absolute grid grid-rows-9 items-center inset-y-4 left-1 text-xs text-stone-700">
                {Array.from({ length: TAMANHO_TABULEIRO }, (_, i) => <span key={i}>{TAMANHO_TABULEIRO - i}</span>)}
              </div>
              <div className="grid grid-cols-9 gap-0 h-full w-full">
                {t(Array.from({ length: TAMANHO_TABULEIRO }, (_, linha) =>
                  Array.from({ length: TAMANHO_TABULEIRO }, (_, coluna) =>
                    renderIntersecao(linha, coluna)
                  )
                ))}
              </div>
            </div>
          </div>

          {/* Legenda e estatísticas */}
          <div className="mt-4 flex flex-col items-center gap-2 text-sm [color:var(--tinta-suave-no-papel)]">
            <div className="flex justify-center gap-6">
              <div className="flex items-center gap-2">
                <div className="w-5 h-5 rounded-full bg-gradient-to-br from-gray-700 to-black border border-gray-600"></div>
                <span>{t("Pretas (J1)")}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-5 h-5 rounded-full bg-gradient-to-br from-white to-gray-200 border border-gray-300"></div>
                <span>{t("Brancas (J2)")}</span>
              </div>
            </div>
            <div className="flex justify-center gap-4 text-xs">
              <span>{t("Capturadas pelas Pretas: ")}{t(state.pedrasCapturadas.brancas)}</span>
              <span>{t("Capturadas pelas Brancas: ")}{t(state.pedrasCapturadas.pretas)}</span>
            </div>
          </div>

          {/* Dica de jogada */}
          <div className="mt-2 text-center text-sm [color:var(--tinta-suave-no-papel)]">
            {state.estado === 'a-jogar' && (
              isVezDaIA ? (
                <span className="flex items-center justify-center gap-2 font-medium [color:var(--tinta-no-papel)]">
                  <span className="inline-block w-4 h-4 border-2 [border-color:var(--tinta-suave-no-papel)] [border-top-color:transparent] rounded-full animate-spin"></span>{t("IA a pensar…")}</span>
              ) : (
                <>
                  {t(state.jogadorAtual === 'jogador1'
                    ? 'Pretas: clica numa interseção para colocar uma pedra'
                    : 'Brancas: clica numa interseção para colocar uma pedra')}
                  {t(' ')}{t("• Jogadas disponíveis: ")}{t(state.jogadasValidas.length)}
                </>
              )
            )}
            {drawNote && !mostrarVencedor && (
              <p className="mt-2 font-medium [color:var(--tinta-no-papel)]">{drawNote}</p>
            )}
          </div>
        </div>

        {state.estado === 'a-jogar' && !isVezDaIA && (
          <div className="order-6 md:order-none space-y-3">
            <ThinkingTutor
              gameId="atari-go"
              tutor={thinking}
              solutionReady={showTutorSolution}
              solutionPrompt={showTutorSolution && tutorResponse?.forcedLoss
                ? 'Observa os grupos que podem ser capturados no próximo turno.'
                : showTutorSolution && tutorResponse?.bestMoveWinsImmediately
                  ? 'Observa o exemplo e identifica o grupo que será capturado.'
                  : undefined}
            >
              {showTutorSolution && <>
                <TutorContextBar items={buildTutorContextItems(tutorResponse)} />
                {!tutorResponse?.forcedLoss && (
                  <HintLegend showThreat={Boolean(criticalThreat?.counterMove)} showAlternative />
                )}
                <TutorHintCard
                  insight={
                    tutorResponse?.explainText ||
                    'Mantém a leitura local de liberdades antes de atacar.'
                  }
                  suggestedAction={getSuggestedAction(tutorResponse, hintLevel)}
                  hintLevel={hintLevel}
                  isLoading={tutorLoading}
                  engineNote={hintEngineNote}
                  engineLevel={hintEngine?.effectiveLevel}
                />

                {!tutorResponse?.forcedLoss && (
                  <TopMovesRail moves={tutorResponse?.topMoves ?? []} isLoading={tutorLoading} />
                )}

                {criticalThreat && (
                  <section
                    className={`rounded-xl border px-4 py-3 text-sm ${getThreatClasses(criticalThreat.severity)}`}
                  >
                    <p className="font-semibold">{t("Ameaça crítica: ")}{t(criticalThreat.title)}</p>
                    <p className="mt-1">{t(criticalThreat.description)}</p>
                    {criticalThreat.counterMove && (
                      <p className="mt-1 font-medium">{t("Resposta mínima: ")}{t(formatMove(criticalThreat.counterMove))}
                      </p>
                    )}
                  </section>
                )}
              </>}
            </ThinkingTutor>
          </div>
        )}

        {state.estado !== 'a-jogar' && postGameTurningPoint && (
          <section className="order-7 md:order-none rounded-xl border px-4 py-3 text-sm [border-color:color-mix(in_srgb,var(--sucesso)_45%,var(--linha))] [background:color-mix(in_srgb,var(--sucesso)_10%,var(--painel))] [color:var(--tinta)]">
            <p className="font-semibold">{t("Turning point pós-jogo")}</p>
            <p className="mt-1 [color:var(--tinta-suave)]">{t(postGameTurningPoint.explanation)}</p>
            <p className="mt-2 rounded-lg px-3 py-2 font-medium [background:color-mix(in_srgb,var(--sucesso)_18%,var(--painel))]">{t("Cartão descoberto: ")}{t(reviewPattern.title)} — {t(reviewPattern.description)}
            </p>
            <p className="mt-1 font-medium">{t("Jogada recomendada: ")}{t(formatMove(postGameTurningPoint.bestMove ?? postGameTurningPoint.playedMove))}
            </p>
            <button
              type="button"
              disabled={reviewRewarded}
              onClick={() => {
                if (reviewRewarded) return;
                recordReviewCompleted('atari-go');
                recordPatternProgress({
                  gameId: 'atari-go', patternId: reviewPattern.id, evidence: 'seen', contextId: `review-${Date.now()}`,
                });
                setReviewRewarded(true);
              }}
              className="mt-3 rounded-lg px-3 py-2 text-sm font-semibold text-white transition-[filter,opacity] [background:var(--sucesso)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t(reviewRewarded ? 'Revisão registada' : 'Marcar revisão concluída (+10 XP)')}
            </button>
          </section>
        )}
      </div>

      {/* Anúncio de vencedor */}
      {mostrarVencedor && (
        <WinnerAnnouncement
          estado={state.estado}
          modo={state.modo}
          nomeJogador1="Pretas"
          nomeJogador2="Brancas"
          humanoEhJogador1={humanPlayer === 'jogador1'}
          detalhe={drawNote ?? undefined}
          onFechar={() => setMostrarVencedor(false)}
          onNovoJogo={novoJogo}
        />
      )}
    </GameLayout>
  );
}
