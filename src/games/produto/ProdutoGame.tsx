import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useMemo } from 'react';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core';
import { getDifficultyProfile } from '../../ai-core/difficulty';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import { DifficultySelector } from '../../components/DifficultySelector';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import { gerarPosicoesValidas, posToKey } from './types';
import type { ProdutoState, Posicao, JogadaDupla } from './types';
import { criarEstadoInicial, colocarPeca, cancelarJogadaEmCurso, jogadaComputador } from './logic';
import type { GameMode, Player } from '../../types';
import { ProdutoAIClient, decodeMove } from './ai/ai-client';
import { INITIAL_METRICS } from './ai/types';
import { withTimeout } from '../../utils/withTimeout';
import { ProdutoV1Adapter, mapLevelToProdutoDifficulty } from './ai/v1-adapter';
import { buildQuickReviewItems } from './ai/pedagogy-mvp';
import { TutorPanel } from '../../components/game/TutorPanel';
import { useGameOutcome, useTutorSession } from '../../components/game/useGameSession';
import { AiThinking, GameShell, useGameReset } from '../../components/game/GameShell';

const REGRAS = [
  'Tabuleiro hexagonal com 5 casas de lado.',
  'Em cada turno, coloca DUAS peças em casas vazias.',
  'IMPORTANTE: Podes colocar peças de QUALQUER cor (tua ou do adversário)!',
  'Exceção: Na primeira jogada, Pretas colocam apenas UMA peça.',
  'Pontuação: (maior grupo) × (2.º maior grupo).',
  'Se tiveres apenas 1 grupo, a tua pontuação é ZERO.',
  'Desempate: quem tiver menos peças no tabuleiro vence.',
  'O jogo termina quando o tabuleiro estiver cheio.',
];

const formatPos = (pos: Posicao) => `(${pos.q},${pos.r})`;
function formatMove(move: JogadaDupla): string {
  const first = `${move.cor1} ${formatPos(move.pos1)}`;
  return move.pos2 && move.cor2 ? `${first} + ${move.cor2} ${formatPos(move.pos2)}` : first;
}
/** Peças da jogada como «chave:cor», ordenadas — a ordem das duas peças não conta. */
const pieces = (m: JogadaDupla) => [`${posToKey(m.pos1)}:${m.cor1}`, ...(m.pos2 && m.cor2 ? [`${posToKey(m.pos2)}:${m.cor2}`] : [])].sort().join('|');
const sameProdutoMove = (a: JogadaDupla, b: JogadaDupla) => pieces(a) === pieces(b);
const touches = (m: JogadaDupla | null | undefined, key: string) => !!m && (posToKey(m.pos1) === key || (!!m.pos2 && posToKey(m.pos2) === key));

function getSuggestedAction(response: AIResponseV1<JogadaDupla, ProdutoState> | null, hintLevel: 'H1' | 'H2' | 'H3'): string {
  if (!response?.bestMove) return 'Compara o teu produto com o do adversário antes de escolher as duas peças.';
  if (hintLevel === 'H1') return 'Compara primeiro jogadas que criem ou preservem dois grupos teus com valor próprio.';
  if (hintLevel === 'H2') {
    return response.criticalThreats?.[0]
      ? 'Cria primeiro o teu segundo grupo útil antes de pensares em sabotar o rival.'
      : 'Procura uma dupla em que uma peça aumente o teu produto e a outra limite o do adversário.';
  }
  return 'Se estiveres bloqueado, começa pela opção destacada e confirma que no fim do turno continuas com dois grupos úteis.';
}

// Geometria do tabuleiro (pointy-top), calculada uma vez.
const HEX = 28;
const hexToPixel = (q: number, r: number) => ({ x: HEX * Math.sqrt(3) * (q + r / 2), y: HEX * 1.5 * r });
const POSICOES = gerarPosicoesValidas();
const BOX = (() => {
  const xs = POSICOES.map(p => hexToPixel(p.q, p.r).x), ys = POSICOES.map(p => hexToPixel(p.q, p.r).y);
  const minX = Math.min(...xs) - HEX, minY = Math.min(...ys) - HEX;
  return { minX, minY, width: Math.max(...xs) + HEX - minX, height: Math.max(...ys) + HEX - minY };
})();
const CELLS = POSICOES.map(pos => {
  const { x, y } = hexToPixel(pos.q, pos.r);
  const cx = x - BOX.minX, cy = y - BOX.minY;
  const points = Array.from({ length: 6 }, (_, i) => {
    const angle = Math.PI / 180 * (60 * i - 90); // -90 para começar do topo
    return `${cx + HEX * Math.cos(angle)},${cy + HEX * Math.sin(angle)}`;
  }).join(' ');
  return { pos, key: posToKey(pos), cx, cy, points };
});

