export interface EvalSample { turn: number; value: number; }
export interface TurningPoint { turn: number; drop: number; }

export const normalizeEngineScore = (rawAiScore: number, scale = 200): number => Math.tanh(-rawAiScore / scale);

export function findTurningPoint(values: number[], minDrop = 0.15): TurningPoint | null {
  let best: TurningPoint | null = null;
  for (let i = 1; i < values.length; i++) {
    const drop = values[i - 1]! - values[i]!;
    if (drop >= minDrop && (!best || drop > best.drop)) best = { turn: i, drop };
  }
  return best;
}
