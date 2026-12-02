import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { browserGatePort } from '../gate-runtime';

const [gate, pidText] = process.argv.slice(2);
if (gate !== 'classroom' && gate !== 'learner') throw new Error('Expected gate name');
const pid = Number(pidText);
assert(Number.isInteger(pid) && pid > 0);
const port = browserGatePort({ gate, pid });
const server = createServer((_request, response) => response.end('ready'));
await new Promise<void>((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', resolve);
});
try {
  // Exercise the same fetch boundary as waitForServer, with PIDs that used
  // to select ports rejected by Node and browsers even with a healthy server.
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(1000),
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ready');
  console.log(JSON.stringify({ health: true, gate, pid, port }));
} finally {
  server.closeAllConnections();
  server.close();
}
