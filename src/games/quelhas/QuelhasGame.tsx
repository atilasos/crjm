import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useCallback, useRef } from 'react';
import { clampDifficultyLevel, getDifficultyProfile, type ExtendedDifficultyLevel } from '../../ai-core/difficulty';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import { EvalChart } from '../../components/EvalChart';
import { normalizeEngineScore } from '../../ai-core/eval-trace';
import type { QuelhasState, Posicao, Celula } from './types';
import {
  criarEstadoInicial, colocarSegmento, atualizarPreview, getCelulasSegmento, isPosicaoInicioValida,
  criarSegmentoEntrePosicoes, getOrientacaoJogador, trocarOrientacoes, recusarTroca, decidirTrocaComputador,
} from './logic';
import type { GameMode, Player } from '../../types';
import {
  QuelhasAIClient, QUELHAS_SERVER_AI_WITH_FALLBACK_TIMEOUT_MS, QuelhasV1Adapter, mapLevelToQuelhasDifficulty, buildQuickReviewItems, INITIAL_METRICS, type AIMetrics,
} from './ai';
import { TutorPanel } from '../../components/game/TutorPanel';
import { useGameOutcome, useTutorSession } from '../../components/game/useGameSession';
import { AiThinking, GameShell, useGameReset } from '../../components/game/GameShell';
import { searchBestMove } from './ai/engine';
import { withTimeout } from '../../utils/withTimeout';

type Segmento = QuelhasState['jogadasValidas'][number];

const emergencyMove = (state: QuelhasState) =>
  searchBestMove(state.tabuleiro, getOrientacaoJogador(state, state.jogadorAtual), { timeBudgetMs: 40, maxDepth: 2, topN: 0, scoreDelta: 0 }).bestMove;
const jogarOuEmergencia = (prev: QuelhasState, move?: Segmento | null) => {
  const mv = move ?? emergencyMove(prev);
  return mv ? colocarSegmento(prev, mv) : prev;
};

const REGRAS = [
  'Tabuleiro 10×10.',
  'O Jogador Vertical coloca segmentos VERTICAIS (mínimo 2 casas).',
  'O Jogador Horizontal coloca segmentos HORIZONTAIS (mínimo 2 casas).',
  'Começa o jogador com orientação Vertical.',
  'Clica na casa inicial e depois na casa final para colocar um segmento.',
  'Os segmentos ocupam casas livres consecutivas.',
  'Regra de troca: Após a 1.ª jogada, o jogador Horizontal pode trocar de papel.',
  'ATENÇÃO: Este jogo é MISÈRE - perde quem fizer a última jogada!',
  'Se não tiveres jogadas no teu turno, GANHAS (o adversário foi o último a jogar).',
];

const formatSegmento = (s: Segmento) => `L${s.inicio.linha + 1} C${s.inicio.coluna + 1}, ${s.orientacao}, ${s.comprimento} casas`;
const formatRailMove = (m: Segmento) => `L${m.inicio.linha + 1} C${m.inicio.coluna + 1} • ${m.orientacao} • ${m.comprimento}`;
const cobre = (s: Segmento | null | undefined, linha: number, coluna: number) => !!s && getCelulasSegmento(s).some(c => c.linha === linha && c.coluna === coluna);
const ENGINE_LABELS: Record<string, string> = { 'server-nn': 'Rede neural · GPU', 'exact-endgame': 'Final resolvido', 'rust-wasm': 'N5 local (WASM)' };

