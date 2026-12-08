/**
 * Servidor de torneios WebSocket usando Bun.
 *
 * Para executar:
 *   bun run src/server/tournament-server.ts
 *
 * Para expor via túnel (ngrok ou cloudflare):
 *   ngrok http 4000
 *   -- ou --
 *   cloudflared tunnel --url http://localhost:4000
 */

import type { ServerWebSocket } from 'bun';
import { isIntegrationPreview } from '../games/catalog';
import { isLocale, localeOrDefault } from '../i18n/locale';
import type { ClientMessage, ServerMessage, GameId } from '../tournament/protocol';
import {
  createTournament,
  addPlayer,
  removePlayer,
  startTournament,
  setPlayerReady,
  startGame,
  recordMove,
  endGame,
  processMatchResult,
  toTournamentState,
  handlePlayerDisconnect,
  findPlayerByCode,
  reactivatePlayer,
  resumeMatch,
  eliminatePlayer,
  suspendPlayer,
  findActiveMatchForPlayer,
  restartCurrentGame,
  restartMatch,
  getActiveMatchesWithGameState,
  exportTournament,
  importTournament,
  scheduleMatches,
  toProtocolMatch,
  computeStandings,
  type MatchOutcome,
  type Tournament,
  type TournamentMatch,
  type TournamentExport,
} from './tournament-engine';
import {
  createGameState,
  applyGameMove,
  isValidGameMove,
  isGameFinished,
  getGameWinner,
  isGameSupported,
  getCurrentGamePlayer,
} from './game-adapter';
import { getAdminPageHtml } from './admin-page';
import { adminChallengeHeaders, adminSessionCookie, isAdminAuthorized } from './admin-auth';
import { ClassStore } from './class-store';
import { requiredRouteCapture } from './route-captures';

// ============================================================================
// Configuração e estado global
// ============================================================================

const PORT = parseInt(process.env.PORT || '4000', 10);
const adminKeyFromEnv = process.env.ADMIN_KEY?.trim();
if (!adminKeyFromEnv) {
  throw new Error('ADMIN_KEY must be set before starting the tournament server');
}
const ADMIN_KEY = adminKeyFromEnv;
const classStore = new ClassStore(process.env.CLASS_STORE_PATH || 'data/classes.json');

interface ClientData {
  playerId: string | null;
  tournamentId: string | null;
  isPrivilegedSpectator: boolean;
  /** Identificador da sessão do cliente que ocupa o lugar (para reentradas automáticas). */
  deviceId?: string;
}
type Socket = ServerWebSocket<ClientData>;
type Seat = 'player1' | 'player2';

/** Um torneio por jogo de cada vez. */
const tournaments = new Map<GameId, Tournament>();
const playerSockets = new Map<string, Socket>();
/** Conexões de espectadores/admin que recebem updates. */
const spectatorSockets = new Set<Socket>();

interface LogEntry {
  timestamp: Date;
  type: 'info' | 'game' | 'match' | 'error';
  tournamentId?: string;
  matchId?: string;
  message: string;
  data?: unknown;
}
const eventLog: LogEntry[] = [];

function log(entry: Omit<LogEntry, 'timestamp'>): void {
  const fullEntry = { ...entry, timestamp: new Date() };
  eventLog.push(fullEntry);
  if (eventLog.length > 1000) eventLog.shift(); // só os últimos 1000 eventos
  console.log(`[${fullEntry.type.toUpperCase()}] ${fullEntry.message}`);
}

// ============================================================================
// Comunicação
// ============================================================================

function sendToSocket(socket: Socket, message: ServerMessage): void {
  try {
    socket.send(JSON.stringify(message));
  } catch (e) {
    console.error('Erro ao enviar mensagem:', e);
  }
}

function sendToPlayer(playerId: string, message: ServerMessage): void {
  const socket = playerSockets.get(playerId);
  if (socket) sendToSocket(socket, message);
}

const sendError = (socket: Socket, code: string, message: string) => sendToSocket(socket, { type: 'error', code, message });
const sendInfo = (target: Socket | string, message: string) =>
  typeof target === 'string' ? sendToPlayer(target, { type: 'info', message }) : sendToSocket(target, { type: 'info', message });

const newSocketId = () => `${Date.now()}-${Math.random()}`;
const opponentOf = (match: TournamentMatch, playerId: string) =>
  match.player1?.id === playerId ? match.player2?.id : match.player1?.id;
const seatOf = (match: TournamentMatch, playerId: string | undefined): Seat => (match.player1?.id === playerId ? 'player1' : 'player2');

function bracketOf(tournament: Tournament, match: TournamentMatch) {
  if (tournament.grandFinalReset?.id === match.id) return 'grandFinalReset' as const;
  if (tournament.grandFinal?.id === match.id) return 'grandFinal' as const;
  return match.bracket;
}

const matchSummary = (tournament: Tournament, match: TournamentMatch) => ({
  bracket: bracketOf(tournament, match),
  round: match.round,
  player1Name: match.player1?.name || 'TBD',
  player2Name: match.player2?.name || 'TBD',
  score: match.score,
});

function sendActiveGamesListToSocket(socket: Socket, tournament: Tournament): void {
  sendToSocket(socket, {
    type: 'active_games_list',
    gameId: tournament.gameId,
    games: getActiveMatchesWithGameState(tournament).map(({ match }) => ({
      gameId: tournament.gameId,
      matchId: match.id,
      ...matchSummary(tournament, match),
      gameNumber: match.currentGame,
    })),
  });
}

function sendSpectatorGameStateToSocket(socket: Socket, tournament: Tournament, match: TournamentMatch): void {
  if (!match.gameState || match.phase !== 'playing') return;
  sendToSocket(socket, {
    type: 'spectator_game_state',
    gameId: tournament.gameId,
    matchId: match.id,
    gameNumber: match.currentGame,
    gameState: match.gameState,
    ...matchSummary(tournament, match),
    whoseTurn: match.whoseTurn,
  });
}

function broadcastToTournament(tournament: Tournament, message: ServerMessage): void {
  for (const player of tournament.players) if (player.isConnected) sendToPlayer(player.id, message);
}

/** Sockets ligados de jogadores do torneio (exceto `skip`) e depois espectadores/admin. */
function* audience(tournament: Tournament, skip: (playerId: string) => boolean = () => false): Generator<Socket> {
  for (const player of tournament.players) {
    const socket = player.isConnected && !skip(player.id) ? playerSockets.get(player.id) : undefined;
    if (socket) yield socket;
  }
  yield* spectatorSockets;
}

