import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import { smtp } from '../src/server/auth.js';
import { supabaseLogin } from '../src/server/supabase.js';
import { getProvider } from '../src/runtime.js';
import { claudeVision } from '../src/server/analysis.js';

type Api = ReturnType<typeof createApi>;
let app: Promise<Api> | undefined;
async function boot() {
  const { DATABASE_URL: url, ACCESS_SECRET: secret, API_PROVIDER: provider } = process.env;
  if (!url || !secret || secret.length < 32) throw Error();
  return createApi(await database({ url }), {
    secret,
    login: supabaseLogin(),
    sender: smtp(),
    provider:
      provider === 'anthropic' || provider === 'openai'
        ? getProvider(provider, process.env.API_MODEL || undefined)
        : undefined,
    dsn: process.env.API_SENTRY === 'yes' ? process.env.SENTRY_DSN : undefined,
    vision: process.env.API_CLOUD_VISION === 'yes' ? claudeVision : undefined,
  });
}
const response = (status: number, data: unknown) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
export async function route(request: Request, api: Api) {
  const url = new URL(request.url);
  const rewrite = url.searchParams.get('route');
  if (url.pathname === '/api/index' && rewrite) url.pathname = '/api/' + rewrite;
  url.searchParams.delete('route');
  const limit = url.pathname === '/api/vision' ? 1450000 : 350000;
  if (Number(request.headers.get('content-length')) > limit) return response(413, { error: 'select_less' });
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > limit) return response(413, { error: 'select_less' });
  if (bytes.byteLength && !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? ''))
    return response(415, { error: 'expected_json' });
  let body: unknown = {};
  try {
    if (bytes.byteLength)
      body = JSON.parse(new TextDecoder().decode(bytes), (key, value) => {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error();
        return value;
      });
  } catch {
    return response(400, { error: 'invalid_input' });
  }
  const result = await api({
    path: url.pathname + url.search,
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
      return await route(request, await (app ??= boot()));
    } catch {
      app = undefined;
      return response(503, { error: 'service_unavailable' });
    }
  },
};
