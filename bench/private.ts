import { z } from 'zod';
import { runAgent } from '../src/agent.js';
import { chatSchema } from '../src/chat.js';
import type { Provider } from '../src/contracts.js';
import { checkTrace } from '../src/score.js';
import { createTelemetry } from '../src/telemetry.js';
import { assess, observe, validate, type Scenario } from './cases.js';

const labels = z.strictObject({
  counts: z.record(z.string().regex(/^m\d{3,4}$/), z.int().nonnegative()),
  people: z.array(z.string().regex(/^m\d{3,4} m\d{3,4} (confirmed( \+[1-9]\d?)?|tentative|cancelled)$/)),
  review: z.array(
    z
      .string()
      .regex(
        /^m\d{3,4} (unclear|guest_name|missing_parent|identity|missing_link|conflicting_link|invalid_reference)$/,
      ),
  ),
});

// Require the importer's pseudonyms and sequential IDs. Free text still needs manual review.
export function privateCase(input: unknown, reference: unknown): Scenario {
  const chat = chatSchema.parse(input);
  const expected = labels.parse(reference);
  const known = new Set<string>();
  for (const [i, m] of chat.messages.entries()) {
    if (
      m.id !== 'm' + String(i + 1).padStart(3, '0') ||
      m.author !== m.participantId ||
      (!known.has(m.author) && m.author !== 'P' + (known.size + 1)) ||
      (m.replyTo && m.replyTo !== 'missing' && !/^m\d{3,4}$/.test(m.replyTo))
    ) {
      throw Error('Use a reviewed importer export.');
    }
    known.add(m.author);
  }
  if (new Set(expected.review).size !== expected.review.length) throw Error('Duplicate reference question.');
  const c: Scenario = {
    ...chat,
    expected,
    name: 'private',
    group: 'private',
    focus: 'attendance',
    split: 'holdout',
  };
  validate(c);
  return c;
}

export async function gradePrivate(c: Scenario, provider: Provider) {
  if (provider.name !== 'ollama') throw Error('Only local inference is supported.');
  const chat = { messages: c.messages };
  const telemetry = createTelemetry();
  const run = await runAgent(chat, provider, telemetry, (roster, t) => {
    const score = assess(c, observe(chat, roster));
    t.annotate({
      'plan.exact': Number(score.exact),
      'plan.lost_seats': score.lostSeats,
      'plan.extra_seats': score.extraSeats,
    });
  }).catch(() => undefined);
  const trace = await telemetry.finish();
  if (!run) return { status: 'agent_failed' as const, trace };
  const score = assess(c, observe(chat, run.roster));
  const traced = trace.mode === 'local' && checkTrace(trace, run.usage);
  return { status: score.exact && traced ? ('pass' as const) : ('review' as const), score, traced, trace };
}