function broadcastTournamentState(tournament: Tournament): void {
  broadcastToTournament(tournament, { type: 'tournament_state_update', ...toTournamentState(tournament) });
  for (const socket of audience(tournament)) sendActiveGamesListToSocket(socket, tournament);
}

/** Estado de um jogo para todos (exceto os do próprio match, que já recebem game_state_update). */
function broadcastSpectatorGameState(tournament: Tournament, match: TournamentMatch): void {
  if (!match.gameState || match.phase !== 'playing') return;
  const inMatch = (id: string) => id === match.player1?.id || id === match.player2?.id;
  for (const socket of audience(tournament, inMatch)) sendSpectatorGameStateToSocket(socket, tournament, match);
}

/** Envia `build(seat, playerId, opponentName)` a cada lugar ocupado do confronto. */
function toSeats(match: TournamentMatch, build: (seat: Seat, opponentName: string | undefined) => ServerMessage | ServerMessage[]): void {
  for (const [seat, player, opponent] of [['player1', match.player1, match.player2], ['player2', match.player2, match.player1]] as const) {
    if (!player) continue;
    const messages = build(seat, opponent?.name);
    for (const message of Array.isArray(messages) ? messages : [messages]) sendToPlayer(player.id, message);
  }
}

const matchAssigned = (match: TournamentMatch, yourRole: Seat, opponentName: string): ServerMessage =>
  ({ type: 'match_assigned', match: toProtocolMatch(match), yourRole, opponentName });

/** Envia match_assigned aos dois jogadores de cada novo confronto. */
function dispatchMatches(matches: TournamentMatch[]): void {
  for (const match of matches) {
    if (match.phase !== 'finished') toSeats(match, (seat, opp) => matchAssigned(match, seat, opp || 'A aguardar adversário...'));
  }
}

function readyStateMessage(match: TournamentMatch, reset = false): ServerMessage {
  return {
    type: 'ready_state',
    matchId: match.id,
    gameNumber: match.currentGame,
    player1Ready: match.player1Ready,
    player2Ready: match.player2Ready,
    ...(reset ? { reset: true } : {}),
  };
}

/** Diz aos dois jogadores quem já está pronto para o próximo jogo. */
const sendReadyState = (match: TournamentMatch, reset = false) => toSeats(match, () => readyStateMessage(match, reset));

const gameStateUpdate = (match: TournamentMatch, yourTurn: boolean, extra: { lastMove?: unknown } = {}): ServerMessage => ({
  type: 'game_state_update', matchId: match.id, gameNumber: match.currentGame, gameState: match.gameState, yourTurn, ...extra,
});

/** Associa o socket ao jogador (e remove-o dos espectadores). */
function bindSocket(socket: Socket, playerId: string, tournamentId: string, deviceId?: string): void {
  socket.data.playerId = playerId;
  socket.data.deviceId = deviceId;
  socket.data.tournamentId = tournamentId;
  playerSockets.set(playerId, socket);
  spectatorSockets.delete(socket);
}

function welcome(socket: Socket, tournament: Tournament, player: { id: string; name: string; reconnectionCode: string }): void {
  sendToSocket(socket, {
    type: 'welcome',
    playerId: player.id,
    playerName: player.name,
    tournamentId: tournament.id,
    tournamentState: toTournamentState(tournament),
    reconnectionCode: player.reconnectionCode,
  });
}

// ============================================================================
// Handlers de mensagens
// ============================================================================

