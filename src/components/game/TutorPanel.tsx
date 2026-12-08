import type { AICriticalThreat, AIResponseV1 } from '../../ai-core';
import { buildTutorContextItems } from '../../ai-core/tutor-context';
import { CriticalThreatCard } from '../ai/CriticalThreatCard';
import { TopMovesRail } from '../ai/TopMovesRail';
import { TutorHintCard } from '../ai/TutorHintCard';
import { HintLegend } from '../tutor/HintLegend';
import { TutorContextBar } from '../tutor/TutorContextBar';
import { ThinkingTutor, type useThinkingTutor } from '../tutor/ThinkingTutor';

type TutorGame = 'atari-go' | 'dominorio' | 'gatos-caes' | 'nex' | 'produto' | 'quelhas';

/** Thinking prompt plus, once the solution is unlocked, the turn's hint, top moves and threat. */
export function TutorPanel<M, S>({
  game, tutor, response, loading, insight, suggestedAction, hintLevel, formatMove, formatThreat = formatMove,
  showAlternative = true, showMoves = true, showErrorCode = true, solutionPrompt, railLayout, railTone,
  softThreatLabel, engineNote, engineLevel,
}: {
  game: TutorGame;
  tutor: { thinking: ReturnType<typeof useThinkingTutor>; showSolution: boolean; criticalThreat?: AICriticalThreat<M> };
  response: AIResponseV1<M, S> | null;
  loading: boolean;
  /** Shown when the engine gave no explanation. */
  insight: string;
  suggestedAction: string;
  hintLevel: 'H1' | 'H2' | 'H3';
  formatMove: (move: M) => string;
  formatThreat?: (move: M) => string;
  showAlternative?: boolean;
  /** Hide the legend and top-moves rail (Atari Go in a forced loss). */
  showMoves?: boolean;
  showErrorCode?: boolean;
  solutionPrompt?: string;
  railLayout?: 'inline' | 'labelled';
  railTone?: 'fundo' | 'tinta';
  softThreatLabel?: boolean;
  engineNote?: string;
  engineLevel?: number;
}) {
  const threat = tutor.criticalThreat;
  return (
    <ThinkingTutor gameId={game} tutor={tutor.thinking} solutionReady={tutor.showSolution} solutionPrompt={solutionPrompt}>
      {tutor.showSolution && <>
        <TutorContextBar items={buildTutorContextItems(response)} />
        {showMoves && <HintLegend showThreat={Boolean(game === 'atari-go' ? threat?.counterMove : threat)} showAlternative={showAlternative} />}
        <TutorHintCard
          game={game}
          insight={response?.explainText || insight}
          suggestedAction={suggestedAction}
          hintLevel={hintLevel}
          errorCode={showErrorCode ? response?.pedagogy?.errorCode : undefined}
          isLoading={loading}
          engineNote={engineNote}
          engineLevel={engineLevel}
        />
        {showMoves && <TopMovesRail moves={response?.topMoves ?? []} isLoading={loading} formatMove={formatMove} layout={railLayout} tone={railTone} />}
        {threat && <CriticalThreatCard game={game} threat={threat} formatMove={formatThreat} softLabel={softThreatLabel} />}
      </>}
    </ThinkingTutor>
  );
}
