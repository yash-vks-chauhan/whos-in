import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ModelRequest } from '../src/contracts.js';
import { prepare } from '../src/client/imports/index.js';
import { analyzeDraft } from '../src/client/wa-sync/analysis.js';
import { ollamaProvider, openAIProvider } from '../src/providers.js';
import { getProvider } from '../src/runtime.js';

const tool = {
  name: 'retrieve_evidence',
  description: 'Look up messages.',
  parameters: {
    type: 'object',
    properties: { ids: { type: 'array', items: { type: 'string' } } },
    required: ['ids'],
    additionalProperties: false,
  },
};
const request: ModelRequest = {
  instructions: 'Look up replies and create a plan.',
  input: 'Who needs a cab?',
  tools: [tool],
  outputSchema: { type: 'object', properties: {}, additionalProperties: false },
  history: [],
};
const mockFetch = vi.fn<typeof fetch>();

function requestBody(i: number) {
  return JSON.parse(String(mockFetch.mock.calls[i]?.[1]?.body));
}

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'unit-test-placeholder');
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockFetch.mockReset();
});

it('replays OpenAI tool calls statelessly, correlates their outputs and reports actual usage', async () => {
  const base = {
    object: 'response', status: 'completed', model: 'returned-model',
    usage: { input_tokens: 37, output_tokens: 17, input_tokens_details: { cached_tokens: 12 } },
  };
  const calls = ['m1', 'm2'].map(id => ({
    type: 'function_call', name: tool.name, call_id: id, arguments: JSON.stringify({ ids: [id] }),
  }));
  mockFetch
    .mockResolvedValueOnce(Response.json({ ...base, output: calls }))
    .mockResolvedValueOnce(Response.json({
      ...base, output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{}' }] }],
    }));
  const provider = openAIProvider('requested-model');
  const reply = await provider.complete(request);
  expect(requestBody(0)).toMatchObject({
    store: false, model: 'requested-model', reasoning: { effort: 'none' },
    tool_choice: 'required', tools: [{ ...tool, type: 'function', strict: true }],
  });
  expect(reply.model).toBe('returned-model');
  expect(reply.usage).toEqual({ input: 37, output: 17, cached: 12 });
  expect(reply.calls[0]).toEqual({ id: 'm1', name: tool.name, args: { ids: ['m1'] } });
  const result = await provider.complete({ ...request, history: [{ reply, outputs: ['first', 'second'] }] });
  expect(requestBody(1)).toMatchObject({
    store: false, tool_choice: 'none',
    input: [
      { role: 'user', content: request.input }, ...calls,
      { type: 'function_call_output', call_id: 'm1', output: 'first' },
      { type: 'function_call_output', call_id: 'm2', output: 'second' },
    ],
    text: { format: { type: 'json_schema', strict: true, schema: request.outputSchema } },
  });
  expect(result.text).toBe('{}');
  expect(result.calls).toEqual([]);
});

it('requests an Ollama tool call first, then a schema-constrained plan with its evidence', async () => {
  const base = { model: 'local-model', done: true, done_reason: 'stop', prompt_eval_count: 88, eval_count: 9 };
  const call = { function: { name: tool.name, arguments: { ids: ['m3'] } } };
  mockFetch
    .mockResolvedValueOnce(Response.json({ ...base, message: { content: '', tool_calls: [call] } }))
    .mockResolvedValueOnce(Response.json({ ...base, message: { content: '{}' } }));
  const provider = ollamaProvider();
  const reply = await provider.complete(request);
  expect(mockFetch.mock.calls[0]?.[0]).toBe('http://127.0.0.1:11434/api/chat');
  expect(requestBody(0)).toMatchObject({
    stream: false, think: false, tools: [{ type: 'function', function: tool }],
    options: { num_ctx: 8192, num_predict: 1536 },
  });
  expect(requestBody(0)).not.toHaveProperty('format');
  expect(reply.usage).toEqual({ input: 88, output: 9 });
  expect(reply.calls[0]?.args).toEqual({ ids: ['m3'] });
  const result = await provider.complete({ ...request, history: [{ reply, outputs: ['cab'] }] });
  expect(requestBody(1).messages.slice(-2)).toEqual([
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_name: tool.name, content: 'cab' },
  ]);
  expect(requestBody(1).format).toEqual(request.outputSchema);
  expect(result.text).toBe('{}');
  expect(result.calls).toEqual([]);
});

