import { useEffect, useRef, useState } from 'react';
import type { AIResponseV1 } from '../../ai-core';
import { thinkingTurnKey } from '../../ai-core/thinking-tutor';
import type { GameId } from '../../games/catalog';
import { useGamification } from '../gamification/GamificationProvider';
import { useThinkingTutor } from '../tutor/ThinkingTutor';
import type { GameMode, Player } from '../../types';
import { startTutorRequest } from './tutor-request';

type TurnState = Parameters<typeof thinkingTurnKey>[0] & { modo: GameMode | string; estado: string };

/**
 * Winner banner plus one progress record per finished game. `credit` returns the level to
 * credit in vs-computer games (default: the selected level); `onRecorded` runs after recording.
 */
export function useGameOutcome({ gameId, state, humanPlayer, level, credit, onRecorded }: {
  gameId: GameId;
  state: { estado: string; modo: string };
  humanPlayer: Player;
  level: number;
  credit?: () => number | undefined;
  onRecorded?: () => void;
}) {
  const { recordGameCompleted } = useGamification();
  const [showWinner, setShowWinner] = useState(false);
  const [reviewRewarded, setReviewRewarded] = useState(false);
  const awardedResultRef = useRef<string | null>(null);
  const latest = useRef({ credit, onRecorded, level });
  latest.current = { credit, onRecorded, level };

  useEffect(() => {
    if (state.estado !== 'a-jogar') setShowWinner(true);
  }, [state.estado]);

  useEffect(() => {
    if (state.estado === 'a-jogar') {
      awardedResultRef.current = null;
      setReviewRewarded(false);
      return;
    }
    if (awardedResultRef.current === state.estado) return;
    const vsComputer = state.modo === 'vs-computador';
    const humanWon = vsComputer && state.estado === `vitoria-${humanPlayer}`;
    const { credit: creditLevel, onRecorded: recorded, level: selected } = latest.current;
    recordGameCompleted(gameId, humanWon, vsComputer ? (creditLevel ? creditLevel() : selected) : undefined);
    recorded?.();
    awardedResultRef.current = state.estado;
  }, [gameId, humanPlayer, recordGameCompleted, state.estado, state.modo]);

  return { showWinner, setShowWinner, reviewRewarded, setReviewRewarded };
}

/**
 * The per-turn tutor: requests a v1 tutor response whenever `enabled` and the turn key (position,
 * player and level; not hover previews) changes, keeps a short history for the quick review, and gates the solution behind the
 * three-step thinking prompt for the human's turn in vs-computer games.
 */
export function useTutorSession<R extends AIResponseV1<any, any>>({ gameId, state, humanPlayer, level, enabled, compute, cancel, historySize = 6, onResponse }: {
  gameId: GameId;
  state: TurnState;
  humanPlayer: Player;
  level: number;
  enabled: boolean;
  /** Returns null when the tutor engine is not available yet. */
  compute: () => Promise<R> | null;
  cancel: () => void;
  historySize?: number;
  onResponse?: (response: R) => void;
}) {
  const [response, setResponse] = useState<R | null>(null);
  const [history, setHistory] = useState<R[]>([]);
  const [loading, setLoading] = useState(false);
  const [position, setPosition] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const turn = thinkingTurnKey(state, humanPlayer, level);
  const thinking = useThinkingTutor(turn);

  useEffect(() => {
    const pending = enabled ? compute() : null;
    if (!pending) {
      setLoading(false);
      return;
    }
    return startTutorRequest({
      compute: () => pending,
      cancel,
      setLoading,
      onResponse: (next) => {
        setResponse(next);
        setPosition(turn);
        setHistory((prev) => [...prev.slice(1 - historySize), next]);
        onResponse?.(next);
      },
      onError: (error) => {
        console.error(`[${gameId}] Tutor error:`, error);
        setResponse(null);
      },
    });
  }, [enabled, turn, epoch]);

  const isCurrent = response !== null && position === turn && !loading;
  const showSolution = thinking.showSolution && isCurrent && state.modo === 'vs-computador'
    && state.estado === 'a-jogar' && state.jogadorAtual === humanPlayer;

  return {
    thinking,
    response,
    history,
    loading,
    /** The response describes the position on the board (safe to grade the human's move). */
    current: isCurrent ? response : null,
    showSolution,
    criticalThreat: (showSolution ? response?.criticalThreats?.[0] : undefined) as NonNullable<R['criticalThreats']>[number] | undefined,
    reset() {
      setResponse(null);
      setHistory([]);
      setLoading(false);
      setEpoch((value) => value + 1);
      thinking.reset();
    },
  };
}