function handleJoinTournament(socket: Socket, gameId: GameId, playerName: string, classId?: string, deviceId?: string): void {
  if (!isGameSupported(gameId)) {
    return sendError(socket, 'UNSUPPORTED_GAME', `O jogo ${gameId} ainda não é suportado no modo campeonato.`);
  }

  let tournament = tournaments.get(gameId);
  if (!tournament) {
    tournament = createTournament(gameId);
    tournaments.set(gameId, tournament);
    log({ type: 'info', tournamentId: tournament.id, message: `Novo torneio criado para ${gameId}` });
  }

  if (tournament.phase !== 'registration') {
    return sendError(socket, 'REGISTRATION_CLOSED', 'As inscrições para este torneio já estão fechadas.');
  }

  const player = addPlayer(tournament, playerName, classId, newSocketId());
  if (!player) return sendError(socket, 'JOIN_FAILED', 'Não foi possível entrar no torneio.');

  bindSocket(socket, player.id, tournament.id, deviceId);
  log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${playerName} (${player.id}) inscrito` });
  welcome(socket, tournament, player);
  broadcastTournamentState(tournament);
  sendInfo(socket, `Bem-vindo ao campeonato de ${gameId}! O teu código de reconexão é: ${player.reconnectionCode}`);
}

function handleRejoinTournament(socket: Socket, reconnectionCode: string, automatic = false, deviceId?: string): void {
  const normalizedCode = reconnectionCode.toUpperCase().trim();

  let tournament: Tournament | undefined;
  let player: ReturnType<typeof findPlayerByCode> = null;
  for (const t of tournaments.values()) {
    player = findPlayerByCode(t, normalizedCode);
    if (player) { tournament = t; break; }
  }

  if (!tournament || !player) return sendError(socket, 'INVALID_CODE', 'Código de reconexão inválido.');
  if (player.status === 'eliminated') return sendError(socket, 'PLAYER_ELIMINATED', 'Este jogador foi eliminado do torneio.');

  const existingSocket = playerSockets.get(player.id);
  // Um tablet antigo que recupera a rede não tira o lugar ao dispositivo que o aluno está a usar.
  // O mesmo dispositivo pode sempre voltar (a ligação antiga pode estar morta sem o servidor saber).
  const otherDevice = !deviceId || existingSocket?.data.deviceId !== deviceId;
  if (automatic && existingSocket && existingSocket !== socket && existingSocket.readyState === 1 && otherDevice) {
    return sendError(socket, 'SEAT_TAKEN', 'Este código está a ser usado noutro dispositivo.');
  }
  if (existingSocket) {
    try { existingSocket.close(4001, 'Reconexão de outro dispositivo'); } catch { /* já fechado */ }
    playerSockets.delete(player.id);
  }

  player.isConnected = false;
  const reactivated = reactivatePlayer(tournament, player.id, newSocketId());
  const resumedMatchId = reactivated.resumedMatchId ?? findActiveMatchForPlayer(tournament, player.id)?.id ?? null;

  bindSocket(socket, player.id, tournament.id, deviceId);
  log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${player.name} reconectou usando código ${normalizedCode}` });
  welcome(socket, tournament, player);

  const match = resumedMatchId ? tournament.matchById.get(resumedMatchId) : undefined;
  if (!resumedMatchId) {
    sendInfo(socket, 'Voltaste ao campeonato! A aguardar próximo match...');
  } else if (match) {
    const opponentId = opponentOf(match, player.id);
    const opponent = opponentId ? tournament.playerById.get(opponentId) : null;
    const mySeat = seatOf(match, player.id);
    const playing = match.phase === 'playing' && match.gameState;

    if (!(opponent?.isConnected && playerSockets.has(opponentId!))) {
      // reactivatePlayer retomou o match: voltar a pausá-lo até o adversário regressar.
      match.isPaused = true;
      match.pausedAt = new Date();
      match.pausedByPlayerId = opponentId ?? null;
      // A pausa fica registada em quem falta, não em quem já voltou.
      if (opponent && opponent.status !== 'eliminated') opponent.suspendedMatchId = resumedMatchId;

      sendInfo(socket, 'Voltaste ao campeonato! O teu adversário ainda não está conectado. A aguardar...');
      sendToSocket(socket, matchAssigned(match, mySeat, opponent?.name ?? 'Adversário desconectado'));
      // Recovery also returns the board while waiting for the other device.
      if (playing) sendToSocket(socket, gameStateUpdate(match, false));
      log({ type: 'match', tournamentId: tournament.id, matchId: resumedMatchId, message: `${player.name} voltou mas adversário ainda está desconectado` });
    } else {
      // Ambos ligados: retomar sempre (ex.: depois de importar, nenhum tinha a pausa registada).
      resumeMatch(tournament, match.id);
      player.suspendedMatchId = null;
      if (opponent.suspendedMatchId === match.id) opponent.suspendedMatchId = null;

      sendInfo(socket, 'Voltaste ao teu match! O jogo vai continuar.');
      sendInfo(opponentId!, `O teu adversário ${player.name} voltou! O jogo vai continuar.`);
      sendToSocket(socket, matchAssigned(match, mySeat, opponent.name || ''));
      sendToPlayer(opponentId!, matchAssigned(match, seatOf(match, opponentId), player.name));

      if (playing) {
        sendToSocket(socket, gameStateUpdate(match, match.whoseTurn === mySeat));
        sendToPlayer(opponentId!, gameStateUpdate(match, match.whoseTurn === seatOf(match, opponentId)));
      }

      log({ type: 'match', tournamentId: tournament.id, matchId: resumedMatchId, message: `Match retomado após reconexão de ${player.name}` });
      // Se os dois já tinham carregado em «Estou pronto» durante a pausa, o jogo arranca agora.
      if (!startGameIfReady(tournament, match)) sendReadyState(match);
    }
  }

  // Voltar a estar ligado pode desbloquear um emparelhamento (idempotente).
  dispatchMatches(scheduleMatches(tournament));
  broadcastTournamentState(tournament);
}

/** Encontra o confronto de um jogador inscrito, ou responde com o erro adequado. */
function findOwnMatch(socket: Socket, matchId: string): { tournament: Tournament; match: TournamentMatch; playerId: string } | null {
  const playerId = socket.data.playerId;
  if (!playerId) { sendError(socket, 'NOT_IN_TOURNAMENT', 'Não estás inscrito num torneio.'); return null; }
  for (const tournament of tournaments.values()) {
    const match = tournament.matchById.get(matchId);
    if (!match) continue;
    if (match.player1?.id !== playerId && match.player2?.id !== playerId) {
      sendError(socket, 'NOT_YOUR_MATCH', 'Este match não é teu.');
      return null;
    }
    return { tournament, match, playerId };
  }
  sendError(socket, 'INVALID_MATCH', 'Match não encontrado.');
  return null;
}

function handleReadyForMatch(socket: Socket, matchId: string, gameNumber?: number): void {
  const found = findOwnMatch(socket, matchId);
  if (!found) return;
  const { tournament, match, playerId } = found;

  // Depois de o jogo começar, cliques atrasados são ignorados em silêncio.
  if (match.phase !== 'waiting') return;

  // Pedido sem número (cliente antigo) ou de outro jogo: não conta; ressincronizar quem clicou.
  if (gameNumber !== match.currentGame) {
    sendToSocket(socket, readyStateMessage(match, true));
    if (gameNumber === undefined) sendInfo(socket, 'Atualiza a página para continuar.');
    return;
  }

  const { match: updatedMatch, changed } = setPlayerReady(tournament, matchId, playerId);
  if (!updatedMatch) return;
  // Clique repetido: o cliente pode ter perdido a confirmação; reenviar só a quem clicou.
  if (!changed) return sendToSocket(socket, readyStateMessage(updatedMatch));
  if (!startGameIfReady(tournament, updatedMatch)) sendReadyState(updatedMatch);
}

/**
 * Arranca o próximo jogo se os dois estiverem prontos e o confronto não
 * estiver em pausa (um adversário desligado). Devolve true se arrancou.
 */
function startGameIfReady(tournament: Tournament, match: TournamentMatch): boolean {
  if (match.phase !== 'waiting' || match.isPaused || !match.player1Ready || !match.player2Ready) return false;
  if (!match.player1 || !match.player2) return false;

  const gameState = createGameState(tournament.gameId);
  if (!gameState) {
    log({ type: 'error', tournamentId: tournament.id, matchId: match.id, message: 'Erro ao criar estado do jogo.' });
    toSeats(match, () => ({ type: 'error', code: 'GAME_ERROR', message: 'Erro ao criar estado do jogo.' }));
    return true; // não reenviar «à espera»: o professor tem de reiniciar o jogo
  }

  startGame(match, gameState);
  log({ type: 'game', tournamentId: tournament.id, matchId: match.id, message: `Jogo ${match.currentGame} iniciado: ${match.player1.name} vs ${match.player2.name}` });

  toSeats(match, (seat) => ({
    type: 'game_start',
    matchId: match.id,
    gameNumber: match.currentGame,
    youStart: match.whoStartsCurrentGame === seat,
    initialState: gameState,
    yourRole: seat,
  }));
  broadcastSpectatorGameState(tournament, match);
  broadcastTournamentState(tournament);
  return true;
}

