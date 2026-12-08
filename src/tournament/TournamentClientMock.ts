/**
 * Cliente mock para testar a UI de campeonato sem servidor real: um confronto
 * à melhor de 3 contra um bot, com as regras reais do servidor (game-adapter)
 * e as IAs locais de cada jogo.
 */
import { aplicarJogada as aplicarY, getJogadasValidas as getYMoves } from '../games/y/logic';
import { colocarPeca as colocarFaisca, getJogadasValidas as getFaiscaMoves } from '../games/faisca/logic';
import { jogadaComputador as iaGatosCaes } from '../games/gatos-caes/logic';
import { jogadaComputador as iaDominorio } from '../games/dominorio/logic';
import { trocarOrientacoes, decidirTrocaComputador, jogadaComputador as iaQuelhas } from '../games/quelhas/logic';
import { jogadaComputador as iaProduto } from '../games/produto/logic';
import { jogadaComputador as iaAtariGo } from '../games/atari-go/logic';
import { jogadaComputador as iaNex } from '../games/nex/logic';
import { applyGameMove, createGameState, type GameState } from '../server/game-adapter';
import type { ClientMessage, ServerMessage, GameId, TournamentState, Player, Match, MatchSummary } from './protocol';
import type { TournamentClient, TournamentClientEvents, ConnectionStatus } from './TournamentClient';
import { toNetworkGameState } from './game-protocol';

type Seat = 'player1' | 'player2';

const BOT_NAMES = [
  'Ana', 'Bruno', 'Carla', 'Diogo', 'Eva', 'Filipe', 'Gisela', 'Hugo',
  'Inês', 'João', 'Kátia', 'Luís', 'Maria', 'Nuno', 'Olga', 'Pedro',
];

const pick = <T,>(items: ArrayLike<T>): T => items[Math.floor(Math.random() * items.length)]!;
const generateId = () => Math.random().toString(36).substring(2, 10);
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const other = (seat: Seat): Seat => (seat === 'player1' ? 'player2' : 'player1');

/** IA local de cada jogo (o bot). */
const BOT_MOVES: Record<GameId, (state: any) => GameState | null> = {
  'gatos-caes': iaGatosCaes,
  dominorio: iaDominorio,
  quelhas: (state) => (state.trocaDisponivel && decidirTrocaComputador(state) ? trocarOrientacoes(state) : iaQuelhas(state)),
  produto: iaProduto,
  'atari-go': iaAtariGo,
  nex: iaNex,
  y: (state) => {
    if (!('cores' in state)) return null;
    const action = getYMoves(state).find(move => move.type === 'swap') ?? getYMoves(state)[0];
    return action ? aplicarY(state, action) : null;
  },
  faisca: (state) => {
    const move = getFaiscaMoves(state)[0];
    return move ? colocarFaisca(state, move) : null;
  },
};

const summary = ({ id, round, bracket, player1, player2, score, phase, winnerId }: Match): MatchSummary =>
  ({ id, round, bracket, player1, player2, score, phase, winnerId });

export class TournamentClientMock implements TournamentClient {
  private _status: ConnectionStatus = 'disconnected';
  private _playerId: string | null = null;
  private _tournamentState: TournamentState | null = null;
  private _events: Partial<TournamentClientEvents> = {};
  private _match: Match | null = null;
  private _gameId: GameId | null = null;
  private _reconnectionCode: string | null = null;
  /** Lugar fixo no confronto; o papel no jogo (jogador1/2) alterna a cada jogo. */
  private _seat: Seat | null = null;
  private _gameState: GameState | null = null;
  private _iHaveToPlay = false;

  get status(): ConnectionStatus { return this._status; }
  get playerId(): string | null { return this._playerId; }
  get tournamentState(): TournamentState | null { return this._tournamentState; }
  get reconnectionCode(): string | null { return this._reconnectionCode; }

  setEventHandlers(events: Partial<TournamentClientEvents>): void {
    this._events = { ...this._events, ...events };
  }

  private setStatus(status: ConnectionStatus): void {
    this._status = status;
    this._events.onConnectionStatusChange?.(status);
  }

  private emit(message: ServerMessage): void {
    this._events.onMessage?.(message);
  }

  private info(message: string): void {
    this.emit({ type: 'info', message });
  }

  private error(code: string, message: string): void {
    this.emit({ type: 'error', code, message });
  }

  async connect(_serverUrl: string): Promise<void> {
    this.setStatus('connecting');
    await delay(500 + Math.random() * 500);
    this.setStatus('connected');
    this.info('Ligado ao servidor de campeonato (modo de teste). Escolhe um jogo e inscreve-te!');
  }

  disconnect(): void {
    this._playerId = null;
    this._tournamentState = null;
    this._match = null;
    this._gameState = null;
    this._gameId = null;
    this._reconnectionCode = null;
    this.setStatus('disconnected');
  }

  async rejoin(serverUrl: string, _reconnectionCode: string): Promise<void> {
    // O mock não suporta reconexão real, mas implementa a interface
    await this.connect(serverUrl);
    this.error('MOCK_NO_REJOIN', 'O modo de teste não suporta reconexão. Inscreve-te novamente.');
  }

