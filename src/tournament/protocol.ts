/**
 * Protocolo cliente ↔ servidor do modo campeonato (alinhado com CLIENT-INTEGRATION_NEW.md).
 *
 * Dupla eliminação: todos começam na Winners Bracket; a 1.ª derrota leva à Losers Bracket e a
 * 2.ª elimina. Final: vencedor da Winners vs vencedor da Losers (com possível «reset» se o da
 * Losers ganhar). Cada confronto é «melhor de 3», alternando quem começa.
 */
import type { GameId } from '../games/catalog';
export type { GameId } from '../games/catalog';
export { GAME_NAMES } from '../games/catalog';

// ============================================================================
// Tipos base
// ============================================================================

export type PlayerStatus = 'active' | 'suspended' | 'eliminated';

/** Sem código de reconexão: os jogadores difundidos a todos nunca levam códigos. */
export interface Player { id: string; name: string; classId?: string; isOnline: boolean; isBot?: boolean; status?: PlayerStatus }

export type BracketType = 'winners' | 'losers';
/** registration: inscrições abertas · running: a decorrer · finished: terminado. */
export type TournamentPhase = 'registration' | 'running' | 'finished';
/** waiting: à espera que ambos estejam prontos · playing: jogo a decorrer · finished: confronto terminado. */
export type MatchPhase = 'waiting' | 'playing' | 'finished';
export interface MatchScore { player1Wins: number; player2Wins: number }
type Role = 'player1' | 'player2';
type MatchPlayer = Pick<Player, 'id' | 'name' | 'classId'> | null;
type SpectatorBracket = BracketType | 'grandFinal' | 'grandFinalReset';

interface MatchBase {
  id: string; round: number; bracket: BracketType; player1: MatchPlayer; player2: MatchPlayer;
  score: MatchScore; phase: MatchPhase; winnerId: string | null;
  /** Brackets pré-planeados: número sequencial da partida (Jogo #1, #2…). */
  matchNumber?: number;
  /** «Vencedor do Jogo #X» ou «Vencedor: Maria vs Joana» (jogadores 1 e 2). */
  sourceLabel1?: string; sourceLabel2?: string;
  /** 'bye' = isenção; 'forfeit' = vitória por falta. */
  result?: 'normal' | 'bye' | 'forfeit' | null;
}

/** Sumário de match para listagem (usado em tournament_state_update) */
export interface MatchSummary extends MatchBase {}

/** Match completo (usado em match_assigned) */
export interface Match extends MatchBase {
  bestOf: number; currentGame: number; whoStartsCurrentGame: Role;
  /** Partidas de origem dos jogadores 1 e 2. */
  sourceMatch1?: number | null; sourceMatch2?: number | null;
  /** Próxima partida se ganhar / se perder (losers bracket). */
  nextMatchIfWin?: number | null; nextMatchIfLose?: number | null;
  /** Cada jogador carregou em «Estou pronto» para o jogo atual. */
  player1Ready?: boolean; player2Ready?: boolean;
}

/** Estado do torneio conforme CLIENT-INTEGRATION_NEW */
export interface TournamentState {
  tournamentId: string; gameId: GameId; phase: TournamentPhase; players: Player[];
  winnersMatches: MatchSummary[]; losersMatches: MatchSummary[]; grandFinal: MatchSummary | null; grandFinalReset: MatchSummary | null;
  championId: string | null; championName: string | null;
}

// ============================================================================
// Mensagens do Cliente → Servidor
// ============================================================================

export interface JoinTournamentMessage {
  type: 'join_tournament'; gameId: GameId; playerName: string; classId?: string;
  /** Para reconexão. */
  playerId?: string;
  /** Identificador aleatório da sessão do cliente (ver RejoinTournamentMessage). */
  deviceId?: string;
}
export interface ReadyForMatchMessage {
  type: 'ready_for_match'; matchId: string;
  /** Jogo para o qual o aluno está pronto; pedidos sem número (clientes antigos) ou de outro jogo são ignorados. */
  gameNumber: number;
}
/** Jogada genérica – o payload (`move`) depende do jogo. */
export interface SubmitMoveMessage { type: 'submit_move'; matchId: string; gameNumber: number; move: unknown }
export interface LeaveTournamentMessage { type: 'leave_tournament' }
export interface RejoinTournamentMessage {
  type: 'rejoin_tournament'; reconnectionCode: string;
  /** Reentrada automática depois de uma queda: não tira o lugar a outro dispositivo ligado. */
  auto?: boolean;
  /** Identificador aleatório da sessão do cliente (o mesmo em todas as reentradas). */
  deviceId?: string;
}