function handleSubmitMove(socket: Socket, matchId: string, gameNumber: number, move: unknown): void {
  const found = findOwnMatch(socket, matchId);
  if (!found) return;
  const { tournament, match, playerId } = found;
  const { gameId } = tournament;
  const mySeat = seatOf(match, playerId);

  if (match.phase !== 'playing' || match.isPaused) return sendError(socket, 'MATCH_NOT_PLAYING', 'A partida não está em curso.');
  if (match.whoseTurn !== mySeat) return sendError(socket, 'NOT_YOUR_TURN', 'Não é a tua vez.');
  if (match.currentGame !== gameNumber) return sendError(socket, 'WRONG_GAME', 'Número de jogo incorreto.');
  const gameState = match.gameState;
  if (!gameState) return sendError(socket, 'NO_GAME_STATE', 'Jogo não iniciado.');
  if (!isValidGameMove(gameId, gameState as any, move)) return sendError(socket, 'INVALID_MOVE', 'Jogada inválida.');
  const newState = applyGameMove(gameId, gameState as any, move);
  if (!newState) return sendError(socket, 'MOVE_FAILED', 'Erro ao aplicar jogada.');

  // whoStartsCurrentGame indica que lugar joga como jogador1 neste jogo (alterna a cada jogo).
  const seatOfJogador = (jogador: unknown): Seat =>
    (jogador === 'jogador1') === (match.whoStartsCurrentGame === 'player1') ? 'player1' : 'player2';

  recordMove(match, playerId, move, newState, seatOfJogador(getCurrentGamePlayer(gameId, newState as any)));
  log({ type: 'game', tournamentId: tournament.id, matchId: match.id, message: `Jogada de ${match[mySeat]?.name}`, data: move });

  if (!isGameFinished(gameId, newState)) {
    toSeats(match, (seat) => gameStateUpdate(match, match.whoseTurn === seat, { lastMove: move }));
    broadcastSpectatorGameState(tournament, match);
    return;
  }

  const winnerRole = seatOfJogador(getGameWinner(gameId, newState));
  const winnerId = match[winnerRole]!.id;
  // Preserve the final board and game number before endGame prepares the next game.
  const completedGame = { ...match, whoseTurn: null };
  const { matchEnded, matchWinnerId } = endGame(match, winnerId);
  broadcastSpectatorGameState(tournament, completedGame);
  log({ type: 'game', tournamentId: tournament.id, matchId: match.id, message: `Jogo ${gameNumber} terminou. Vencedor: ${match[winnerRole]?.name}` });

  const matchScore = { player1Wins: match.score.player1Wins, player2Wins: match.score.player2Wins };
  toSeats(match, () => ({ type: 'game_end', matchId, gameNumber, winnerId, winnerRole, isDraw: false, finalState: newState, matchScore }));

  if (matchEnded && matchWinnerId) {
    const winner = tournament.playerById.get(matchWinnerId)!;
    const loser = tournament.playerById.get(opponentOf(match, matchWinnerId)!)!;
    log({
      type: 'match',
      tournamentId: tournament.id,
      matchId: match.id,
      message: `Match terminou: ${winner.name} vence ${loser.name} (${match.score.player1Wins}-${match.score.player2Wins})`,
    });
    announceMatchOutcome(tournament, match, matchWinnerId, processMatchResult(tournament, match.id, matchWinnerId));
  } else {
    // Match continua, aguardar ready para próximo jogo
    broadcastTournamentState(tournament);
    toSeats(match, () => ({ type: 'info', message: `Prepara-te para o jogo ${match.currentGame}!` }));
  }
}

/** Anuncia o campeão e a classificação final a todos. */
function announceTournamentEnd(tournament: Tournament): void {
  const champion = tournament.championId ? tournament.playerById.get(tournament.championId) : null;
  log({ type: 'info', tournamentId: tournament.id, message: `Torneio terminado! Campeão: ${champion?.name ?? '—'}` });
  broadcastTournamentState(tournament);
  if (!champion) return;
  broadcastToTournament(tournament, {
    type: 'tournament_end',
    tournamentId: tournament.id,
    championId: champion.id,
    championName: champion.name,
    finalStandings: computeStandings(tournament),
  });
}

/** Notifica o fim de um confronto já processado pelo motor. */
function announceMatchOutcome(tournament: Tournament, match: TournamentMatch, winnerId: string, result: MatchOutcome): void {
  const loserId = opponentOf(match, winnerId)!;
  const winner = tournament.playerById.get(winnerId)!;
  const loser = tournament.playerById.get(loserId)!;

  const goesToReset = result.isGrandFinal && !result.isTournamentEnd;
  const winnerNextBracket = result.isTournamentEnd ? 'champion'
    : goesToReset ? 'grandFinalReset'
    : (match.bracket === 'winners' ? 'winners' : 'losers');
  const loserNextBracket = loser.status === 'eliminated' ? 'eliminated' : goesToReset ? 'grandFinalReset' : 'losers';

  const base = { type: 'match_end', matchId: match.id, winnerId, winnerName: winner.name, finalScore: match.score } as const;
  sendToPlayer(winnerId, { ...base, youWon: true, nextBracket: winnerNextBracket, eliminatedFromTournament: false });
  sendToPlayer(loserId, { ...base, youWon: false, nextBracket: loserNextBracket, eliminatedFromTournament: loserNextBracket === 'eliminated' });

  if (result.isTournamentEnd) {
    announceTournamentEnd(tournament);
  } else {
    dispatchMatches(result.newMatches);
    broadcastTournamentState(tournament);
  }
}

const tournamentOfPlayer = (playerId: string) =>
  [...tournaments.values()].find((t) => t.playerById.has(playerId));

