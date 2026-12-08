import { serveDedicatedWorker } from '../../../ai-core/worker-runtime';
import { computeFaisca } from './engine';

serveDedicatedWorker(computeFaisca, 'Faísca search failed');
