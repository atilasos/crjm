import { describe, expect, test } from 'bun:test';
import {
  arb,
  assertProperty,
  checkProperty,
  domain,
  withSeededMathRandom,
} from '../property';

import {
  addPlayer,
  computeStandings,
  createTournament,
  eliminatePlayer,
  endGame,
  exportTournament,
  findActiveMatchForPlayer,
  findPlayerByCode,
  getActiveMatchesWithGameState,
  handlePlayerDisconnect,
  importTournament,
  pauseMatch,
  processMatchResult,
  reactivatePlayer,
  recordMove,
  restartCurrentGame,
  restartMatch,
  resumeMatch,
  scheduleMatches,
  setPlayerReady,
  startGame,
  startTournament,
  suspendPlayer,
  toTournamentState,
  type Tournament,
  type TournamentExport,
  type TournamentMatch,
} from '../../server/tournament-engine';
import { GAME_IDS } from '../../games/catalog';
import {
  applyGameMove,
  createGameState,
  getGameAdapter,
  isGameFinished,
  isGameSupported,
  isValidGameMove,
} from '../../server/game-adapter';
import { adminSessionCookie, isAdminAuthorized } from '../../server/admin-auth';
import {
  tournamentStateFromUpdate,
  type TournamentStateUpdateMessage,
} from '../../tournament/protocol';
import {
  fromNetworkAtariGoMove,
  fromNetworkAtariGoState,
  fromNetworkDominorioMove,
  fromNetworkDominorioState,
  fromNetworkFaiscaMove,
  fromNetworkGatosCaesMove,
  fromNetworkGatosCaesState,
  fromNetworkNexMove,
  fromNetworkNexState,
  fromNetworkProdutoMove,
  fromNetworkProdutoState,
  fromNetworkQuelhasMove,
  fromNetworkQuelhasState,
  fromNetworkYMove,
  fromNetworkYState,
  toNetworkAtariGoMove,
  toNetworkAtariGoState,
  toNetworkDominorioMove,
  toNetworkDominorioState,
  toNetworkFaiscaMove,
  toNetworkGatosCaesMove,
  toNetworkGatosCaesState,
  toNetworkNexMove,
  toNetworkNexState,
  toNetworkProdutoMove,
  toNetworkProdutoState,
  toNetworkQuelhasMove,
  toNetworkQuelhasState,
} from '../../tournament/game-protocol';
import {
  normalizeTournamentServerUrl,
  toTournamentAdminUrl,
  toTournamentHttpBaseUrl,
  toTournamentSpectatorUrl,
} from '../../tournament/server-config';

import { criarEstadoInicial as criarAtariGo, colocarPedra as colocarAtariGo } from '../../games/atari-go/logic';
import { criarEstadoInicial as criarDominorio, colocarDomino } from '../../games/dominorio/logic';
import { criarEstadoInicial as criarGatosCaes, colocarPeca as colocarGatosCaes } from '../../games/gatos-caes/logic';
import { criarEstadoInicial as criarQuelhas, colocarSegmento } from '../../games/quelhas/logic';
import { criarEstadoInicial as criarNex, executarColocacao as executarNexColocacao } from '../../games/nex/logic';
import { criarEstadoInicial as criarProduto, colocarPeca as colocarProduto } from '../../games/produto/logic';
import { criarEstadoInicial as criarFaisca, colocarPeca as colocarFaisca, getJogadasValidas as getFaiscaMoves } from '../../games/faisca/logic';
import { criarEstadoInicial as criarY, aplicarJogada as aplicarY, getJogadasValidas as getYMoves } from '../../games/y/logic';
import { NOS as Y_NOS } from '../../games/y/board';

function getAllMatches(t: Tournament): TournamentMatch[] {
  return [
    ...t.winnersMatches,
    ...t.losersMatches,
    ...(t.grandFinal ? [t.grandFinal] : []),
    ...(t.grandFinalReset ? [t.grandFinalReset] : []),
  ];
}

function getUnfinishedMatches(t: Tournament): TournamentMatch[] {
  return getAllMatches(t).filter((m) => m.phase !== 'finished');
}

