import type { Jogada as FaiscaMove } from '../games/faisca/types';
import { getGamesFor, isIntegrationPreview, type BrowsableSelection } from '../games/catalog';
import { GameSelectionControl } from './GameSelectionControl';
import { formatDateTime } from '../i18n/format';
import { useTranslation } from '../i18n/LanguageProvider';
import { useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from 'react';
import { Header } from './Header';
import { loadStudentSession } from '../utils/student-session';
import {
  createTournamentClient, tournamentStateFromUpdate, fromNetworkGameState,
  type TournamentClient, type ConnectionStatus, type ServerMessage, type GameId, type TournamentState, type Match, type TournamentStateUpdateMessage,
  GAME_NAMES, toNetworkFaiscaMove, toNetworkAtariGoMove, toNetworkNexMove,
} from '../tournament';
import { TournamentBoard } from '../tournament/TournamentBoard';
import type { Posicao as AtariGoPosicao } from '../games/atari-go/types';
import type { Acao as NexAcao } from '../games/nex/types';
import { DEFAULT_TOURNAMENT_SERVER_URL, PRESET_TOURNAMENT_SERVERS } from '../tournament/server-config';
import { registarBloqueioNavegacao } from '../navigation-guard';

type Phase = 'connect' | 'lobby' | 'match' | 'finished';
type Seat = 'player1' | 'player2';
type Score = { player1Wins: number; player2Wins: number };
interface LogEntry { id: number; timestamp: Date; message: string; type: 'info' | 'success' | 'warning' | 'error' }
/** Info de um jogo ativo (lista do modo espectador). */
interface ActiveGameInfo { matchId: string; bracket: string; round: number; player1Name: string; player2Name: string; score: Score; gameNumber: number }
/** Estado de jogo de um confronto para espectadores. */
interface SpectatorMatchState extends ActiveGameInfo { gameState: unknown; whoseTurn: Seat | null }
type ReadyFlags = { matchId: string | null; gameNumber: number; player1: boolean; player2: boolean };
const NO_READY: ReadyFlags = { matchId: null, gameNumber: 0, player1: false, player2: false };
const NO_SCORE: Score = { player1Wins: 0, player2Wins: 0 };

const PANEL = 'rounded-xl border [background:var(--painel)] [border-color:var(--linha)] [box-shadow:var(--sombra)]';
const BOX = 'border [background:var(--fundo)] [border-color:var(--linha)]';
const tint = (v: string, n = 10) => `border [border-color:var(${v})] [background:color-mix(in_srgb,var(${v})_${n}%,transparent)]`;
const FIELD = 'w-full rounded-lg [background:var(--fundo)] border [border-color:var(--linha)] [color:var(--tinta)] placeholder:[color:var(--tinta-suave)] focus:outline-none focus:ring-2 focus:ring-[var(--ouro)]';
const BIG_BUTTON = 'px-8 py-3 rounded-xl [background:var(--tinta)] [color:var(--fundo)] font-bold [box-shadow:var(--sombra)] hover:[background:var(--tinta-suave)] transition-colors';
const SELECTED = 'border-2 [border-color:var(--ouro)] [background:color-mix(in_srgb,var(--ouro)_15%,transparent)]';
const UNSELECTED = `${BOX} border hover:[border-color:var(--tinta-suave)]`;
const BRACKET_SHORT: Record<string, string> = { grandFinal: '🏆 Final', grandFinalReset: '🏆 Reset', winners: '🟢 Winners' };
const BRACKET_LONG: Record<string, string> = { grandFinal: '🏆 Grand Final', grandFinalReset: '🏆 Grand Final Reset', winners: '🟢 Winners Bracket' };
/** Papel do próximo jogo, pela ordem [quem começa, quem responde]. */
const NEXT_ROLE: Record<GameId, [string, string]> = {
  'gatos-caes': ['🐱 Gatos', '🐶 Cães'], dominorio: ['▯ Vertical', '▬ Horizontal'], quelhas: ['▯ Vertical', '▬ Horizontal'],
  produto: ['🔴 Vermelho', '🔵 Azul'], 'atari-go': ['⚫ Pretas', '⚪ Brancas'], nex: ['⚫ Pretas', '⚪ Brancas'], faisca: ['Azul', 'Vermelho'], y: ['Azul', 'Vermelho'],
};

// Normaliza o TournamentState do servidor/mocks: aceita o formato novo e o antigo do
// servidor Bun (`id` em vez de `tournamentId`, jogadores sem flags de presença).
function normalizeTournamentState(raw: any | null | undefined): TournamentState | null {
  if (!raw) return null;
  if ('tournamentId' in raw || 'championName' in raw) return raw as TournamentState;
  const players = Array.isArray(raw.players)
    ? raw.players.map((p: any) => ({ id: p.id, name: p.name, classId: p.classId, isOnline: true, isBot: p.isBot ?? false }))
    : [];
  const championId: string | null = raw.championId ?? null;
  return {
    tournamentId: raw.id ?? raw.tournamentId ?? 'unknown', gameId: raw.gameId as GameId, phase: raw.phase ?? 'registration', players,
    winnersMatches: raw.winnersMatches ?? [], losersMatches: raw.losersMatches ?? [], grandFinal: raw.grandFinal ?? null, grandFinalReset: raw.grandFinalReset ?? null,
    championId, championName: players.find((p: { id: string }) => p.id === championId)?.name ?? null,
  };
}

function ScoreLine({ left, right, className = '', gap = 'mx-1' }: { left: ReactNode; right: ReactNode; className?: string; gap?: string }) {
  return <p className={`font-bold ${className}`}><span className="[color:var(--sucesso)]">{left}</span><span className={`[color:var(--tinta-suave)] ${gap}`}>-</span><span className="[color:var(--perigo)]">{right}</span></p>;
}
const Centered = ({ children }: { children: ReactNode }) => <div className="flex-1 flex items-center justify-center"><div className="text-center [color:var(--tinta-suave)]">{children}</div></div>;

export function CampeonatoPage({ onVoltar }: { onVoltar: () => void }) {
  const { t } = useTranslation();
  const [serverUrl, setServerUrl] = useState(DEFAULT_TOURNAMENT_SERVER_URL);
  const [useMockServer, setUseMockServer] = useState(false);
  const [playerName, setPlayerName] = useState('');
  const [classId, setClassId] = useState('');
  const [gameSelection, setGameSelection] = useState<BrowsableSelection>('current');
  const [selectedGame, setSelectedGame] = useState<GameId>(() => getGamesFor('tournament', isIntegrationPreview())[0]!.id);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [reconnectionCode, setReconnectionCode] = useState<string | null>(null);
  const [reconnectionCodeInput, setReconnectionCodeInput] = useState('');

  // Pré-preenche nome, turma e servidor a partir da sessão de aluno (os campos continuam editáveis).
  useEffect(() => {
    const session = loadStudentSession();
    if (!session) return;
    setPlayerName((atual) => (atual === '' ? session.name : atual));
    setClassId((atual) => (atual === '' ? session.className : atual));
    if (session.serverUrl) setServerUrl((atual) => (atual === '' || atual === DEFAULT_TOURNAMENT_SERVER_URL ? session.serverUrl : atual));
  }, []);

  const [phase, setPhase] = useState<Phase>('connect');
  // Bloqueia o retroceder do browser enquanto o torneio decorre (sair continua possível pelo botão).
  useEffect(() => { if (phase !== 'connect') return registarBloqueioNavegacao(() => true); }, [phase]);

  const [tournamentState, setTournamentState] = useState<TournamentState | null>(null);
  const [currentMatch, setCurrentMatch] = useState<Match | null>(null);
  const [myRole, setMyRole] = useState<Seat | null>(null);
  const [isMyTurn, setIsMyTurn] = useState(false);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [currentGameId, setCurrentGameId] = useState<GameId | null>(null);
  const [currentGameNumber, setCurrentGameNumber] = useState(1);
  const [matchScore, setMatchScore] = useState<Score>(NO_SCORE);
  const [gameJustEnded, setGameJustEnded] = useState(false);
  // «Estou pronto»: pedido local (otimista), jogo a que se refere e confirmação do servidor.
  const [readyRequested, setReadyRequested] = useState(false);
  const [nextGameNumber, setNextGameNumber] = useState(1);
  const [readyFlagsRaw, setReadyFlags] = useState<ReadyFlags>(NO_READY);
  const [lastGameWinnerId, setLastGameWinnerId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<unknown>(null);
  const [activeGames, setActiveGames] = useState<ActiveGameInfo[]>([]);
  const [spectatorMatchStates, setSpectatorMatchStates] = useState<Map<string, SpectatorMatchState>>(new Map());
  const [selectedSpectateMatchId, setSelectedSpectateMatchId] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(0);
  const logsEndRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<TournamentClient | null>(null);
  // Refs para os handlers não recriarem o cliente quando o estado muda.
  const playerIdRef = useRef<string | null>(null);
  const reconnectionCodeRef = useRef<string | null>(null);
  /** Confronto e jogo do tabuleiro em ecrã (`id:jogo`). */
  const boardKeyRef = useRef<string | null>(null);
  /** Este aparelho acabou de receber `welcome` (entrada ou reentrada). */
  const justJoinedRef = useRef(false);
  const currentGameIdRef = useRef<GameId | null>(null);

  const addLog = useCallback((message: string, type: LogEntry['type'] = 'info') => {
    setLogs(prev => [...prev.slice(-50), { id: logIdRef.current++, timestamp: new Date(), message, type }]);
  }, []);
  // Rola só dentro do painel do registo (a página não salta no telemóvel).
  useEffect(() => { const panel = logsEndRef.current?.parentElement; if (panel) panel.scrollTop = panel.scrollHeight; }, [logs]);
  useEffect(() => { playerIdRef.current = playerId; reconnectionCodeRef.current = reconnectionCode; }, [playerId, reconnectionCode]);
  useEffect(() => { currentGameIdRef.current = currentGameId; }, [currentGameId]);

  const clearGameEnd = () => { setGameJustEnded(false); setLastGameWinnerId(null); };
  const clearReady = () => { setReadyRequested(false); setReadyFlags(NO_READY); };
  /** Converte o estado de rede para o formato local (ou assume que já é local). */
  const showNetworkState = (raw: unknown) => {
    try { setGameState(fromNetworkGameState(currentGameIdRef.current || 'gatos-caes', raw as any)); } catch { setGameState(raw); }
  };

  const handleServerMessage = useCallback((message: ServerMessage) => {
    switch (message.type) {
      case 'welcome': {
        justJoinedRef.current = true;
        setPlayerId(message.playerId);
        if (message.reconnectionCode) setReconnectionCode(message.reconnectionCode);
        const normalized = normalizeTournamentState((message as any).tournamentState ?? null);
        if (normalized) { setTournamentState(normalized); setCurrentGameId(normalized.gameId); }
        // Reentrada depois do fim (ou já eliminado): o ecrã final, não a sala de espera.
        const finishedForMe = normalized?.phase === 'finished' || normalized?.players.some(p => p.id === message.playerId && p.status === 'eliminated');
        setPhase(finishedForMe ? 'finished' : 'lobby');
        addLog('Inscrito no campeonato!', 'success');
        break;
      }
      case 'tournament_state_update': {
        // Formato antigo do servidor Bun ({ tournamentState }) ou novo (campos planos).
        const anyMsg = message as any;
        const newState = anyMsg.tournamentState ? normalizeTournamentState(anyMsg.tournamentState) : tournamentStateFromUpdate(message as TournamentStateUpdateMessage);
        if (!newState) break;
        setTournamentState(newState);
        // Eliminado pelo professor enquanto esperava: mostrar o ecrã de fim.
        if (newState.players.some(p => p.id === playerIdRef.current && p.status === 'eliminated')) setPhase(prev => (prev === 'lobby' ? 'finished' : prev));
        break;
      }
      case 'match_assigned': {
        const { match } = message;
        setCurrentMatch(match);
        setReadyRequested(false);
        setNextGameNumber(match.currentGame || 1);
        // Confronto (re)atribuído a meio de um jogo: o tabuleiro guardado pode estar desatualizado se
        // este aparelho acabou de (re)entrar ou se o confronto/jogo mudou. Só se joga depois do estado
        // do servidor; quem ficou ligado mantém o tabuleiro quando o adversário volta.
        const key = `${match.id}:${match.currentGame}`;
        if (match.phase === 'playing' && (justJoinedRef.current || boardKeyRef.current !== key)) { setGameState(null); setIsMyTurn(false); }
        boardKeyRef.current = key;
        justJoinedRef.current = false;
        setReadyFlags({ matchId: match.id, gameNumber: match.currentGame || 1, player1: match.player1Ready ?? false, player2: match.player2Ready ?? false });
        clearGameEnd();
        setMyRole(message.yourRole);
        setCurrentGameNumber(match.currentGame || 1);
        setMatchScore(match.score || NO_SCORE);
        setPhase('match');
        setSelectedSpectateMatchId(null);
        addLog(`Confronto atribuído: Tu vs ${message.opponentName}`, 'success');
        break;
      }
      case 'game_start':
        boardKeyRef.current = `${message.matchId}:${message.gameNumber}`;
        setIsMyTurn(message.youStart);
        setNextGameNumber(message.gameNumber);
        clearReady();
        setCurrentGameNumber(message.gameNumber);
        clearGameEnd();
        if (message.yourRole) setMyRole(message.yourRole);
        setCurrentMatch(prev => (prev ? { ...prev, phase: 'playing' } : prev));
        showNetworkState(message.initialState);
        addLog(`Jogo ${message.gameNumber} começou! ${message.youStart ? 'É a tua vez!' : 'Aguarda a jogada do adversário.'}`, 'info');
        break;
      case 'game_state_update':
        setIsMyTurn(message.yourTurn);
        showNetworkState(message.gameState);
        break;
      case 'game_end':
        showNetworkState(message.finalState);
        if (message.matchScore) setMatchScore(message.matchScore);
        setGameJustEnded(true);
        setNextGameNumber(message.gameNumber + 1);
        clearReady();
        setLastGameWinnerId(message.winnerId);
        setCurrentMatch(prev => (prev ? { ...prev, phase: 'waiting' } : prev));
        addLog(`Jogo ${message.gameNumber} terminou!`, 'info');
        break;
      case 'match_end': {
        setCurrentMatch(null);
        clearReady();
        setMyRole(null);
        setGameState(null);
        setCurrentGameNumber(1);
        setMatchScore(NO_SCORE);
        clearGameEnd();
        const { player1Wins, player2Wins } = message.finalScore;
        if (message.youWon) addLog(`🎉 Ganhaste o confronto! ${player1Wins}-${player2Wins}`, 'success');
        else addLog(`Perdeste o confronto. ${player1Wins}-${player2Wins}`, 'warning');
        if (message.eliminatedFromTournament) {
          addLog('Foste eliminado do campeonato.', 'error');
          setPhase('finished');
        } else {
          // Continua no torneio: volta à sala de espera/espectador até ao próximo confronto.
          if (message.nextBracket === 'grandFinalReset') addLog('Vai haver uma final de desempate!', 'info');
          else if (!message.youWon) addLog('Vais para a Losers Bracket. Uma derrota e estás eliminado!', 'warning');
          setPhase('lobby');
        }
        break;
      }
      case 'tournament_end': {
        setPhase('finished');
        const isChampion = message.championId === playerIdRef.current;
        addLog(isChampion ? '🏆 PARABÉNS! És o CAMPEÃO!' : `O campeonato terminou. Campeão: ${message.championName}`, isChampion ? 'success' : 'info');
        break;
      }
      case 'error':
        addLog(`Erro: ${message.message}`, 'error');
        // Reentrada recusada porque o aluno já foi eliminado.
        if (message.code === 'PLAYER_ELIMINATED') setPhase('finished');
        break;
      case 'info':
        addLog(message.message, 'info');
        break;
      case 'ready_state':
        setNextGameNumber(message.gameNumber);
        if (message.reset) setReadyRequested(false);
        setReadyFlags({ matchId: message.matchId, gameNumber: message.gameNumber, player1: message.player1Ready, player2: message.player2Ready });
        break;
      case 'active_games_list':
        if (!message.gameId || message.gameId === currentGameIdRef.current) setActiveGames(message.games);
        break;
      case 'spectator_game_state': {
        if (message.gameId !== currentGameIdRef.current) break;
        const { matchId, gameNumber, gameState: state, bracket, round, player1Name, player2Name, score, whoseTurn } = message;
        setSpectatorMatchStates(prev => new Map(prev).set(matchId, { matchId, gameNumber, gameState: state, bracket, round, player1Name, player2Name, score, whoseTurn }));
        break;
      }
    }
  }, [addLog]);

  useEffect(() => () => { clientRef.current?.disconnect(); clientRef.current = null; }, []);

  /** A recuperação automática desistiu (ou o código foi recusado): volta ao ecrã de entrada com o código preenchido. */
  function returnToCodeScreen() {
    const code = clientRef.current?.reconnectionCode ?? reconnectionCodeRef.current;
    if (code) setReconnectionCodeInput(code);
    setPhase(prev => (prev === 'lobby' || prev === 'match' ? 'connect' : prev));
  }
  /** Cria um cliente novo; um cliente cancelado ou substituído já não mexe na página. */
  function startClient(url: string, connectedMessage: string) {
    clientRef.current?.disconnect();
    const client = createTournamentClient(url);
    clientRef.current = client;
    const isCurrent = () => clientRef.current === client;
    client.setEventHandlers({
      onConnectionStatusChange: (status, error) => {
        if (!isCurrent()) return;
        setConnectionStatus(status);
        setConnectionError(error ?? null);
        if (status === 'connected') addLog(connectedMessage, 'success');
        else if (status === 'error') addLog(`Erro de ligação: ${error}`, 'error');
        else if (status === 'disconnected') { addLog('Desligado do servidor.', 'warning'); returnToCodeScreen(); }
      },
      onMessage: message => { if (isCurrent()) handleServerMessage(message); },
    });
    return { client, isCurrent };
  }
  const handleConnect = async () => {
    if (!playerName.trim()) return addLog('Introduz o teu nome!', 'error');
    if (!useMockServer && !serverUrl.trim()) return addLog('Introduz o endereço do servidor!', 'error');
    const effectiveUrl = useMockServer ? 'mock' : serverUrl;
    const { client, isCurrent } = startClient(effectiveUrl, useMockServer ? 'Modo de teste iniciado!' : 'Ligado ao servidor!');
    try {
      await client.connect(effectiveUrl);
      if (!isCurrent()) { client.disconnect(); return; }
      client.send({ type: 'join_tournament', gameId: selectedGame, playerName: playerName.trim(), classId: classId.trim() || undefined });
    } catch {
      if (isCurrent()) addLog('Falha ao ligar ao servidor.', 'error');
    }
  };
  const handleRejoin = async () => {
    if (!reconnectionCodeInput.trim() || reconnectionCodeInput.length !== 6) return addLog('Introduz um código de reconexão válido (6 caracteres)!', 'error');
    if (!serverUrl.trim()) return addLog('Introduz o endereço do servidor!', 'error');
    const { client, isCurrent } = startClient(serverUrl, 'Ligado ao servidor!');
    try {
      addLog(`A reconectar com código ${reconnectionCodeInput}...`, 'info');
      await client.rejoin(serverUrl, reconnectionCodeInput);
      if (!isCurrent()) client.disconnect();
    } catch {
      if (isCurrent()) addLog('Falha ao reconectar ao servidor.', 'error');
    }
  };

  // Só conta a prontidão do confronto em ecrã (entre jogos, o servidor já fala do seguinte).
  const readyFlags = readyFlagsRaw.matchId === currentMatch?.id ? readyFlagsRaw : NO_READY;
  const myReadyConfirmed = myRole ? readyFlags[myRole] : false;
  const handleReadyForMatch = () => {
    // Um só pedido por jogo: o botão desaparece logo ao primeiro clique.
    if (!currentMatch || !clientRef.current || readyRequested || myReadyConfirmed || connectionStatus !== 'connected') return;
    setReadyRequested(true);
    clientRef.current.send({ type: 'ready_for_match', matchId: currentMatch.id, gameNumber: nextGameNumber });
  };
  // Confirmado pelo servidor: manda o estado do servidor (uma pausa volta a mostrar o botão).
  useEffect(() => { if (readyRequested && myReadyConfirmed) setReadyRequested(false); }, [readyRequested, myReadyConfirmed]);
  // Sem confirmação (ex.: ligação perdida), o botão volta passados 6 s.
  useEffect(() => {
    if (!readyRequested || myReadyConfirmed) return;
    const timer = setTimeout(() => setReadyRequested(false), 6000);
    return () => clearTimeout(timer);
  }, [readyRequested, myReadyConfirmed]);

  const handleMove = (move: unknown) => {
    // Sem lugar recuperado, uma jogada não chegaria ao servidor; previews não são jogadas.
    if (!currentMatch || !clientRef.current || !isMyTurn || connectionStatus !== 'connected') return;
    if (move && typeof move === 'object' && (move as any).isPreview) return;
    let networkMove = move;
    if (currentGameId === 'produto' && move) {
      // O ProdutoBoard envia uma peça ({ pos | q, r, cor }); o servidor espera placements.
      const anyMove = move as any;
      const pos = anyMove.pos || (typeof anyMove.q === 'number' && typeof anyMove.r === 'number' ? { q: anyMove.q, r: anyMove.r } : null);
      if (pos && anyMove.cor) networkMove = { placements: [{ coord: { q: pos.q, r: pos.r }, color: anyMove.cor === 'preta' ? 'black' : 'white' }] };
    } else if (currentGameId === 'atari-go' && move) networkMove = toNetworkAtariGoMove(move as AtariGoPosicao);
    else if (currentGameId === 'faisca' && move) networkMove = toNetworkFaiscaMove(move as FaiscaMove);
    else if (currentGameId === 'nex' && move) networkMove = toNetworkNexMove(move as NexAcao);
    clientRef.current.send({ type: 'submit_move', matchId: currentMatch.id, gameNumber: currentGameNumber, move: networkMove });
  };
  const handleDisconnect = () => {
    clientRef.current?.disconnect();
    clientRef.current = null;
    setPhase('connect');
    setTournamentState(null);
    setCurrentMatch(null);
    clearReady();
    setMyRole(null);
    setGameState(null);
    setPlayerId(null);
    setConnectionStatus('disconnected');
    clearGameEnd();
  };

  const opponentSeat: Seat | null = myRole === 'player1' ? 'player2' : myRole === 'player2' ? 'player1' : null;
  return (
    <div className="min-h-screen flex flex-col">
      {/* Só se pode voltar no ecrã de ligação; durante o torneio não se sai por acidente. */}
      <Header titulo="Modo Campeonato" onVoltar={phase === 'connect' ? onVoltar : undefined} />
      <main className="flex-1 p-4 md:p-6">
        <div className="max-w-6xl mx-auto">
          {/* Sempre montado para os leitores de ecrã anunciarem a religação; o aviso fica fixo no topo. */}
          <div role="status" aria-live="polite">
            {phase === 'match' && currentMatch && connectionStatus !== 'connected' && (
              <div className="fixed top-2 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,28rem)] rounded-lg border p-3 text-center font-medium [background:var(--painel)] [border-color:var(--ouro)] [color:var(--tinta)] [box-shadow:var(--sombra)]">
                {t('📶 A voltar a ligar… Espera um pouco.')}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              {phase === 'connect' && <ConnectForm {...{
                serverUrl, setServerUrl, useMockServer, setUseMockServer, playerName, setPlayerName, classId, setClassId, selection: gameSelection, setSelection: setGameSelection,
                selectedGame, setSelectedGame, connectionStatus, connectionError, onConnect: handleConnect, reconnectionCodeInput, setReconnectionCodeInput, onRejoin: handleRejoin, onCancel: handleDisconnect,
              }} />}
              {phase === 'lobby' && tournamentState && (
                <TournamentLobby tournamentState={tournamentState} playerId={playerId} reconnectionCode={reconnectionCode} activeGames={activeGames}
                  spectatorMatchStates={spectatorMatchStates} selectedSpectateMatchId={selectedSpectateMatchId} onSelectSpectateMatch={setSelectedSpectateMatchId} currentGameId={currentGameId} />
              )}
              {phase === 'match' && currentMatch && (
                <MatchArea reconnecting={connectionStatus !== 'connected'} match={currentMatch} myRole={myRole} isMyTurn={isMyTurn} gameId={currentGameId} gameState={gameState}
                  currentGameNumber={currentGameNumber} matchScore={matchScore} gameJustEnded={gameJustEnded} lastGameWinnerId={lastGameWinnerId} playerId={playerId}
                  onReady={handleReadyForMatch} iAmReady={readyRequested || myReadyConfirmed} opponentReady={opponentSeat ? readyFlags[opponentSeat] : false}
                  opponentOnline={tournamentState?.players.find(p => p.id === (myRole === 'player1' ? currentMatch.player2?.id : currentMatch.player1?.id))?.isOnline ?? true}
                  onMove={handleMove} />
              )}
              {phase === 'finished' && !tournamentState && <EliminatedNotice onLeave={handleDisconnect} />}
              {phase === 'finished' && tournamentState && <TournamentFinished tournamentState={tournamentState} playerId={playerId} onNewTournament={handleDisconnect} />}
            </div>
            <div className="lg:col-span-1">
              <EventLog logs={logs} logsEndRef={logsEndRef} connectionStatus={connectionStatus} onDisconnect={phase !== 'connect' ? handleDisconnect : undefined} />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

// ============================================================================
// Componentes auxiliares
// ============================================================================

interface ConnectFormProps {
  serverUrl: string; setServerUrl: (url: string) => void; useMockServer: boolean; setUseMockServer: (use: boolean) => void;
  playerName: string; setPlayerName: (name: string) => void; classId: string; setClassId: (id: string) => void;
  selection: BrowsableSelection; setSelection: (selection: BrowsableSelection) => void; selectedGame: GameId; setSelectedGame: (game: GameId) => void;
  connectionStatus: ConnectionStatus; connectionError: string | null; onConnect: () => void;
  reconnectionCodeInput: string; setReconnectionCodeInput: (code: string) => void; onRejoin: () => void;
  /** Cancela uma ligação em curso (visível junto ao botão, também no telemóvel). */
  onCancel: () => void;
}
function ConnectForm(p: ConnectFormProps) {
  const { t } = useTranslation();
  const games = getGamesFor('tournament', isIntegrationPreview(), p.selection).map(game => game.id);
  const isConnecting = p.connectionStatus === 'connecting';
  const noServer = !p.serverUrl.trim() || p.serverUrl === 'custom';
  const textInput = (value: string, set: (v: string) => void, placeholder: string) =>
    <input type="text" value={value} onChange={e => set(e.target.value)} placeholder={placeholder} className={`${FIELD} px-4 py-3`} disabled={isConnecting} />;
  return (
    <div className={`${PANEL} p-6 md:p-8`}>
      <h2 className="text-2xl font-bold [color:var(--tinta)] mb-6 flex items-center gap-3"><span>🏆</span>{t("Entrar no Campeonato")}</h2>
      <div className="space-y-4">
        <div>
          <label className="block [color:var(--tinta)] text-sm font-medium mb-2">{t("O teu nome *")}</label>
          {textInput(p.playerName, p.setPlayerName, t("Ex: João Silva"))}
        </div>
        <div>
          <label className="block [color:var(--tinta)] text-sm font-medium mb-2">{t("Turma (opcional)")}</label>
          {textInput(p.classId, p.setClassId, t("Ex: 5ºA"))}
        </div>
        <div>
          <GameSelectionControl selection={p.selection} disabled={isConnecting} onChange={value => {
            p.setSelection(value);
            p.setSelectedGame(getGamesFor('tournament', isIntegrationPreview(), value)[0]!.id);
          }} />
          <label htmlFor="tournament-game" className="block [color:var(--tinta)] text-sm font-medium mb-2">{t("Jogo do campeonato *")}</label>
          <select id="tournament-game" value={p.selectedGame} onChange={e => p.setSelectedGame(e.target.value as GameId)} className={`${FIELD} px-4 py-3`} disabled={isConnecting}>
            {games.map(g => <option key={g} value={g} className="[background:var(--painel)] [color:var(--tinta)]">{t(GAME_NAMES[g])}</option>)}
          </select>
          <p className="[color:var(--tinta-suave)] text-xs mt-1">{t("Mais jogos em breve!")}</p>
        </div>
        {/* Modo de teste (bot local) ou servidor real */}
        <div className={`rounded-lg p-4 ${BOX}`}>
          <div className="flex items-center justify-between mb-3">
            <label className="[color:var(--tinta)] text-sm font-medium">{t("Modo de ligação")}</label>
            <button type="button" aria-label={t("Modo de ligação")} aria-pressed={p.useMockServer} onClick={() => p.setUseMockServer(!p.useMockServer)} disabled={isConnecting}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${p.useMockServer ? '[background:var(--jogo-dominorio)]' : '[background:var(--sucesso)]'} disabled:opacity-50`}>
              <span className={`inline-block h-4 w-4 transform rounded-full [background:var(--painel)] transition-transform ${p.useMockServer ? 'translate-x-1' : 'translate-x-6'}`} />
            </button>
          </div>
          {p.useMockServer ? (
            <div className={`rounded-lg p-3 ${tint('--jogo-dominorio')}`}>
              <p className="[color:var(--tinta)] text-sm"><strong>{t("Modo de teste")}</strong>{t(" - Jogas contra um bot simulado localmente. Ideal para treinar e testar a interface.")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className={`rounded-lg p-3 ${tint('--sucesso')}`}>
                <p className="[color:var(--sucesso)] text-sm"><strong>{t("Modo campeonato")}</strong>{t(" - Liga-te ao servidor do professor para competir contra colegas em tempo real!")}</p>
              </div>
              <div>
                <label className="block [color:var(--tinta-suave)] text-xs font-medium mb-1">{t("Servidor do torneio")}</label>
                <select value={PRESET_TOURNAMENT_SERVERS.find(s => s.url === p.serverUrl)?.url || 'custom'} onChange={e => p.setServerUrl(e.target.value === 'custom' ? '' : e.target.value)}
                  className={`${FIELD} px-3 py-2 text-sm mb-2`} disabled={isConnecting}>
                  {PRESET_TOURNAMENT_SERVERS.map(server => <option key={server.url} value={server.url} className="[background:var(--painel)] [color:var(--tinta)]">{t(server.label)}</option>)}
                </select>
                {/* Endereço livre quando é 'custom' ou não corresponde a nenhum servidor pré-definido */}
                {!PRESET_TOURNAMENT_SERVERS.some(s => s.url === p.serverUrl && s.url !== 'custom') && (
                  <input type="text" value={p.serverUrl} onChange={e => p.setServerUrl(e.target.value)} placeholder={t("wss://torneio.exemplo.com ou ws://192.168.1.100:4000")}
                    className={`${FIELD} px-3 py-2 font-mono text-sm`} disabled={isConnecting} />
                )}
                <p className="[color:var(--tinta-suave)] text-xs mt-1">{t("Introduz o endereço da escola ou usa o servidor configurado no ambiente, se existir.")}</p>
              </div>
            </div>
          )}
        </div>
        {p.connectionError && <div className={`rounded-lg p-3 ${tint('--perigo')}`}><p className="[color:var(--perigo)] text-sm">{t(p.connectionError)}</p></div>}
        <button onClick={p.onConnect} disabled={isConnecting || !p.playerName.trim() || (!p.useMockServer && noServer)}
          className="w-full py-4 px-6 rounded-xl [background:var(--tinta)] [color:var(--fundo)] font-bold text-lg [box-shadow:var(--sombra)] hover:[background:var(--tinta-suave)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
          {isConnecting ? <><span className="animate-spin">⏳</span>{t("A ligar...")}</> : <><span>🎮</span>{t(p.useMockServer ? 'Iniciar Treino' : 'Entrar no Campeonato')}</>}
        </button>
        {isConnecting && <button onClick={p.onCancel} className="mt-2 w-full py-2 px-4 rounded-lg border [border-color:var(--perigo)] [color:var(--perigo)] text-sm">{t('Cancelar')}</button>}
        {!p.useMockServer && (
          <div className="mt-6 pt-6 border-t [border-color:var(--linha)]">
            <h3 className="[color:var(--tinta)] text-sm font-medium mb-3 flex items-center gap-2"><span>🔄</span>{t("Voltar a entrar no torneio")}</h3>
            <p className="[color:var(--tinta-suave)] text-xs mb-3">{t("Se foste desconectado, insere o teu código de reconexão:")}</p>
            <div className="flex gap-2">
              <input type="text" value={p.reconnectionCodeInput} onChange={e => p.setReconnectionCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder={t("ABC234")} maxLength={6} disabled={isConnecting}
                className={`${FIELD} min-w-0 flex-1 px-3 py-2 font-mono text-lg tracking-widest text-center uppercase`} />
              <button onClick={p.onRejoin} disabled={isConnecting || p.reconnectionCodeInput.length !== 6 || noServer}
                className="px-4 py-2 rounded-lg border [border-color:var(--linha)] [color:var(--tinta)] font-medium hover:[border-color:var(--tinta-suave)] hover:[background:color-mix(in_srgb,var(--tinta)_6%,transparent)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed">{t("Reconectar")}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface TournamentLobbyProps {
  tournamentState: TournamentState; playerId: string | null; reconnectionCode: string | null; activeGames: ActiveGameInfo[];
  spectatorMatchStates: Map<string, SpectatorMatchState>; selectedSpectateMatchId: string | null; onSelectSpectateMatch: (matchId: string | null) => void; currentGameId: GameId | null;
}
function TournamentLobby({ tournamentState, playerId, reconnectionCode, activeGames, spectatorMatchStates, selectedSpectateMatchId, onSelectSpectateMatch, currentGameId }: TournamentLobbyProps) {
  const { t } = useTranslation();
  const copyCode = () => { if (reconnectionCode) void navigator.clipboard.writeText(reconnectionCode); };
  const spectate = selectedSpectateMatchId ? spectatorMatchStates.get(selectedSpectateMatchId) : null;
  const spectatorGameState = useMemo(() => {
    if (!spectate?.gameState || !currentGameId) return null;
    try { return fromNetworkGameState(currentGameId, spectate.gameState as any); } catch { return spectate.gameState; }
  }, [spectate, currentGameId]);
  const stat = (label: string, value: ReactNode) => <div className={`rounded-lg px-3 py-2 ${BOX}`}><p className="[color:var(--tinta-suave)] text-xs">{t(label)}</p><p className="[color:var(--tinta)] font-medium text-sm">{value}</p></div>;
  return (
    <>
      {/* Sobreposição de espera enquanto o torneio decorre: observar outros jogos */}
      {tournamentState.phase === 'running' && (
        <div className="fixed inset-0 [background:rgb(16_24_40_/_0.85)] z-40 flex flex-col p-4 overflow-auto">
          <div className="max-w-5xl mx-auto w-full flex-1 flex flex-col gap-4">
            <div className={`${PANEL} p-4`}>
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    <div className="text-4xl animate-bounce">⏳</div>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-12 h-12 border-3 [border-color:color-mix(in_srgb,var(--ouro)_30%,transparent)] [border-top-color:var(--ouro)] rounded-full animate-spin"></div>
                    </div>
                  </div>
                  <div>
                    <h2 className="text-xl font-bold [color:var(--tinta)]">{t("A aguardar o teu match")}</h2>
                    <p className="[color:var(--tinta-suave)] text-sm">{t("Enquanto esperas, podes observar outros jogos!")}</p>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  {stat('Jogo', t(GAME_NAMES[tournamentState.gameId]))}
                  {stat('Jogadores', <>{tournamentState.players.filter(p => p.isOnline !== false).length}/{tournamentState.players.length}</>)}
                  {reconnectionCode && (
                    <div className={`rounded-lg px-3 py-2 ${tint('--ouro', 12)} flex items-center gap-2`}>
                      <div>
                        <p className="[color:var(--tinta-suave)] text-xs">{t("Código")}</p>
                        <p className="font-mono font-bold [color:var(--tinta)] text-sm tracking-wider">{t(reconnectionCode)}</p>
                      </div>
                      <button onClick={copyCode} title={t("Copiar")} className="p-1 rounded border [border-color:var(--linha)] [color:var(--tinta-suave)] text-xs hover:[background:color-mix(in_srgb,var(--tinta)_8%,transparent)]">📋</button>
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[500px]">
              <div className={`${PANEL} p-4`}>
                <h3 className="[color:var(--tinta)] font-semibold mb-3 flex items-center gap-2"><span>🎮</span>{t("Jogos em Curso (")}{activeGames.length})</h3>
                {activeGames.length === 0 ? (
                  <div className="[color:var(--tinta-suave)] text-sm text-center py-8">
                    <p className="text-3xl mb-2">🔍</p>
                    <p>{t("Nenhum jogo a decorrer neste momento.")}</p>
                    <p className="text-xs mt-1">{t("Os jogos aparecerão aqui quando começarem.")}</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[400px] overflow-y-auto">
                    {activeGames.map(game => {
                      const selected = selectedSpectateMatchId === game.matchId;
                      return (
                        <button key={game.matchId} onClick={() => onSelectSpectateMatch(selected ? null : game.matchId)}
                          className={`w-full text-left p-3 rounded-xl transition-all ${selected ? SELECTED : UNSELECTED}`}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] uppercase tracking-wider [color:var(--tinta-suave)]">{t(BRACKET_SHORT[game.bracket] ?? '🟠 Losers')}{t(' • Ronda ' + game.round)}</span>
                            <span className="text-xs [color:var(--tinta-suave)]">{t("Jogo ")}{game.gameNumber}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <div className="flex-1">
                              <p className="[color:var(--tinta)] font-medium text-sm truncate">{t(game.player1Name)}</p>
                              <p className="[color:var(--tinta-suave)] text-sm truncate">{t("vs ")}{t(game.player2Name)}</p>
                            </div>
                            <div className="text-right"><ScoreLine left={game.score.player1Wins} right={game.score.player2Wins} className="text-xl" /></div>
                          </div>
                          {selected && <div className="mt-2 text-[10px] [color:var(--ouro)] flex items-center gap-1"><span className="animate-pulse">👁️</span>{t(" A observar")}</div>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className={`lg:col-span-2 ${PANEL} p-4 flex flex-col`}>
                {!selectedSpectateMatchId ? (
                  <Centered><p className="text-5xl mb-4">👈</p><p className="font-medium">{t("Seleciona um jogo para observar")}</p><p className="text-sm mt-1">{t("Clica num jogo da lista à esquerda")}</p></Centered>
                ) : spectate && spectatorGameState && currentGameId ? (
                  <>
                    <div className="mb-4 pb-3 border-b [border-color:var(--linha)]">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="[color:var(--tinta-suave)] text-xs uppercase tracking-wider">{t(BRACKET_LONG[spectate.bracket] ?? '🟠 Losers Bracket')}{t(' • Ronda ' + spectate.round)}</p>
                          <p className="[color:var(--tinta)] font-semibold">{t(spectate.player1Name)}{t(" vs ")}{t(spectate.player2Name)}</p>
                        </div>
                        <div className="text-right">
                          <ScoreLine left={spectate.score.player1Wins} right={spectate.score.player2Wins} className="text-2xl" gap="mx-2" />
                          <p className="[color:var(--tinta-suave)] text-xs">{t("Jogo ")}{spectate.gameNumber}</p>
                        </div>
                      </div>
                      {spectate.whoseTurn && <p className="text-sm mt-2 [color:var(--ouro)]">{t("Vez de: ")}{t(spectate.whoseTurn === 'player1' ? spectate.player1Name : spectate.player2Name)}</p>}
                    </div>
                    <div className="flex-1 flex items-center justify-center">
                      <div className="w-full max-w-md">
                        <TournamentBoard gameId={currentGameId} state={spectatorGameState} gameNumber={spectate.gameNumber} player1Name={spectate.player1Name} player2Name={spectate.player2Name} />
                      </div>
                    </div>
                    <div className={`mt-4 rounded-lg p-2 text-center ${tint('--ouro', 8)}`}><p className="[color:var(--tinta)] text-xs">{t("👁️ Modo espectador - Estás apenas a observar este jogo")}</p></div>
                  </>
                ) : (
                  <Centered><div className="animate-spin text-4xl mb-4">⏳</div><p>{t("A carregar estado do jogo...")}</p></Centered>
                )}
              </div>
            </div>
            <p className="[color:rgb(232_237_245_/_0.55)] text-xs text-center">{t("💡 Serás automaticamente redirecionado quando o teu match começar")}</p>
          </div>
        </div>
      )}
      <div className={`${PANEL} p-6 md:p-8`}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold [color:var(--tinta)] flex items-center gap-3"><span>🏟️</span>{t(GAME_NAMES[tournamentState.gameId])}</h2>
          <span className={`px-3 py-1 rounded-full text-sm font-medium ${tournamentState.phase === 'registration' ? 'border [border-color:var(--linha)] [color:var(--tinta-suave)]' : '[background:color-mix(in_srgb,var(--sucesso)_15%,transparent)] [color:var(--sucesso)]'}`}>
            {t(tournamentState.phase === 'registration' ? 'Inscrições abertas' : 'A decorrer')}
          </span>
        </div>
        {reconnectionCode && (
          <div className={`mb-6 rounded-lg p-4 ${tint('--ouro')}`}>
            <div className="flex items-center justify-between">
              <div>
                <p className="[color:var(--tinta-suave)] text-sm font-medium mb-1">{t("🔑 O teu código de reconexão")}</p>
                <p className="[color:var(--tinta-suave)] text-xs">{t("Guarda este código! Dá-o ao professor se fores desconectado.")}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`font-mono text-2xl font-bold [color:var(--tinta)] tracking-widest px-4 py-2 rounded-lg ${BOX}`}>{t(reconnectionCode)}</span>
                <button onClick={copyCode} title={t("Copiar código")} className="px-3 py-2 rounded-lg border [border-color:var(--linha)] [color:var(--tinta)] text-sm hover:[background:color-mix(in_srgb,var(--tinta)_6%,transparent)] transition-colors">📋</button>
              </div>
            </div>
          </div>
        )}
        <div>
          <h3 className="[color:var(--tinta)] text-sm font-medium mb-3">{t("Jogadores (")}{tournamentState.players.length})</h3>
          <div className="grid grid-cols-2 gap-2">
            {tournamentState.players.map(player => (
              <div key={player.id} className={`px-3 py-2 rounded-lg text-sm [color:var(--tinta)] ${player.id === playerId ? tint('--ouro', 15) : `border [border-color:var(--linha)] [background:var(--fundo)]`}`}>
                <span className="font-medium">{player.name}</span>
                {player.classId && <span className="[color:var(--tinta-suave)] ml-1">({t(player.classId)})</span>}
                {player.id === playerId && <span className="ml-1">👈</span>}
              </div>
            ))}
          </div>
        </div>
        {tournamentState.phase === 'registration' && <div className={`mt-6 rounded-lg p-4 ${BOX}`}><p className="[color:var(--tinta)] text-sm">{t("⏳ A aguardar início do campeonato...")}</p></div>}
      </div>
    </>
  );
}

interface MatchAreaProps {
  match: Match; myRole: Seat | null; isMyTurn: boolean; gameId: GameId | null; gameState: unknown; currentGameNumber: number; matchScore: Score;
  gameJustEnded: boolean; lastGameWinnerId: string | null; playerId: string | null; onReady: () => void;
  /** Ligação a recuperar: o confronto fica visível mas sem interação. */
  reconnecting: boolean; iAmReady: boolean; opponentReady: boolean; opponentOnline: boolean; onMove: (move: unknown) => void;
}
function MatchArea({ match, myRole, isMyTurn, gameId, gameState, currentGameNumber, matchScore, gameJustEnded, lastGameWinnerId, playerId, onReady, reconnecting, iAmReady, opponentReady, opponentOnline, onMove }: MatchAreaProps) {
  const { t, msg } = useTranslation();
  // myRole é o lugar FIXO no confronto; os papéis do jogo trocam nos jogos pares
  // (jogos ímpares: player1 = jogador1, que começa; jogos pares: player2 = jogador1).
  const gameMyRole = (currentGameNumber % 2 === 0) === (myRole === 'player1') ? 'jogador2' : 'jogador1';
  const opponent = myRole === 'player1' ? match.player2 : match.player1;
  const myScore = myRole === 'player1' ? matchScore.player1Wins : matchScore.player2Wins;
  const opponentScore = myRole === 'player1' ? matchScore.player2Wins : matchScore.player1Wins;
  const iWonLastGame = lastGameWinnerId === playerId;
  const isDraw = lastGameWinnerId === null && gameJustEnded;
  const nextGameNumber = currentGameNumber + 1;
  const iStartNext = (nextGameNumber % 2 === 1 ? 'player1' : 'player2') === myRole;
  const matchContinues = myScore < 2 && opponentScore < 2; // melhor de 3
  const name = opponent?.name ?? '';
  const readyNote = <p role="status" className="[color:var(--sucesso)] text-sm mb-2">{msg('{0} já está pronto! Carrega no botão para começar.', [name])}</p>;
  const offlineNote = (cls: string) => <p className={`[color:var(--tinta-suave)] text-sm ${cls}`}>{msg('{0} está desligado. O jogo começa quando voltar.', [name])}</p>;
  const waiting = (cls: string) => <><p className={`font-bold [color:var(--sucesso)] ${cls}`}>{t("✅ Estás pronto!")}</p><p className="[color:var(--tinta)] animate-pulse">{msg('À espera de {0}…', [name])}</p></>;
  return (
    <div inert={reconnecting || undefined} aria-busy={reconnecting || undefined} className={`${PANEL} p-6 md:p-8 ${reconnecting ? 'opacity-50' : ''}`}>
      <div className="text-center mb-6">
        <div className="inline-block px-3 py-1 rounded-full border [border-color:var(--ouro)] [color:var(--tinta-suave)] text-sm mb-3">
          {match.round === 999 ? t('Grande Final') : match.round === 1000 ? t('Final de desempate')
            : <>{t(match.bracket === 'winners' ? 'Winners Bracket' : 'Losers Bracket')}{t(" • Ronda ")}{match.round}</>}
        </div>
        <h2 className="text-2xl font-bold [color:var(--tinta)] mb-2">{t("Tu vs ")}{opponent?.name}</h2>
        <ScoreLine left={myScore} right={opponentScore} className="text-4xl" gap="mx-2" />
        <p className="[color:var(--tinta-suave)] text-sm mt-1">{t("Melhor de 3 • Jogo ")}{currentGameNumber}</p>
      </div>
      {gameJustEnded && matchContinues && (
        <div className="text-center py-8">
          <div className={`inline-block p-6 rounded-xl ${iWonLastGame ? tint('--sucesso', 12) : isDraw ? BOX : tint('--perigo', 12)}`}>
            <div className="text-6xl mb-3">{t(iWonLastGame ? '🎉' : isDraw ? '🤝' : '😔')}</div>
            <h3 className="text-2xl font-bold [color:var(--tinta)] mb-2">{t(iWonLastGame ? 'Ganhaste esta partida!' : isDraw ? 'Empate!' : 'Perdeste esta partida...')}</h3>
            <p className="[color:var(--tinta-suave)] mb-4">{t("Resultado do match: ")}<span className="font-bold [color:var(--sucesso)]">{myScore}</span> - <span className="font-bold [color:var(--perigo)]">{opponentScore}</span></p>
            <div className={`rounded-lg p-3 mb-4 ${BOX}`}>
              <p className="[color:var(--tinta-suave)] text-sm">{t("Próxima partida: Jogo ")}{nextGameNumber}</p>
              <p className="[color:var(--tinta)] text-sm font-medium mb-1">
                {t(nextGameNumber % 2 === 0 ? '🔄 Papéis trocados! ' : '')}
                {gameId && <>{t("Serás ")}{t(NEXT_ROLE[gameId][iStartNext ? 0 : 1])}</>}
              </p>
              <p className="[color:var(--tinta-suave)] text-sm">{t(iStartNext ? '👆 Tu irás começar!' : '👀 O adversário irá começar.')}</p>
            </div>
            {opponentReady && !iAmReady && readyNote}
            {!opponentOnline && offlineNote('mb-2')}
            {iAmReady ? <div role="status" aria-live="polite">{waiting('')}</div>
              : <button onClick={onReady} className={BIG_BUTTON}>{t("▶️ Próxima Partida")}</button>}
          </div>
        </div>
      )}
      {match.phase === 'waiting' && !gameJustEnded && (
        <div className="text-center py-8" data-ready-panel>
          {iAmReady ? (
            <div role="status" aria-live="polite" className="space-y-2">{waiting('text-xl')}{!opponentOnline && offlineNote('')}</div>
          ) : (
            <>
              <p className="[color:var(--tinta)] mb-2">{t("Estás pronto para começar?")}</p>
              {opponentReady && readyNote}
              {!opponentOnline && offlineNote('mb-2')}
              <button onClick={onReady} className={`mt-2 ${BIG_BUTTON}`}>{t("✅ Estou pronto!")}</button>
            </>
          )}
        </div>
      )}
      {match.phase === 'playing' && !!gameState && gameId && myRole && (
        <div className="py-4">
          <div className="text-center mb-4">
            <span className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium ${isMyTurn ? '[background:color-mix(in_srgb,var(--sucesso)_15%,transparent)] [color:var(--sucesso)] animate-pulse' : `${BOX} [color:var(--tinta-suave)]`}`}>
              {t(isMyTurn ? '👆 É a tua vez!' : '⏳ A aguardar adversário...')}
            </span>
          </div>
          <TournamentBoard gameId={gameId} state={gameState} gameNumber={currentGameNumber} player1Name={match.player1?.name ?? ''} player2Name={match.player2?.name ?? ''}
            myRole={gameMyRole} isMyTurn={isMyTurn} onMove={onMove} boardKey={`${match.id}:${currentGameNumber}`} />
        </div>
      )}
    </div>
  );
}

/** Eliminado sem estado do torneio (ex.: reentrada com o código depois de ser eliminado). */
function EliminatedNotice({ onLeave }: { onLeave: () => void }) {
  const { t } = useTranslation();
  return (
    <div className={`${PANEL} p-6 md:p-8 text-center`}>
      <h2 className="text-3xl font-bold [color:var(--tinta)] mb-2">{t('Foste eliminado do campeonato.')}</h2>
      <button onClick={onLeave} className={`mt-6 ${BIG_BUTTON}`}>{t('❌ Sair do Campeonato')}</button>
    </div>
  );
}

function TournamentFinished({ tournamentState, playerId, onNewTournament }: { tournamentState: TournamentState; playerId: string | null; onNewTournament: () => void }) {
  const { t } = useTranslation();
  const isChampion = tournamentState.championId === playerId;
  const champion = tournamentState.players.find(p => p.id === tournamentState.championId);
  // Eliminado com o campeonato ainda a decorrer: não é o ecrã de fim de campeonato.
  const stillRunning = tournamentState.phase !== 'finished' && !isChampion;
  return (
    <div className={`${PANEL} p-6 md:p-8 text-center`}>
      <div className="text-8xl mb-4">{t(isChampion ? '🏆' : '🎮')}</div>
      <h2 className="text-3xl font-bold [color:var(--tinta)] mb-2">{t(isChampion ? 'CAMPEÃO!' : stillRunning ? 'Foste eliminado do campeonato.' : 'Campeonato Terminado')}</h2>
      {stillRunning && <p className="[color:var(--tinta)] text-lg mb-4">{t('O campeonato continua. Obrigado por jogares!')}</p>}
      {!isChampion && champion && <p className="[color:var(--tinta)] text-lg mb-4">{t("Campeão: ")}<span className="[color:var(--ouro)] font-bold">{champion.name}</span></p>}
      {isChampion && <p className="[color:var(--ouro)] text-lg mb-4">{t("Parabéns! Representas a escola em ")}{t(GAME_NAMES[tournamentState.gameId])}!</p>}
      <button onClick={onNewTournament} className={`mt-6 ${BIG_BUTTON}`}>{t(stillRunning ? '❌ Sair do Campeonato' : '🔄 Novo Campeonato')}</button>
    </div>
  );
}

const STATUS: Record<ConnectionStatus, [string, string]> = {
  disconnected: ['[background:var(--tinta-suave)]', 'Desligado'], connecting: ['[background:var(--ouro)] animate-pulse', 'A ligar...'],
  connected: ['[background:var(--sucesso)]', 'Ligado'], error: ['[background:var(--perigo)]', 'Erro'],
};
const LOG_COLORS: Record<LogEntry['type'], string> = { info: '[color:var(--tinta-suave)]', success: '[color:var(--sucesso)]', warning: '[color:var(--ouro)]', error: '[color:var(--perigo)]' };

function EventLog({ logs, logsEndRef, connectionStatus, onDisconnect }: { logs: LogEntry[]; logsEndRef: React.RefObject<HTMLDivElement | null>; connectionStatus: ConnectionStatus; onDisconnect?: () => void }) {
  const { t, locale } = useTranslation();
  const [dot, label] = STATUS[connectionStatus];
  return (
    <div className={`${PANEL} p-4 md:p-6 h-full flex flex-col`}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold [color:var(--tinta)] flex items-center gap-2"><span>📋</span>{t("Eventos")}</h3>
        <div className="flex items-center gap-2"><span className={`w-3 h-3 rounded-full ${dot}`} /><span className="[color:var(--tinta-suave)] text-sm">{t(label)}</span></div>
      </div>
      <div className="flex-1 min-h-[300px] max-h-[400px] overflow-y-auto space-y-1 text-sm font-mono">
        {logs.length === 0 ? <p className="[color:var(--tinta-suave)] text-center py-4">{t("Nenhum evento ainda...")}</p> : logs.map(log => (
          <div key={log.id} className={`${LOG_COLORS[log.type]} py-1`}>
            <span className="[color:var(--tinta-suave)] opacity-80">{t(formatDateTime(log.timestamp, locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</span>
            {t(' ')}{t(log.message)}
          </div>
        ))}
        <div ref={logsEndRef} />
      </div>
      {onDisconnect && (
        <button onClick={onDisconnect} className="mt-4 w-full py-2 px-4 rounded-lg border [border-color:var(--perigo)] [color:var(--perigo)] text-sm hover:[background:color-mix(in_srgb,var(--perigo)_10%,transparent)] transition-colors">{t("❌ Sair do Campeonato")}</button>
      )}
    </div>
  );
}