  send(message: ClientMessage): void {
    if (this._status !== 'connected') return this.error('NOT_CONNECTED', 'Não estás ligado ao servidor.');
    setTimeout(() => void this.processMessage(message), 100 + Math.random() * 200);
  }

  private async processMessage(message: ClientMessage): Promise<void> {
    switch (message.type) {
      case 'join_tournament': return this.handleJoin(message.gameId, message.playerName, message.classId);
      case 'ready_for_match': return this.handleReady(message.matchId);
      case 'submit_move': return this.handleSubmitMove(message.matchId, message.gameNumber, message.move);
      case 'leave_tournament':
        this.info('Saíste do campeonato.');
        this._tournamentState = null;
        this._match = null;
        this._gameState = null;
    }
  }

  private async handleJoin(gameId: GameId, playerName: string, classId?: string): Promise<void> {
    this._playerId = generateId();
    this._gameId = gameId;
    const me: Player = { id: this._playerId, name: playerName, classId, isOnline: true, isBot: false };
    const botName = pick(BOT_NAMES.filter(n => n !== playerName));
    const bot: Player = {
      id: generateId(),
      name: botName,
      classId: `${Math.floor(Math.random() * 4) + 5}º${String.fromCharCode(65 + Math.floor(Math.random() * 3))}`,
      isOnline: true,
      isBot: true,
    };

    const tournamentId = generateId();
    this._tournamentState = {
      tournamentId, gameId, phase: 'registration', players: [me, bot],
      winnersMatches: [], losersMatches: [], grandFinal: null, grandFinalReset: null, championId: null, championName: null,
    };
    this._reconnectionCode = Array.from({ length: 3 }, () => pick('ABCDEFGHJKMNPQRSTUVWXYZ')).join('')
      + Array.from({ length: 3 }, () => pick('23456789')).join('');

    this.emit({
      type: 'welcome', playerId: me.id, playerName, tournamentId,
      tournamentState: this._tournamentState, reconnectionCode: this._reconnectionCode,
    });
    this.info(`Inscrito no campeonato de ${gameId}! O teu código de reconexão é: ${this._reconnectionCode}. O teu adversário será ${botName} (Bot). A aguardar início...`);

    // Inicia o campeonato automaticamente
    await delay(2000);
    await this.startTournament(me, bot);
  }

  private async startTournament(me: Player, bot: Player): Promise<void> {
    if (!this._tournamentState) return;
    this._tournamentState.phase = 'running';

    // Sorteia o lugar de cada um no confronto
    this._seat = Math.random() < 0.5 ? 'player1' : 'player2';
    const [p1, p2] = this._seat === 'player1' ? [me, bot] : [bot, me];
    const match: Match = {
      id: generateId(),
      round: 1,
      bracket: 'winners',
      player1: { id: p1.id, name: p1.name },
      player2: { id: p2.id, name: p2.name },
      score: { player1Wins: 0, player2Wins: 0 },
      phase: 'waiting',
      winnerId: null,
      currentGame: 1,
      bestOf: 3,
      whoStartsCurrentGame: 'player1',
    };
    this._match = match;
    this._tournamentState.winnersMatches = [summary(match)];

    this.emit({ type: 'tournament_state_update', ...this._tournamentState });
    this.info('🏆 O campeonato começou!');
    await delay(500);

    const opponent = match[other(this._seat)];
    this.emit({ type: 'match_assigned', match: { ...match }, yourRole: this._seat, opponentName: opponent?.name ?? 'Desconhecido' });
    this.info(`⚔️ Confronto: Tu vs ${opponent?.name} (melhor de 3)`);
  }

  private async handleReady(matchId: string): Promise<void> {
    const match = this._match;
    if (!match || match.id !== matchId || !this._gameId || !this._seat) return this.error('INVALID_MATCH', 'Match inválido.');

    this.info('A iniciar jogo...');
    await delay(500);

    // Jogos ímpares: player1 joga como jogador1; jogos pares: papéis trocados.
    const gameNumber = match.currentGame;
    match.whoStartsCurrentGame = gameNumber % 2 === 0 ? 'player2' : 'player1';
    const state = createGameState(this._gameId);
    if (!state) throw new Error(`Unsupported tournament game: ${this._gameId}`);
    this._gameState = state;
    match.phase = 'playing';
    const youStart = match.whoStartsCurrentGame === this._seat;
    this._iHaveToPlay = youStart;

    this.emit({
      type: 'game_start', matchId: match.id, gameNumber, youStart,
      initialState: toNetworkGameState(this._gameId, state), yourRole: this._seat,
    });
    this.info(`🎮 Jogo ${gameNumber}/3 começou! ${youStart ? 'Tu começas!' : 'O adversário começa.'}`);

    if (!youStart) await this.botTurn();
  }

