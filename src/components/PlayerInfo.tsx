import { useTranslation } from '../i18n/LanguageProvider';
import type { Player, GameMode, GameStatus } from '../types';
import type { DifficultyLevel } from '../ai-core/types';
import type { ExtendedDifficultyLevel } from '../ai-core/difficulty';
import type { DifficultyRecommendation } from '../ai-core/adaptive-difficulty';
import { DifficultySelector } from './DifficultySelector';

export interface AIMetrics { isThinking: boolean; lastDepth: number; lastNodes: number; lastTimeMs: number; lastTTHitRate: number; lastScore: number; fromBook: boolean }

interface PlayerInfoProps<L extends ExtendedDifficultyLevel = DifficultyLevel> {
  modo: GameMode; jogadorAtual: Player; estado: GameStatus;
  nomeJogador1?: string; nomeJogador2?: string; corJogador1?: string; corJogador2?: string;
  /** Em modo vs-computador, qual jogador é humano (e o callback para mudar de lado). */
  humanPlayer?: Player; onChangeHumanPlayer?: (player: Player) => void;
  onNovoJogo: () => void; onTrocarModo: () => void;
  // Props da IA (opcionais)
  difficulty?: L; onChangeDifficulty?: (difficulty: L) => void; maxDifficultyLevel?: L;
  difficultyRecommendation?: DifficultyRecommendation; canAcceptDifficultyRecommendation?: boolean; onAcceptDifficultyRecommendation?: (difficulty: DifficultyLevel) => void;
  aiMetrics?: AIMetrics; aiReady?: boolean;
}

/** Formata com sufixo K/M. */
const formatNumber = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : n.toString();
const SECTION = 'mb-4 pb-4 border-b [border-color:var(--linha)]';
const BOX = 'rounded-[var(--raio-controlo)] border [border-color:var(--linha)]';

