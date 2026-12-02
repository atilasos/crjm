import { colocarPeca, getJogadasValidas } from '../logic';
import { encodeAction, readReplay, snapshot } from './replay';
import type { ConsequenceCertificate } from './types';

/** A finite, one-ply claim; never a minimax result or a strategy for a family. */
export function enumerateConsequence(input: unknown, ply?: number): ConsequenceCertificate {
  const replay = readReplay(input, ply);
  return {
    format_version: 1, kind: 'verified-consequence', origin: replay.origin,
    claim: 'all-legal-successors', state: snapshot(replay.state),
    replies: getJogadasValidas(replay.state).map(move => ({
      action: encodeAction(move), state: snapshot(colocarPeca(replay.state, move)),
    })),
  };
}
