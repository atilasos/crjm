import { printableResult, runFormalVerification } from '../src/testing/formal/audit';

const startedAt = performance.now();
const results = await runFormalVerification();
const summary = {
  total: results.length,
  proved: results.filter(result => result.status === 'PROVED').length,
  counterexamples: results.filter(result => result.status === 'COUNTEREXAMPLE_FOUND').length,
  elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ schemaVersion: 1, summary, results }, null, 2));
} else {
  console.log('CRJM formal invariant audit\n');
  for (const result of results) console.log(`${printableResult(result)}\n`);
  console.log(`Summary: ${summary.proved} PROVED, ${summary.counterexamples} COUNTEREXAMPLE_FOUND, ${summary.total} total (${summary.elapsedMs} ms).`);
}