  private async handleSubmitMove(matchId: string, gameNumber: number, move: unknown): Promise<void> {
    const match = this._match;
    if (!match || match.id !== matchId || !this._gameState || !this._gameId || !this._seat) return this.error('INVALID_MATCH', 'Match inválido.');
    if (!this._iHaveToPlay) return this.error('NOT_YOUR_TURN', 'Não é a tua vez!');

    let newState: GameState | null = null;
    try { newState = applyGameMove(this._gameId, this._gameState, move); } catch { /* jogada inválida */ }
    if (!newState) return this.error('INVALID_MOVE', 'Jogada inválida.');

    this._gameState = newState;
    this._iHaveToPlay = false;
    if (newState.estado !== 'a-jogar') return this.endGame(newState);

    this.emit({
      type: 'game_state_update', matchId, gameNumber, gameState: toNetworkGameState(this._gameId, newState),
      yourTurn: false, lastMove: move, lastMoveBy: this._seat,
    });
    await this.botTurn();
  }

  private async botTurn(): Promise<void> {
    await delay(800 + Math.random() * 1200);
    const match = this._match;
    if (!this._gameState || !this._gameId || !match || !this._seat) return;

    const newState = BOT_MOVES[this._gameId]?.(this._gameState);
    if (!newState) return;
    this._gameState = newState;
    if (newState.estado !== 'a-jogar') return this.endGame(newState);

    this._iHaveToPlay = true;
    this.emit({
      type: 'game_state_update', matchId: match.id, gameNumber: match.currentGame,
      gameState: toNetworkGameState(this._gameId, newState), yourTurn: true, lastMoveBy: other(this._seat),
    });
  }

  private async endGame(finalState: GameState): Promise<void> {
    const match = this._match;
    const seat = this._seat;
    if (!match || !seat || !this._playerId) return;

    // Vencedor no jogo (jogador1/2) → lugar no confronto (quem joga como jogador1 é quem começa).
    const winnerRole: Seat | null = finalState.estado === 'vitoria-jogador1' ? match.whoStartsCurrentGame
      : finalState.estado === 'vitoria-jogador2' ? other(match.whoStartsCurrentGame) : null;
    const isDraw = winnerRole === null && finalState.estado === 'empate';
    if (winnerRole) match.score[winnerRole === 'player1' ? 'player1Wins' : 'player2Wins']++;

    this.emit({
      type: 'game_end',
      matchId: match.id,
      gameNumber: match.currentGame,
      winnerId: winnerRole ? match[winnerRole]!.id : null,
      winnerRole,
      isDraw,
      finalState: this._gameId ? toNetworkGameState(this._gameId, finalState) : finalState,
      matchScore: { ...match.score },
    });

    const { player1Wins, player2Wins } = match.score;
    this.info(isDraw
      ? `🤝 Empate no jogo ${match.currentGame}! Resultado: ${player1Wins}-${player2Wins}`
      : `${seat === winnerRole ? '🎉 Ganhaste' : '😔 Perdeste'} o jogo ${match.currentGame}! Resultado: ${player1Wins}-${player2Wins}`);

    const maxWins = Math.ceil(match.bestOf / 2);
    if (player1Wins >= maxWins || player2Wins >= maxWins) {
      await delay(1500);
      return this.endMatch();
    }

    // Próximo jogo: prepara mas NÃO auto-inicia (a UI pede «Próxima Partida»).
    match.currentGame++;
    match.phase = 'waiting';
    await delay(500);
    const nextGameNumber = match.currentGame;
    const youStartNext = (nextGameNumber % 2 === 1 ? 'player1' : 'player2') === seat;
    this.info(`Prepara-te para o jogo ${nextGameNumber}! ${youStartNext ? 'Tu irás começar.' : 'O adversário irá começar.'}`);
  }

  private async endMatch(): Promise<void> {
    const match = this._match;
    const seat = this._seat;
    if (!match || !seat || !this._playerId || !this._tournamentState) return;

    const { player1Wins, player2Wins } = match.score;
    const winnerSeat: Seat = player1Wins > player2Wins ? 'player1' : 'player2';
    const winner = match[winnerSeat]!;
    const loser = match[other(winnerSeat)]!;
    const youWon = winnerSeat === seat;
    match.winnerId = winner.id;
    match.phase = 'finished';

    // Neste mock, perder o confronto é ser eliminado.
    this.emit({
      type: 'match_end', matchId: match.id, winnerId: winner.id, winnerName: winner.name,
      finalScore: match.score, youWon, eliminatedFromTournament: !youWon,
    });
    this.info(youWon
      ? `🏆 PARABÉNS! Ganhaste o confronto ${player1Wins}-${player2Wins}!`
      : `😔 Perdeste o confronto ${player1Wins}-${player2Wins}.`);

    await delay(2000);
    Object.assign(this._tournamentState, {
      phase: 'finished', championId: winner.id, championName: winner.name, winnersMatches: [summary(match)],
    });
    this.emit({
      type: 'tournament_end',
      tournamentId: this._tournamentState.tournamentId,
      championId: winner.id,
      championName: winner.name,
      finalStandings: [
        { rank: 1, playerId: winner.id, playerName: winner.name },
        { rank: 2, playerId: loser.id, playerName: loser.name },
      ],
    });
  }
}