export function ProdutoGame({ onVoltar }: { onVoltar: () => void }) {
  const { t, msg } = useTranslation();
  const { acceptDifficultyRecommendation, getDifficultyRecommendation, recordAdaptiveDecision } = useGamification();
  const [state, setState] = useState<ProdutoState>(() => criarEstadoInicial('vs-computador'));
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [corSelecionada, setCorSelecionada] = useState<'preta' | 'branca'>('preta');
  const [difficultyLevel, setDifficultyLevel] = useState<DifficultyLevel>(3);
  const aiDifficulty = mapLevelToProdutoDifficulty(difficultyLevel);
  const [aiMetrics, setAiMetrics] = useState(() => ({ ...INITIAL_METRICS }));
  const hintLevel = 'H3' as const;
  const aiClient = useMemo(() => new ProdutoAIClient({ onMetricsUpdate: setAiMetrics }), []);
  const tutorAdapter = useMemo(() => new ProdutoV1Adapter(), []);
  const { showWinner, setShowWinner, reviewRewarded, setReviewRewarded } = useGameOutcome({ gameId: 'produto', state, humanPlayer, level: difficultyLevel });
  const isVezDaIA = state.modo === 'vs-computador' && state.estado === 'a-jogar' && state.jogadorAtual !== humanPlayer;
  const tutor = useTutorSession({
    gameId: 'produto', state, humanPlayer, level: difficultyLevel,
    enabled: state.modo === 'vs-computador' && state.estado === 'a-jogar' && state.jogadorAtual === humanPlayer,
    compute: () => tutorAdapter.compute({ version: '1.0', requestId: `produto-tutor-${Date.now()}`, gameId: 'produto', mode: 'tutor', level: difficultyLevel, state, locale: 'pt-PT' }),
    cancel: () => tutorAdapter.cancel(),
    historySize: Infinity,
  });
  const tutorResponse = tutor.response;
  const criticalThreat = tutor.criticalThreat;

  // Jogada do computador; sem jogada (ou jogada inválida) recorre à jogada de recurso.
  useEffect(() => {
    if (!isVezDaIA) return;
    let cancelled = false;
    let finished = false;
    const timeBudgetMs = getDifficultyProfile(difficultyLevel).timeBudgetMs;
    const timer = setTimeout(() => void (async () => {
      try {
        const move = await withTimeout(aiClient.getBestMove(state, aiDifficulty, { timeBudgetMs }), timeBudgetMs + 250, () => aiClient.cancel());
        if (cancelled) return;
        const decoded = move ? decodeMove(move, aiClient.idxToPos) : null;
        finished = true;
        setState(prev => {
          if (!decoded) return jogadaComputador(prev);
          const st = colocarPeca(prev, decoded.pos1, decoded.cor1);
          return decoded.pos2 && decoded.cor2 ? colocarPeca(st, decoded.pos2, decoded.cor2) : st;
        });
      } catch (e) {
        if (cancelled || (e instanceof Error && e.message === 'cancelled')) return;
        finished = true;
        setState(prev => jogadaComputador(prev));
      }
    })(), 250);
    return () => { cancelled = true; clearTimeout(timer); if (!finished) aiClient.cancel(); };
  }, [state, humanPlayer, aiDifficulty, difficultyLevel, aiClient]);

  useEffect(() => { setCorSelecionada(state.jogadorAtual === 'jogador1' ? 'preta' : 'branca'); }, [state.jogadorAtual]);
  useEffect(() => () => { aiClient.terminate(); tutorAdapter.terminate(); }, [aiClient, tutorAdapter]);

  const isVezDoHumano = state.modo === 'dois-jogadores' || state.jogadorAtual === humanPlayer;
  const handleCellClick = (pos: Posicao) => {
    if (state.estado !== 'a-jogar' || !isVezDoHumano || state.tabuleiro[posToKey(pos)] !== 'vazia') return;
    const { pos1, cor1 } = state.jogadaEmCurso;
    if ((state.primeiraJogada || pos1 !== null) && tutor.current) {
      const played: JogadaDupla = state.primeiraJogada
        ? { pos1: pos, cor1: corSelecionada, pos2: null, cor2: null }
        : { pos1: pos1!, cor1: cor1!, pos2: pos, cor2: corSelecionada };
      recordAdaptiveDecision('produto', { successful: tutor.current.topMoves.some(({ move }) => sameProdutoMove(move, played)), usedHint: tutor.thinking.usedHint });
    }
    setState(prev => colocarPeca(prev, pos, corSelecionada));
  };
  const { novoJogo, trocarModo, changeHumanPlayer } = useGameReset({
    gameId: 'produto', modo: state.modo, setHumanPlayer,
    restart: (modo: GameMode) => { setState(criarEstadoInicial(modo)); setShowWinner(false); tutor.reset(); setReviewRewarded(false); },
  });

  const renderHex = ({ pos, key, cx, cy, points }: typeof CELLS[number]) => {
    const celula = state.tabuleiro[key];
    const emCurso = state.jogadaEmCurso.pos1 !== null && posToKey(state.jogadaEmCurso.pos1) === key;
    const podeCelula = celula === 'vazia' && state.estado === 'a-jogar' && isVezDoHumano;
    const recommended = tutor.showSolution && touches(tutorResponse?.bestMove, key);
    const threat = touches(criticalThreat?.counterMove, key);
    return (
      <g key={key} onClick={() => podeCelula && handleCellClick(pos)} style={{ cursor: podeCelula ? 'pointer' : 'default' }}>
        <polygon points={points} fill={celula === 'vazia' ? '#f5f5f5' : celula === 'preta' ? '#1f2937' : '#f9fafb'}
          stroke={recommended ? '#f59e0b' : threat ? '#f43f5e' : emCurso ? '#10b981' : '#9ca3af'} strokeWidth={recommended || threat ? 4 : emCurso ? 3 : 1.5}
          className={podeCelula ? 'hover:fill-gray-200 transition-colors' : ''} />
        {celula !== 'vazia' && (
          <circle cx={cx} cy={cy} r={HEX * 0.6} fill={celula === 'preta' ? 'url(#gradPreta)' : 'url(#gradBranca)'} stroke={celula === 'preta' ? '#000' : '#6366f1'}
            strokeWidth={celula === 'preta' ? 1 : 2} filter={celula === 'branca' ? 'url(#shadowBranca)' : undefined} />
        )}
      </g>
    );
  };

  const pecasFaltam = state.primeiraJogada || state.jogadaEmCurso.pos1 !== null ? 1 : 2;
  const score = (nome: string, s: ProdutoState['pontuacaoPretas'], className: string) => (
    <div className={`rounded-xl p-3 text-center ${className}`}>
      <div className="text-xs opacity-75 mb-1">{t(nome)}</div>
      <div className="text-2xl font-bold">{s.produto}</div>
      <div className="text-xs opacity-75">{s.maiorGrupo} × {s.segundoMaiorGrupo}</div>
      <div className="text-xs opacity-50 mt-1">{s.totalPecas}{t(" peças")}</div>
    </div>
  );
  const OFF = 'border [background:transparent] [color:var(--tinta)] [border-color:var(--linha)] hover:[border-color:var(--tinta-suave)]';

  return (
    <GameShell gameId="produto" titulo="Produto" regras={REGRAS} onVoltar={onVoltar} state={state} names={['Pretas', 'Brancas']} humanPlayer={humanPlayer}
      showWinner={showWinner} onCloseWinner={() => setShowWinner(false)} onNovoJogo={novoJogo}
      review={{
        description: 'Revê até 2 momentos e confirma onde podias melhorar o teu produto sem ajudar o adversário.', items: buildQuickReviewItems(tutor.history),
        pattern: selectReviewPattern('produto', tutor.history.at(-1) ?? tutorResponse), rewarded: reviewRewarded, onRewarded: () => setReviewRewarded(true),
      }}>
      {/* Info do jogador — em mobile desce para depois do tabuleiro */}
      <div className="order-5 lg:order-1">
        <PlayerInfo modo={state.modo} jogadorAtual={state.jogadorAtual} estado={state.estado} nomeJogador1="Pretas" nomeJogador2="Brancas" corJogador1="bg-gray-900" corJogador2="bg-gray-200"
          humanPlayer={humanPlayer} onChangeHumanPlayer={changeHumanPlayer} onNovoJogo={novoJogo} onTrocarModo={trocarModo} />
      </div>
      <div className="order-7 lg:order-2"><TrainingPathCard gameId="produto" /></div>
      {state.modo === 'vs-computador' && (
        <div className="space-y-2 order-6 lg:order-3">
          <DifficultySelector level={difficultyLevel} onChange={setDifficultyLevel} disabled={aiMetrics.isThinking} recommendation={getDifficultyRecommendation('produto', difficultyLevel)}
            canAcceptRecommendation={state.estado !== 'a-jogar'} onAcceptRecommendation={(level) => { setDifficultyLevel(level); acceptDifficultyRecommendation('produto'); }} />
          <div className="text-xs [color:var(--tinta-suave)] flex items-center justify-between">
            <span>{t(aiMetrics.isThinking ? 'A pensar…' : 'Pronto')}</span>
            <span>{t(aiMetrics.usedWasm ? `WASM (${aiMetrics.lastTimeMs.toFixed(0)}ms)` : 'Fallback')}</span>
          </div>
        </div>
      )}
      {state.estado === 'a-jogar' && state.modo === 'vs-computador' && state.jogadorAtual === humanPlayer && (
        <div className="space-y-3 order-4 lg:order-4">
          <TutorPanel game="produto" tutor={tutor} response={tutorResponse} loading={tutor.loading}
            insight="Procura duas peças que criem grupos teus e, se possível, prejudiquem o produto adversário."
            suggestedAction={getSuggestedAction(tutorResponse, hintLevel)} hintLevel={hintLevel} formatMove={formatMove} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 order-3 lg:order-5">
        {score('Pretas', state.pontuacaoPretas, 'bg-gray-900 text-white')}
        {score('Brancas', state.pontuacaoBrancas, 'border-2 [background:var(--painel)] [color:var(--tinta)] [border-color:var(--linha)]')}
      </div>
      {!state.primeiraJogada && state.estado === 'a-jogar' && isVezDoHumano && (
        <div className="rounded-xl p-3 border-2 order-2 lg:order-6 [background:var(--painel)] [border-color:var(--ouro)]">
          <p className="text-sm mb-2 text-center font-medium [color:var(--tinta)]">{msg("Cor a colocar — peças restantes: {0}", [pecasFaltam])}</p>
          <div className="flex justify-center gap-3">
            <button onClick={() => setCorSelecionada('preta')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-all ${corSelecionada === 'preta' ? 'bg-gray-900 text-white ring-2 ring-[var(--ouro)]' : OFF}`}>
              <div className="w-4 h-4 rounded-full bg-gray-900 border border-gray-600"></div>{t("Preta")}</button>
            <button onClick={() => setCorSelecionada('branca')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-all ${corSelecionada === 'branca' ? 'border ring-2 ring-[var(--ouro)] [background:var(--painel)] [color:var(--tinta)] [border-color:var(--tinta-suave)]' : OFF}`}>
              <div className="w-4 h-4 rounded-full bg-gradient-to-br from-indigo-50 to-indigo-200 border-2 border-indigo-400"></div>{t("Branca")}</button>
          </div>
          {state.jogadaEmCurso.pos1 !== null && (
            <div className="mt-2 flex justify-center">
              <button onClick={() => setState(prev => cancelarJogadaEmCurso(prev))} className="text-sm underline [color:var(--perigo)] hover:opacity-80">{t("Cancelar primeira peça")}</button>
            </div>
          )}
        </div>
      )}
      <div className="game-container order-1 lg:order-7">
        <div className="flex justify-center w-full">
          <svg viewBox={`-10 -10 ${BOX.width + 20} ${BOX.height + 20}`} className="w-full h-auto max-w-[400px]">
            <defs>
              <linearGradient id="gradPreta" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#374151" /><stop offset="100%" stopColor="#111827" /></linearGradient>
              <linearGradient id="gradBranca" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#f0f4ff" /><stop offset="50%" stopColor="#e0e7ff" /><stop offset="100%" stopColor="#c7d2fe" />
              </linearGradient>
              <filter id="shadowBranca" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#6366f1" floodOpacity="0.4" /></filter>
            </defs>
            {CELLS.map(renderHex)}
          </svg>
        </div>
        <div className="mt-4 flex justify-center gap-6 text-sm [color:var(--tinta-suave-no-papel)]">
          <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-full bg-gradient-to-br from-gray-700 to-gray-900 border border-gray-600"></div><span>{t("Pretas (J1)")}</span></div>
          <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-full bg-gradient-to-br from-indigo-50 to-indigo-200 border-2 border-indigo-400 shadow-sm shadow-indigo-300"></div><span>{t("Brancas (J2)")}</span></div>
        </div>
        <div className="mt-2 text-center text-sm [color:var(--tinta-suave-no-papel)]">
          {state.estado === 'a-jogar' && (isVezDaIA ? <AiThinking color="var(--jogo-produto)" spinner="var(--jogo-produto)" /> : <>
            {state.primeiraJogada
              ? t('Pretas: coloca a primeira peça (apenas 1 nesta jogada)')
              : msg('{0} — peças por colocar: {1}', [t(state.jogadorAtual === 'jogador1' ? 'Pretas' : 'Brancas'), pecasFaltam])}
            {t(' ')}{t("• Casas livres: ")}{state.casasVazias.length}
          </>)}
        </div>
        <div className="mt-3 rounded-lg p-2 text-xs text-center border [background:color-mix(in_srgb,var(--ouro)_12%,var(--papel))] [border-color:color-mix(in_srgb,var(--ouro)_45%,var(--linha-no-papel))] [color:var(--tinta-no-papel)]">
          <strong>{t("Dica:")}</strong>{t(" Podes colocar peças do adversário para unir os grupos dele e reduzir a pontuação a 0!")}</div>
      </div>
    </GameShell>
  );
}