function handleLeaveTournament(socket: Socket): void {
  const playerId = socket.data.playerId;
  if (!playerId) return;

  const tournament = tournamentOfPlayer(playerId);
  const player = tournament?.playerById.get(playerId);
  if (tournament && player) {
    if (tournament.phase === 'registration') {
      removePlayer(tournament, playerId);
      log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${player.name} saiu do torneio` });
      broadcastTournamentState(tournament);
    } else if (tournament.phase === 'running') {
      // Sair a meio fica como desligado: o confronto pausa até voltar (ou até o professor o eliminar).
      const { pausedMatchId } = handlePlayerDisconnect(tournament, playerId);
      notifyOpponentOfPause(tournament, pausedMatchId, player.id, player.name);
      broadcastTournamentState(tournament);
    }
  }

  playerSockets.delete(playerId);
  socket.data.playerId = null;
  socket.data.tournamentId = null;
  sendInfo(socket, 'Saíste do campeonato.');
}

function handleMessage(socket: Socket, rawMessage: string): void {
  let message: ClientMessage;
  try {
    message = JSON.parse(rawMessage);
  } catch {
    return sendError(socket, 'PARSE_ERROR', 'Mensagem inválida.');
  }

  switch (message.type) {
    case 'join_tournament':
      return handleJoinTournament(socket, message.gameId, message.playerName, message.classId, message.deviceId);
    case 'rejoin_tournament':
      return handleRejoinTournament(socket, message.reconnectionCode, message.auto === true, message.deviceId);
    case 'ready_for_match':
      // Clientes antigos podem não enviar o número do jogo.
      return handleReadyForMatch(socket, message.matchId, (message as { gameNumber?: number }).gameNumber);
    case 'submit_move':
      return handleSubmitMove(socket, message.matchId, message.gameNumber, message.move);
    case 'leave_tournament':
      return handleLeaveTournament(socket);
    default:
      return sendError(socket, 'UNKNOWN_MESSAGE', 'Tipo de mensagem desconhecido.');
  }
}

// ============================================================================
// Ligações
// ============================================================================

function handleOpen(socket: Socket): void {
  log({ type: 'info', message: 'Nova conexão WebSocket' });
  if (!socket.data.isPrivilegedSpectator) return;
  spectatorSockets.add(socket);
  // Enviar lista de jogos ativos imediatamente
  for (const tournament of tournaments.values()) {
    if (tournament.phase !== 'running') continue;
    sendActiveGamesListToSocket(socket, tournament);
    for (const { match } of getActiveMatchesWithGameState(tournament)) sendSpectatorGameStateToSocket(socket, tournament, match);
  }
}

/**
 * O estado importado tem os mesmos campos de um tabuleiro novo desse jogo e, se o
 * tabuleiro for uma grelha, as mesmas dimensões (os tabuleiros não mudam de tamanho).
 */
function hasSameShape(gameId: GameId, state: unknown): boolean {
  const fresh = createGameState(gameId) as Record<string, unknown> | null;
  if (!fresh || !state || typeof state !== 'object') return false;
  const imported = state as Record<string, unknown>;
  // Campos com valor `undefined` desaparecem no JSON do export: não contam.
  if (!Object.keys(fresh).every(key => fresh[key] === undefined || key in imported)) return false;
  const a = fresh.tabuleiro;
  const b = imported.tabuleiro;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((row, index) => !Array.isArray(row)
      || (Array.isArray(b[index]) && (b[index] as unknown[]).length === row.length));
  }
  if (a && typeof a === 'object') {
    // Tabuleiros em mapa (Y, Produto): exatamente as mesmas casas de um tabuleiro novo.
    if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
    const freshCells = Object.keys(a as Record<string, unknown>);
    const importedCells = b as Record<string, unknown>;
    return Object.keys(importedCells).length === freshCells.length && freshCells.every(cell => cell in importedCells);
  }
  return true;
}

/**
 * Confirma, com as regras do jogo, que cada jogo em curso de um torneio importado pode
 * continuar: tabuleiro reconhecido, por acabar e com a vez coerente com quem começou.
 */
function findUnplayableGame(tournament: Tournament): string | null {
  const matches = [
    ...tournament.winnersMatches, ...tournament.losersMatches,
    ...(tournament.grandFinal ? [tournament.grandFinal] : []),
    ...(tournament.grandFinalReset ? [tournament.grandFinalReset] : []),
  ];
  for (const match of matches) {
    if (match.phase !== 'playing') continue;
    const label = `Ficheiro de torneio inválido: confronto #${match.matchNumber}`;
    try {
      const state = match.gameState as Parameters<typeof getCurrentGamePlayer>[1];
      if (!hasSameShape(tournament.gameId, state)) return `${label} com um tabuleiro de outra forma`;
      const current = getCurrentGamePlayer(tournament.gameId, state);
      if (current !== 'jogador1' && current !== 'jogador2') return `${label} com tabuleiro desconhecido`;
      if (isGameFinished(tournament.gameId, state)) return `${label} com um jogo já acabado`;
      const expectedSeat = (current === 'jogador1') === (match.whoStartsCurrentGame === 'player1') ? 'player1' : 'player2';
      if (match.whoseTurn !== expectedSeat) return `${label} com a vez trocada`;
    } catch {
      return `${label} com tabuleiro ilegível`;
    }
  }
  return null;
}

/** Avisa o adversário de que o confronto ficou em pausa. */
function notifyOpponentOfPause(tournament: Tournament, pausedMatchId: string | null, playerId: string, playerName: string): void {
  const match = pausedMatchId ? tournament.matchById.get(pausedMatchId) : undefined;
  if (!match) return;
  const opponentId = opponentOf(match, playerId);
  if (opponentId) {
    sendInfo(opponentId, `O teu adversário ${playerName} desconectou. O jogo está pausado. A aguardar reconexão...`);
    // A pausa limpou a prontidão de um jogo por começar.
    if (match.phase === 'waiting') sendToPlayer(opponentId, readyStateMessage(match, true));
  }
  log({ type: 'match', tournamentId: tournament.id, matchId: pausedMatchId!, message: `Match pausado devido a desconexão de ${playerName}` });
}

function handleClose(socket: Socket): void {
  spectatorSockets.delete(socket);
  const playerId = socket.data.playerId;
  // A replaced connection may close after its successor has already rejoined.
  if (!playerId || playerSockets.get(playerId) !== socket) return;

  const tournament = tournamentOfPlayer(playerId);
  const player = tournament?.playerById.get(playerId);
  if (tournament && player) {
    log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${player.name} desconectou` });
    // Suspender jogador (pausa match em vez de forfeit imediato)
    const { pausedMatchId } = handlePlayerDisconnect(tournament, playerId);
    notifyOpponentOfPause(tournament, pausedMatchId, playerId, player.name);
    broadcastTournamentState(tournament);
  }
  playerSockets.delete(playerId);
}

// ============================================================================
// API HTTP de administração
// ============================================================================

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...CORS, ...headers } });
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);
const details = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

class HttpError extends Error {
  constructor(readonly response: Response) { super('http'); }
}
/** Lança uma resposta de erro a partir de um handler. */
const reject = (error: string, status: number, extra?: Record<string, unknown>): never => { throw new HttpError(fail(error, status, extra)); };

function adminHtml(body: string): Response {
  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', ...CORS });
  headers.append('Set-Cookie', adminSessionCookie(ADMIN_KEY));
  return new Response(body, { headers });
}

interface RouteContext { req: Request; url: URL; params: string[] }
interface Route {
  method?: string;
  path: string | RegExp;
  /** `json`/`page`: exige admin; ausente: público. */
  admin?: 'json' | 'page';
  /** Resposta quando o handler falha (ex.: corpo JSON inválido). */
  onError?: (e: unknown) => Response;
  handle: (ctx: RouteContext) => Response | Promise<Response>;
}

const invalidRequest = (e: unknown) => fail('Invalid request data', 400, { details: details(e) });

const tournamentOf = (gameId: string) => tournaments.get(gameId as GameId) ?? reject('Tournament not found', 404);
const playerOf = (tournament: Tournament, playerId: string) => tournament.playerById.get(playerId) ?? reject('Player not found', 404);
const matchOf = (tournament: Tournament, matchId: string) => tournament.matchById.get(matchId) ?? reject('Match not found', 404);
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((s) => typeof s === 'string');

/** Reinício pedido pelo professor: avisa os dois lugares e reenvia o confronto. */
function restartRoute(restart: typeof restartCurrentGame, logLabel: string, logSuffix: string, info: string, message: string): Route['handle'] {
  return ({ params: [gameId, matchId] }) => {
    const tournament = tournamentOf(gameId!);
    const match = matchOf(tournament, matchId!);
    const result = restart(tournament, matchId!);
    if (!result.success) return json({ error: result.error }, 400);
    log({ type: 'match', tournamentId: tournament.id, matchId, message: `${logLabel} (${match.player1?.name} vs ${match.player2?.name}${logSuffix})` });
    toSeats(match, (seat, opp) => [{ type: 'info', message: info }, matchAssigned(match, seat, opp || 'TBD')]);
    broadcastTournamentState(tournament);
    return json({ success: true, message });
  };
}

const PLAYER_ROUTE = (action: string) => new RegExp(`^/api/tournaments/([^/]+)/players/([^/]+)/${action}$`);
const TOURNAMENT_ROUTE = (action: string) => new RegExp(`^/api/tournaments/([^/]+)/${action}$`);

const routes: Route[] = [
  {
    path: '/health',
    handle: () => json({
      status: 'ok',
      tournaments: [...tournaments.entries()].map(([gameId, t]) => ({ gameId, id: t.id, phase: t.phase, playerCount: t.players.length })),
    }),
  },
  { path: '/favicon.ico', handle: () => new Response(null, { status: 204, headers: CORS }) },
  {
    path: /^\/(?:admin)?$/,
    admin: 'page',
    handle: ({ url }) => adminHtml(getAdminPageHtml(isIntegrationPreview(url.search), localeOrDefault(url.searchParams.get('lang')))),
  },
  {
    path: '/admin/spectator',
    admin: 'page',
    onError: () => new Response('Error loading admin spectator page', { status: 500 }),
    handle: async () => {
      const file = Bun.file('./dist/admin/spectator.html');
      if (await file.exists()) return adminHtml(await file.text());
      return new Response('Admin spectator assets missing. Run bun run build before starting the tournament server.', { status: 500, headers: CORS });
    },
  },
  {
    path: '/api/tournaments',
    admin: 'json',
    handle: () => json([...tournaments.entries()].map(([gameId, t]) => ({
      gameId,
      id: t.id,
      phase: t.phase,
      players: t.players.map(p => ({
        id: p.id, name: p.name, classId: p.classId, losses: p.losses,
        isConnected: p.isConnected, status: p.status, reconnectionCode: p.reconnectionCode,
      })),
      state: toTournamentState(t),
      standings: computeStandings(t),
    }))),
  },
  {
    method: 'POST',
    path: TOURNAMENT_ROUTE('start'),
    admin: 'json',
    handle: ({ params: [gameId] }) => {
      const tournament = tournamentOf(gameId!);
      if (tournament.players.length < 2) return fail('Need at least 2 players', 400);
      if (!startTournament(tournament)) return fail('Could not start tournament', 400);
      log({ type: 'info', tournamentId: tournament.id, message: `Torneio iniciado pelo administrador com ${tournament.players.length} jogadores` });
      broadcastTournamentState(tournament);
      broadcastToTournament(tournament, { type: 'info', message: `O campeonato começou com ${tournament.players.length} jogadores!` });
      // Enviar os primeiros confrontos (os emparelhamentos seguintes são dinâmicos)
      dispatchMatches([...tournament.winnersMatches, ...tournament.losersMatches]);
      return json({ success: true, state: toTournamentState(tournament) });
    },
  },
  {
    method: 'POST',
    path: TOURNAMENT_ROUTE('reset'),
    admin: 'json',
    handle: ({ params: [gameId] }) => {
      tournaments.delete(gameId as GameId);
      log({ type: 'info', message: `Torneio de ${gameId} reiniciado pelo administrador` });
      return json({ success: true });
    },
  },
  {
    method: 'POST',
    path: PLAYER_ROUTE('eliminate'),
    admin: 'json',
    handle: ({ params: [gameId, playerId] }) => {
      const tournament = tournamentOf(gameId!);
      const player = playerOf(tournament, playerId!);
      if (player.status === 'eliminated') return fail('Player already eliminated', 400);
      if (tournament.phase !== 'running') return fail('Tournament is not running', 409);

      // O adversário do confronto em curso vence por falta.
      const elimination = eliminatePlayer(tournament, playerId!);
      log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${player.name} eliminado pelo administrador` });

      // O motor já processou os resultados; aqui só se notifica.
      for (const match of elimination.endedMatches) {
        if (!match.winnerId) continue;
        announceMatchOutcome(tournament, match, match.winnerId, {
          affectedPlayerIds: [],
          newMatches: elimination.newMatches,
          isGrandFinal: match === tournament.grandFinal || match === tournament.grandFinalReset,
          isTournamentEnd: elimination.isTournamentEnd,
        });
      }
      if (elimination.endedMatches.length === 0) {
        // Estava à espera: avisar diretamente (o ecrã de eliminação vem pelo estado do torneio).
        sendInfo(playerId!, 'Foste eliminado do campeonato pelo professor.');
        dispatchMatches(elimination.newMatches);
        if (elimination.isTournamentEnd) announceTournamentEnd(tournament);
      }
      broadcastTournamentState(tournament);
      return json({ success: true, forfeitedMatchIds: elimination.endedMatches.map(match => match.id) });
    },
  },
  {
    method: 'POST',
    path: PLAYER_ROUTE('suspend'),
    admin: 'json',
    handle: ({ params: [gameId, playerId] }) => {
      const tournament = tournamentOf(gameId!);
      const player = playerOf(tournament, playerId!);
      if (player.status === 'suspended') return fail('Player already suspended', 400);
      if (player.status === 'eliminated') return fail('Cannot suspend eliminated player', 400);

      const { pausedMatchId } = suspendPlayer(tournament, playerId!);
      log({ type: 'info', tournamentId: tournament.id, message: `Jogador ${player.name} suspenso pelo administrador` });

      const match = pausedMatchId ? tournament.matchById.get(pausedMatchId) : undefined;
      if (match) {
        const opponentId = opponentOf(match, playerId!);
        if (opponentId) sendInfo(opponentId, `O teu adversário ${player.name} foi suspenso. O jogo está pausado.`);
        // A pausa anulou o «pronto» de um jogo por começar: os dois voltam a ver o botão.
        if (match.phase === 'waiting') sendReadyState(match, true);
      }
      broadcastTournamentState(tournament);
      return json({ success: true, pausedMatchId });
    },
  },
  {
    method: 'GET',
    path: PLAYER_ROUTE('code'),
    admin: 'json',
    handle: ({ params: [gameId, playerId] }) => {
      const player = playerOf(tournamentOf(gameId!), playerId!);
      return json({ playerId: player.id, playerName: player.name, reconnectionCode: player.reconnectionCode, status: player.status });
    },
  },
  {
    method: 'GET',
    path: TOURNAMENT_ROUTE('export'),
    admin: 'json',
    handle: ({ params: [gameId] }) => {
      const tournament = tournamentOf(gameId!);
      const exported = exportTournament(tournament);
      log({ type: 'info', tournamentId: tournament.id, message: `Torneio exportado pelo administrador` });
      return json(exported, 200, {
        'Content-Disposition': `attachment; filename="torneio-${gameId}-${new Date().toISOString().split('T')[0]}.json"`,
      });
    },
  },
  {
    method: 'POST',
    path: TOURNAMENT_ROUTE('import'),
    admin: 'json',
    onError: (e) => fail('Invalid import data', 400, { details: details(e) }),
    handle: async ({ req, params: [gameId] }) => {
      const body = await req.json() as TournamentExport;
      if (body.gameId !== gameId) return fail('Game ID mismatch', 400, { expected: gameId, received: body.gameId });
      if (body.version !== 2) return fail('Unsupported export version', 400, { version: body.version });
      if (!isGameSupported(gameId as GameId)) return fail('Unsupported game', 400, { gameId });

      // Validar a estrutura antes de tocar no torneio em curso
      const imported = importTournament(body);
      const unplayable = findUnplayableGame(imported);
      if (unplayable) return fail('Invalid import data', 400, { details: unplayable });

      const previous = tournaments.get(gameId as GameId);
      tournaments.set(gameId as GameId, imported);

      // Ligações abertas ao torneio substituído deixam de valer: cada aluno volta a entrar
      // com o seu código (até lá, os confrontos importados ficam em pausa).
      for (const id of new Set([...(previous?.players ?? []).map(p => p.id), ...imported.players.map(p => p.id)])) {
        const stale = playerSockets.get(id);
        if (!stale) continue;
        playerSockets.delete(id);
        stale.data.playerId = null;
        stale.data.tournamentId = null;
        sendInfo(stale, 'O torneio foi restaurado pelo professor. A voltar a entrar…');
        try { stale.close(4000, 'Torneio restaurado'); } catch { /* já fechado */ }
      }

      log({ type: 'info', tournamentId: imported.id, message: `Torneio importado pelo administrador com ${imported.players.length} jogadores` });
      return json({ success: true, tournamentId: imported.id, players: imported.players.length, phase: imported.phase });
    },
  },
  {
    method: 'POST',
    path: TOURNAMENT_ROUTE('create-with-players'),
    admin: 'json',
    onError: invalidRequest,
    handle: async ({ req, params: [gameId] }) => {
      if (!isGameSupported(gameId as GameId)) return fail('Unsupported game', 400, { gameId });
      const body = await req.json() as { players: Array<{ name: string; classId?: string }> };
      if (!body.players || !Array.isArray(body.players) || body.players.length === 0) {
        return fail('Players array is required and must not be empty', 400);
      }

      const tournament = createTournament(gameId as GameId);
      tournaments.set(gameId as GameId, tournament);

      const players: Array<{ id: string; name: string; classId?: string; reconnectionCode: string }> = [];
      for (const playerData of body.players) {
        if (!playerData.name || typeof playerData.name !== 'string') continue;
        const player = addPlayer(tournament, playerData.name.trim(), playerData.classId?.trim());
        if (!player) continue;
        // Desconectado até entrar com o código
        player.isConnected = false;
        player.socketId = null;
        players.push({ id: player.id, name: player.name, classId: player.classId, reconnectionCode: player.reconnectionCode });
      }

      log({ type: 'info', tournamentId: tournament.id, message: `Torneio criado pelo administrador com ${players.length} jogadores pré-registados` });
      return json({ success: true, tournamentId: tournament.id, gameId, players, phase: tournament.phase });
    },
  },
  { path: '/api/logs', admin: 'json', handle: () => json(eventLog) },
  {
    method: 'POST',
    path: /^\/api\/tournaments\/([^/]+)\/matches\/([^/]+)\/restart-game$/,
    admin: 'json',
    handle: restartRoute(restartCurrentGame, 'Jogo atual reiniciado pelo administrador', '',
      'O jogo foi reiniciado pelo administrador. Clica em "Estou pronto" para recomeçar.', 'Jogo reiniciado'),
  },
  {
    method: 'POST',
    path: /^\/api\/tournaments\/([^/]+)\/matches\/([^/]+)\/restart-match$/,
    admin: 'json',
    handle: restartRoute(restartMatch, 'Match reiniciado pelo administrador', ', score resetado para 0-0',
      'O match foi reiniciado pelo administrador. Score volta a 0-0. Clica em "Estou pronto" para recomeçar.', 'Match reiniciado (0-0)'),
  },

  // Turmas e login de alunos
  { method: 'GET', path: '/api/classes', admin: 'json', handle: () => json({ classes: classStore.listClasses() }) },
  {
    method: 'POST',
    path: '/api/classes',
    admin: 'json',
    onError: invalidRequest,
    handle: async ({ req }) => {
      const body = await req.json() as { name?: unknown; students?: unknown };
      if (typeof body.name !== 'string' || !body.name.trim()) return fail('Nome da turma é obrigatório', 400);
      if (!stringArray(body.students)) return fail('Lista de alunos inválida', 400);
      const schoolClass = classStore.createClass(body.name, body.students);
      log({ type: 'info', message: `Turma "${schoolClass.name}" criada pelo administrador com ${schoolClass.students.length} alunos` });
      return json({ class: schoolClass }, 201);
    },
  },
  {
    method: 'DELETE',
    path: /^\/api\/classes\/([^/]+)$/,
    admin: 'json',
    handle: ({ params: [classId] }) => {
      if (!classStore.deleteClass(classId!)) return fail('Turma não encontrada', 404);
      log({ type: 'info', message: `Turma ${classId} eliminada pelo administrador` });
      return json({ ok: true });
    },
  },
  {
    method: 'POST',
    path: /^\/api\/classes\/([^/]+)\/students$/,
    admin: 'json',
    onError: invalidRequest,
    handle: async ({ req, params: [classId] }) => {
      const body = await req.json() as { names?: unknown };
      if (!stringArray(body.names)) return fail('Lista de alunos inválida', 400);
      const students = classStore.addStudents(classId!, body.names);
      if (!students) return fail('Turma não encontrada', 404);
      log({ type: 'info', message: `${students.length} aluno(s) adicionado(s) à turma ${classId} pelo administrador` });
      return json({ students });
    },
  },
  {
    method: 'DELETE',
    path: /^\/api\/classes\/([^/]+)\/students\/([^/]+)$/,
    admin: 'json',
    handle: ({ params: [classId, studentId] }) => {
      if (!classStore.removeStudent(classId!, studentId!)) return fail('Turma ou aluno não encontrado', 404);
      log({ type: 'info', message: `Aluno ${studentId} removido da turma ${classId} pelo administrador` });
      return json({ ok: true });
    },
  },
  {
    // The pupil's existing login code authorizes their language preference only.
    method: 'POST',
    path: '/api/student/locale',
    onError: () => fail('invalid_locale_request', 400),
    handle: async ({ req }) => {
      const body: unknown = await req.json();
      if (!body || typeof body !== 'object' || !('code' in body) ||
          typeof body.code !== 'string' || !('locale' in body) || !isLocale(body.locale)) {
        return fail('invalid_locale_request', 400);
      }
      if (!classStore.setStudentLocale(body.code, body.locale)) return fail('codigo_invalido', 404);
      return json({ locale: body.locale });
    },
  },
  {
    // Login de aluno via código (sem autenticação)
    method: 'POST',
    path: '/api/login',
    onError: () => fail('codigo_invalido', 400),
    handle: async ({ req }) => {
      const body = await req.json() as { code?: unknown };
      if (typeof body.code !== 'string' || !body.code.trim()) return fail('codigo_invalido', 400);
      const result = classStore.findByCode(body.code);
      if (!result) return fail('codigo_invalido', 404);
      return json({
        student: { id: result.student.id, name: result.student.name, locale: localeOrDefault(result.student.locale) },
        class: { id: result.schoolClass.id, name: result.schoolClass.name },
      });
    },
  },
];

