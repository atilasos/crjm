import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core';
import { getDifficultyProfile } from '../../ai-core/difficulty';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import type { DominorioState, Posicao, Domino } from './types';
import { criarEstadoInicial, atualizarPreview, colocarDomino, getDominoPreview, jogadaComputador } from './logic';
import type { GameMode, Player } from '../../types';
import { DominorioAIClient, DominorioV1Adapter, mapLevelToLegacyDifficulty, type AIMetrics, INITIAL_METRICS } from './ai';
import { withTimeout } from '../../utils/withTimeout';
import { TutorPanel } from '../../components/game/TutorPanel';
import { useGameOutcome, useTutorSession } from '../../components/game/useGameSession';
import { AiThinking, GameShell, useGameReset } from '../../components/game/GameShell';
import { buildQuickReviewItems, type TutorHintLevel } from './ai/pedagogy-mvp';

const REGRAS = [
  'Tabuleiro 8×8.',
  'O Jogador Vertical coloca dominós VERTICAIS (2 casas).',
  'O Jogador Horizontal coloca dominós HORIZONTAIS (2 casas).',
  'Começa o Vertical.',
  'Cada dominó ocupa duas casas livres adjacentes.',
  'Ganha quem colocar a ÚLTIMA peça.',
  'Se não tiveres jogadas no teu turno, PERDES.',
];

const formatMove = ({ pos1, pos2 }: Domino) => `(${pos1.linha + 1},${pos1.coluna + 1})-(${pos2.linha + 1},${pos2.coluna + 1})`;
const samePos = (a: Posicao, b: Posicao) => a.linha === b.linha && a.coluna === b.coluna;
const sameMove = (a: Domino | null, b: Domino | null) =>
  !!a && !!b && ((samePos(a.pos1, b.pos1) && samePos(a.pos2, b.pos2)) || (samePos(a.pos1, b.pos2) && samePos(a.pos2, b.pos1)));
const isPartOfDomino = (move: Domino | null | undefined, linha: number, coluna: number) =>
  !!move && (samePos(move.pos1, { linha, coluna }) || samePos(move.pos2, { linha, coluna }));

function getSuggestedAction(response: AIResponseV1<Domino, DominorioState> | null, hintLevel: TutorHintLevel): string {
  if (!response?.bestMove) return 'Mantém duas zonas abertas para não ficares sem resposta.';
  if (hintLevel === 'H1') return 'Escolhe a opção que te deixe mais respostas simples no próximo turno.';
  if (hintLevel === 'H2') {
    return response.criticalThreats?.[0]
      ? 'Resolve primeiro a ameaça crítica e só depois volta a abrir espaço.'
      : 'Começa pela opção que te deixa pelo menos duas respostas no próximo turno.';
  }
  return 'Se estiveres perdido, compara primeiro a opção #1 com o número de respostas que te deixa no turno seguinte.';
}