function assertCoreTournamentInvariants(t: Tournament): void {
  // 1. No player appears in two unfinished matches simultaneously; no eliminated player is in an unfinished match
  const busy = new Set<string>();
  for (const m of getUnfinishedMatches(t)) {
    for (const seat of [m.player1, m.player2]) {
      if (!seat) continue;
      expect(busy.has(seat.id)).toBe(false);
      busy.add(seat.id);
      const p = t.playerById.get(seat.id);
      expect(p).toBeDefined();
      expect(p!.status).not.toBe('eliminated');
    }
  }

  // 2. Premature Grand Final invariant (f68d392b / d127e7f6):
  // If Grand Final exists and tournament is still running without reset, there must be at most 1 non-eliminated 0-loss and 1 non-eliminated 1-loss player
  if (t.grandFinal && t.grandFinal.phase !== 'finished') {
    const remaining = t.players.filter((p) => p.status !== 'eliminated');
    expect(remaining.length).toBe(2);
    expect(remaining.filter((p) => p.losses === 0).length).toBe(1);
    expect(remaining.filter((p) => p.losses === 1).length).toBe(1);
  }

  // 3. Reconnection-code privacy invariant (c2156ae1 / 41df37eb / 08cb4cd3):
  // Public state broadcast to students MUST NEVER include any player's reconnectionCode
  const pubState = toTournamentState(t);
  expect(pubState.tournamentId).toBe(t.id);
  const serialized = JSON.stringify(pubState);
  for (const p of t.players) {
    expect(serialized.includes(p.reconnectionCode)).toBe(false);
    expect('reconnectionCode' in pubState.players.find((pub) => pub.id === p.id)!).toBe(false);
  }

  // 4. Standings invariant (58d57094 / a4b41ec8 / 663c4a89 / 1df9b9c3):
  // Includes ALL players, ranks 1..N, champion is #1, active above eliminated, eliminated in reverse eliminationOrder
  const standings = computeStandings(t);
  expect(standings.length).toBe(t.players.length);
  if (t.championId) {
    expect(standings[0]?.playerId).toBe(t.championId);
  }
  let seenEliminated = false;
  let prevElimOrder = Number.POSITIVE_INFINITY;
  for (let i = 0; i < standings.length; i++) {
    expect(standings[i]!.rank).toBe(i + 1);
    const p = t.playerById.get(standings[i]!.playerId)!;
    if (p.status === 'eliminated') {
      seenEliminated = true;
      if (p.eliminationOrder !== null) {
        expect(p.eliminationOrder).toBeLessThanOrEqual(prevElimOrder);
        prevElimOrder = p.eliminationOrder;
      }
    } else {
      expect(seenEliminated).toBe(false);
    }
  }
}

// ============================================================================
// Dynamic Double-Elimination Bracket, Grand Final & Standings
// (f68d392b, ee6e7553, d127e7f6, 00dbcc87, a4b41ec8, 58d57094, e2bc67f3, 663c4a89)
// ============================================================================

describe('Tournament bracket, Grand Final, and standings historical bug properties', () => {
  test('f68d392b/ee6e7553/d127e7f6/e2bc67f3: double elimination terminates with 2n-2 or 2n-1 matches, no premature GF, valid standings', () => {
    assertProperty(
      'double-elimination-complete-lifecycle',
      arb.record({
        n: arb.int(2, 16),
        seed: arb.int(1, 0x7fffffff),
        matchPicks: arb.array(arb.record({ pick: arb.int(0, 64), winnerSide: arb.oneOf([1, 2] as const) }), {
          minLength: 40,
          maxLength: 40,
        }),
      }),
      ({ n, seed, matchPicks }) => {
        withSeededMathRandom(seed, () => {
          const t = createTournament('dominorio');
          for (let i = 0; i < n; i++) addPlayer(t, `Aluno ${i + 1}`, '4A', `sock-${i}`);
          expect(startTournament(t)).toBe(true);
          assertCoreTournamentInvariants(t);

          let step = 0;
          while (t.phase === 'running' && step < 200) {
            const open = getUnfinishedMatches(t);
            expect(open.length).toBeGreaterThan(0);
            const decision = matchPicks[step % matchPicks.length]!;
            const m = open[decision.pick % open.length]!;
            const winnerId = decision.winnerSide === 1 ? m.player1!.id : m.player2!.id;
            processMatchResult(t, m.id, winnerId);
            assertCoreTournamentInvariants(t);
            step++;
          }

          expect(t.phase).toBe('finished');
          expect(t.championId).not.toBeNull();
          const totalMatches = getAllMatches(t).length;
          if (t.grandFinalReset) {
            expect(totalMatches).toBe(2 * n - 1);
            // Both GF and GF Reset losers accumulated their losses (e2bc67f3)
            const resetLoserId =
              t.grandFinalReset.winnerId === t.grandFinalReset.player1!.id
                ? t.grandFinalReset.player2!.id
                : t.grandFinalReset.player1!.id;
            expect(t.playerById.get(resetLoserId)!.losses).toBe(2);
            expect(t.playerById.get(t.championId!)!.losses).toBe(1);
          } else {
            expect(totalMatches).toBe(2 * n - 2);
            expect(t.playerById.get(t.championId!)!.losses).toBe(0);
          }

          // Exactly n - 1 players eliminated, champion is undefeated or 1-loss
          const eliminated = t.players.filter((p) => p.status === 'eliminated');
          expect(eliminated.length).toBe(n - 1);
          // Every eliminated player has a unique eliminationOrder in 1..(n-1)
          const elimOrders = new Set(eliminated.map((p) => p.eliminationOrder));
          expect(elimOrders.size).toBe(n - 1);
        });
      },
      { runs: 50 },
    );
  });
});

// ============================================================================
// Seat vs Role & Best-of-3 Score Accounting
// (aabf18ca, 172225d7, cc90559b, e4a28fe2, 63714673, c77050b7)
// ============================================================================

