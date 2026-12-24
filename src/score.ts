import { isDeepStrictEqual } from 'node:util';
import type { Roster } from './roster.js';
import type { TraceSummary } from './telemetry.js';

// Reference answers are only read by the evaluator, never by the agent.
// Keys are the original question IDs, so equal headcounts cannot hide a swap.
type Answer = {
  counts: Record<string, number>;
  people: string[];
  review: string[];
};
export const expected: Record<string, Answer> = {
  original: { counts: { q1: 1, q2: 1 }, people: ['q1 Neha confirmed', 'q2 Aman confirmed'], review: [] },
  swapped: { counts: { q1: 1, q2: 1 }, people: ['q1 Aman confirmed', 'q2 Neha confirmed'], review: [] },
  missing: { counts: { q1: 0, q2: 0 }, people: [], review: ['r1 missing_link', 'r2 missing_link'] },
  goa: { counts: { q1: 0, q2: 2 }, people: ['q1 Aman cancelled', 'q2 Neha confirmed +1'], review: ['r4 guest_name'] },
  maybe: { counts: { q1: 1 }, people: ['q1 Aman tentative', 'q1 Neha confirmed'], review: [] },
  hinglish: { counts: { q1: 0, q2: 1 }, people: ['q1 Aman cancelled', 'q2 Aman confirmed'], review: [] },
};

export function score(example: string, roster: Roster) {
  const answer = expected[example];
  if (!answer) throw new Error('No reference for this input.');
  const observed: Answer = {
    counts: Object.fromEntries(roster.activities.map(a => [a.id, a.count])),
    people: roster.activities.flatMap(a => a.people.map(p =>
      [a.id, p.name, p.status].join(' ') + (p.guests ? ' +' + p.guests : ''))).sort(),
    review: roster.questions.map(q => q.messageId + ' ' + q.reason).sort(),
  };
  return { correct: isDeepStrictEqual(answer, observed), expected: answer, observed };
}

export function checkTrace(trace: TraceSummary, usage: { input: number; output: number }) {
  const chats = trace.spans.filter(s => s.op === 'gen_ai.chat');
  const tools = trace.spans.filter(s => s.op === 'gen_ai.execute_tool');
  const roots = trace.spans.filter(s => s.op === 'gen_ai.invoke_agent');
  const names = tools.map(s => s.name).sort();
  const batches = Number(roots[0]?.checks?.batches ?? 1);
  const splits = Number(roots[0]?.checks?.splits ?? 0);
  const rechecks = Number(roots[0]?.checks?.rechecks ?? 0);
  const audits = chats.filter(s=>s.checks?.audit === 1).length;
  const clipped = chats.filter(s => s.checks?.stop_reason === 'max_tokens');
  return trace.flushed && roots.length === 1 && tools.length === 3
    && Number.isInteger(batches) && batches > 0 && clipped.length === splits
    && audits === Number(roots[0]?.checks?.audits ?? 0)
    && trace.spans.length === 4 + chats.length && chats.length === 1 + batches + splits + rechecks + audits
    && isDeepStrictEqual(names, ['execute_tool detect_conflicts', 'execute_tool resolve_identity', 'execute_tool retrieve_evidence'])
    && [...chats, ...tools].every(s => s.parentSpanId === roots[0]?.spanId)
    && trace.spans.every(s => s.status === (clipped.includes(s) ? 'error' : 'ok'))
    && chats.reduce((n, s) => n + (s.usage?.input ?? NaN), 0) === usage.input
    && chats.reduce((n, s) => n + (s.usage?.output ?? NaN), 0) === usage.output;
}
