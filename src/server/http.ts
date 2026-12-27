import { createServer } from 'node:http';
import type { createApi } from './api.js';
import { foreign } from './site.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

export function httpServer(api: ReturnType<typeof createApi>, site?: (req: IncomingMessage, res: ServerResponse) => boolean) {
  const buckets = new Map<string, { until: number; count: number }>();
  return createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
    const path = req.url ?? '',
      // Node leaves out the content of an answer to HEAD.
      method = req.method === 'HEAD' ? 'GET' : (req.method ?? '');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status: number, data: unknown) => {
      res.statusCode = status;
      res.end(JSON.stringify(data));
    };
    try {
      if (site?.(req, res)) return;
      if (!site && foreign(req)) return send(403, { error: 'not_permitted' });
      const address = req.socket.remoteAddress ?? 'unknown',
        now = Date.now();
      for (const [key, b] of buckets) if (b.until <= now) buckets.delete(key);
      const expensive = /\/(auth\/start|verification\/start|analyze|vision|local-ocr|demos)(?:\?|$)/.test(path);
      const bucketKey = address + (expensive ? ':limited' : '');
      const bucket = buckets.get(bucketKey) ?? { until: now + 60000, count: 0 };
      buckets.set(bucketKey, bucket);
      if (++bucket.count > (expensive ? 20 : 300)) return send(429, { error: 'retry_later' });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        const limit = path === '/api/local-ocr' ? 8_400_000 : path === '/api/vision' ? 1450000 : 350000;
        if (size > limit) return send(413, { error: 'select_less' });
        chunks.push(part);
      }
      if (size && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        return send(415, { error: 'expected_json' });
      const body = size
        ? JSON.parse(Buffer.concat(chunks).toString('utf8'), (key, value) => {
            if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error();
            return value;
          })
        : {};
      const left = new AbortController();
      res.once('close', () => {
        if (!res.writableFinished) left.abort();
      });
      const result = await api({
        signal: left.signal,
        address,
        method,
        path,
        body,
        bearer: req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1],
        operation: String(req.headers['idempotency-key'] ?? ''),
      });
      send(result.status, result.data);
    } catch {
      send(400, { error: 'invalid_input' });
    }
  });
}