describe('Tournament seat vs role and Best-of-3 historical bug properties', () => {
  test('aabf18ca/172225d7/cc90559b/e4a28fe2/c77050b7: score tracks fixed match seat across role swaps and records seat moves', () => {
    assertProperty(
      'seat-vs-role-best-of-3',
      arb.record({
        // Sequence of game winners specified by fixed seat (1 or 2)
        gameWinners: arb.array(arb.oneOf([1, 2] as const), { minLength: 3, maxLength: 3 }),
        movesPerGame: arb.array(arb.oneOf([1, 2] as const), { minLength: 2, maxLength: 6 }),
        seed: arb.int(1, 100_000),
      }),
      ({ gameWinners, movesPerGame, seed }) => {
        withSeededMathRandom(seed, () => {
          const t = createTournament('gatos-caes');
          addPlayer(t, 'Alice', undefined, 's1');
          addPlayer(t, 'Bruno', undefined, 's2');
          startTournament(t);
          const match = getUnfinishedMatches(t)[0]!;
          const p1Id = match.player1!.id;
          const p2Id = match.player2!.id;

          let expectedP1Wins = 0;
          let expectedP2Wins = 0;

          for (let g = 0; g < 3; g++) {
            // Ready confirmation + repeated click idempotence (R1 c77050b7)
            const r1 = setPlayerReady(t, match.id, p1Id);
            expect(r1.changed).toBe(true);
            const r1Repeat = setPlayerReady(t, match.id, p1Id);
            expect(r1Repeat.changed).toBe(false);
            expect(r1Repeat.match).toBe(match);
            const r2 = setPlayerReady(t, match.id, p2Id);
            expect(r2.bothReady).toBe(true);

            startGame(match, { game: g + 1 });
            // Game 1 -> player1 starts; Game 2 -> player2 starts; Game 3 -> player1 starts
            expect(match.whoStartsCurrentGame).toBe((g + 1) % 2 === 1 ? 'player1' : 'player2');
            expect(match.whoseTurn).toBe(match.whoStartsCurrentGame);
            expect(getActiveMatchesWithGameState(t).length).toBe(1);

            for (const seat of movesPerGame) {
              const moverId = seat === 1 ? p1Id : p2Id;
              recordMove(match, moverId, { seat }, { step: seat }, seat === 1 ? 'player2' : 'player1');
            }

            const winnerSeat = gameWinners[g]!;
            const winnerId = winnerSeat === 1 ? p1Id : p2Id;
            if (winnerSeat === 1) expectedP1Wins++;
            else expectedP2Wins++;

            const outcome = endGame(match, winnerId);
            // Score MUST match fixed match seat regardless of who started game 2!
            expect(match.score).toEqual({ player1Wins: expectedP1Wins, player2Wins: expectedP2Wins });

            // Recorded game moves MUST carry fixed seat 1 | 2 (c77050b7)
            const gameRec = match.games[g]!;
            expect(gameRec.starter).toBe((g + 1) % 2 === 1 ? 'player1' : 'player2');
            expect(gameRec.winner).toBe(winnerSeat === 1 ? 'player1' : 'player2');
            expect(gameRec.moves.map((m) => m.by)).toEqual(movesPerGame);

            if (expectedP1Wins === 2 || expectedP2Wins === 2) {
              expect(outcome.matchEnded).toBe(true);
              expect(outcome.matchWinnerId).toBe(winnerId);
              break;
            } else {
              expect(outcome.matchEnded).toBe(false);
              expect(match.currentGame).toBe(g + 2);
              expect(match.phase).toBe('waiting');
            }
          }
        });
      },
      { runs: 45 },
    );
  });
});

// ============================================================================
// Council Review Rounds 1–12 & Reconnection / Pause / Restart / Export-Import
// (6fcb585d, e60bfa77, f02a9ff7, c77050b7..1df9b9c3, c2156ae1, 41df37eb)
// ============================================================================

