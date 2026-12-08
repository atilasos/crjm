import { useTranslation } from '../../i18n/LanguageProvider';
import { useState, useEffect, useRef } from 'react';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core';
import { selectReviewPattern } from '../../ai-core/review-patterns';
import { DifficultySelector } from '../../components/DifficultySelector';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { PlayerInfo } from '../../components/PlayerInfo';
import { TrainingPathCard } from '../../components/TrainingPathCard';
import { CASAS_CENTRAIS } from './types';
import type { GatosCaesState, Posicao } from './types';
import { criarEstadoInicial, colocarPeca, isJogadaValida } from './logic';
import type { GameMode, Player } from '../../types';
import { initAI, computeMove, cancelComputation, terminateAI, GatosCaesV1Adapter, buildQuickReviewItems } from './ai';
import { TutorPanel } from '../../components/game/TutorPanel';
import { useGameOutcome, useTutorSession } from '../../components/game/useGameSession';
import { AiThinking, GameShell, useGameReset } from '../../components/game/GameShell';

const REGRAS = [
  'Tabuleiro 8×8.',
  'Jogadores alternam colocando UMA peça (Gato ou Cão).',
  'Começam os Gatos.',
  'O primeiro Gato deve ser colocado numa das 4 casas centrais.',
  'O primeiro Cão deve ser colocado FORA das casas centrais.',
  'Nunca podes colocar um Gato adjacente (↑↓←→) a um Cão, nem vice-versa.',
  'Ganha quem colocar a ÚLTIMA peça.',
  'Se não tiveres casas legais no teu turno, PERDES.',
];

const formatMove = (move: Posicao) => `L${move.linha + 1} C${move.coluna + 1}`;
const same = (p: Posicao | null | undefined, linha: number, coluna: number) => p?.linha === linha && p.coluna === coluna;

function getSuggestedAction(response: AIResponseV1<Posicao, GatosCaesState> | null, hintLevel: 'H1' | 'H2' | 'H3'): string {
  if (hintLevel === 'H1') return 'Compara primeiro as casas seguras que te deixam mais do que uma resposta no próximo ciclo.';
  if (hintLevel === 'H2') {
    return response?.criticalThreats?.[0]
      ? 'Resolve primeiro a zona em que podes ficar sem respostas e só depois volta ao centro.'
      : 'Procura uma casa segura que mantenha mobilidade e evite encostar cedo à cor oposta.';
  }
  return response?.bestMove
    ? 'Se estiveres indeciso, começa pela casa destacada e confirma que continuas com mais espaço útil do que o adversário.'
    : 'Escolhe a casa que te deixe mais espaço livre à volta e pelo menos uma resposta clara a seguir.';
}

