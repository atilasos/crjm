import type { Origin, Position } from './replay';

export type Outcome = 'win' | 'loss';
export interface ProofEdge { action: number; to: number }
export interface ProofNode {
  id: number;
  state: Position;
  outcome: Outcome;
  edges: ProofEdge[];
}
export interface PositionCertificate {
  format_version: 1;
  kind: 'proven-position';
  origin: Origin;
  root: number;
  outcome: Outcome;
  nodes: ProofNode[];
}

/** Exactly one ply, enumerating every legal successor of this replay position. */
export interface ConsequenceCertificate {
  format_version: 1;
  kind: 'verified-consequence';
  origin: Origin;
  claim: 'all-legal-successors';
  state: Position;
  replies: { action: number; state: Position }[];
}
