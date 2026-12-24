import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { chatSchema } from './chat.js';
import { anthropicProvider } from './anthropic.js';
import { ollamaProvider, openAIProvider } from './providers.js';
import type { Provider } from './contracts.js';

export function options(args = process.argv.slice(2)) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      provider: { type: 'string', default: process.env.PROVIDER || 'ollama' },
      model: { type: 'string', default: process.env.MODEL || undefined },
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      'local-trace': { type: 'boolean' },
      'allow-cloud': { type: 'boolean' },
    },
  });
  if (positionals.length > 1) throw new Error('Provide one example name or JSON path.');
  const dsn = values['local-trace'] ? undefined : process.env.SENTRY_DSN?.trim();
  return { ...values, dsn, file: positionals[0] };
}

export function getProvider(provider: string, model?: string): Provider {
  switch (provider) {
    case 'ollama': return ollamaProvider(model);
    case 'anthropic': return anthropicProvider(model);
    case 'openai': return openAIProvider(model);
    default: throw new Error('Choose provider ollama, anthropic or openai.');
  }
}

export const examples = ['original', 'swapped', 'missing', 'goa', 'maybe', 'hinglish'];
export function loadChat(file: string, cloud = false, consent = false) {
  const example = examples.includes(file);
  if (cloud && !example && !consent)
    throw new Error('Review the text and remove private details before sending to a cloud model. Use --allow-cloud to confirm.');
  let raw: unknown;
  try {
    const path = example ? new URL('../examples/' + file + '.json', import.meta.url) : resolve(file);
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch { throw new Error('Cannot read this example or JSON file. Run with --help for usage.'); }
  const parsed = chatSchema.safeParse(raw);
  if (!parsed.success) {
    const problem = parsed.error.issues[0]!;
    throw new Error('Invalid chat at ' + (problem.path.join('.') || 'root') + ' (' + problem.code + '). Check the input format.');
  }
  return parsed.data;
}

export function fail(error: unknown) {
  console.error(error instanceof Error ? error.message : 'Run failed.');
  process.exitCode = 1;
}
