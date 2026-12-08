import { serve } from 'bun';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import index from './index.html';
import { handleAppRequest } from './server/learner-core/http';
import { getLearnerCoreConfig } from './server/learner-core/config';
import {
  ATARI_GO_AI_PROXY_PREFIX,
  createAtariGoAiProxy,
} from './server/atari-go-ai-proxy';

const port = parseInt(process.env.PORT || '3000', 10);
const production = process.env.NODE_ENV === 'production';
const aiDirectory = path.resolve('dist', 'ai');
const maxCachedAssets = 128;
const maxCachedBytes = 32 * 1024 * 1024;
const maxCachedAssetBytes = 8 * 1024 * 1024;
const aiAssets = new Map<string, { body: Blob; headers: HeadersInit }>();
let cachedBytes = 0;

async function serveAiAsset(pathname: string, method: string): Promise<Response | undefined> {
  const cached = aiAssets.get(pathname);
  if (cached) {
    return new Response(method === 'HEAD' ? null : cached.body, { headers: cached.headers });
  }

  const filePath = path.join(aiDirectory, pathname.slice('/ai/'.length));
  if (!production) {
    const file = Bun.file(filePath);
    if (await file.exists()) return new Response(file);
    return;
  }

  const [directory, resolved] = await Promise.all([
    realpath(aiDirectory).catch(() => undefined),
    realpath(filePath).catch(() => undefined),
  ]);
  if (!directory || !resolved?.startsWith(directory + path.sep)) return;
  const info = await stat(resolved).catch(() => undefined);
  if (!info?.isFile()) return;

  const file = Bun.file(resolved);
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    'Content-Length': String(info.size),
    'Cache-Control': /^\/ai\/atari-go\/[a-f0-9]{64}\//.test(pathname)
      ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
  };
  if (method === 'HEAD') return new Response(null, { headers });
  if (info.size > maxCachedAssetBytes) return new Response(file, { headers });

  const body = new Blob([await file.arrayBuffer()]);
  headers['Content-Length'] = String(body.size);
  if (!aiAssets.has(pathname) && body.size <= maxCachedAssetBytes &&
    aiAssets.size < maxCachedAssets && cachedBytes + body.size <= maxCachedBytes) {
    aiAssets.set(pathname, { body, headers });
    cachedBytes += body.size;
  }
  return new Response(body, { headers });
}

const atariGoAiBase = process.env.ATARI_GO_AI_URL || 'http://127.0.0.1:8100';
const quelhasAiBase = process.env.QUELHAS_AI_URL || 'http://127.0.0.1:8101';
const learnerCoreConfig = getLearnerCoreConfig();
const proxyAtariGoAi = createAtariGoAiProxy({
  upstreamBaseUrl: atariGoAiBase,
  approvedInference: {
    modelHash: process.env.ATARI_GO_MODEL_SHA256 ?? '',
    device: process.env.ATARI_GO_MODEL_DEVICE ?? '',
  },
  sessionCookieName: learnerCoreConfig.sessionCookieName,
  sessionSecret: learnerCoreConfig.sessionSecret,
});
const QUELHAS_AI_PROXY_PREFIX = '/api/ai/quelhas';
const proxyQuelhasAi = createAtariGoAiProxy({
  upstreamBaseUrl: quelhasAiBase,
  prefix: QUELHAS_AI_PROXY_PREFIX,
  sessionCookieName: learnerCoreConfig.sessionCookieName,
  sessionSecret: learnerCoreConfig.sessionSecret,
});

const server = serve({
  port,
  hostname: process.env.CRJM_BIND_HOST,
  routes: {
    '/api/*': false,
    '/ai/*': false,
    '/runtime-config.js': new Response('window.__CRJM_ENABLE_LEARNER_API__ = true;\n', {
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
      },
    }),
    '/': index,
  },
  async fetch(request, server) {
    const url = new URL(request.url);

    if (
      url.pathname === ATARI_GO_AI_PROXY_PREFIX ||
      url.pathname.startsWith(`${ATARI_GO_AI_PROXY_PREFIX}/`)
    ) {
      return proxyAtariGoAi(request, url);
    }

    if (
      url.pathname === QUELHAS_AI_PROXY_PREFIX ||
      url.pathname.startsWith(`${QUELHAS_AI_PROXY_PREFIX}/`)
    ) {
      return proxyQuelhasAi(request, url);
    }

    if (url.pathname.startsWith('/ai/') && (!production || request.method === 'GET' || request.method === 'HEAD')) {
      const response = await serveAiAsset(url.pathname, request.method);
      if (response) return response;
    }

    return handleAppRequest(request, server) as Promise<Response>;
  },
  development: !production && {
    console: true,
  },
});

console.log(`🎮 Jogos Matemáticos a correr em ${server.url}`);
