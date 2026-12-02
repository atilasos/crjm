import { PlayoutBoard } from './bridge-playouts';
import { bridges, neighbors, openingCentrality, opposite, sideMasks, type Stone } from './indexed-board';

export const Y_FINAL_POLICY_FEATURES = [
  'route', 'centrality', 'friendlyNeighbors', 'enemyNeighbors', 'openNeighbors',
  'friendlyBridge', 'enemyBridge', 'friendlySides', 'enemySides', 'edge',
] as const;

export const Y_FINAL_INITIAL_WEIGHTS: readonly number[] = [
  1.15, 0.30, 0.16, 0.07, 0.09, 0.44, 0.06, 0.33, 0.14, 0.02,
];

const sideCount = [0, 1, 1, 2, 1, 2, 2, 3];

export function finalPolicyFeatures(
  position: PlayoutBoard, node: number, color: Stone, route: number, into: Float64Array,
): void {
  const { board } = position;
  const enemy = opposite(color);
  const own = position.connectionAt(node, color);
  const other = position.connectionAt(node, enemy);
  let friendlyBridges = 0;
  let enemyBridges = 0;
  for (const { end, first, second } of bridges[node]!) {
    if (board[first] || board[second]) continue;
    if (board[end] === color) friendlyBridges++;
    if (board[end] === enemy) enemyBridges++;
  }
  into[0] = route;
  into[1] = (openingCentrality[node]! + 5) / 3;
  into[2] = (own >> 3) / 3;
  into[3] = (other >> 3) / 3;
  into[4] = (neighbors[node]!.length - (own >> 3) - (other >> 3)) / 6;
  into[5] = friendlyBridges;
  into[6] = enemyBridges;
  into[7] = sideCount[own & 7]! / 2;
  into[8] = sideCount[other & 7]! / 2;
  into[9] = sideCount[sideMasks[node]!]!;
}

export function finalPolicyScore(features: Float64Array, weights: readonly number[]): number {
  let score = 0;
  for (let i = 0; i < features.length; i++) score += features[i]! * weights[i]!;
  return score;
}

export interface FinalRollout {
  samples: number;
  guidedPlies: number;
  tacticalThreshold: number;
  weights: readonly number[];
}

export function finishFinalPlayout(
  position: PlayoutBoard, color: Stone, last: number, random: () => number,
  rollout: FinalRollout, priorities: readonly Float32Array[], features: Float64Array,
): Stone | 0 {
  let guided = rollout.guidedPlies;
  while (position.remaining) {
    let move = position.repairAt(last, color);
    if (position.remaining <= rollout.tacticalThreshold) {
      const enemy = opposite(color);
      for (let i = 0; i < position.remaining; i++) {
        const node = position.freeAt(i);
        if (position.winsAt(node, color)) {
          position.play(node, color);
          return color;
        }
      }
      for (let i = 0; i < position.remaining; i++) {
        const node = position.freeAt(i);
        if (!position.winsAt(node, enemy)) continue;
        move = node;
        break;
      }
    }
    if (move < 0) {
      move = position.freeAt(Math.floor(random() * position.remaining));
      if (guided > 0) {
        const routes = priorities[color - 1]!;
        finalPolicyFeatures(position, move, color, routes[move]!, features);
        let best = finalPolicyScore(features, rollout.weights);
        for (let trial = 1; trial < rollout.samples; trial++) {
          const alternative = position.freeAt(Math.floor(random() * position.remaining));
          finalPolicyFeatures(position, alternative, color, routes[alternative]!, features);
          const score = finalPolicyScore(features, rollout.weights);
          if (score <= best) continue;
          best = score;
          move = alternative;
        }
      }
    }
    guided--;
    if (position.play(move, color)) return color;
    last = move;
    color = opposite(color);
  }
  return 0;
}
