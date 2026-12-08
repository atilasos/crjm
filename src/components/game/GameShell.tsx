import type { ComponentProps, ReactNode } from 'react';
import type { GameId } from '../../games/catalog';
import { useTranslation } from '../../i18n/LanguageProvider';
import type { GameMode, GameStatus, Player } from '../../types';
import { GameLayout } from '../GameLayout';
import { useGamification } from '../gamification/GamificationProvider';
import { WinnerAnnouncement } from '../WinnerAnnouncement';
import { QuickReviewSection } from './QuickReviewSection';

type ReviewProps = Omit<ComponentProps<typeof QuickReviewSection>, 'gameId'>;
interface ShellState { modo: GameMode; estado: GameStatus }

/**
 * Moldura comum das páginas de jogo: layout com regras, coluna do jogo (os filhos, pela ordem
 * de cada jogo), revisão rápida no fim da partida e anúncio do vencedor.
 */
export function GameShell({ gameId, titulo, regras, onVoltar, state, names, humanPlayer, showWinner, onCloseWinner, onNovoJogo, winnerDetail, review, children }: {
  gameId: GameId; titulo: string; regras: string[]; onVoltar: () => void; state: ShellState; names: [string, string]; humanPlayer: Player;
  showWinner: boolean; onCloseWinner: () => void; onNovoJogo: () => void; winnerDetail?: string;
  review?: ReviewProps & { gameId?: ComponentProps<typeof QuickReviewSection>['gameId'] }; children: ReactNode;
}) {
  return (
    <GameLayout gameId={gameId} titulo={titulo} regras={regras} onVoltar={onVoltar}>
      <div className="flex flex-col gap-4">
        {children}
        {review && state.estado !== 'a-jogar' && review.items.length > 0 && <QuickReviewSection gameId={(review.gameId ?? gameId) as ComponentProps<typeof QuickReviewSection>['gameId']} {...review} />}
      </div>
      {showWinner && (
        <WinnerAnnouncement estado={state.estado} modo={state.modo} nomeJogador1={names[0]} nomeJogador2={names[1]} humanoEhJogador1={humanPlayer === 'jogador1'}
          detalhe={winnerDetail} onFechar={onCloseWinner} onNovoJogo={onNovoJogo} />
      )}
    </GameLayout>
  );
}

/** Indicador «IA a pensar…» com a cor do jogo. */
export function AiThinking({ color = 'var(--tinta-no-papel)', spinner = 'var(--tinta-suave-no-papel)' }: { color?: string; spinner?: string }) {
  const { t } = useTranslation();
  return (
    <span className="flex items-center justify-center gap-2 font-medium" style={{ color }}>
      <span className="inline-block w-4 h-4 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: spinner, borderTopColor: 'transparent' }}></span>{t("IA a pensar…")}
    </span>
  );
}

/**
 * Reinícios comuns: novo jogo (mesmo modo; volta a abrir a sessão adaptativa), troca de modo
 * (o humano volta a ser o jogador 1) e troca de lado contra o computador.
 */
export function useGameReset<M extends GameMode>({ gameId, modo, restart, setHumanPlayer, adaptiveReset = true, resetHumanOnModeSwitch = true }: {
  gameId: GameId; modo: M; restart: (modo: GameMode) => void; setHumanPlayer: (player: Player) => void; adaptiveReset?: boolean; resetHumanOnModeSwitch?: boolean;
}) {
  const { resetAdaptiveSession } = useGamification();
  return {
    novoJogo: () => { restart(modo); if (adaptiveReset) resetAdaptiveSession(gameId); },
    trocarModo: () => { restart(modo === 'vs-computador' ? 'dois-jogadores' : 'vs-computador'); if (resetHumanOnModeSwitch) setHumanPlayer('jogador1'); },
    changeHumanPlayer: (player: Player) => { setHumanPlayer(player); restart('vs-computador'); },
  };
}
