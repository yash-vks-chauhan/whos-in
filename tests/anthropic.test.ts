import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { anthropicProvider } from '../src/anthropic.js';
import { modelRequest } from '../src/interpret.js';

const mockFetch = vi.fn<typeof fetch>();
const model = 'claude-haiku-5-5';
const tool = { type: 'tool_use', id: 'toolu_1', name: 'retrieve_evidence', input: {} };
const response = {
  id: 'msg_test', type: 'message', role: 'assistant', model,
  stop_reason: 'tool_use', content: [tool],
  usage: { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 },
};

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'unit-test-only');
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockFetch.mockReset();
});

it('loads evidence once, correlates the result, then requests the plan with no further tool calls', async () => {
  const plan = '{"activities":[],"updates":[]}';
  mockFetch
    .mockResolvedValueOnce(Response.json(response))
    .mockResolvedValueOnce(Response.json({
      ...response, stop_reason: 'end_turn', content: [{ type: 'text', text: plan }],
    }));
  const provider = anthropicProvider();
  const req = modelRequest();
  const reply = await provider.complete(req);
  expect(reply).toMatchObject({
    model, usage: { input: 16, output: 7, cached: 4 },
    calls: [{ id: tool.id, name: tool.name, args: {} }],
  });
  const first = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
  expect(first).toMatchObject({
    model, tools: [{ name: tool.name, strict: true, input_schema: req.tools[0]?.parameters }],
    tool_choice: { type: 'tool', name: tool.name, disable_parallel_tool_use: true },
  });
  const secondReply = await provider.complete({ ...req, history: [{ reply, outputs: ['[]'] }] });
  expect(secondReply).toMatchObject({ calls: [], text: plan });
  const second = JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body));
  expect(second.messages.slice(-2)).toEqual([
    { role: 'assistant', content: [tool] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool.id, content: '[]' }] },
  ]);
  expect(second.tool_choice).toEqual({ type: 'none' });
  expect(second.output_config.format.type).toEqual('json_schema');
  const guests = second.output_config.format.schema.properties.updates.items.properties.guests;
  expect(guests.type).toEqual('integer');
  expect(guests).not.toHaveProperty('maximum');
  expect(guests).not.toHaveProperty('minimum');
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it('uses the selected Sonnet model, suppresses API error content and does not retry', async () => {
  const sonnet = 'claude-sonnet-5-6';
  mockFetch.mockResolvedValueOnce(Response.json(
    { type: 'error', error: { message: 'private message' } }, { status: 429 },
  ));
  await expect(anthropicProvider(sonnet).complete(modelRequest()))
    .rejects.toThrow(/^Claude request failed \(HTTP 429\)\.$/);
  expect(JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body))).toMatchObject({
    model: sonnet, tool_choice: { type: 'auto', disable_parallel_tool_use: true },
  });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('rejects truncated responses and absent token usage', async () => {
  mockFetch
    .mockResolvedValueOnce(Response.json({ ...response, stop_reason: 'max_tokens' }))
    .mockResolvedValueOnce(Response.json({ ...response, usage: {} }));
  const provider = anthropicProvider();
  await expect(provider.complete(modelRequest())).rejects.toThrow('invalid response');
  await expect(provider.complete(modelRequest())).rejects.toThrow('invalid response');
});

it('retains only usage and a typed error on a clipped extraction', async () => {
  mockFetch.mockResolvedValueOnce(Response.json(response))
    .mockResolvedValueOnce(Response.json({ ...response, stop_reason:'max_tokens',
      content:[{type:'text',text:'sensitive unfinished JSON'}] }));
  const provider = anthropicProvider();
  const req = modelRequest();
  const reply = await provider.complete(req);
  const error = await provider.complete({ ...req,history:[{reply,outputs:['[]']}] }).catch(e=>e);
  expect(error).toMatchObject({model,usage:{input:16,output:7,cached:4}});
  expect(error.message).toContain('output limit');
  expect(JSON.stringify(error)).not.toContain('sensitive unfinished JSON');
});

it('stops before sending anything without a Claude API key', () => {
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  expect(() => anthropicProvider()).toThrow('ANTHROPIC_API_KEY');
  expect(mockFetch).not.toHaveBeenCalled();
});

it('replays the complete Sonnet tool turn without exposing other blocks in the plan result', async () => {
  const content = [{ type: 'text', text: 'Looking up the replies.' }, tool];
  mockFetch.mockResolvedValueOnce(Response.json({ ...response, content }))
    .mockResolvedValueOnce(Response.json({
      ...response, stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }],
    }));
  const provider = anthropicProvider('claude-sonnet-5-6');
  const req = modelRequest();
  const reply = await provider.complete(req);
  const result = await provider.complete({ ...req, history: [{ reply, outputs: ['[]'] }] });
  expect(JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body)).messages[1]).toEqual({
    role: 'assistant', content,
  });
  expect(result.text).toBe('{}');
});

it('stops as soon as nobody waits for the answer', async () => {
  let signal: AbortSignal | null | undefined;
  mockFetch.mockImplementation((_url, options) => {
    signal = options?.signal;
    return new Promise((_, fail) => signal?.addEventListener('abort', () => fail(signal!.reason), { once: true }));
  });
  const left = new AbortController();
  const call = anthropicProvider().complete({ ...modelRequest(), signal: left.signal });
  await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
  left.abort();
  await expect(call).rejects.toThrow();
  expect(signal?.aborted).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
