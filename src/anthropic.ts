import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { z } from 'zod';
import { OutputLimit, type ModelReply, type ModelRequest, type Provider } from './contracts.js';

const tokens = z.int().nonnegative();

// A Sonnet tool response can include signed thinking blocks. Replay the exact
// assistant turn locally for the follow-up request, without logging those blocks.
const originals = new WeakMap<ModelReply, Anthropic.ContentBlock[]>();

function messages({ input, history }: ModelRequest): Anthropic.MessageParam[] {
  const items: Anthropic.MessageParam[] = [{ role: 'user', content: input }];
  for (const { reply, outputs } of history) {
    if (outputs.length !== reply.calls.length) throw new Error('Missing tool result.');
    items.push({
      role: 'assistant',
      content: originals.get(reply) ?? reply.calls.map(call => ({
        type: 'tool_use', id: call.id, name: call.name, input: call.args,
      })),
    }, {
      role: 'user',
      content: reply.calls.map((call, i) => ({
        type: 'tool_result', tool_use_id: call.id, content: outputs[i]!,
      })),
    });
  }
  return items;
}

export function anthropicProvider(model = 'claude-haiku-5-5'): Provider {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error('Claude requires ANTHROPIC_API_KEY.');
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 90_000, logLevel: 'off' });
  return {
    name: 'anthropic', model,
    async complete(req) {
      try {
        const final = req.history.length > 0;
        const response = await client.messages.create({
          model,
          max_tokens: final ? 8192 : 2048,
          system: req.instructions,
          messages: messages(req),
          tools: req.tools.map(t => ({
            name: t.name, description: t.description,
            input_schema: { ...t.parameters, type: 'object' as const },
            strict: true,
          })),
          // Sonnet 5.5+ rejects forced tool choice. Require the actual call
          // in the reply below, even when using automatic tool selection.
          tool_choice: final ? { type: 'none' } : model.startsWith('claude-haiku-')
            ? { type: 'tool', name: 'retrieve_evidence', disable_parallel_tool_use: true }
            : { type: 'auto', disable_parallel_tool_use: true },
          // The SDK strips unsupported constraints. The agent still validates the full Zod schema.
          output_config: final ? {
            format: jsonSchemaOutputFormat({ ...req.outputSchema, type: 'object' }),
          } : undefined,
        }, { signal: req.signal });
        const usage = response.usage;
        // Claude reports cache reads and writes separately from uncached input.
        const cached = tokens.parse(usage.cache_read_input_tokens ?? 0);
        const created = tokens.parse(usage.cache_creation_input_tokens ?? 0);
        const measured = {
          input: tokens.parse(usage.input_tokens) + cached + created,
          output: tokens.parse(usage.output_tokens), cached,
        };
        if (final && response.stop_reason === 'max_tokens') throw new OutputLimit(response.model, measured);
        if (response.stop_reason !== (final ? 'end_turn' : 'tool_use'))
          throw new Error('Incomplete response.');
        const reply: ModelReply = {
          model: response.model, usage: measured,
          calls: response.content.flatMap(block => block.type === 'tool_use'
            ? [{ id: block.id, name: block.name, args: block.input }] : []),
          text: response.content.map(block => block.type === 'text' ? block.text : '').join(''),
        };
        if (!final) originals.set(reply, response.content);
        return reply;
      } catch (error) {
        if (error instanceof OutputLimit) throw error;
        // SDK errors may contain messages or account details.
        if (error instanceof Anthropic.APIConnectionTimeoutError) throw new Error('Claude timed out.');
        if (error instanceof Anthropic.APIError && error.status)
          throw new Error('Claude request failed (HTTP ' + error.status + ').');
        throw new Error('Claude request failed or returned an invalid response.');
      }
    },
  };
}
