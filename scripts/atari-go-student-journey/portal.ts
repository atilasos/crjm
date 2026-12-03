// Run the actual portal entry with an isolated upstream and loopback listener.
const rulesVersion = 'crjm-2027';
const modelHash = '7'.repeat(64);
const replyByLastMove = new Map([[0, 1], [1, 0], [80, 9]]);
const upstream = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET') return Response.json({ ok: true });
    if (path !== '/move' || request.method !== 'POST') return new Response(null, { status: 404 });
    const input: unknown = await request.json();
    if (typeof input !== 'object' || input === null ||
      !('rulesVersion' in input) || input.rulesVersion !== rulesVersion ||
      !('toPlay' in input) || input.toPlay !== 2 ||
      !('board' in input) || !Array.isArray(input.board) || input.board.length !== 81 ||
      !('lastMove' in input) || typeof input.lastMove !== 'number' || 'seed' in input) {
      return Response.json({ error: 'unexpected simulated game request' }, { status: 422 });
    }
    if (input.lastMove === 78 || input.lastMove === 79) {
      return Response.json({ error: 'simulated-n6-offline' }, { status: 503 });
    }
    const move = replyByLastMove.get(input.lastMove);
    if (move === undefined || input.board[move] !== 0) {
      return Response.json({ error: 'unexpected simulated game position' }, { status: 422 });
    }
    return Response.json({
      move, stats: { rulesVersion, modelHash, device: 'cuda', deviceName: 'Simulated N6', sims: 1, elapsedMs: 1 },
    });
  },
});
process.env.ATARI_GO_AI_URL = upstream.url.origin;
process.env.ATARI_GO_MODEL_SHA256 = modelHash;
process.env.ATARI_GO_MODEL_DEVICE = 'cuda';
await import('../../src/index');