describe('Tournament Council Review Rounds 1–12 historical bug properties', () => {
  test('c77050b7..1df9b9c3: adversarial disconnect/reconnect/pause/restart/forfeit/export-import scripts maintain all invariants', () => {
    assertProperty(
      'council-rounds-1-12-state-machine',
      domain.tournamentScript({ minPlayers: 2, maxPlayers: 10, minActions: 6, maxActions: 30 }),
      ({ gameId, playerCount, rngSeed, actions }) => {
        withSeededMathRandom(rngSeed, () => {
          let t = createTournament(gameId);
          for (let i = 0; i < playerCount; i++) {
            addPlayer(t, `Jog${i + 1}`, '4B', `sock-${i}`);
          }

          // R2 (5e8b22ff): eliminatePlayer outside 'running' phase MUST be a no-op
          const elimBeforeStart = eliminatePlayer(t, t.players[0]!.id);
          expect(elimBeforeStart.endedMatches).toEqual([]);
          expect(t.players[0]!.status).toBe('active');

          expect(startTournament(t)).toBe(true);
          assertCoreTournamentInvariants(t);

          for (const action of actions) {
            if (t.phase !== 'running') break;

            switch (action.kind) {
              case 'finish-match': {
                const open = getUnfinishedMatches(t);
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                const winnerId = action.winnerSide === 1 ? m.player1!.id : m.player2!.id;
                processMatchResult(t, m.id, winnerId);
                // R1 (c77050b7): suspendedMatchId MUST be cleared when match ends
                expect(t.playerById.get(m.player1!.id)!.suspendedMatchId).not.toBe(m.id);
                expect(t.playerById.get(m.player2!.id)!.suspendedMatchId).not.toBe(m.id);
                break;
              }

              case 'disconnect': {
                const p = t.players[action.playerPick % t.players.length]!;
                const beforeStatus = p.status;
                const activeMatch = findActiveMatchForPlayer(t, p.id);
                const { pausedMatchId } = handlePlayerDisconnect(t, p.id);
                expect(p.isConnected).toBe(false);
                if (beforeStatus === 'eliminated') {
                  expect(p.status).toBe('eliminated');
                  expect(pausedMatchId).toBeNull();
                } else {
                  expect(p.status).toBe('suspended');
                  if (activeMatch) {
                    expect(pausedMatchId).toBe(activeMatch.id);
                    expect(activeMatch.isPaused).toBe(true);
                    // R2 (5e8b22ff): pauseMatch on 'waiting' clears ready flags
                    if (activeMatch.phase === 'waiting') {
                      expect(activeMatch.player1Ready).toBe(false);
                      expect(activeMatch.player2Ready).toBe(false);
                    }
                  }
                }
                // R1 (c77050b7): offline player NEVER gets automatic bye or GF assignment
                const byesBefore = p.byes;
                scheduleMatches(t);
                if (!p.isConnected) {
                  expect(p.byes).toBe(byesBefore);
                }
                break;
              }

              case 'reconnect': {
                const p = t.players[action.playerPick % t.players.length]!;
                const found = findPlayerByCode(t, p.reconnectionCode.toLowerCase());
                expect(found?.id).toBe(p.id);
                reactivatePlayer(t, p.id, `sock-re-${p.id}`);
                expect(p.isConnected).toBe(true);
                if (p.status !== 'eliminated') {
                  expect(p.status).toBe('active');
                  expect(p.suspendedMatchId).toBeNull();
                }
                scheduleMatches(t);
                break;
              }

              case 'eliminate': {
                const p = t.players[action.playerPick % t.players.length]!;
                const activeBefore = findActiveMatchForPlayer(t, p.id);
                const outcome = eliminatePlayer(t, p.id);
                expect(p.status).toBe('eliminated');
                if (activeBefore) {
                  // e60bfa77 / R2 (5e8b22ff): forfeit sets result === 'forfeit' and winnerId === opponent
                  const opponentId = activeBefore.player1!.id === p.id ? activeBefore.player2!.id : activeBefore.player1!.id;
                  expect(activeBefore.phase).toBe('finished');
                  expect(activeBefore.result).toBe('forfeit');
                  expect(activeBefore.winnerId).toBe(opponentId);
                  expect(outcome.endedMatches.map((m) => m.id)).toContain(activeBefore.id);
                }
                break;
              }

              case 'pause': {
                const open = getUnfinishedMatches(t);
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                const byId = action.bySide === 1 ? m.player1!.id : m.player2!.id;
                pauseMatch(t, m.id, byId);
                expect(m.isPaused).toBe(true);
                if (m.phase === 'waiting') {
                  expect(m.player1Ready).toBe(false);
                  expect(m.player2Ready).toBe(false);
                }
                break;
              }

              case 'resume': {
                const open = getUnfinishedMatches(t);
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                resumeMatch(t, m.id);
                expect(m.isPaused).toBe(false);
                break;
              }

              case 'restart-game': {
                const open = getUnfinishedMatches(t);
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                const scoreBefore = { ...m.score };
                const res = restartCurrentGame(t, m.id);
                expect(res.success).toBe(true);
                // Preserves score (e60bfa77) & keeps pause if either player offline (R2 5e8b22ff)
                expect(m.score).toEqual(scoreBefore);
                expect(m.phase).toBe('waiting');
                expect(m.player1Ready).toBe(false);
                expect(m.player2Ready).toBe(false);
                const anyOffline =
                  !t.playerById.get(m.player1!.id)!.isConnected ||
                  !t.playerById.get(m.player2!.id)!.isConnected;
                expect(m.isPaused).toBe(anyOffline);
                break;
              }

              case 'restart-match': {
                const open = getUnfinishedMatches(t);
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                const res = restartMatch(t, m.id);
                expect(res.success).toBe(true);
                expect(m.score).toEqual({ player1Wins: 0, player2Wins: 0 });
                expect(m.currentGame).toBe(1);
                expect(m.phase).toBe('waiting');
                const anyOffline =
                  !t.playerById.get(m.player1!.id)!.isConnected ||
                  !t.playerById.get(m.player2!.id)!.isConnected;
                expect(m.isPaused).toBe(anyOffline);
                break;
              }

              case 'ready-toggle': {
                const open = getUnfinishedMatches(t).filter((m) => m.phase === 'waiting');
                if (open.length === 0) break;
                const m = open[action.matchPick % open.length]!;
                const pid = action.side === 1 ? m.player1!.id : m.player2!.id;
                const res = setPlayerReady(t, m.id, pid);
                expect(res.match).toBe(m);
                if (res.bothReady && !m.isPaused) {
                  startGame(m, { board: 'running' });
                  expect(m.phase).toBe('playing');
                }
                break;
              }

              case 'export-import': {
                const standingsBefore = computeStandings(t);
                const exported = JSON.parse(JSON.stringify(exportTournament(t))) as TournamentExport;
                expect(exported.version).toBe(2);
                const restored = importTournament(exported);
                expect(computeStandings(restored)).toEqual(standingsBefore);
                // R2+R3 (5e8b22ff / a01d61f3): all players offline, unfinished matches paused & ready cleared
                for (const p of restored.players) {
                  expect(p.isConnected).toBe(false);
                }
                for (const m of getUnfinishedMatches(restored)) {
                  expect(m.isPaused).toBe(true);
                  expect(m.player1Ready).toBe(false);
                  expect(m.player2Ready).toBe(false);
                }
                t = restored;
                break;
              }
            }

            assertCoreTournamentInvariants(t);
          }

          // Reconnect all non-eliminated players and verify tournament can ALWAYS finish without deadlock!
          for (const p of t.players) {
            if (p.status !== 'eliminated') {
              reactivatePlayer(t, p.id, `sock-end-${p.id}`);
            }
          }
          scheduleMatches(t);
          let guard = 0;
          while (t.phase === 'running' && guard < 200) {
            const open = getUnfinishedMatches(t);
            expect(open.length).toBeGreaterThan(0);
            const m = open[0]!;
            processMatchResult(t, m.id, m.player1!.id);
            guard++;
          }
          expect(t.phase).toBe('finished');
          assertCoreTournamentInvariants(t);
        });
      },
      { runs: 45 },
    );
  });

  test('2b56b2ea/96b00853/fe77c742: importTournament rejects every structural corruption class before mutating state', () => {
    const corruptionArb = arb.oneOf([
      'wrong-version',
      'duplicate-player-id',
      'duplicate-code',
      'missing-games',
      'missing-starter',
      'self-play',
      'eliminated-in-unfinished',
      'player-in-two-matches',
      'playing-without-board',
      'playing-without-turn',
    ] as const);

    assertProperty(
      'import-rejects-corrupt-exports',
      arb.record({
        corruption: corruptionArb,
        seed: arb.int(1, 50_000),
      }),
      ({ corruption, seed }) => {
        withSeededMathRandom(seed, () => {
          const t = createTournament('faisca');
          for (let i = 0; i < 4; i++) addPlayer(t, `P${i}`, undefined, `s${i}`);
          startTournament(t);
          const m0 = t.winnersMatches[0]!;
          startGame(m0, { state: 'ok' });

          const raw = JSON.parse(JSON.stringify(exportTournament(t))) as TournamentExport;
          const bad = raw as unknown as Record<string, unknown>;

          switch (corruption) {
            case 'wrong-version':
              bad.version = 1;
              break;
            case 'duplicate-player-id':
              raw.players[1]!.id = raw.players[0]!.id;
              break;
            case 'duplicate-code':
              raw.players[1]!.reconnectionCode = raw.players[0]!.reconnectionCode;
              break;
            case 'missing-games':
              delete (raw.winnersMatches[0] as unknown as Record<string, unknown>).games;
              break;
            case 'missing-starter':
              (raw.winnersMatches[0] as unknown as Record<string, unknown>).whoStartsCurrentGame = 'nobody';
              break;
            case 'self-play':
              raw.winnersMatches[0]!.player2 = raw.winnersMatches[0]!.player1;
              break;
            case 'eliminated-in-unfinished': {
              const p1 = raw.players.find((p) => p.id === raw.winnersMatches[0]!.player1!.id)!;
              p1.status = 'eliminated';
              break;
            }
            case 'player-in-two-matches':
              raw.winnersMatches[1]!.player1 = raw.winnersMatches[0]!.player1;
              break;
            case 'playing-without-board':
              raw.winnersMatches[0]!.gameState = null;
              break;
            case 'playing-without-turn':
              raw.winnersMatches[0]!.whoseTurn = null;
              break;
          }

          expect(() => importTournament(raw)).toThrow();
        });
      },
      { runs: 50 },
    );
  });

  test('333f126a/ed7d9dea: tournamentStateFromUpdate preserves all public protocol fields faithfully', () => {
    assertProperty(
      'protocol-state-from-update-roundtrip',
      arb.record({
        tournamentId: arb.string({ minLength: 3, maxLength: 16 }),
        gameId: domain.gameId(),
        phase: arb.oneOf(['registration', 'running', 'finished'] as const),
        championName: arb.oneOf([null, 'Maria', 'João'] as const),
      }),
      ({ tournamentId, gameId, phase, championName }) => {
        const msg: TournamentStateUpdateMessage = {
          type: 'tournament_state_update',
          tournamentId,
          gameId,
          phase,
          players: [{ id: 'p1', name: 'Maria', isOnline: true, status: 'active' }],
          winnersMatches: [],
          losersMatches: [],
          grandFinal: null,
          grandFinalReset: null,
          championId: championName ? 'p1' : null,
          championName,
        };
        const state = tournamentStateFromUpdate(msg);
        expect(state.tournamentId).toBe(tournamentId);
        expect(state.gameId).toBe(gameId);
        expect(state.phase).toBe(phase);
        expect(state.championName).toBe(championName);
      },
      { runs: 40 },
    );
  });
});

