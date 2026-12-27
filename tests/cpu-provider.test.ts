import http from 'node:http';
import { once } from 'node:events';
import { expect, test, vi } from 'vitest';
import { ollamaProvider } from '../src/providers.js';

const provider = ollamaProvider('qwen3.5:4b', true, 'cpu');
const request = {
  instructions: 'Find the invitation.',
  input: '誰が来る？',
  tools: [],
  outputSchema: {},
  history: [],
};

test('CPU mode uses the whole 15 minute allowance, loopback, bounded context and no redirects', async () => {
  const original = http.request;
  const received: Record<string, unknown>[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    switch (received.length) {
      case 1:
        res.write('{"model":"qwen3.5:4b","done":true,"done_reason":"stop",');
        res.end('"prompt_eval_count":100,"eval_count":24,"message":{"content":"{}"}}');
        break;
      case 2:
        res.writeHead(307, { Location: '/forbidden' });
        res.end('private content');
        break;
      case 3:
        res.end(' '.repeat(2 * 1024 * 1024 + 1));
        break;
      case 4:
        res.end('{"error":"private content"}');
        break;
      default:
        res.end('Unexpected');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('no port');
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const transport = vi
    .spyOn(http, 'request')
    .mockImplementation(((options: http.RequestOptions, cb: (r: http.IncomingMessage) => void) =>
      original({ ...options, port: address.port }, cb)) as typeof http.request);
  try {
    const result = await provider.complete(request);
    expect(result.usage).toEqual({ input: 100, output: 24 });
    expect(timeout).toHaveBeenCalledWith(900000);
    expect(transport.mock.calls[0]?.[0]).toMatchObject({
      host: '127.0.0.1',
      port: 11434,
      path: '/api/chat',
      method: 'POST',
      agent: false,
      signal: expect.any(AbortSignal),
    });
    expect(received[0]).toMatchObject({
      keep_alive: '1m',
      options: { num_ctx: 8192, num_predict: 1536, num_gpu: 0, num_thread: 3 },
      messages: [
        { role: 'system', content: request.instructions },
        { role: 'user', content: request.input },
      ],
    });
    for (let i = 2; i <= 4; i++) {
      await expect(provider.complete(request)).rejects.toThrow(
        /^Ollama request failed or returned an invalid response\.$/,
      );
      expect(received.length).toBe(i);
    }
    timeout.mockReturnValueOnce(AbortSignal.abort(new DOMException('private content', 'TimeoutError')));
    await expect(provider.complete(request)).rejects.toThrow(/^Ollama timed out\.$/);
    expect(received.length).toBe(4);
  } finally {
    transport.mockRestore();
    timeout.mockRestore();
    server.closeAllConnections();
    server.close();
  }
});

test('CPU mode closes the connection as soon as nobody waits for the answer', async () => {
  const original = http.request;
  const server = http.createServer(() => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('no port');
  const transport = vi
    .spyOn(http, 'request')
    .mockImplementation(((options: http.RequestOptions, cb: (r: http.IncomingMessage) => void) =>
      original({ ...options, port: address.port }, cb)) as typeof http.request);
  try {
    const left = new AbortController();
    const call = provider.complete({ ...request, signal: left.signal });
    call.catch(() => {});
    const [, answer] = (await once(server, 'request')) as [http.IncomingMessage, http.ServerResponse];
    const closed = once(answer, 'close');
    left.abort();
    await closed;
    await expect(call).rejects.toThrow(/^Ollama/);
  } finally {
    transport.mockRestore();
    server.closeAllConnections();
    server.close();
  }
});
