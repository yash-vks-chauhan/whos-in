import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import { smtp } from '../src/server/auth.js';
import { supabaseLogin } from '../src/server/supabase.js';
import { getProvider } from '../src/runtime.js';
import { claudeVision } from '../src/server/analysis.js';
import { demoOnly } from '../src/server/public-demo.js';
import { showcase } from '../src/server/showcase.js';
import { isIP } from 'node:net';

type Api = ReturnType<typeof createApi>;
let app: Promise<Api> | undefined;
async function boot(demo: boolean) {
  const { DATABASE_URL: url, ACCESS_SECRET: secret, API_PROVIDER: provider } = process.env;
  if (!url || !secret || secret.length < 32) throw Error();
  if (demo) return createApi(await database({ url }), { secret, publicDemo: true });
  return createApi(await database({ url }), {
    secret,
    rateLimit: true,
    login: supabaseLogin(),
    sender: smtp(),
    provider:
      provider === 'anthropic' || provider === 'openai'
        ? getProvider(provider, process.env.API_MODEL || undefined)
        : undefined,
    dsn: process.env.API_SENTRY === 'yes' ? process.env.SENTRY_DSN : undefined,
    vision: process.env.API_CLOUD_VISION === 'yes' ? claudeVision : undefined,
    // A cloud model costs money for each reading.
    daily: { own: 10, all: 100 },
  });
}
const response = (status: number, data: unknown) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      ...(status === 429 ? { 'Retry-After': '60' } : {}),
    },
  });
async function readBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let length = 0;
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(parts, length);
      length += next.value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        return;
      }
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
}
export async function route(request: Request, api?: Api): Promise<Response> {
  if (request.method === 'HEAD') {
    // The same answer as for GET, without its content.
    const { status, headers } = await route(new Request(request.url, { headers: request.headers }), api);
    return new Response(null, { status, headers });
  }
  const url = new URL(request.url);
  if (url.pathname.length + url.search.length > 2048) return response(414, { error: 'shorten_path' });
  const rewrite = url.searchParams.get('route');
  if (url.searchParams.getAll('route').length > 1) return response(400, { error: 'invalid_path' });
  if (url.pathname === '/') url.pathname = '/api/replay';
  if (url.pathname === '/api/index' && rewrite) {
    if (!/^[\w-]+(?:\/[\w-]+){0,3}$/.test(rewrite)) return response(400, { error: 'invalid_path' });
    url.pathname = '/api/' + rewrite;
  }
  url.searchParams.delete('route');
  const path = url.pathname + url.search;
  const example = showcase(request.method, path);
  if (example) return response(example.status, example.data);
  const demo = demoOnly(process.env.API_DEMO_ONLY);
  const limit = demo !== false ? 8192 : url.pathname === '/api/vision' ? 1450000 : 350000;
  if (Number(request.headers.get('content-length')) > limit) return response(413, { error: 'select_less' });
  const bytes = await readBody(request, limit);
  if (!bytes) return response(413, { error: 'select_less' });
  if (bytes.byteLength && !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? ''))
    return response(415, { error: 'expected_json' });
  let body: unknown = {};
  try {
    if (bytes.byteLength)
      body = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes), (key, value) => {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error();
        return value;
      });
  } catch {
    return response(400, { error: 'invalid_input' });
  }
  if (!api && demo === undefined) {
    // Never guess here. The private API would be open to everybody.
    console.error('Set API_DEMO_ONLY to yes or no. The API stays closed until then.');
    return response(503, { error: 'configure_demo_only' });
  }
  const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  const handler =
    api ??
    (await (app ??= boot(demo!).catch((error) => {
      app = undefined;
      throw error;
    })));
  const result = await handler({
    signal: request.signal,
    path,
    address: address && isIP(address) ? address : 'unknown',
    method: request.method,
    body,
    bearer: request.headers.get('authorization')?.match(/^Bearer ([\w-]+)$/)?.[1],
    operation: request.headers.get('idempotency-key') ?? undefined,
  });
  return response(result.status, result.data);
}
export default {
  async fetch(request: Request) {
    try {
      return await route(request);
    } catch {
      return response(503, { error: 'service_unavailable' });
    }
  },
};
