import { serveDedicatedWorker } from '../../../ai-core/worker-runtime';
import { computeY } from './engine';

serveDedicatedWorker(computeY, 'Y search failed');