export function DominorioGame({ onVoltar }: { onVoltar: () => void }) {
  const { t } = useTranslation();
  const { acceptDifficultyRecommendation, getDifficultyRecommendation, recordAdaptiveDecision } = useGamification();
  const [state, setState] = useState<DominorioState>(() => criarEstadoInicial('vs-computador'));
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [difficultyLevel, setDifficultyLevel] = useState<DifficultyLevel>(3);
  const difficulty = mapLevelToLegacyDifficulty(difficultyLevel);
  const [aiMetrics, setAiMetrics] = useState<AIMetrics>(INITIAL_METRICS);
  const [aiReady, setAiReady] = useState(false);
  const hintLevel = 'H3' as const;

  const aiClientRef = useRef<DominorioAIClient | null>(null);
  const tutorAdapterRef = useRef<DominorioV1Adapter | null>(null);
  const tutorRequestSeqRef = useRef(0);
  const previousMoveCountRef = useRef(0);
  const lastSuggestedMoveRef = useRef<Domino | null>(null);
  // Jogadas seguidas do humano que não seguiram a sugestão do tutor.
  const struggleStreakRef = useRef(0);
  const { showWinner, setShowWinner, reviewRewarded, setReviewRewarded } = useGameOutcome({ gameId: 'dominorio', state, humanPlayer, level: difficultyLevel });

  useEffect(() => {
    const client = aiClientRef.current = new DominorioAIClient({ onMetricsUpdate: setAiMetrics, onReady: () => setAiReady(true) });
    const adapter = tutorAdapterRef.current = new DominorioV1Adapter();
    return () => { client.terminate(); adapter.terminate(); };
  }, []);

  const isVezDaIA = state.modo === 'vs-computador' && state.estado === 'a-jogar' && state.jogadorAtual !== humanPlayer;
  const tutor = useTutorSession({
    gameId: 'dominorio', state, humanPlayer, level: difficultyLevel,
    // Fora da vez do humano, a última resposta fica para a revisão final.
    enabled: state.estado === 'a-jogar' && !isVezDaIA,
    compute: () => tutorAdapterRef.current?.compute({
      version: '1.0', requestId: `dom-tutor-${Date.now()}-${++tutorRequestSeqRef.current}`, gameId: 'dominorio', mode: 'tutor', level: difficultyLevel, state, locale: 'pt-PT',
    }) ?? null,
    cancel: () => tutorAdapterRef.current?.cancel(),
    historySize: 12,
    onResponse: (response) => { lastSuggestedMoveRef.current = response.bestMove; },
  });
  const tutorResponse = tutor.response;
  const criticalThreat = tutor.criticalThreat;

  useEffect(() => {
    const count = state.dominosColocados.length;
    const lastMove = state.dominosColocados[count - 1];
    if (count > previousMoveCountRef.current && lastMove?.orientacao === (humanPlayer === 'jogador1' ? 'vertical' : 'horizontal')) {
      struggleStreakRef.current = sameMove(lastSuggestedMoveRef.current, lastMove) ? 0 : struggleStreakRef.current + 1;
    }
    previousMoveCountRef.current = count;
  }, [state.dominosColocados, humanPlayer]);

  // Jogada do computador (worker de IA, com orçamento de tempo).
  useEffect(() => {
    const client = aiClientRef.current;
    if (!isVezDaIA || !client) return;
    let cancelled = false;
    let finished = false;
    const timeBudgetMs = getDifficultyProfile(difficultyLevel).timeBudgetMs;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      try {
        const move = await withTimeout(client.getBestMove(state, difficulty, { timeBudgetMs }), timeBudgetMs + 250, () => client.cancel());
        if (cancelled) return;
        finished = true;
        setState(prev => move ? colocarDomino(prev, move) : jogadaComputador(prev));
      } catch (e) {
        if (e instanceof Error && e.message === 'cancelled') return;
        console.error('[DominorioGame] AI error:', e);
        if (cancelled) return;
        finished = true;
        setState(prev => jogadaComputador(prev));
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); if (!finished) client.cancel(); };
  }, [state.jogadorAtual, state.modo, state.estado, humanPlayer, difficulty, state]);

  const podeJogar = state.estado === 'a-jogar' && !(state.modo === 'vs-computador' && state.jogadorAtual !== humanPlayer);
  const handleMouseEnter = (pos: Posicao) => { if (podeJogar) setState(prev => atualizarPreview(prev, pos)); };
  const handleMouseLeave = useCallback(() => setState(prev => ({ ...prev, dominoPreview: null })), []);
  const handleCellClick = (pos: Posicao) => {
    const preview = podeJogar ? getDominoPreview(state, pos) : null;
    if (!preview) return;
    if (tutor.current && state.modo === 'vs-computador') {
      const successful = tutor.current.topMoves.some(({ move }) => sameMove(move, preview));
      recordAdaptiveDecision('dominorio', { successful, usedHint: tutor.thinking.usedHint, repeatedError: !successful && struggleStreakRef.current > 0 });
    }
    setState(prev => colocarDomino(prev, preview));
  };
  const { novoJogo, trocarModo, changeHumanPlayer } = useGameReset({
    gameId: 'dominorio', modo: state.modo, setHumanPlayer,
    restart: (modo: GameMode) => {
      aiClientRef.current?.cancel();
      tutorAdapterRef.current?.cancel();
      setState(criarEstadoInicial(modo));
      setShowWinner(false);
      setAiMetrics(INITIAL_METRICS);
      tutor.reset();
      previousMoveCountRef.current = 0;
      lastSuggestedMoveRef.current = null;
      struggleStreakRef.current = 0;
    },
  });

  const getCelulaClasses = (linha: number, coluna: number): string => {
    const celula = state.tabuleiro[linha]?.[coluna] ?? 'vazia';
    const fundo = celula === 'ocupada-vertical' ? 'bg-pink-500' : celula !== 'vazia' ? 'bg-cyan-500'
      : !isPartOfDomino(state.dominoPreview, linha, coluna) ? 'bg-gray-100 hover:bg-gray-200 cursor-pointer'
      : state.jogadorAtual === 'jogador1' ? 'bg-pink-400 ring-2 ring-pink-300' : 'bg-cyan-400 ring-2 ring-cyan-300';
    const ring = tutor.showSolution && isPartOfDomino(tutorResponse?.bestMove, linha, coluna) ? ' ring-4 ring-amber-400 ring-offset-2 ring-offset-white '
      : isPartOfDomino(criticalThreat?.counterMove, linha, coluna) ? ' ring-4 ring-rose-400 ring-offset-2 ring-offset-white ' : '';
    return `aspect-square rounded-md flex items-center justify-center transition-all duration-150 ${fundo}${ring}`;
  };

  return (
    <GameShell gameId="dominorio" titulo="Dominório" regras={REGRAS} onVoltar={onVoltar} state={state} names={['Vertical', 'Horizontal']} humanPlayer={humanPlayer}
      showWinner={showWinner} onCloseWinner={() => setShowWinner(false)} onNovoJogo={novoJogo}
      review={{
        description: 'Revê até 2 momentos e tenta repetir a melhor alternativa.', items: buildQuickReviewItems(tutor.history),
        pattern: selectReviewPattern('dominorio', tutor.history.at(-1) ?? tutorResponse), rewarded: reviewRewarded, onRewarded: () => setReviewRewarded(true),
      }}>
      {/* Em mobile o tabuleiro vem primeiro (order-*); em lg mantém-se a ordem original */}
      <div className="order-2 lg:order-1">
        <PlayerInfo modo={state.modo} jogadorAtual={state.jogadorAtual} estado={state.estado} nomeJogador1="Vertical" nomeJogador2="Horizontal" corJogador1="bg-pink-500" corJogador2="bg-cyan-500"
          humanPlayer={humanPlayer} onChangeHumanPlayer={changeHumanPlayer} onNovoJogo={novoJogo} onTrocarModo={trocarModo}
          difficulty={difficultyLevel} onChangeDifficulty={setDifficultyLevel} difficultyRecommendation={getDifficultyRecommendation('dominorio', difficultyLevel)}
          canAcceptDifficultyRecommendation={state.estado !== 'a-jogar'} onAcceptDifficultyRecommendation={(level) => { setDifficultyLevel(level); acceptDifficultyRecommendation('dominorio'); }}
          aiMetrics={aiMetrics} aiReady={aiReady} />
      </div>
      <div className="order-3 lg:order-2"><TrainingPathCard gameId="dominorio" /></div>
      <div className="game-container order-1 lg:order-3">
        <div className="aspect-square max-w-md mx-auto">
          <div className="grid grid-cols-8 gap-1 h-full bg-emerald-800 p-2 rounded-xl" onMouseLeave={handleMouseLeave}>
            {state.tabuleiro.map((linha, l) => linha.map((celula, c) => (
              <button key={`${l}-${c}`} onClick={() => handleCellClick({ linha: l, coluna: c })} onMouseEnter={() => handleMouseEnter({ linha: l, coluna: c })} className={getCelulaClasses(l, c)}>
                {celula !== 'vazia' && <div className="w-2 h-2 rounded-full bg-white/50"></div>}
              </button>
            )))}
          </div>
        </div>
        <div className="mt-4 flex justify-center gap-6 text-sm [color:var(--tinta-suave-no-papel)]">
          <div className="flex items-center gap-2"><div className="w-4 h-8 bg-pink-500 rounded"></div><span>{t("Vertical (J1)")}</span></div>
          <div className="flex items-center gap-2"><div className="w-8 h-4 bg-cyan-500 rounded"></div><span>{t("Horizontal (J2)")}</span></div>
        </div>
        <div className="mt-2 text-center text-sm [color:var(--tinta-suave-no-papel)]">
          {state.estado === 'a-jogar' && (isVezDaIA ? <AiThinking color="var(--jogo-dominorio)" spinner="var(--jogo-dominorio)" /> : <>
            {t(state.jogadorAtual === 'jogador1' ? 'Clica para colocar um dominó VERTICAL' : 'Clica para colocar um dominó HORIZONTAL')}{t(' ')}{t("• Jogadas disponíveis: ")}{state.jogadasValidas.length}
          </>)}
        </div>
      </div>
      {state.estado === 'a-jogar' && !isVezDaIA && (
        <div className="space-y-3 order-4">
          <TutorPanel game="dominorio" tutor={tutor} response={tutorResponse} loading={tutor.loading} insight="Mantém a posição equilibrada e evita reduzir demasiado as opções."
            suggestedAction={getSuggestedAction(tutorResponse, hintLevel)} hintLevel={hintLevel} formatMove={formatMove} railLayout="labelled" />
        </div>
      )}
    </GameShell>
  );
}