it('rejects missing usage instead of recording fabricated counts', async () => {
  mockFetch.mockResolvedValueOnce(Response.json({
    model: 'local-model', done: true, message: { content: '{}' },
  }));
  await expect(ollamaProvider().complete(request)).rejects.toThrow('invalid response');
});

it.each([
  ['length', 680, 20, 'generation'],
  ['stop', 4100, 1536, 'generation'],
  ['stop', 6811, 10, 'context'],
  ['stop', 0, 100, 'context'],
  ['stop', 470, 0, 'context'],
  ['unknown', 880, 20, 'context'],
] as const)('bounded Ollama rejects %s with %i prompt tokens and %i output tokens',
  async (done_reason,prompt_eval_count,eval_count,kind) => {
    mockFetch.mockResolvedValueOnce(Response.json({
      model: 'qwen3.5:4b', done: true, done_reason, prompt_eval_count, eval_count,
      message: { content:'{"private":"test-only"}' },
    }));
    await expect(ollamaProvider('qwen3.5:4b', true).complete(request)).rejects.toMatchObject({kind});
    expect(requestBody(0).options).toMatchObject({ num_ctx:8192, num_predict:1536 });
    expect(mockFetch.mock.calls[0]?.[1]?.redirect).toBe('error');
  });

it('the command line, the server and WhatsApp Sync read as much as every other local run, and no more', async () => {
  const full = { model: 'qwen3.5:4b', done: true, done_reason: 'stop', prompt_eval_count: 7000, eval_count: 20,
    message: { content: '', tool_calls: [{ function: { name: tool.name, arguments: {} } }] } };
  mockFetch.mockImplementation(async () => Response.json(full));
  // A nearly full context means that Ollama may have cut off the oldest messages.
  await expect(getProvider('ollama').complete(request)).rejects.toMatchObject({ kind: 'context' });
  const draft = prepare([{ platform: 'whatsapp', warnings: [],
    records: [{ nativeId: 'a', author: 'Anya', text: 'Who is coming to lunch?' }] }]);
  await expect(analyzeDraft(draft, 1)).rejects.toThrow('This chat is too long for the local model.');
  expect(mockFetch).toHaveBeenCalledTimes(2);
  for (const i of [0, 1]) expect(requestBody(i).options).toMatchObject({ num_ctx: 8192, num_predict: 1536 });
});

it('suppresses provider error bodies and does not retry silently', async () => {
  mockFetch.mockResolvedValueOnce(Response.json(
    { error: { message: 'private message' } }, { status: 429 },
  ));
  await expect(openAIProvider().complete(request)).rejects.toThrow(/^OpenAI request failed \(HTTP 429\)\.$/);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it.each([
  ['OpenAI', () => openAIProvider()],
  ['Ollama', () => ollamaProvider()],
  ['bounded Ollama', () => ollamaProvider('qwen3.5:4b', true)],
] as const)('%s stops as soon as nobody waits for the answer', async (_, provider) => {
  let signal: AbortSignal | null | undefined;
  mockFetch.mockImplementation((_url, options) => {
    signal = options?.signal;
    return new Promise((_, fail) => signal?.addEventListener('abort', () => fail(signal!.reason), { once: true }));
  });
  const left = new AbortController();
  const call = provider().complete({ ...request, signal: left.signal });
  await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
  expect(signal?.aborted).toBe(false);
  left.abort();
  await expect(call).rejects.toThrow();
  expect(signal?.aborted).toBe(true);
  // The signal is only for the connection. The model never sees it.
  expect(Object.keys(requestBody(0))).not.toContain('signal');
  // Somebody who left before the call started costs nothing.
  mockFetch.mockClear();
  mockFetch.mockImplementation(async (_url, options) => {
    options?.signal?.throwIfAborted();
    return Response.json({});
  });
  await expect(provider().complete({ ...request, signal: left.signal })).rejects.toThrow();
});

it('keeps its time limit when the caller can stop it', async () => {
  const time = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(time.signal);
  try {
    mockFetch.mockImplementation((_url, options) =>
      new Promise((_, fail) => options!.signal!.addEventListener('abort', () => fail(options!.signal!.reason))));
    const call = ollamaProvider('qwen3.5:4b', true).complete({ ...request, signal: new AbortController().signal });
    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(timeout).toHaveBeenCalledWith(180_000);
    time.abort(new DOMException('late', 'TimeoutError'));
    await expect(call).rejects.toThrow();
  } finally {
    timeout.mockRestore();
  }
});
