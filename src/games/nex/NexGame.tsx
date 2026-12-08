import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core';
import { getDifficultyProfile } from '../../ai-core/difficulty';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import { DifficultySelector } from '../../components/DifficultySelector';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import { LADO_TABULEIRO, posToKey } from './types';
import type { NexState, Posicao, TipoAcao } from './types';
import {
  criarEstadoInicial, executarColocacao, executarSubstituicao, executarSwap, recusarSwap, selecionarTipoAcao, adicionarPosicaoAcao,
  isAcaoCompleta, executarAcao, cancelarAcao, podeSubstituir, podeColocar, getCorJogador, jogadaComputador,
} from './logic';
import type { GameMode, Player } from '../../types';
import { NexAIClient, type AIMetrics, INITIAL_METRICS } from './ai';
import { withTimeout } from '../../utils/withTimeout';
import type { NexAiAction } from './ai/types';
import { NexV1Adapter, mapLevelToNexDifficulty } from './ai/v1-adapter';
import { buildQuickReviewItems } from './ai/pedagogy-mvp';
import { TutorPanel } from '../../components/game/TutorPanel';
import { useGameOutcome, useTutorSession } from '../../components/game/useGameSession';
import { GameShell, useGameReset } from '../../components/game/GameShell';

const REGRAS = [
  'Grelha hexagonal em losango (11×11 casas).',
  'Pretas: ligam os lados ↖ superior-esquerdo e inferior-direito ↘',
  'Brancas: ligam os lados ↗ superior-direito e inferior-esquerdo ↙',
  'Em cada turno, escolhe UMA ação:',
  '• Colocação: 1 peça própria + 1 neutra (cinzenta)',
  '• Substituição: 2 neutras→próprias + 1 própria→neutra',
  'Regra da Torta: Após 1.ª jogada, Brancas podem trocar de cor.',
  'Ganha quem conectar primeiro as suas duas margens!',
];

const formatPos = (pos: Posicao) => `(${pos.x + 1},${pos.y + 1})`;
function formatAction(action: NexAiAction): string {
  if (action.type === 'swap') return 'fazer swap';
  if (action.type === 'recusar_swap') return 'recusar swap';
  if (action.type === 'substituir') return `substituir ${formatPos(action.n1)} + ${formatPos(action.n2)} / ${formatPos(action.sacrifice)}`;
  return `colocar própria em ${formatPos(action.own)} e neutra em ${formatPos(action.neutral)}`;
}
function formatRailMove(move: NexAiAction): string {
  if (move.type === 'swap') return 'Fazer swap';
  if (move.type === 'recusar_swap') return 'Recusar swap';
  if (move.type === 'substituir') return `Substituir ${formatPos(move.n1)} + ${formatPos(move.n2)} / ${formatPos(move.sacrifice)}`;
  return `Própria ${formatPos(move.own)} + neutra ${formatPos(move.neutral)}`;
}
/** Forma canónica de uma ação (as duas neutras da substituição não têm ordem). */
function actionKey(a: NexAiAction): string {
  if (a.type === 'colocar') return `colocar:${posToKey(a.own)}:${posToKey(a.neutral)}`;
  if (a.type === 'substituir') return `substituir:${[posToKey(a.n1), posToKey(a.n2)].sort().join(',')}:${posToKey(a.sacrifice)}`;
  return a.type;
}
const sameNexAction = (a: NexAiAction, b: NexAiAction) => actionKey(a) === actionKey(b);
const actionCells = (a: NexAiAction | null | undefined): Posicao[] =>
  !a || a.type === 'swap' || a.type === 'recusar_swap' ? [] : a.type === 'colocar' ? [a.own, a.neutral] : [a.n1, a.n2, a.sacrifice];
const actionTouchesPos = (action: NexAiAction | null | undefined, pos: Posicao) => actionCells(action).some(p => p.x === pos.x && p.y === pos.y);