export function PlayerInfo<L extends ExtendedDifficultyLevel = DifficultyLevel>({
  modo, jogadorAtual, estado, nomeJogador1 = 'Jogador 1', nomeJogador2 = 'Jogador 2', corJogador1 = 'bg-pink-500', corJogador2 = 'bg-cyan-500',
  humanPlayer = 'jogador1', onChangeHumanPlayer, onNovoJogo, onTrocarModo, difficulty, onChangeDifficulty, maxDifficultyLevel,
  difficultyRecommendation, canAcceptDifficultyRecommendation, onAcceptDifficultyRecommendation, aiMetrics, aiReady = true,
}: PlayerInfoProps<L>) {
  const { t } = useTranslation();
  const jogoTerminado = estado !== 'a-jogar';
  const vsComputador = modo === 'vs-computador';
  const aiSupport = vsComputador && difficulty !== undefined && onChangeDifficulty !== undefined;
  const players = [['jogador1', nomeJogador1, corJogador1, " (1.º)"], ['jogador2', nomeJogador2, corJogador2, " (2.º)"]] as const;
  // Em modo vs-computador, o adversário do humano é o «Computador».
  const nome = (jogador: Player) => vsComputador && jogador !== humanPlayer ? 'Computador' : jogador === 'jogador1' ? nomeJogador1 : nomeJogador2;
  const indicator = ([jogador, , cor]: typeof players[number]) => (
    <div className={`player-indicator min-w-0 justify-center px-2 text-sm sm:px-4 sm:text-base ${cor} text-white ${jogadorAtual === jogador && !jogoTerminado ? 'active' : ''}`}>
      <span className="text-lg">{vsComputador && jogador !== humanPlayer ? '🤖' : '👤'}</span>
      <span>{t(nome(jogador))}</span>
    </div>
  );

  return (
    <div className="rounded-[var(--raio-painel)] border p-4 [background:var(--painel)] [border-color:var(--linha)] [box-shadow:var(--sombra)]">
      <div className={`flex items-center justify-between ${SECTION}`}>
        <span className="text-sm font-medium [color:var(--tinta-suave)]">{t("Modo de jogo:")}</span>
        <button onClick={onTrocarModo} className="text-sm font-semibold transition-colors [color:var(--tinta)] hover:[color:var(--tinta-suave)]">
          {t(vsComputador ? '🤖 vs Computador' : '👥 2 Jogadores')}
        </button>
      </div>
      {vsComputador && onChangeHumanPlayer && (
        <div className={SECTION}>
          <span className="text-sm font-medium block mb-2 [color:var(--tinta-suave)]">{t("Jogar como:")}</span>
          <div className="flex gap-2">
            {players.map(([jogador, nomeJogador, cor, ordem]) => (
              <button key={jogador} onClick={() => onChangeHumanPlayer(jogador)}
                className={`flex-1 py-2 px-3 rounded-[var(--raio-controlo)] text-sm font-medium transition-all ${humanPlayer === jogador
                  ? `${cor} text-white` : 'border [border-color:var(--linha)] [color:var(--tinta-suave)] hover:[border-color:var(--tinta-suave)]'}`}>
                {t(nomeJogador)}{t(ordem)}</button>
            ))}
          </div>
        </div>
      )}
      {aiSupport && (
        <div className={SECTION}>
          <DifficultySelector level={difficulty} onChange={onChangeDifficulty} maxLevel={maxDifficultyLevel} recommendation={difficultyRecommendation}
            canAcceptRecommendation={canAcceptDifficultyRecommendation} onAcceptRecommendation={onAcceptDifficultyRecommendation} />
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 mb-4">
        {indicator(players[0])}
        <span className="text-2xl font-bold [color:var(--tinta-suave)]">{t("VS")}</span>
        {indicator(players[1])}
      </div>
      {!jogoTerminado && (
        <div className={`text-center py-2 ${BOX}`}>
          <p className="[color:var(--tinta)]">
            {aiMetrics?.isThinking ? (
              <span className="flex items-center justify-center gap-2">
                <span className="inline-block w-4 h-4 border-2 rounded-full animate-spin" style={{ borderColor: 'var(--tinta-suave)', borderTopColor: 'transparent' }}></span>{t("A pensar...")}</span>
            ) : <>{t("Vez de: ")}<span className="font-bold">{t(nome(jogadorAtual))}</span></>}
          </p>
        </div>
      )}
      {/* Métricas da IA (só depois de a IA ter jogado) */}
      {aiSupport && aiMetrics && (aiMetrics.lastDepth > 0 || aiMetrics.fromBook) && (
        <div className={`mt-3 p-2 ${BOX}`}>
          <div className="text-xs flex flex-wrap gap-x-3 gap-y-1 justify-center [color:var(--tinta-suave)]">
            {aiMetrics.fromBook ? <span className="font-medium [color:var(--tinta)]">{t("📖 Livro de aberturas")}</span> : <>
              <span title={t("Profundidade de pesquisa")}>🔍 {aiMetrics.lastDepth}</span>
              <span title={t("Nós pesquisados")}>🌳 {formatNumber(aiMetrics.lastNodes)}</span>
              <span title={t("Tempo de cálculo")}>{aiMetrics.lastTimeMs.toFixed(0)}{t("ms")}</span>
              {aiMetrics.lastTTHitRate > 0 && <span title={t("Taxa de acerto da tabela de transposições")}>{t("TT: ")}{(aiMetrics.lastTTHitRate * 100).toFixed(0)}%</span>}
            </>}
          </div>
        </div>
      )}
      {aiSupport && !aiReady && <div className="mt-2 text-center text-xs [color:var(--ouro)]">{t("⏳ A carregar motor de IA...")}</div>}
      <div className="mt-4 flex gap-2">
        <button onClick={onNovoJogo} className="btn btn-primary flex-1 text-sm">{t("🔄 Novo Jogo")}</button>
      </div>
    </div>
  );
}