export type ClientMessage = JoinTournamentMessage | RejoinTournamentMessage | ReadyForMatchMessage | SubmitMoveMessage | LeaveTournamentMessage;

// ============================================================================
// Mensagens do Servidor → Cliente
// ============================================================================

export interface WelcomeMessage { type: 'welcome'; playerId: string; playerName: string; tournamentId: string; tournamentState: TournamentState; reconnectionCode: string }
export interface TournamentStateUpdateMessage extends TournamentState { type: 'tournament_state_update' }
export interface MatchAssignedMessage { type: 'match_assigned'; match: Match; yourRole: Role; opponentName: string }
export interface GameStartMessage { type: 'game_start'; matchId: string; gameNumber: number; youStart: boolean; initialState: unknown; yourRole: Role }
export interface GameStateUpdateMessage {
  type: 'game_state_update'; matchId: string; gameNumber: number; gameState: unknown; yourTurn: boolean; lastMove?: unknown; lastMoveBy?: Role;
}
export interface GameEndMessage {
  type: 'game_end'; matchId: string; gameNumber: number; winnerId: string | null; winnerRole: Role | null; isDraw: boolean; finalState: unknown; matchScore: MatchScore;
}
export interface MatchEndMessage {
  type: 'match_end'; matchId: string; winnerId: string; winnerName: string; finalScore: MatchScore; youWon: boolean; nextMatchId?: string;
  nextBracket?: 'winners' | 'losers' | 'champion' | 'eliminated' | 'grandFinalReset'; eliminatedFromTournament: boolean;
}
export interface TournamentEndMessage {
  type: 'tournament_end'; tournamentId: string; championId: string; championName: string;
  finalStandings: Array<{ rank: number; playerId: string; playerName: string }>;
}
export interface ErrorMessage { type: 'error'; code: string; message: string }
export interface InfoMessage { type: 'info'; message: string }

interface ActiveGameSummary {
  gameId: GameId; matchId: string; bracket: SpectatorBracket; round: number; player1Name: string; player2Name: string; score: MatchScore; gameNumber: number;
}
/** Atualização de estado de jogo para espectadores */
export interface SpectatorGameStateMessage extends ActiveGameSummary { type: 'spectator_game_state'; gameState: unknown; whoseTurn: Role | null }
/** Quem já carregou em «Estou pronto» para o próximo jogo do confronto. */
export interface ReadyStateMessage {
  type: 'ready_state'; matchId: string; gameNumber: number; player1Ready: boolean; player2Ready: boolean;
  /** O servidor anulou o «pronto» (pausa ou pedido de outro jogo): o cliente volta a mostrar o botão. */
  reset?: boolean;
}
/** Lista de jogos em curso disponíveis para observar */
export interface ActiveGamesListMessage {
  type: 'active_games_list';
  /** Identifies the tournament whose list is replaced, including an empty list. */
  gameId?: GameId;
  games: ActiveGameSummary[];
}

export type ServerMessage =
  | WelcomeMessage | TournamentStateUpdateMessage | MatchAssignedMessage | GameStartMessage | GameStateUpdateMessage | GameEndMessage
  | MatchEndMessage | TournamentEndMessage | ErrorMessage | InfoMessage | SpectatorGameStateMessage | ActiveGamesListMessage | ReadyStateMessage;

/** Converte TournamentStateUpdateMessage em TournamentState (só os campos do estado). */
export function tournamentStateFromUpdate(msg: TournamentStateUpdateMessage): TournamentState {
  const { tournamentId, gameId, phase, players, winnersMatches, losersMatches, grandFinal, grandFinalReset, championId, championName } = msg;
  return { tournamentId, gameId, phase, players, winnersMatches, losersMatches, grandFinal, grandFinalReset, championId, championName };
}
