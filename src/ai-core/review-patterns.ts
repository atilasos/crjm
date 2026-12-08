import { PATTERN_CARDS, type PatternCardDefinition } from './gamification';
import type { GameWithCapability } from '../games/catalog';
type GameId = GameWithCapability<'review'>;

export interface ReviewPatternSignals {
  reviewPatternId?: string; explainText?: string;
  criticalThreats?: readonly { id?: string }[]; turningPoints?: readonly { patternId?: string }[];
}

const DEFAULT_PATTERN: Record<GameId, string> = {
  faisca: 'faisca:proxima-casa', y: 'y:tres-lados', 'gatos-caes': 'gatos-caes:centro', dominorio: 'dominorio:paridade',
  quelhas: 'quelhas:misere-final', produto: 'produto:equilibrio', 'atari-go': 'atari-go:atari', nex: 'nex:ponte',
};

export function selectReviewPattern(gameId: GameId, signals?: ReviewPatternSignals | null): PatternCardDefinition {
  const threats = signals?.criticalThreats ?? [];
  const candidates = [
    signals?.reviewPatternId,
    ...(signals?.turningPoints?.map(i => i.patternId) ?? []),
    ...(gameId === 'nex' && threats.length >= 2 ? [threats.length >= 3 ? 'nex:tripla-ameaca' : 'nex:ameaca-dupla'] : []),
    DEFAULT_PATTERN[gameId],
  ];
  for (const id of candidates) {
    const match = PATTERN_CARDS.find(i => i.id === id && i.gameId === gameId);
    if (match) return match;
  }
  throw new Error(`missing default review pattern: ${gameId}`);
}