function getSuggestedAction(response: AIResponseV1<NexAiAction, NexState> | null, hintLevel: 'H1' | 'H2' | 'H3'): string {
  if (!response?.bestMove) return 'Compara a tua distância de ligação com a do adversário antes de agir.';
  if (hintLevel === 'H1') return 'Prioriza a ação que encurta a tua ligação e obriga o adversário a gastar um turno na defesa.';
  if (hintLevel === 'H2') {
    if (response.criticalThreats?.[0]) return 'Defende primeiro a rota rival mais curta e só depois volta a crescer a tua ponte.';
    if (response.bestMove.type === 'swap' || response.bestMove.type === 'recusar_swap') return 'Confirma primeiro qual cor fica com a abertura mais promissora antes de decidir a torta.';
    if (response.bestMove.type === 'substituir') return 'Procura uma substituição que transforme duas neutras em avanço real sem abrir a tua ponte.';
    return 'Procura uma colocação em que a tua peça avance e a neutra corte a melhor resposta rival.';
  }
  return 'Se estiveres indeciso, testa primeiro a ação destacada e verifica quem fica com a rota mais curta depois dela.';
}

function aplicarAcaoIA(prev: NexState, action: NexAiAction | null | undefined): NexState {
  switch (action?.type) {
    case 'swap': return executarSwap(prev);
    case 'recusar_swap': return recusarSwap(prev);
    case 'colocar': return executarColocacao(prev, { tipo: 'colocacao', posPropria: action.own, posNeutra: action.neutral });
    case 'substituir': return executarSubstituicao(prev, { tipo: 'substituicao', neutrasParaProprias: [action.n1, action.n2], propriaParaNeutra: action.sacrifice });
    default: return jogadaComputador(prev);
  }
}

// Geometria: losango horizontal de hexágonos flat-top (rotação de 90° do tabuleiro físico):
// (0,0) à esquerda, (10,10) à direita, (10,0) no topo e (0,10) na base.
const HEX_SIZE = 16;
const HEX_WIDTH = Math.sqrt(3) * HEX_SIZE;
const HEX_HEIGHT = 2 * HEX_SIZE;
const hexPoints = (cx: number, cy: number, size: number) =>
  Array.from({ length: 6 }, (_, i) => `${cx + size * Math.cos((Math.PI / 3) * i)},${cy + size * Math.sin((Math.PI / 3) * i)}`).join(' ');
const X_RANGE = (LADO_TABULEIRO * 2 - 1) * HEX_HEIGHT * 0.75;
const Y_RANGE = LADO_TABULEIRO * HEX_WIDTH;
const VIEWBOX = `${-HEX_SIZE * 2} ${-(Y_RANGE / 2 + HEX_SIZE * 2)} ${X_RANGE + HEX_SIZE * 4} ${Y_RANGE + HEX_SIZE * 4}`;
const CELLS = Array.from({ length: LADO_TABULEIRO }, (_, row) => Array.from({ length: LADO_TABULEIRO }, (_, col) => {
  const cx = (row + col) * HEX_HEIGHT * 0.75, cy = (row - col) * HEX_WIDTH / 2;
  // O tabuleiro usa [col][row] (x, y).
  return { pos: { x: col, y: row }, key: `${col}-${row}`, inner: hexPoints(cx, cy, HEX_SIZE - 1), outer: hexPoints(cx, cy, HEX_SIZE + 2) };
})).flat();
const CELL_COLORS: Record<string, [string, string]> = { preta: ['#1f2937', '#111827'], branca: ['#ffffff', '#6b7280'], neutra: ['#9ca3af', '#6b7280'] };
const CORNER = 'absolute w-5 h-5 sm:w-6 sm:h-6 md:w-7 md:h-7 rounded-full z-10';
const OFF = '[background:transparent] [color:var(--tinta)] border [border-color:var(--linha)] hover:[border-color:var(--tinta-suave)]';
const isCell = (target: EventTarget | null) => { const el = target as SVGElement; return el.tagName === 'polygon' || !!el.closest('polygon'); };