const STATIC_TYPES: Record<string, string> = { js: 'application/javascript', css: 'text/css', svg: 'image/svg+xml' };

async function handleHttpRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url);

  for (const route of routes) {
    if (route.method && route.method !== req.method) continue;
    const match = typeof route.path === 'string' ? (route.path === url.pathname ? url.pathname.match(/^.*$/) : null) : url.pathname.match(route.path);
    if (!match) continue;

    if (route.admin && !isAdminAuthorized(req.headers.get('Authorization'), ADMIN_KEY, req.headers.get('cookie'))) {
      const headers = adminChallengeHeaders(CORS);
      return route.admin === 'page'
        ? new Response('Admin authentication required', { status: 401, headers })
        : Response.json({ error: 'Unauthorized' }, { status: 401, headers });
    }
    const params = match.slice(1).map((_, index) => requiredRouteCapture(match, index + 1));
    try {
      return await route.handle({ req, url, params });
    } catch (e) {
      if (e instanceof HttpError) return e.response;
      if (route.onError) return route.onError(e);
      throw e;
    }
  }

  // Ficheiros estáticos de dist/ para a página de espectador
  const contentType = STATIC_TYPES[url.pathname.split('.').pop() ?? ''];
  const file = contentType ? Bun.file(`./dist${url.pathname}`) : null;
  if (file && await file.exists()) {
    return new Response(await file.arrayBuffer(), { headers: { 'Content-Type': contentType!, ...CORS } });
  }
  return new Response('Not Found', { status: 404, headers: CORS });
}