// ============================================================================
// Network Protocol & Game Adapters across all 8 games
// (e7f2a597, 0b15d810, 34fcb160, 44ec5625, aaeb394d, 921bc881, 52bc8a2e)
// ============================================================================

describe('Tournament game-adapter and game-protocol historical bug properties', () => {
  test('e7f2a597/0b15d810/34fcb160/44ec5625/921bc881: all 8 game adapters validate legal moves, reject junk, and round-trip network formats', () => {
    expect(GAME_IDS.filter(isGameSupported).length).toBe(8);

    // Malformed payloads rejected cleanly by every adapter without throwing
    const junkArb = arb.record({
      gameId: domain.gameId(),
      payload: arb.oneOf([null, undefined, 0, '', {}, { row: 'bad' }, { linha: -9, coluna: 99 }, { cells: [] }, { type: 'unknown' }] as const),
    });

    assertProperty(
      'all-8-adapters-reject-malformed-moves',
      junkArb,
      ({ gameId, payload }) => {
        const state = createGameState(gameId);
        expect(state).not.toBeNull();
        expect(isValidGameMove(gameId, state!, payload)).toBe(false);
        expect(applyGameMove(gameId, state!, payload)).toBeNull();
        expect(isGameFinished(gameId, state!)).toBe(false);
      },
      { runs: 60 },
    );

    // Network round-trip across all 8 games
    assertProperty(
      'network-move-and-state-roundtrip-all-8-games',
      arb.record({
        choice: arb.int(0, 1000),
      }),
      ({ choice }) => {
        // 1. Gatos & Cães
        const gc0 = criarGatosCaes('dois-jogadores');
        const gcMove = gc0.jogadasValidas[choice % gc0.jogadasValidas.length]!;
        expect(fromNetworkGatosCaesMove(toNetworkGatosCaesMove(gcMove))).toEqual(gcMove);
        const gc1 = colocarGatosCaes(gc0, gcMove);
        const gcRt = fromNetworkGatosCaesState(toNetworkGatosCaesState(gc1));
        expect(gcRt.tabuleiro).toEqual(gc1.tabuleiro);
        expect(gcRt.jogadorAtual).toBe(gc1.jogadorAtual);

        // 2. Dominório
        const dom0 = criarDominorio('dois-jogadores');
        const domMove = dom0.jogadasValidas[choice % dom0.jogadasValidas.length]!;
        expect(fromNetworkDominorioMove(toNetworkDominorioMove(domMove))).toEqual(domMove);
        const dom1 = colocarDomino(dom0, domMove);
        const domRt = fromNetworkDominorioState(toNetworkDominorioState(dom1));
        expect(domRt.tabuleiro).toEqual(dom1.tabuleiro);
        expect(getGameAdapter('dominorio')!.applyMove(dom0, domMove)).not.toBeNull();

        // 3. Quelhas
        const q0 = criarQuelhas('dois-jogadores');
        const qMove = q0.jogadasValidas[choice % q0.jogadasValidas.length]!;
        const qNetMove = toNetworkQuelhasMove(qMove);
        expect(fromNetworkQuelhasMove(qNetMove)).toEqual({ segmento: qMove, swap: false });
        expect(getGameAdapter('quelhas')!.applyMove(q0, qNetMove)).not.toBeNull();
        const q1 = colocarSegmento(q0, qMove);
        const qRt = fromNetworkQuelhasState(toNetworkQuelhasState(q1));
        expect(qRt.tabuleiro).toEqual(q1.tabuleiro);
        expect(qRt.trocaDisponivel).toBe(q1.trocaDisponivel);

        // 4. Produto
        const pr0 = criarProduto('dois-jogadores');
        const prPos = pr0.casasVazias[choice % pr0.casasVazias.length]!;
        const prMove = { pos1: prPos, cor1: 'preta' as const, pos2: null, cor2: null };
        expect(fromNetworkProdutoMove(toNetworkProdutoMove(prMove))).toEqual(prMove);
        const pr1 = colocarProduto(pr0, prPos, 'preta');
        const prRt = fromNetworkProdutoState(toNetworkProdutoState(pr1));
        expect(prRt.tabuleiro).toEqual(pr1.tabuleiro);

        // 5. Atari Go
        const ag0 = criarAtariGo('dois-jogadores');
        const agMove = ag0.jogadasValidas[choice % ag0.jogadasValidas.length]!;
        expect(fromNetworkAtariGoMove(toNetworkAtariGoMove(agMove))).toEqual({ posicao: agMove, pass: false });
        const ag1 = colocarAtariGo(ag0, agMove);
        const agRt = fromNetworkAtariGoState(toNetworkAtariGoState(ag1));
        expect(agRt.tabuleiro).toEqual(ag1.tabuleiro);

        // 6. Nex
        const nx0 = criarNex('dois-jogadores');
        const nxPos1 = { x: choice % 11, y: Math.floor(choice / 11) % 11 };
        const nxPos2 = { x: (nxPos1.x + 1) % 11, y: nxPos1.y };
        const nxMove = { tipo: 'colocacao' as const, posPropria: nxPos1, posNeutra: nxPos2 };
        expect(fromNetworkNexMove(toNetworkNexMove(nxMove))).toEqual(nxMove);
        const nx1 = executarNexColocacao(nx0, nxMove);
        const nxRt = fromNetworkNexState(toNetworkNexState(nx1));
        expect(nxRt.tabuleiro).toEqual(nx1.tabuleiro);

        // 7. Faísca
        const fa0 = criarFaisca();
        const faMoves = getFaiscaMoves(fa0);
        const faMove = faMoves[choice % faMoves.length]!;
        const faNet = toNetworkFaiscaMove(faMove);
        expect(fromNetworkFaiscaMove(faNet)).toEqual(faMove);
        expect(getGameAdapter('faisca')!.applyMove(fa0, faNet)).not.toBeNull();
        expect(colocarFaisca(fa0, faMove)).not.toBe(fa0);

        // 8. Y
        const y0 = criarY();
        const yMoves = getYMoves(y0);
        const yMove = yMoves[choice % yMoves.length]!;
        expect(fromNetworkYMove(yMove)).toEqual(yMove);
        const y1 = aplicarY(y0, yMove);
        expect(fromNetworkYState(y1)).toEqual(y1);
        expect(getGameAdapter('y')!.applyMove(y0, yMove)).toEqual(y1);
      },
      { runs: 40 },
    );
  });

  test('52bc8a2e: fromNetworkYState rejects any Y board missing a required intersection or with invalid colour', () => {
    assertProperty(
      'y-network-state-rejects-missing-node',
      arb.int(0, Y_NOS.length - 1),
      (nodeIndex) => {
        const valid = criarY();
        const missingNode = Y_NOS[nodeIndex]!.id;
        const brokenBoard = { ...valid.tabuleiro };
        delete brokenBoard[missingNode];
        expect(() => fromNetworkYState({ ...valid, tabuleiro: brokenBoard })).toThrow();

        const badColorBoard = { ...valid.tabuleiro, [missingNode]: 'verde' };
        expect(() => fromNetworkYState({ ...valid, tabuleiro: badColorBoard })).toThrow();
      },
      { runs: 30 },
    );
  });

  test('REAL BUG DIAGNOSTIC (game-adapter.ts): Nex duplicate-neutral convert & Produto multi-placement opening are accepted', () => {
    // REAL BUG UNCOVERED #3: src/server/game-adapter.ts:623-638 (nexAdapter.isValidMove) does NOT verify
    // that `neutrasParaProprias[0]` and `neutrasParaProprias[1]` are distinct coordinates.
    // A player can convert the SAME neutral stone twice with only 1 neutral on the board!
    const nexDupCheck = checkProperty(
      'nex-adapter-must-reject-duplicate-neutral-convert',
      arb.record({
        x: arb.int(0, 10),
        y: arb.int(0, 10),
      }),
      ({ x, y }) => {
        const nx0 = criarNex('dois-jogadores');
        const neutralPos = { x: (x + 1) % 11, y };
        const ownPos = { x, y };
        // After J1 plays (ownPos, neutralPos), there is only 1 neutral stone on the board
        const nx1 = executarNexColocacao(nx0, { tipo: 'colocacao', posPropria: ownPos, posNeutra: neutralPos });
        // Suppose J2 swaps so J1 has a stone? Easier: put 1 white stone on board for J2 and check duplicate neutral convert
        const stateWithOneWhite = {
          ...nx1,
          tabuleiro: nx1.tabuleiro.map((row) => [...row]),
        };
        const whitePos = { x: (x + 2) % 11, y };
        stateWithOneWhite.tabuleiro[whitePos.x]![whitePos.y] = 'branca';
        const illegalDupConvert = {
          type: 'convert',
          neutralsToConvert: [
            { row: neutralPos.x, col: neutralPos.y },
            { row: neutralPos.x, col: neutralPos.y },
          ],
          ownToNeutral: { row: whitePos.x, col: whitePos.y },
        };
        expect(isValidGameMove('nex', stateWithOneWhite, illegalDupConvert)).toBe(false);
      },
      { runs: 30, seed: 20261210 },
    );
    expect(nexDupCheck.ok).toBe(false);
    expect(nexDupCheck.shrunkInput).toEqual({ x: 0, y: 0 });

    // REAL BUG UNCOVERED #4: src/server/game-adapter.ts:415-443 (produtoAdapter.isValidMove) loops over
    // all `placements` without enforcing length === 1 on `primeiraJogada` (or length <= 2 on normal turns).
    // Submitting 2 placements on opening turn places BOTH pieces and skips straight into opponent's turn!
    const produtoOpenCheck = checkProperty(
      'produto-adapter-must-reject-two-placements-on-opening',
      arb.int(0, 50),
      (idx) => {
        const pr0 = criarProduto('dois-jogadores');
        const p1 = pr0.casasVazias[idx]!;
        const p2 = pr0.casasVazias[idx + 1]!;
        const illegalOpeningDouble = {
          placements: [
            { coord: { q: p1.q, r: p1.r }, color: 'black' },
            { coord: { q: p2.q, r: p2.r }, color: 'black' },
          ],
        };
        expect(isValidGameMove('produto', pr0, illegalOpeningDouble)).toBe(false);
      },
      { runs: 30, seed: 20261211 },
    );
    expect(produtoOpenCheck.ok).toBe(false);
    expect(produtoOpenCheck.shrunkInput).toBe(0);
  });
});