export function NexGame({ onVoltar }: { onVoltar: () => void }) {
  const { t } = useTranslation();
  const { acceptDifficultyRecommendation, getDifficultyRecommendation, recordAdaptiveDecision } = useGamification();
  const [state, setState] = useState<NexState>(() => criarEstadoInicial('vs-computador'));
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [tipoSelecao, setTipoSelecao] = useState<'propria' | 'neutra'>('propria');
  const [difficultyLevel, setDifficultyLevel] = useState<DifficultyLevel>(3);
  const aiDifficulty = mapLevelToNexDifficulty(difficultyLevel);
  const [aiMetrics, setAiMetrics] = useState<AIMetrics>(INITIAL_METRICS);
  const [aiReady, setAiReady] = useState(false);
  const hintLevel = 'H3' as const;
  const aiClientRef = useRef<NexAIClient | null>(null);
  const tutorAdapterRef = useRef<NexV1Adapter | null>(null);
  const { showWinner, setShowWinner, reviewRewarded, setReviewRewarded } = useGameOutcome({ gameId: 'nex', state, humanPlayer, level: difficultyLevel });

  // Pan/arrasto do tabuleiro
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const boardDraggableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const client = aiClientRef.current = new NexAIClient({ onMetricsUpdate: setAiMetrics, onReady: () => setAiReady(true) });
    const adapter = tutorAdapterRef.current = new NexV1Adapter();
    return () => { client.terminate(); adapter.terminate(); };
  }, []);

  const tutor = useTutorSession({
    gameId: 'nex', state, humanPlayer, level: difficultyLevel,
    enabled: state.modo === 'vs-computador' && state.estado === 'a-jogar' && state.jogadorAtual === humanPlayer,
    compute: () => tutorAdapterRef.current?.compute({
      version: '1.0', requestId: `nex-tutor-${Date.now()}`, gameId: 'nex', mode: 'tutor', level: difficultyLevel, state, locale: 'pt-PT',
    }) ?? null,
    cancel: () => tutorAdapterRef.current?.cancel(),
    historySize: Infinity,
  });
  const tutorResponse = tutor.response;
  const criticalThreat = tutor.criticalThreat;

  // Jogada do computador; com o swap disponível, a IA decide primeiro sobre a torta.
  useEffect(() => {
    const client = aiClientRef.current;
    if (state.modo !== 'vs-computador' || state.jogadorAtual === humanPlayer || !client || !(state.swapDisponivel || state.estado === 'a-jogar')) return;
    const swap = state.swapDisponivel;
    let cancelled = false;
    let finished = false;
    const timeBudgetMs = getDifficultyProfile(difficultyLevel).timeBudgetMs;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      try {
        const action = await withTimeout(client.getBestAction(state, aiDifficulty, { timeBudgetMs }), timeBudgetMs + 250, () => client.cancel());
        if (cancelled) return;
        finished = true;
        setState(prev => aplicarAcaoIA(prev, action));
      } catch (e) {
        console.error(swap ? '[NexGame] AI swap error:' : '[NexGame] AI error:', e);
        if (cancelled) return;
        finished = true;
        setState(prev => jogadaComputador(prev));
      }
    }, swap ? 300 : 350);
    return () => { cancelled = true; clearTimeout(timer); if (!finished) client.cancel(); };
  }, [state.jogadorAtual, state.modo, state.estado, state.swapDisponivel, humanPlayer, aiDifficulty, difficultyLevel, state]);

  const handleCellClick = (pos: Posicao) => {
    if (state.estado !== 'a-jogar' || (state.modo === 'vs-computador' && state.jogadorAtual !== humanPlayer) || state.swapDisponivel) return;
    const column = state.tabuleiro[pos.x];
    if (column === undefined) throw new TypeError('Nex board is missing a column.');
    const celula = column[pos.y];
    const { tipo } = state.acaoEmCurso;
    // Sem tipo de ação escolhido, seleciona a colocação por defeito.
    if (tipo === null) setState(prev => selecionarTipoAcao(prev, 'colocacao'));
    else if (tipo === 'colocacao' ? celula === 'vazia'
      : tipoSelecao === 'neutra' ? celula === 'neutra' : celula === getCorJogador(state, state.jogadorAtual)) {
      setState(prev => adicionarPosicaoAcao(prev, pos, tipoSelecao));
    }
  };

  // Executa a ação quando fica completa.
  useEffect(() => {
    const acao = state.acaoEmCurso;
    if (!isAcaoCompleta(acao)) return;
    const played: NexAiAction | null = acao.tipo === 'colocacao' ? { type: 'colocar', own: acao.posPropria!, neutral: acao.posNeutra! }
      : acao.tipo === 'substituicao' ? { type: 'substituir', n1: acao.neutrasParaProprias[0]!, n2: acao.neutrasParaProprias[1]!, sacrifice: acao.propriaParaNeutra! }
      : null;
    if (played && tutor.current) {
      recordAdaptiveDecision('nex', { successful: tutor.current.topMoves.some(({ move }) => sameNexAction(move, played)), usedHint: tutor.thinking.usedHint });
    }
    const timer = setTimeout(() => setState(prev => executarAcao(prev)), 300);
    return () => clearTimeout(timer);
  }, [state.acaoEmCurso, tutor.current, recordAdaptiveDecision, tutor.thinking.usedHint]);

  const handleSelectTipoAcao = (tipo: TipoAcao) => {
    setState(prev => selecionarTipoAcao(prev, tipo));
    setTipoSelecao(tipo === 'colocacao' ? 'propria' : 'neutra');
  };
  const decidirSwap = (type: 'swap' | 'recusar_swap') => {
    if (tutor.current && state.modo === 'vs-computador') {
      recordAdaptiveDecision('nex', { successful: tutor.current.topMoves.some(({ move }) => move.type === type), usedHint: tutor.thinking.usedHint });
    }
    setState(prev => type === 'swap' ? executarSwap(prev) : recusarSwap(prev));
  };
  const { novoJogo, trocarModo, changeHumanPlayer } = useGameReset({
    gameId: 'nex', modo: state.modo, setHumanPlayer,
    restart: (modo: GameMode) => { aiClientRef.current?.cancel(); setState(criarEstadoInicial(modo)); setShowWinner(false); setAiMetrics(INITIAL_METRICS); tutor.reset(); },
  });

  // Arrasto com rato: só fora das células (no SVG ou no contentor).
  const handleMouseDown = (e: React.MouseEvent) => {
    const target = e.target as SVGElement;
    if (isCell(target) || (target.tagName !== 'svg' && target.tagName !== 'DIV')) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    e.preventDefault();
    const x = e.clientX - dragStart.x, y = e.clientY - dragStart.y;
    // Só move com deslocações significativas, para não interferir com cliques.
    if (Math.abs(x) > 5 || Math.abs(y) > 5) setPanOffset({ x, y });
  };
  const stopDragging = useCallback(() => setIsDragging(false), []);
  // Toque: listeners nativos (touchmove com passive: false para permitir preventDefault).
  useEffect(() => {
    const draggable = boardDraggableRef.current;
    if (!draggable) return;
    const firstTouch = (e: TouchEvent) => {
      const touch = e.touches.item(0);
      if (touch === null) throw new TypeError('Touch list is missing its first touch.');
      return touch;
    };
    const onStart = (e: TouchEvent) => {
      if (isCell(e.target) || e.touches.length !== 1) return;
      const touch = firstTouch(e);
      setIsDragging(true);
      setDragStart({ x: touch.clientX - panOffset.x, y: touch.clientY - panOffset.y });
    };
    const onMove = (e: TouchEvent) => {
      if (!isDragging || e.touches.length !== 1 || isCell(e.target)) return;
      e.preventDefault();
      const touch = firstTouch(e);
      setPanOffset({ x: touch.clientX - dragStart.x, y: touch.clientY - dragStart.y });
    };
    draggable.addEventListener('touchstart', onStart, { passive: true });
    draggable.addEventListener('touchmove', onMove, { passive: false });
    draggable.addEventListener('touchend', stopDragging, { passive: true });
    return () => {
      draggable.removeEventListener('touchstart', onStart);
      draggable.removeEventListener('touchmove', onMove);
      draggable.removeEventListener('touchend', stopDragging);
    };
  }, [panOffset, isDragging, dragStart, stopDragging]);

  const isPosicaoSelecionada = (pos: Posicao) => {
    const acao = state.acaoEmCurso;
    const selected = acao.tipo === 'colocacao' ? [acao.posPropria, acao.posNeutra] : acao.tipo === 'substituicao' ? [...acao.neutrasParaProprias, acao.propriaParaNeutra] : [];
    return selected.some(p => p !== null && posToKey(p) === posToKey(pos));
  };
  const getInstrucaoAcao = () => {
    const acao = state.acaoEmCurso;
    if (acao.tipo === 'colocacao') {
      if (acao.posPropria === null) return 'Clica numa casa vazia para a peça própria';
      if (acao.posNeutra === null) return 'Clica noutra casa vazia para a peça neutra';
      return 'A executar...';
    }
    if (acao.tipo === 'substituicao') {
      if (acao.neutrasParaProprias.length < 2) return `Seleciona ${2 - acao.neutrasParaProprias.length} peça(s) neutra(s) para converter`;
      if (acao.propriaParaNeutra === null) return 'Seleciona uma peça própria para converter em neutra';
      return 'A executar...';
    }
    return 'Seleciona o tipo de ação';
  };

  const isVezDoHumano = state.modo === 'dois-jogadores' || state.jogadorAtual === humanPlayer;
  const podeFazerColocacao = podeColocar(state.tabuleiro);
  const podeFazerSubstituicao = podeSubstituir(state.tabuleiro, state.jogadorAtual, state.swapEfetuado);
  const panned = panOffset.x !== 0 || panOffset.y !== 0;
  const tipoBtn = (tipo: TipoAcao, enabled: boolean, label: string) => (
    <button onClick={() => handleSelectTipoAcao(tipo)} disabled={!enabled}
      className={`px-3 py-2 rounded-lg font-medium text-sm transition-all ${state.acaoEmCurso.tipo === tipo ? '[background:var(--tinta)] [color:var(--fundo)] ring-2 [--tw-ring-color:var(--ouro)]' : OFF} ${!enabled ? 'opacity-50 cursor-not-allowed' : ''}`}>{label}</button>
  );
  const selecaoBtn = (tipo: 'propria' | 'neutra', label: string) => (
    <button onClick={() => setTipoSelecao(tipo)}
      className={`px-2 py-1 rounded text-xs ${tipoSelecao === tipo ? (tipo === 'propria' ? 'bg-gray-800 text-white' : 'bg-gray-500 text-white') : '[background:transparent] [color:var(--tinta-suave)] border [border-color:var(--linha)]'}`}>{label}</button>
  );
  const [nome1, nome2, cor1, cor2] = state.swapEfetuado ? ['Brancas (↗↙)', 'Pretas (↖↘)', 'bg-gray-200', 'bg-gray-900'] : ['Pretas (↖↘)', 'Brancas (↗↙)', 'bg-gray-900', 'bg-gray-200'];

  return (
    <GameShell gameId="nex" titulo="Nex" regras={REGRAS} onVoltar={onVoltar} state={state} names={['Pretas', 'Brancas']} humanPlayer={humanPlayer}
      showWinner={showWinner} onCloseWinner={() => setShowWinner(false)} onNovoJogo={novoJogo}
      review={{
        description: 'Revê até 2 momentos e confirma onde podias encurtar a tua ligação ou bloquear melhor a do adversário.', items: buildQuickReviewItems(tutor.history),
        pattern: selectReviewPattern('nex', tutor.history.at(-1) ?? tutorResponse), rewarded: reviewRewarded, onRewarded: () => setReviewRewarded(true),
      }}>
      {/* Info do jogador — em mobile passa para depois do tabuleiro */}
      <div className="order-5 lg:order-none">
        <PlayerInfo modo={state.modo} jogadorAtual={state.jogadorAtual} estado={state.estado} nomeJogador1={nome1} nomeJogador2={nome2} corJogador1={cor1} corJogador2={cor2}
          humanPlayer={humanPlayer} onChangeHumanPlayer={changeHumanPlayer} onNovoJogo={novoJogo} onTrocarModo={trocarModo} />
      </div>
      <div className="order-6 lg:order-none"><TrainingPathCard gameId="nex" /></div>
      {state.estado === 'a-jogar' && state.modo === 'vs-computador' && state.jogadorAtual === humanPlayer && (
        <div className="order-4 lg:order-none space-y-3">
          <TutorPanel game="nex" tutor={tutor} response={tutorResponse} loading={tutor.loading}
            insight="Compara a tua distância de ligação com a do adversário e usa a neutra como bloqueio ativo."
            suggestedAction={getSuggestedAction(tutorResponse, hintLevel)} hintLevel={hintLevel} formatMove={formatRailMove} formatThreat={formatAction} />
        </div>
      )}
      {state.modo === 'vs-computador' && (
        <div className="order-7 lg:order-none space-y-2">
          <DifficultySelector level={difficultyLevel} disabled={aiMetrics.isThinking} onChange={(level) => { aiClientRef.current?.cancel(); setDifficultyLevel(level); }}
            recommendation={getDifficultyRecommendation('nex', difficultyLevel)} canAcceptRecommendation={state.estado !== 'a-jogar'}
            onAcceptRecommendation={(level) => { setDifficultyLevel(level); acceptDifficultyRecommendation('nex'); }} />
          <div className="text-xs [color:var(--tinta-suave)] flex items-center justify-between">
            <span>{t(aiMetrics.isThinking ? 'A pensar…' : 'Pronto')}</span>
            <span>{t(aiReady ? (aiMetrics.usedWasm ? `WASM (${aiMetrics.lastTimeMs.toFixed(0)}ms)` : 'Fallback') : 'A carregar…')}</span>
          </div>
        </div>
      )}
      {/* Indicador de IA a decidir (evitar parecer bloqueado) */}
      {state.modo === 'vs-computador' && state.estado === 'a-jogar' && !isVezDoHumano && (
        <div className="order-2 lg:order-none [background:var(--painel)] border [border-color:var(--linha)] rounded-xl p-3 text-center">
          <span className="flex items-center justify-center gap-2 [color:var(--tinta-suave)] font-medium text-sm">
            <span className="inline-block w-4 h-4 border-2 [border-color:transparent_var(--jogo-nex)_var(--jogo-nex)_var(--jogo-nex)] rounded-full animate-spin"></span>
            {t(state.swapDisponivel ? 'IA a decidir sobre o swap…' : 'IA a pensar…')}
          </span>
        </div>
      )}
      {state.swapDisponivel && isVezDoHumano && (
        <div className="order-2 lg:order-none [background:var(--painel)] border-2 [border-color:color-mix(in_srgb,var(--jogo-nex)_55%,var(--linha))] rounded-xl p-4">
          <p className="[color:var(--tinta)] font-semibold text-sm mb-2 text-center">{t("🔄 Regra da Torta (Swap)")}</p>
          <p className="[color:var(--tinta-suave)] text-xs mb-3 text-center">{t("Podes trocar de cor e ficar com a posição das Pretas!")}</p>
          <div className="flex justify-center gap-3">
            <button onClick={() => decidirSwap('swap')} className="px-4 py-2 [background:var(--tinta)] [color:var(--fundo)] rounded-lg font-medium text-sm hover:opacity-90 transition-opacity">{t("Trocar cores")}</button>
            <button onClick={() => decidirSwap('recusar_swap')} className={`px-4 py-2 rounded-lg font-medium text-sm transition-colors ${OFF}`}>{t("Manter")}</button>
          </div>
        </div>
      )}
      {!state.swapDisponivel && state.estado === 'a-jogar' && isVezDoHumano && (
        <div className="order-3 lg:order-none [background:var(--painel)] border-2 [border-color:var(--linha)] rounded-xl p-3">
          <div className="flex justify-center gap-3 mb-2">
            {tipoBtn('colocacao', podeFazerColocacao, t("Colocação"))}
            {tipoBtn('substituicao', podeFazerSubstituicao, t("Substituição"))}
            {state.acaoEmCurso.tipo !== null && (
              <button onClick={() => { setState(prev => cancelarAcao(prev)); setTipoSelecao('propria'); }} className="px-3 py-2 [color:var(--perigo)] hover:opacity-80 text-sm underline">{t("Cancelar")}</button>
            )}
          </div>
          {state.acaoEmCurso.tipo !== null && (
            <div className="text-center">
              <p className="[color:var(--tinta-suave)] text-sm">{t(getInstrucaoAcao())}</p>
              <div className="flex justify-center gap-2 mt-2">
                {state.acaoEmCurso.tipo === 'colocacao'
                  ? <>{selecaoBtn('propria', t("Própria"))}{selecaoBtn('neutra', t("Neutra"))}</>
                  : <>{selecaoBtn('neutra', t("Neutras→Próprias"))}{selecaoBtn('propria', t("Própria→Neutra"))}</>}
              </div>
            </div>
          )}
        </div>
      )}
      {/* Tabuleiro hexagonal em losango — primeiro em mobile */}
      <div className="game-container order-1 lg:order-none">
        <div className="relative">
          {panned && (
            <button onClick={() => setPanOffset({ x: 0, y: 0 })} title={t("Reposicionar tabuleiro")}
              className="absolute top-2 right-2 z-10 px-3 py-1 [background:var(--tinta)] [color:var(--fundo)] text-xs rounded-lg shadow-md hover:opacity-90 transition-opacity">{t("↺ Reposicionar")}</button>
          )}
          <div className="overflow-auto w-full flex justify-center"
            style={{ maxHeight: '70vh', cursor: isDragging ? 'grabbing' : 'default', WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y', overscrollBehavior: 'contain' }}>
            <div ref={boardDraggableRef} className="relative inline-block p-4 sm:p-8 md:p-12 w-full max-w-[650px] min-w-[320px]"
              style={{ transform: panned ? `translate(${panOffset.x}px, ${panOffset.y}px)` : 'none', transition: isDragging ? 'none' : 'transform 0.1s ease-out', cursor: isDragging ? 'grabbing' : 'grab' }}
              onMouseDown={handleMouseDown} onMouseMove={handleMouseMove} onMouseUp={stopDragging} onMouseLeave={stopDragging}>
              {/* Cantos: Pretas ↖↘, Brancas ↗↙ */}
              <div className={`${CORNER} top-0 left-0 bg-gray-800`}></div>
              <div className={`${CORNER} bottom-0 right-0 bg-gray-800`}></div>
              <div className={`${CORNER} top-0 right-0 bg-white border-2 border-gray-800`}></div>
              <div className={`${CORNER} bottom-0 left-0 bg-white border-2 border-gray-800`}></div>
              <svg viewBox={VIEWBOX} className="block w-full h-auto">
                {CELLS.map(({ pos, key, inner, outer }) => {
                  const column = state.tabuleiro[pos.x];
                  if (column === undefined) throw new TypeError('Nex board is missing a column.');
                  const [fill, baseStroke] = CELL_COLORS[column[pos.y] ?? ''] ?? ['#fef3c7', '#92400e'];
                  const recomendada = tutor.showSolution && actionTouchesPos(tutorResponse?.bestMove, pos);
                  const ameacada = actionTouchesPos(criticalThreat?.counterMove, pos);
                  return (
                    <g key={key}>
                      <polygon points={inner} fill={fill} stroke={recomendada ? '#f59e0b' : ameacada ? '#f43f5e' : baseStroke} strokeWidth={recomendada || ameacada ? 3 : 1}
                        className="cursor-pointer hover:opacity-80 transition-opacity" onClick={() => handleCellClick(pos)} />
                      {isPosicaoSelecionada(pos) && <polygon points={outer} fill="none" stroke="#4ade80" strokeWidth={3} />}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap justify-center gap-4 text-sm [color:var(--tinta-suave-no-papel)]">
          <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-full bg-gray-900"></div><span>{t("Pretas")}</span></div>
          <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-full bg-white border-2 border-gray-300"></div><span>{t("Brancas")}</span></div>
          <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-full bg-gray-400"></div><span>{t("Neutra")}</span></div>
        </div>
      </div>
    </GameShell>
  );
}
