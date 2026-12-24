import OpenAI from 'openai';
import type { ResponseInput } from 'openai/resources/responses/responses.js';
import { z } from 'zod';
import type { ModelRequest, Provider } from './contracts.js';

const timeout = 90_000;
const tokens = z.int().nonnegative();

// Never let a provider's error body (which may echo chat text) reach telemetry.
async function safeRequest<T>(provider: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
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
      });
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

export function ollamaProvider(model = 'qwen3.5:4b'): Provider {
  return {
    name: 'ollama',
    model,
    complete: (req) => safeRequest('Ollama', async () => {
      // Constraining the initial response to the plan schema prevents native tool calls.
      const stage = req.history.length
        ? { format: req.outputSchema }
        : { tools: req.tools.map(tool => ({ type: 'function', function: tool })) };
      const response = await fetch('http://127.0.0.1:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeout),
        body: JSON.stringify({
          model, stream: false, think: false, messages: ollamaMessages(req),
          options: { temperature: 0 }, ...stage,
        }),
      });
      if (!response.ok) throw new Error('Ollama request failed.');
      const data = ollamaResponse.parse(await response.json());
      return {
        model: data.model,
        usage: { input: data.prompt_eval_count, output: data.eval_count },
        calls: data.message.tool_calls.map(({ function: fn }, i) => ({
          id: `local-${req.history.length}-${i}`, name: fn.name, args: fn.arguments,
        })),
        text: data.message.content,
      };
    }),
  };
}
