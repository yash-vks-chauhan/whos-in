import http from 'node:http';
import OpenAI from 'openai';
import type { ResponseInput } from 'openai/resources/responses/responses.js';
import { z } from 'zod';
import { OutputLimit, type ModelReply, type ModelRequest, type Provider } from './contracts.js';

const timeout = 90_000;
const tokens = z.int().nonnegative();

export class LocalModelLimit extends OutputLimit {
  constructor(readonly kind: 'context' | 'generation', model = 'ollama',
    usage: ModelReply['usage'] = { input: 0, output: 0 }) {
    super(model, usage);
    this.message = kind === 'context'
      ? 'This chat is too long for the local model. Select a shorter excerpt.'
      : 'The local model reached its output limit. No partial roster was accepted. Select a shorter excerpt.';
  }
}

// Never let a provider's error body (which may echo chat text) reach telemetry.
async function safeRequest<T>(provider: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LocalModelLimit) throw error;
    if (error instanceof OpenAI.APIError && error.status) {
      throw new Error(`${provider} request failed (HTTP ${error.status}).`);
    }
    if (error instanceof OpenAI.APIConnectionTimeoutError ||
        (error instanceof Error && error.name === 'TimeoutError')) {
      throw new Error(`${provider} timed out.`);
    }
    throw new Error(`${provider} request failed or returned an invalid response.`);
  }
}

function openAIInput({ input, history }: ModelRequest): ResponseInput {
  const items: ResponseInput = [{ role: 'user', content: input }];
  for (const { reply, outputs } of history) {
    if (reply.calls.length !== outputs.length) throw new Error('Missing tool result.');
    for (const call of reply.calls) {
      items.push({
        type: 'function_call', call_id: call.id, name: call.name,
        arguments: JSON.stringify(call.args),
      });
    }
    reply.calls.forEach((call, i) => {
      items.push({ type: 'function_call_output', call_id: call.id, output: outputs[i]! });
    });
  }
  return items;
}

export function openAIProvider(model = 'gpt-5.4-mini-2026-03-17'): Provider {
  if (!process.env.OPENAI_API_KEY?.trim()) throw new Error('OpenAI requires OPENAI_API_KEY.');
  // A single visible model span should correspond to exactly one HTTP request.
  const client = new OpenAI({ timeout, maxRetries: 0, logLevel: 'off' });
  return {
    name: 'openai',
    model,
    complete: (req) => safeRequest('OpenAI', async () => {
      const response = await client.responses.create({
        model,
        store: false,
        reasoning: { effort: 'none' },
        instructions: req.instructions,
        input: openAIInput(req),
        tools: req.tools.map(tool => ({ ...tool, type: 'function' as const, strict: true })),
        tool_choice: req.history.length ? 'none' : 'required',
        text: { format: { type: 'json_schema', name: 'plan', strict: true, schema: req.outputSchema } },
      }, { signal: req.signal });
      const usage = response.usage;
      if (response.status !== 'completed' || !usage) throw new Error('Incomplete response.');
      return {
        model: response.model,
        usage: {
          input: tokens.parse(usage.input_tokens),
          output: tokens.parse(usage.output_tokens),
          cached: tokens.optional().parse(usage.input_tokens_details?.cached_tokens),
        },
        calls: response.output.flatMap(item => item.type === 'function_call'
          ? [{ id: item.call_id, name: item.name, args: JSON.parse(item.arguments) as unknown }]
          : []),
        text: response.output_text,
      };
    }),
  };
}

const ollamaResponse = z.object({
  model: z.string().min(1),
  done: z.literal(true),
  done_reason: z.string().optional(),
  prompt_eval_count: tokens,
  eval_count: tokens,
  message: z.object({
    content: z.string(),
    tool_calls: z.array(z.object({
      function: z.object({ name: z.string().min(1), arguments: z.record(z.string(), z.unknown()) }),
    })).default([]),
  }),
});

function ollamaMessages({ instructions, input, history }: ModelRequest) {
  return [
    { role: 'system', content: instructions },
    { role: 'user', content: input },
    ...history.flatMap(({ reply, outputs }) => {
      if (reply.calls.length !== outputs.length) throw new Error('Missing tool result.');
      return [
        {
          role: 'assistant',
          content: reply.text,
          tool_calls: reply.calls.map(call => ({
            function: { name: call.name, arguments: call.args },
          })),
        },
        ...reply.calls.map((call, i) => ({
          role: 'tool', tool_name: call.name, content: outputs[i],
        })),
      ];
    }),
  ];
}

// Ends after the time limit, or earlier when the caller stops waiting.
function limit(ms: number, stop?: AbortSignal) {
  const time = AbortSignal.timeout(ms);
  if (!stop) return time;
  // In Node 22.14 AbortSignal.any() can forget a time limit.
  const end = new AbortController();
  for (const signal of [time, stop])
    signal.addEventListener('abort', () => end.abort(signal.reason), { once: true });
  if (stop.aborted) end.abort(stop.reason);
  return end.signal;
}

// On a memory-constrained Mac a complete response can take over five
// minutes. The built-in fetch client may stop waiting for headers first.
// A fixed loopback connection never follows redirects or inherits a proxy.
async function cpuRequest(body: string, stop?: AbortSignal) {
  const signal = limit(900_000, stop);
  try {
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1', port: 11434, path: '/api/chat', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        signal, agent: false,
      }, resolve);
      request.once('error', reject);
      request.end(body);
    });
    if (response.statusCode !== 200) {
      response.destroy();
      throw Error('Ollama request failed.');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) throw Error('Local response too large.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  }
}

// Without fixed limits Ollama can cut off a long chat and still answer.
export function ollamaProvider(model = 'qwen3.5:4b', bounded = true, device: 'auto' | 'cpu' = 'auto'): Provider {
  const cpu = device === 'cpu';
  return {
    name: 'ollama',
    model,
    complete: (req) => safeRequest('Ollama', async () => {
      // Constraining the initial response to the plan schema prevents native tool calls.
      const stage = req.history.length
        ? { format: req.outputSchema }
        : { tools: req.tools.map(tool => ({ type: 'function', function: tool })) };
      const body = JSON.stringify({
        model, stream: false, think: false, messages: ollamaMessages(req),
        ...(cpu ? { keep_alive: '1m' } : {}),
        options: {
          temperature: 0,
          ...(bounded ? { num_ctx: 8192, num_predict: 1536 } : {}),
          ...(cpu ? { num_gpu: 0, num_thread: 3 } : {}),
        }, ...stage,
      });
      let raw: unknown;
      if (cpu) raw = await cpuRequest(body, req.signal);
      else {
        const response = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: limit(bounded ? 180_000 : timeout, req.signal),
          redirect: 'error',
          body,
        });
        if (!response.ok) throw new Error('Ollama request failed.');
        raw = await response.json();
      }
      const data = ollamaResponse.parse(raw);
      const usage = { input: data.prompt_eval_count, output: data.eval_count };
      if (data.done_reason === 'length' || (bounded && data.eval_count >= 1536))
        throw new LocalModelLimit('generation', data.model, usage);
      if (bounded && (data.prompt_eval_count <= 0 || data.eval_count <= 0 ||
          data.prompt_eval_count + 1536 >= 8192 || data.done_reason !== 'stop'))
        throw new LocalModelLimit('context', data.model, usage);
      return {
        model: data.model,
        usage,
        calls: data.message.tool_calls.map(({ function: fn }, i) => ({
          id: `local-${req.history.length}-${i}`, name: fn.name, args: fn.arguments,
        })),
        text: data.message.content,
      };
    }),
  };
}
