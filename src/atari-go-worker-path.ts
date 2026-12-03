import { builtAtariGoWorkerPath } from '../scripts/atari-go-asset-path' with { type: 'macro' };

declare const CRJM_BUILT_ATARI_WORKER: string;
export const atariGoWorkerPath = typeof CRJM_BUILT_ATARI_WORKER === 'string'
  ? CRJM_BUILT_ATARI_WORKER
  : builtAtariGoWorkerPath();