export function GatosCaesGame({ onVoltar }: { onVoltar: () => void }) {
  const { t } = useTranslation();
  const { acceptDifficultyRecommendation, getDifficultyRecommendation, recordAdaptiveDecision } = useGamification();
  const [state, setState] = useState<GatosCaesState>(() => criarEstadoInicial('vs-computador'));
  const [humanPlayer, setHumanPlayer] = useState<Player>('jogador1');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(3);
  const [aiThinking, setAiThinking] = useState(false);
  const hintLevel = 'H3' as const;
  const tutorAdapterRef = useRef<GatosCaesV1Adapter | null>(null);
  const { showWinner, setShowWinner, reviewRewarded, setReviewRewarded } = useGameOutcome({ gameId: 'gatos-caes', state, humanPlayer, level: difficulty });

  useEffect(() => {
    initAI();
    tutorAdapterRef.current = new GatosCaesV1Adapter();
    return () => { cancelComputation(); terminateAI(); tutorAdapterRef.current = null; };
  }, []);

  // Jogada do computador (a ref evita pedidos concorrentes).
  const aiComputingRef = useRef(false);
  useEffect(() => {
    if (state.modo !== 'vs-computador' || state.jogadorAtual === humanPlayer || state.estado !== 'a-jogar' || aiComputingRef.current) return;
    let cancelled = false;
    aiComputingRef.current = true;
    setAiThinking(true);
    void (async () => {
      await new Promise(resolve => setTimeout(resolve, 300)); // pequena pausa para a jogada se ver
      if (cancelled) return;
      try {
        const { move } = await computeMove(state, difficulty);
        if (!cancelled && move) setState(prev => colocarPeca(prev, move));
      } catch (error) {
        console.error('[GatosCaes] AI computation error:', error);
      } finally {
        if (!cancelled) { aiComputingRef.current = false; setAiThinking(false); }
      }
    })();
    return () => { cancelled = true; cancelComputation(); aiComputingRef.current = false; setAiThinking(false); };
  }, [state, humanPlayer, difficulty]);

  const isVezDoHumano = state.estado === 'a-jogar' && (state.modo === 'dois-jogadores' || state.jogadorAtual === humanPlayer);
  const tutor = useTutorSession({
    gameId: 'gatos-caes', state, humanPlayer, level: difficulty,
    enabled: state.modo === 'vs-computador' && isVezDoHumano && !aiThinking,
    compute: () => tutorAdapterRef.current?.compute({
      version: '1.0', requestId: `gatos-tutor-${Date.now()}`, gameId: 'gatos-caes', mode: 'tutor', level: difficulty, state, locale: 'pt-PT',
    }) ?? null,
    cancel: () => tutorAdapterRef.current?.cancel(),
  });
  const tutorResponse = tutor.response;
  const criticalThreat = tutor.criticalThreat;

  const handleCellClick = (pos: Posicao) => {
    if (state.estado !== 'a-jogar' || (state.modo === 'vs-computador' && state.jogadorAtual !== humanPlayer) || !isJogadaValida(state, pos)) return;
    if (tutor.current && state.modo === 'vs-computador') {
      const successful = tutor.current.topMoves.some(({ move }) => same(move, pos.linha, pos.coluna));
      recordAdaptiveDecision('gatos-caes', { successful, usedHint: tutor.thinking.usedHint });
    }
    setState(prev => colocarPeca(prev, pos));
  };
  const { novoJogo, trocarModo, changeHumanPlayer } = useGameReset({
    gameId: 'gatos-caes', modo: state.modo, setHumanPlayer,
    restart: (modo: GameMode) => { setState(criarEstadoInicial(modo)); setShowWinner(false); tutor.reset(); },
  });

  const valida = (l: number, c: number) => state.jogadasValidas.some(j => same(j, l, c));
  const getCelulaClasses = (l: number, c: number): string => {
    const celula = state.tabuleiro[l]?.[c] ?? 'vazia';
    const fundo = celula !== 'vazia' ? 'bg-gray-50' : CASAS_CENTRAIS.some(p => same(p, l, c)) ? 'bg-amber-200' : 'bg-gray-100';
    const jogada = valida(l, c) ? 'ring-3 ring-green-400 bg-green-100 cursor-pointer hover:bg-green-200' : celula === 'vazia' ? 'cursor-not-allowed opacity-70' : '';
    const tutorRing = tutor.showSolution && same(tutorResponse?.bestMove, l, c) ? 'ring-4 ring-amber-400 ring-offset-2 ring-offset-white'
      : same(criticalThreat?.counterMove, l, c) ? 'ring-4 ring-rose-400 ring-offset-2 ring-offset-white' : '';
    return `aspect-square rounded-md flex items-center justify-center transition-all duration-200 text-3xl md:text-4xl ${fundo} ${jogada} ${tutorRing}`;
  };
  const isVezDaIA = state.modo === 'vs-computador' && state.estado === 'a-jogar' && (state.jogadorAtual !== humanPlayer || aiThinking);

  return (
    <GameShell gameId="gatos-caes" titulo="Gatos & Cães" regras={REGRAS} onVoltar={onVoltar} state={state} names={['Gatos', 'Cães']} humanPlayer={humanPlayer}
      showWinner={showWinner} onCloseWinner={() => setShowWinner(false)} onNovoJogo={novoJogo}
      review={{
        description: 'Revê os momentos em que perdeste mais espaço e experimenta a alternativa sugerida.', items: buildQuickReviewItems(tutor.history),
        pattern: selectReviewPattern('gatos-caes', tutor.history.at(-1) ?? tutorResponse), rewarded: reviewRewarded, onRewarded: () => setReviewRewarded(true),
      }}>
      {/* Controlos de pré-jogo — em mobile ficam depois do tabuleiro */}
      <div className="order-2 lg:order-1 flex flex-col gap-4">
        <PlayerInfo modo={state.modo} jogadorAtual={state.jogadorAtual} estado={state.estado} nomeJogador1="Gatos" nomeJogador2="Cães" corJogador1="bg-orange-500" corJogador2="bg-blue-500"
          humanPlayer={humanPlayer} onChangeHumanPlayer={changeHumanPlayer} onNovoJogo={novoJogo} onTrocarModo={trocarModo} />
        <TrainingPathCard gameId="gatos-caes" />
        {state.modo === 'vs-computador' && (
          <DifficultySelector level={difficulty} onChange={setDifficulty} disabled={aiThinking} recommendation={getDifficultyRecommendation('gatos-caes', difficulty)}
            canAcceptRecommendation={state.estado !== 'a-jogar'} onAcceptRecommendation={(level) => { setDifficulty(level); acceptDifficultyRecommendation('gatos-caes'); }} />
        )}
      </div>
      {/* Tabuleiro — primeiro em mobile (above the fold) */}
      <div className="game-container order-1 lg:order-2">
        <div className="aspect-square max-w-md mx-auto">
          <div className="grid grid-cols-8 gap-1 h-full bg-amber-900 p-2 rounded-xl">
            {state.tabuleiro.map((linha, l) => linha.map((celula, c) => (
              <button key={`${l}-${c}`} onClick={() => handleCellClick({ linha: l, coluna: c })} className={getCelulaClasses(l, c)} disabled={!valida(l, c)}>
                {celula === 'gato' && <span className="drop-shadow-lg select-none">🐱</span>}
                {celula === 'cao' && <span className="drop-shadow-lg select-none">🐶</span>}
              </button>
            )))}
          </div>
        </div>
        <div className="mt-4 flex flex-col items-center gap-2 text-sm [color:var(--tinta-suave-no-papel)]">
          <div className="flex justify-center gap-6">
            <div className="flex items-center gap-2"><span className="text-2xl">🐱</span><span>{t("Gatos (J1): ")}{state.totalGatos}</span></div>
            <div className="flex items-center gap-2"><span className="text-2xl">🐶</span><span>{t("Cães (J2): ")}{state.totalCaes}</span></div>
          </div>
          <div className="flex items-center gap-2 text-xs"><div className="w-4 h-4 bg-amber-200 rounded border"></div><span>{t("Casas centrais (1.º Gato)")}</span></div>
        </div>
        <div className="mt-2 text-center text-sm [color:var(--tinta-suave-no-papel)]">
          {state.estado === 'a-jogar' && (isVezDaIA ? <AiThinking /> : <>
            {t(state.jogadorAtual === 'jogador1'
              ? !state.primeiroGatoColocado ? 'Coloca o primeiro Gato numa casa central (amarela)' : 'Coloca um Gato (não pode ser adjacente a Cães)'
              : !state.primeiroCaoColocado ? 'Coloca o primeiro Cão fora das casas centrais' : 'Coloca um Cão (não pode ser adjacente a Gatos)')}
            {t(' ')}{t("• Jogadas disponíveis: ")}{state.jogadasValidas.length}
          </>)}
        </div>
      </div>
      {state.estado === 'a-jogar' && state.modo === 'vs-computador' && isVezDoHumano && (
        <div className="order-3 space-y-3">
          <TutorPanel game="gatos-caes" tutor={tutor} response={tutorResponse} loading={tutor.loading}
            insight="Procura uma casa que te deixe várias respostas simples para o turno seguinte."
            suggestedAction={getSuggestedAction(tutorResponse, hintLevel)} hintLevel={hintLevel} formatMove={formatMove}
            showAlternative={false} railTone="tinta" softThreatLabel />
        </div>
      )}
    </GameShell>
  );
}
