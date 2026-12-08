import { selectReviewPattern } from '../../../ai-core/review-patterns';
import { normalizeAIResponseV1 } from '../../../ai-core/v1-contract';
import type { AIRequestV1, AIResponseV1, GameId } from '../../../ai-core/types';

type ResponseBody<M, S> = Omit<AIResponseV1<M, S>, 'version' | 'requestId' | 'gameId' | 'mode'>;

export function completeV1Response<M, S, Body extends ResponseBody<M, S>>(
  { requestId, mode }: Pick<AIRequestV1<S, M>, 'requestId' | 'mode'>,
  gameId: GameId,
  body: Body,
): AIResponseV1<M, S> & Body {
  const criticalThreats = body.criticalThreats;
  return normalizeAIResponseV1({
    ...(criticalThreats && { reviewPatternId: selectReviewPattern(gameId, { criticalThreats }).id }),
    ...body, requestId, mode, gameId, version: '1.0',
  });
}

export function wasmStats({ lastTimeMs, usedWasm }: { lastTimeMs: number; usedWasm: boolean }): AIResponseV1<unknown>['stats'] {
  return { elapsedMs: lastTimeMs, usedWasm, engine: usedWasm ? 'rust-wasm' : 'ts-fallback' };
}
