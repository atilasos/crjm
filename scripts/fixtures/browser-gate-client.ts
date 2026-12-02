import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { gateBunExecutable } from '../gate-runtime';

// A real HTTP upgrade, without Chrome or an application. Bun's CDP failure
// delivers this 101 as "response" instead of handing the socket to "upgrade".
const server = createServer((socket) => {
  socket.once('data', () => socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
  ));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const address = server.address();
  assert(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => {
    const events: string[] = [];
    const request = http.get(`http://127.0.0.1:${address.port}`, {
      headers: { Connection: 'Upgrade', Upgrade: 'websocket' },
    });
    const timeout = setTimeout(() => {
      request.destroy();
      reject(new Error(`HTTP upgrade timed out: ${events.join(',')}`));
    }, 1000);
    request.on('response', (response) => {
      events.push(`response:${response.statusCode}`);
      response.resume();
    });
    request.on('upgrade', (response, socket) => {
      clearTimeout(timeout);
      socket.destroy();
      if (response.statusCode === 101) resolve();
      else reject(new Error(`Unexpected upgrade status ${response.statusCode}`));
    });
    request.on('error', (error) => { clearTimeout(timeout); reject(error); });
  });
  // The backend must ignore a different bun at the front of PATH.
  const backend = spawnSync(gateBunExecutable(), ['--eval',
    'console.log(JSON.stringify({ executable: process.execPath, bun: process.versions.bun }))',
  ], { encoding: 'utf8' });
  assert.equal(backend.status, 0, backend.stderr);
  console.log(JSON.stringify({
    upgraded: true, clientBun: process.versions.bun ?? null,
    node: process.versions.node, backend: JSON.parse(backend.stdout),
    projectRoot: fileURLToPath(new URL('..', import.meta.url)),
  }));
  if (process.argv.includes('--fail')) process.exitCode = 17;
} finally {
  server.close();
}
