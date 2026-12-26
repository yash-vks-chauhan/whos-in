import { LocalModelLimit } from './providers.js';

// Static categories only. A provider error may contain the entire input.
export function reasonFor(err: unknown) {
  if (err instanceof LocalModelLimit) return err.kind;
  const m = err instanceof Error ? err.message : '';
  if (m.includes('timed out')) return 'timeout';
  if (m.includes('Ollama')) return 'provider';
  if (m.includes('evidence lookup')) return 'lookup';
  if (m.includes('Unverifiable activity')) return 'activity';
  if (m.includes('Duplicate or unknown')) return 'evidence';
  if (m.includes('Unknown evidence')) return 'reference';
  if (m.includes('invalid attendance')) return 'schema';
  if (m.includes('multiple possible') || m.includes('Multiple possible')) return 'missed_burst';
  if (m.includes('trace')) return 'trace';
  return 'unknown';
}