// ============================================================================
// Iniciar servidor
// ============================================================================

console.log(`
╔══════════════════════════════════════════════════════════════╗
║           Servidor de Torneios - Jogos Matemáticos           ║
╠══════════════════════════════════════════════════════════════╣
║  WebSocket: ws://localhost:${PORT}/ws                          ║
║  API HTTP:  http://localhost:${PORT}                           ║
║  Admin Key: ${ADMIN_KEY.substring(0, 4)}...                                           ║
╚══════════════════════════════════════════════════════════════╝
`);

const server = Bun.serve<ClientData>({
  port: PORT,
  fetch(req, server) {
    if (new URL(req.url).pathname !== '/ws') return handleHttpRequest(req);
    const upgraded = server.upgrade(req, {
      data: {
        playerId: null,
        tournamentId: null,
        isPrivilegedSpectator: isAdminAuthorized(req.headers.get('Authorization'), ADMIN_KEY, req.headers.get('cookie')),
      },
    });
    return upgraded ? undefined : new Response('WebSocket upgrade failed', { status: 500 });
  },
  websocket: {
    open: handleOpen,
    message(ws, message) {
      handleMessage(ws, typeof message === 'string' ? message : new TextDecoder().decode(message));
    },
    close: handleClose,
  },
});

console.log(`Servidor a escutar em http://localhost:${server.port}`);