// ============================================================================
// Server URL Config & Admin Auth
// (79fe7f1f, 64f99825, dc79f156, 0f48aff8, 181d56e4)
// ============================================================================

describe('Tournament server config and admin auth historical bug properties', () => {
  test('79fe7f1f: URL normalizer and HTTP/Admin/Spectator converters handle arbitrary trailing slashes and ws/wss schemes', () => {
    assertProperty(
      'server-url-normalization',
      arb.record({
        scheme: arb.oneOf(['ws://', 'wss://', 'http://', 'https://'] as const),
        host: arb.oneOf(['localhost:4000', '127.0.0.1:4000', 'crjmai-torneio.infantinho.xyz'] as const),
        trailingSlashes: arb.int(0, 5),
        padSpaces: arb.int(0, 3),
      }),
      ({ scheme, host, trailingSlashes, padSpaces }) => {
        const raw = `${' '.repeat(padSpaces)}${scheme}${host}${'/'.repeat(trailingSlashes)}${' '.repeat(padSpaces)}`;
        const norm = normalizeTournamentServerUrl(raw);
        expect(norm).toBe(`${scheme}${host}`);
        const expectedHttp = scheme === 'wss://' ? `https://${host}` : scheme === 'ws://' ? `http://${host}` : `${scheme}${host}`;
        expect(toTournamentHttpBaseUrl(raw)).toBe(expectedHttp);
        expect(toTournamentAdminUrl(raw)).toBe(`${expectedHttp}/admin`);
        expect(toTournamentSpectatorUrl(raw)).toBe(`${expectedHttp}/admin/spectator`);
      },
      { runs: 40 },
    );
  });

  test('64f99825/dc79f156/0f48aff8/181d56e4: isAdminAuthorized accepts valid Bearer/Basic/Cookie and rejects ASCII forgeries', () => {
    const keyArb = arb.string({ minLength: 8, maxLength: 32, alphabet: 'abcdefghijklmnopqrstuvwxyz0123456789' });
    assertProperty(
      'admin-auth-valid-and-ascii-forgeries',
      arb.record({
        adminKey: keyArb,
        wrongKey: keyArb,
        wrongUser: arb.oneOf(['root', 'teacher', 'student', 'ADMIN'] as const),
      }),
      ({ adminKey, wrongKey, wrongUser }) => {
        // Valid paths
        expect(isAdminAuthorized(`Bearer ${adminKey}`, adminKey)).toBe(true);
        const validBasic = `Basic ${Buffer.from(`admin:${adminKey}`).toString('base64')}`;
        expect(isAdminAuthorized(validBasic, adminKey)).toBe(true);
        const cookieLine = adminSessionCookie(adminKey).split(';')[0]!;
        expect(isAdminAuthorized(null, adminKey, cookieLine)).toBe(true);

        // Invalid paths
        expect(isAdminAuthorized(null, adminKey, null)).toBe(false);
        const wrongUserBasic = `Basic ${Buffer.from(`${wrongUser}:${adminKey}`).toString('base64')}`;
        expect(isAdminAuthorized(wrongUserBasic, adminKey)).toBe(false);

        if (wrongKey !== adminKey) {
          expect(isAdminAuthorized(`Bearer ${wrongKey}`, adminKey)).toBe(false);
          const wrongKeyBasic = `Basic ${Buffer.from(`admin:${wrongKey}`).toString('base64')}`;
          expect(isAdminAuthorized(wrongKeyBasic, adminKey)).toBe(false);
          const wrongCookie = adminSessionCookie(wrongKey).split(';')[0]!;
          expect(isAdminAuthorized(null, adminKey, wrongCookie)).toBe(false);
        }
      },
      { runs: 50 },
    );
  });

  test('REAL BUG DIAGNOSTIC (admin-auth.ts): multibyte equal-length cookie & malformed percent-encoding throw uncaught errors', () => {
    // REAL BUG UNCOVERED #1: src/server/admin-auth.ts:40-42 compares JS UTF-16 `.length` instead of
    // `Buffer.byteLength` before calling `timingSafeEqual(Buffer.from(cookie), Buffer.from(expected))`.
    // A forged 43-char cookie containing any multibyte UTF-8 character (e.g. 'é') has `cookie.length === 43`
    // but `Buffer.byteLength >= 44`, throwing uncaught `RangeError [ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH]`!
    const multibyteCookieArb = arb.string({ minLength: 43, maxLength: 43, alphabet: 'aéçñü' });
    const multibyteCheck = checkProperty(
      'admin-auth-multibyte-cookie-must-not-throw',
      multibyteCookieArb,
      (forged) => {
        const res = isAdminAuthorized(null, 'secret-key-123', `crjm_tournament_admin=${forged}`);
        expect(res).toBe(false);
      },
      { runs: 50, seed: 20261208 },
    );
    // Confirm the bug exists and shrinks cleanly to a 43-char string containing a single multibyte char!
    expect(multibyteCheck.ok).toBe(false);
    expect(multibyteCheck.shrunkInput).toBeDefined();
    expect(multibyteCheck.shrunkInput!.length).toBe(43);
    expect(Buffer.byteLength(multibyteCheck.shrunkInput!)).toBeGreaterThan(43);

    // REAL BUG UNCOVERED #2: src/server/admin-auth.ts:29 calls `decodeURIComponent` without try/catch.
    // Any malformed `%` escape in the Cookie header throws an uncaught `URIError: URI malformed`!
    const malformedPctCheck = checkProperty(
      'admin-auth-malformed-percent-cookie-must-not-throw',
      arb.oneOf(['%E0%A4%A', '%', '%ZZ', 'abc%2'] as const),
      (badValue) => {
        const res = isAdminAuthorized(null, 'secret-key-123', `crjm_tournament_admin=${badValue}`);
        expect(res).toBe(false);
      },
      { runs: 10, seed: 20261209 },
    );
    expect(malformedPctCheck.ok).toBe(false);
    expect(malformedPctCheck.error).toBeInstanceOf(URIError);
  });
});
