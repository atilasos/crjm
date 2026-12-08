import type { ComponentType, ReactNode } from 'react';
import type { Player } from '../types';
import type { GameId } from './protocol';
import { fromNetworkYState } from './game-protocol';
import { AtariGoBoard, DominorioBoard, FaiscaBoard, GatosCaesBoard, NexBoard, ProdutoBoard, QuelhasBoard, YTournamentBoard } from './GameBoards';

const SEAT_BOARDS: Partial<Record<GameId, ComponentType<any>>> = {
  'gatos-caes': GatosCaesBoard, dominorio: DominorioBoard, quelhas: QuelhasBoard, produto: ProdutoBoard, 'atari-go': AtariGoBoard, nex: NexBoard,
};
const noop = () => {};

/** Tabuleiro de torneio de qualquer jogo. Sem `onMove`, fica só de leitura (espectador). */
export function TournamentBoard({ gameId, state, gameNumber, player1Name, player2Name, myRole = 'jogador1', isMyTurn = false, onMove, boardKey, fallback = null }: {
  gameId: GameId; state: unknown; gameNumber: number; player1Name: string; player2Name: string;
  myRole?: Player; isMyTurn?: boolean; onMove?: (move: any) => void; boardKey?: string; fallback?: ReactNode;
}) {
  const play = onMove ? { myRole, onMove } : {};
  if (gameId === 'y') return <YTournamentBoard state={fromNetworkYState(state)} gameNumber={gameNumber} player1Name={player1Name} player2Name={player2Name} {...(onMove ? { ...play, interactive: isMyTurn } : {})} />;
  if (gameId === 'faisca') return <FaiscaBoard key={boardKey} state={state as any} interactive={!!onMove && isMyTurn} {...play} onMove={onMove ?? noop} />;
  const Board = SEAT_BOARDS[gameId];
  if (!Board) return <>{fallback}</>;
  return <Board state={state} isMyTurn={!!onMove && isMyTurn} myRole={onMove ? myRole : 'jogador1'} onMove={onMove ?? noop}
    {...(onMove && gameId === 'quelhas' ? { onSwap: () => onMove({ swap: true }) } : {})} />;
}
