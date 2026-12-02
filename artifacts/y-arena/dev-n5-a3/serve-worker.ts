const result = await Bun.build({
  entrypoints: ['src/games/y/ai/y.worker.ts'], target: 'browser',
  format: 'esm', splitting: false, minify: true, sourcemap: 'linked',
});
const worker = result.outputs.find(output => output.kind === 'entry-point');
if (!result.success || !worker) throw new Error('Cannot build the actual Y worker');
const bytes = await worker.arrayBuffer();
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    switch (new URL(request.url).pathname) {
      case '/': return new Response('<!doctype html><meta charset="utf-8"><title>Y · worker N5</title>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
      case '/y.worker.js': return new Response(bytes, { headers: { 'Content-Type': 'text/javascript' } });
      default: return new Response(null, { status: 404 });
    }
  },
});
console.log(server.url.href);