export function QuelhasGame({ onVoltar }: { onVoltar: () => void }) {
  const { t, msg } = useTranslation();
  const { acceptDifficultyRecommendation, getDifficultyRecommendation, recordAdaptiveDecision } = useGamification();
  const [state, setState] = useState<QuelhasState>(() => criarEstadoInicial('vs-computador'));
  const [posicaoInicial, setPosicaoInicial] = useState<Posicao | null>(null);
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [difficultyLevel, setDifficultyLevel] = useState<ExtendedDifficultyLevel>(3);
  // O contrato clássico (presets, tutor V1) trabalha em 1..5; o nível 6 usa o caminho servidor.
  const difficulty = mapLevelToQuelhasDifficulty(clampDifficultyLevel(difficultyLevel));
  const [aiMetrics, setAiMetrics] = useState<AIMetrics>(INITIAL_METRICS);
  // F4: uma amostra de avaliação por «vez» da IA (perspetiva do humano)
  const [evalTrace, setEvalTrace] = useState<number[]>([]);
  const wasThinkingRef = useRef(false);
  const [aiReady, setAiReady] = useState(false);
  const hintLevel = 'H3' as const;
  const aiClientRef = useRef<QuelhasAIClient | null>(null);
  const tutorAdapterRef = useRef<QuelhasV1Adapter | null>(null);
  const { showWinner, setShowWinner, reviewRewarded, setReviewRewarded } = useGameOutcome({ gameId: 'quelhas', state, humanPlayer, level: difficultyLevel });

  useEffect(() => {
    const client = aiClientRef.current = new QuelhasAIClient({
      onMetricsUpdate: (m) => {
        if (wasThinkingRef.current && !m.isThinking && typeof m.lastScore === 'number') setEvalTrace(prev => [...prev, normalizeEngineScore(m.lastScore)]);
        wasThinkingRef.current = m.isThinking;
        setAiMetrics(m);
      },
      onReady: () => setAiReady(true),
    });
    // O tutor tem o seu próprio worker: uma pesquisa cancelada não fica à frente do adversário.
    const tutor = tutorAdapterRef.current = new QuelhasV1Adapter();
    return () => { tutorAdapterRef.current = null; tutor.terminate(); client.terminate(); };
  }, []);

  const isVezDoHumano = state.modo === 'dois-jogadores' || state.jogadorAtual === humanPlayer;

  // A IA decide sobre a troca quando controla o Horizontal.
  useEffect(() => {
    if (state.modo !== 'vs-computador' || !state.trocaDisponivel || state.estado !== 'a-jogar' || state.jogadorAtual === humanPlayer
      || getOrientacaoJogador(state, state.jogadorAtual) !== 'horizontal') return;
    const timer = setTimeout(() => setState(prev => decidirTrocaComputador(state) ? trocarOrientacoes(prev) : recusarTroca(prev)), 1000);
    return () => clearTimeout(timer);
  }, [state.trocaDisponivel, state.modo, state.estado, state.jogadorAtual, state, humanPlayer]);

  // Jogada do computador (depois de resolvida a troca).
  useEffect(() => {
    const client = aiClientRef.current;
    if (state.modo !== 'vs-computador' || state.estado !== 'a-jogar' || state.trocaDisponivel || state.jogadorAtual === humanPlayer || !client) return;
    let cancelled = false;
    let finished = false;
    const timeBudgetMs = getDifficultyProfile(difficultyLevel, 'quelhas').timeBudgetMs;
    const maxWaitMs = difficultyLevel === 6 ? QUELHAS_SERVER_AI_WITH_FALLBACK_TIMEOUT_MS : timeBudgetMs + 250;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      try {
        const bestMove = await withTimeout(
          difficultyLevel === 6 ? client.getBestMoveN6(state, { timeBudgetMs }) : client.getBestMove(state, difficulty, { timeBudgetMs }),
          maxWaitMs, () => client.cancel());
        if (cancelled) return;
        finished = true;
        setState(prev => jogarOuEmergencia(prev, bestMove));
      } catch (e) {
        if (e instanceof Error && e.message === 'cancelled') return;
        console.error('[QuelhasGame] AI error:', e);
        if (cancelled) return;
        finished = true;
        setState(prev => jogarOuEmergencia(prev));
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); if (!finished) client.cancel(); };
  }, [state.jogadorAtual, state.modo, state.estado, state.trocaDisponivel, humanPlayer, difficulty, difficultyLevel, state]);

  const tutor = useTutorSession({
    gameId: 'quelhas', state, humanPlayer, level: difficultyLevel,
    enabled: state.modo === 'vs-computador' && state.estado === 'a-jogar' && !state.trocaDisponivel && isVezDoHumano,
    compute: () => tutorAdapterRef.current?.compute({
      version: '1.0', requestId: `quelhas-tutor-${Date.now()}`, gameId: 'quelhas', mode: 'tutor', level: clampDifficultyLevel(difficultyLevel), state, locale: 'pt-PT',
    }) ?? null,
    cancel: () => tutorAdapterRef.current?.cancel(),
  });
  const tutorResponse = tutor.response;
  const criticalThreat = tutor.criticalThreat;

  useEffect(() => { setPosicaoInicial(null); }, [state.jogadorAtual]);

  const podeJogar = state.estado === 'a-jogar' && isVezDoHumano && !state.trocaDisponivel;
  const handleCellClick = (pos: Posicao, celula: Celula) => {
    if (!podeJogar || celula === 'ocupada') return;
    const segmento = posicaoInicial && criarSegmentoEntrePosicoes(state, posicaoInicial, pos);
    if (!segmento) {
      // Primeiro clique, ou segmento inválido: esta casa passa a ser o novo início (se possível).
      setPosicaoInicial(isPosicaoInicioValida(state, pos) ? pos : null);
      return;
    }
    if (tutor.current && state.modo === 'vs-computador') {
      recordAdaptiveDecision('quelhas', {
        successful: tutor.current.topMoves.some(({ move }) => formatSegmento(move) === formatSegmento(segmento)),
        usedHint: tutor.thinking.usedHint,
      });
    }
    setState(prev => colocarSegmento(prev, segmento));
    setPosicaoInicial(null);
  };
  const handleMouseEnter = (pos: Posicao, celula: Celula) => {
    if (podeJogar && celula !== 'ocupada' && posicaoInicial) setState(prev => atualizarPreview(prev, criarSegmentoEntrePosicoes(state, posicaoInicial, pos)));
  };
  const handleMouseLeave = useCallback(() => {
    if (podeJogar && state.segmentoPreview) setState(prev => ({ ...prev, segmentoPreview: null }));
  }, [podeJogar, state.segmentoPreview]);

  const { novoJogo, trocarModo, changeHumanPlayer } = useGameReset({
    gameId: 'quelhas', modo: state.modo, setHumanPlayer, resetHumanOnModeSwitch: false,
    restart: (modo: GameMode) => {
      aiClientRef.current?.cancel();
      setState(criarEstadoInicial(modo));
      setShowWinner(false);
      setPosicaoInicial(null);
      setAiMetrics(INITIAL_METRICS);
      setEvalTrace([]);
      tutor.reset();
    },
  });

  const orientacaoAtual = getOrientacaoJogador(state, state.jogadorAtual);
  const vertical = orientacaoAtual === 'vertical';
  const getCelulaClasses = (linha: number, coluna: number, celula: Celula): string => {
    const fundo = celula === 'ocupada' ? 'bg-indigo-600'
      : posicaoInicial?.linha === linha && posicaoInicial.coluna === coluna
        ? (vertical ? 'bg-pink-500 ring-2 ring-pink-300 cursor-pointer scale-110' : 'bg-cyan-500 ring-2 ring-cyan-300 cursor-pointer scale-110')
      : cobre(state.segmentoPreview, linha, coluna) ? (vertical ? 'bg-pink-400 ring-2 ring-pink-300 cursor-pointer' : 'bg-cyan-400 ring-2 ring-cyan-300 cursor-pointer')
      : 'bg-gray-200 hover:bg-gray-300 cursor-pointer';
    const ring = tutor.showSolution && cobre(tutorResponse?.bestMove, linha, coluna) ? ' ring-4 ring-amber-400 ring-offset-1 ring-offset-white '
      : cobre(criticalThreat?.counterMove, linha, coluna) ? ' ring-4 ring-rose-400 ring-offset-1 ring-offset-white ' : '';
    return `aspect-square rounded-sm flex items-center justify-center transition-all duration-150 text-xs font-bold ${fundo}${ring}`;
  };

  const mostrarUiTroca = state.trocaDisponivel && state.estado === 'a-jogar' && orientacaoAtual === 'horizontal' && isVezDoHumano;
  const getNomeJogador = (jogador: Player) => getOrientacaoJogador(state, jogador) === 'vertical' ? 'Vertical' : 'Horizontal';
  const cor = (o: string) => o === 'vertical' ? 'bg-pink-500' : 'bg-cyan-500';
  const segmentoLabel = t(vertical ? 'VERTICAL' : 'HORIZONTAL');

  return (
    <GameShell gameId="quelhas" titulo="Quelhas" regras={REGRAS} onVoltar={onVoltar} state={state} names={[getNomeJogador('jogador1'), getNomeJogador('jogador2')]} humanPlayer={humanPlayer}
      showWinner={showWinner} onCloseWinner={() => setShowWinner(false)} onNovoJogo={novoJogo}
      review={{
        description: 'Revê até 2 momentos e tenta repetir a alternativa mais segura.', items: buildQuickReviewItems(tutor.history),
        pattern: selectReviewPattern('quelhas', tutor.history.at(-1) ?? tutorResponse), rewarded: reviewRewarded, onRewarded: () => setReviewRewarded(true),
      }}>
      {/* Info do jogador — em mobile passa para depois do tabuleiro */}
      <div className="order-4 lg:order-none">
        <PlayerInfo modo={state.modo} jogadorAtual={state.jogadorAtual} estado={state.estado} nomeJogador1={getNomeJogador('jogador1')} nomeJogador2={getNomeJogador('jogador2')}
          corJogador1={cor(state.orientacaoJogador1)} corJogador2={cor(state.orientacaoJogador2)}
          humanPlayer={humanPlayer} onChangeHumanPlayer={changeHumanPlayer} onNovoJogo={novoJogo} onTrocarModo={trocarModo}
          difficulty={difficultyLevel} onChangeDifficulty={setDifficultyLevel} maxDifficultyLevel={6}
          difficultyRecommendation={getDifficultyRecommendation('quelhas', clampDifficultyLevel(difficultyLevel))}
          canAcceptDifficultyRecommendation={state.estado !== 'a-jogar'} onAcceptDifficultyRecommendation={(level) => { setDifficultyLevel(level); acceptDifficultyRecommendation('quelhas'); }}
          aiMetrics={aiMetrics} aiReady={aiReady} />
        {state.modo === 'vs-computador' && difficultyLevel === 6 && (
          <div className="mt-2 rounded-xl border p-2 text-center text-xs [border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta-suave)]">
            {t(aiMetrics.isThinking ? 'IA a pensar…' : 'IA pronta')}{t(' • ')}{t(ENGINE_LABELS[aiMetrics.lastEngine ?? ''] ?? 'N5 local')}
          </div>
        )}
        {state.modo === 'vs-computador' && state.estado !== 'a-jogar' && (
          <EvalChart values={evalTrace} humanWon={state.estado === (humanPlayer === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2')} />
        )}
      </div>
      <div className="order-5 lg:order-none"><TrainingPathCard gameId="quelhas" /></div>
      {mostrarUiTroca && (
        <div className="order-3 lg:order-none rounded-xl border-2 p-4 [background:var(--painel)] [border-color:var(--jogo-quelhas)]">
          <p className="font-semibold text-sm mb-2 text-center [color:var(--tinta)]">{t("🔄 Regra de Troca")}</p>
          <p className="text-xs mb-3 text-center [color:var(--tinta-suave)]">{t("Podes trocar de papel e ficar com a jogada que o Vertical acabou de fazer. A troca consome a tua jogada — a seguir joga o adversário.")}</p>
          <div className="flex justify-center gap-3">
            <button onClick={() => setState(prev => trocarOrientacoes(prev))} className="px-4 py-2 text-white rounded-lg font-medium text-sm transition-[filter] [background:var(--jogo-quelhas)] hover:brightness-110">{t("Trocar papéis")}</button>
            <button onClick={() => setState(prev => recusarTroca(prev))} className="px-4 py-2 border rounded-lg font-medium text-sm transition-colors [background:var(--painel)] [color:var(--jogo-quelhas)] [border-color:var(--linha)] hover:[border-color:var(--jogo-quelhas)]">{t("Manter como está")}</button>
          </div>
        </div>
      )}
      {/* Aviso Misère (objetivo) — compacto, fica acima do tabuleiro em mobile */}
      <div className="order-1 lg:order-none rounded-xl border px-3 py-2 text-center [background:color-mix(in_srgb,var(--ouro)_14%,var(--painel))] [border-color:var(--ouro)]">
        <p className="font-semibold text-sm [color:var(--tinta)]">{t("⚠️ MISÈRE: Quem fizer a última jogada PERDE!")}</p>
      </div>
      <div className="game-container order-2 lg:order-none">
        <div className="aspect-square max-w-lg mx-auto">
          <div className="grid grid-cols-10 gap-0.5 h-full bg-gray-400 p-1 rounded-xl" onMouseLeave={handleMouseLeave}>
            {state.tabuleiro.map((linha, l) => linha.map((celula, c) => (
              <button key={`${l}-${c}`} onClick={() => handleCellClick({ linha: l, coluna: c }, celula)} onMouseEnter={() => handleMouseEnter({ linha: l, coluna: c }, celula)}
                className={getCelulaClasses(l, c, celula)} disabled={celula === 'ocupada'} />
            )))}
          </div>
        </div>
        <div className="mt-4 flex justify-center gap-6 text-sm [color:var(--tinta-suave-no-papel)]">
          <div className="flex items-center gap-2"><div className="w-3 h-6 bg-pink-500 rounded"></div><span>{t("Vertical")}</span></div>
          <div className="flex items-center gap-2"><div className="w-6 h-3 bg-cyan-500 rounded"></div><span>{t("Horizontal")}</span></div>
        </div>
        <div className="mt-2 text-center text-sm [color:var(--tinta-suave-no-papel)]">
          {state.estado === 'a-jogar' && !state.trocaDisponivel && (isVezDoHumano ? <>
            {posicaoInicial
              ? <span className="font-medium [color:var(--jogo-quelhas)]">{t("Clica na casa final do segmento ")}{segmentoLabel}</span>
              : <span>{t("Clica na casa inicial do segmento ")}{segmentoLabel}</span>}
            {t(' ')}{msg("• Segmentos possíveis agora: {0}", [state.jogadasValidas.length])}
          </> : <AiThinking color="var(--jogo-quelhas)" spinner="var(--jogo-quelhas)" />)}
          {state.trocaDisponivel && !mostrarUiTroca && <span className="font-medium [color:var(--jogo-quelhas)]">{t("A IA está a decidir sobre a troca de papéis...")}</span>}
        </div>
      </div>
      {podeJogar && (
        <div className="order-6 lg:order-none space-y-3">
          <TutorPanel game="quelhas" tutor={tutor} response={tutorResponse} loading={tutor.loading}
            insight="Compara segmentos de comprimentos diferentes e prevê quem ficará sem jogadas primeiro."
            suggestedAction="Compara segmentos de comprimentos diferentes e prevê quem ficará sem jogadas primeiro."
            hintLevel={hintLevel} formatMove={formatRailMove} formatThreat={formatSegmento} showAlternative={false} />
        </div>
      )}
    </GameShell>
  );
}
