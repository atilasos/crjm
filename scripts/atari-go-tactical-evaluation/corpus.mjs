import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asInput } from '../atari-go-matches/experiment.mjs';
import { legal, replay, RULES } from '../atari-go-matches/referee.mjs';

const motifIds = new Map([
  ['n1-capture', 'immediate-capture'],
  ['n2-defend-atari', 'immediate-defense'],
  ['n3-avoid-offer', 'quiet-safety'],
  ['n4-defense-chain', 'atari-chain'],
  ['n5-double-threat', 'double-threat'],
  ['n5-ladder', 'ladder'],
  ['n6-atari-choice', 'atari-choice'],
]);
export const progression = [...motifIds.values()];
for (const motif of progression) motifIds.set(motif, motif);
export const normalizedMotif = (motif) => motifIds.get(motif);

const oracle = new URL('../atari-go-certificates/', import.meta.url);
const verifier = fileURLToPath(new URL('verify_certs.py', oracle));
const prepare = fileURLToPath(new URL('prepare_corpus.py', import.meta.url));
export const oracleInputs = () => ['verify_certs.py', 'rules_ref.py', 'motifs.py', 'proposals.py']
  .map((file) => asInput(fileURLToPath(new URL(file, oracle))));

export function verifyPosition(item) {
  const { board, history, toMove, correctMoves, rulesVersion } = item;
  if (rulesVersion !== RULES || !/^[XO.]{81}$/.test(board) || !['B', 'W'].includes(toMove) ||
      !Array.isArray(history) || !Array.isArray(correctMoves) || !correctMoves.length ||
      new Set(correctMoves).size !== correctMoves.length) throw new Error(`Invalid position at ${item.id}`);
  const state = replay(history);
  const position = Array.from(state.board, (piece) => '.XO'[piece]).join('');
  const allowed = new Set(legal(state));
  if (state.terminal || position !== board || state.side !== (toMove === 'B' ? 1 : 2) ||
      !correctMoves.every((move) => allowed.has(move))) throw new Error(`Position replay mismatch at ${item.id}`);
  return state;
}

function python(args, stdio) {
  const result = spawnSync('python3', args, {
    stdio, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (result.error || result.status !== 0) throw new Error(`${args[0]} failed: ${result.error ?? result.status}`);
  return result.stdout;
}

export function readCorpus({ path, split, commitment, manifest, prior, requirePrior, pilotSha256, selectIds, jobs }) {
  if (manifest.sources && !oracleInputs().every(({ path: source, sha256 }) => {
    const pinned = manifest.sources[basename(source)];
    return typeof pinned === 'string' && [16, 64].includes(pinned.length) && sha256.startsWith(pinned);
  })) throw new Error(`Certificate verifier sources differ from the committed ${split} corpus`);
  const snapshot = mkdtempSync(join(tmpdir(), 'atari-tactics-verify-'));
  try {
    const copy = join(snapshot, 'verified-inputs.jsonl');
    const report = join(snapshot, 'verification.json');
    const { prior: priorInputs } = JSON.parse(python([
      prepare, '--items', path, '--split', split, '--commitment', commitment.path,
      '--commitment-sha256', commitment.sha256, '--output', snapshot,
      ...prior.flatMap((directory) => ['--prior', directory]),
      ...(requirePrior ? ['--require-prior'] : []),
      ...(pilotSha256 ? ['--pilot-sha256', pilotSha256] : []),
    ], ['ignore', 'pipe', 'inherit']));
    const inputs = readFileSync(copy, 'utf8').trim().split('\n').map((line) => {
      const item = JSON.parse(line);
      const { id, family, motif, history, board, toMove, rulesVersion, correctMoves, itemSha256, seqKey, canonical } = item;
      if (!normalizedMotif(motif)) throw new Error(`Unknown certificate motif ${motif}`);
      const record = { id, family, motif, history, board, toMove, rulesVersion, correctMoves, seqKey, canonical, itemSha256 };
      const state = verifyPosition(record);
      const moves = new Set(item.moves.map(({ m }) => m));
      const legalMoves = legal(state);
      if (moves.size !== item.moves.length || moves.size !== legalMoves.length || !legalMoves.every((move) => moves.has(move))) {
        throw new Error(`Certificate root move list differs from replay at ${id}`);
      }
      return { ...record, state };
    });
    const selected = selectIds?.(inputs);
    const snapshotItems = join(snapshot, 'items.jsonl');
    const snapshotCerts = join(snapshot, 'certs.jsonl.gz');
    const verificationItems = selected ? join(snapshot, 'selected-items.jsonl') : snapshotItems;
    if (selected) {
      // Preserve the committed bytes for each selected item.
      const lines = readFileSync(snapshotItems, 'utf8').trimEnd().split('\n');
      writeFileSync(verificationItems, lines.filter((_, index) => selected.has(inputs[index].id)).join('\n') + '\n');
    }
    python([verifier, '--items', verificationItems, '--certs', snapshotCerts, '--jobs', String(jobs), '--report', report], 'inherit');
    const certificateReport = JSON.parse(readFileSync(report));
    if (certificateReport.total !== (selected?.size ?? inputs.length) || certificateReport.failed !== 0) {
      throw new Error('Independent certificate report disagrees with the committed corpus');
    }
    certificateReport.scope = selected ? 'selected-smoke-items' : 'partition';
    const corpus = {
      split, items: { path, sha256: manifest.itemsSha256 },
      certificates: { path: resolve(dirname(path), 'certs.jsonl.gz'), sha256: manifest.certsSha256 },
      prior: priorInputs,
    };
    return { inputs, corpus, certificateReport };
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}
