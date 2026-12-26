import { signalChat, signalInstructions, focusedInstructions } from './signals.js';
import { signupRuns } from '../signup-runs.js';
import type { Chat } from '../chat.js';
import { runAgent } from '../agent.js';
import { createTelemetry } from '../telemetry.js';
import { LocalModelLimit } from '../providers.js';
import type { Provider } from '../contracts.js';
import { checkTrace } from '../score.js';
import { observe } from './observation.js';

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

// Check actual tool output entering inference, not just the input to runAgent.
// A retry can add more calls, but only a complete successful run counts.
export async function attempt(chat: Chat, model: Provider, targets: number, breaks?: ReadonlySet<string>) {
  if (model.name !== 'ollama') throw Error('Local model required.');
  return measure(chat, model, targets, breaks);
}

// Optional diagnostics use the same agent and local Sentry transport. The
// provider never sees the source conversation, even in rechecks and audits.
export function attemptSignals(source: Chat, model: Provider, targets: number) {
  const focused = signupRuns(source.messages).some((w) => w.start === 0 && w.end === source.messages.length);
  return measure(
    signalChat(source),
    {
      ...model,
      complete(req) {
        if (!req.history.length) return model.complete(req);
        return model.complete({
          ...req,
          instructions:
            req.instructions + '\n' + signalInstructions + (focused ? '\n' + focusedInstructions : ''),
        });
      },
    },
    targets,
  );
}

async function measure(chat: Chat, model: Provider, targets: number, breaks?: ReadonlySet<string>) {
  if (!Number.isSafeInteger(targets) || targets <= 0 || targets > chat.messages.length)
    throw Error('Invalid target count.');
  const sent = new Set<string>();
  const expected = new Map(chat.messages.map((m) => [m.id, m]));
  const telemetry = createTelemetry();
  const guarded: Provider = {
    ...model,
    async complete(req) {
      const answer = await model.complete(req);
      const output = req.history[0]?.outputs[0];
      if (output) {
        const parsed = JSON.parse(output);
        const rows = Array.isArray(parsed) ? parsed : (parsed.target ?? []);
        // An explicit audit can revisit selected rows. The main extraction must
        // preserve the complete order of the source rows, including repeats.
        const offset = Array.isArray(parsed) ? 0 : (parsed.before?.length ?? 0);
        for (const [i, row] of rows.entries()) {
          const [id, speaker, , text] = Array.isArray(row) ? row : [row.id, row.speaker, null, row.text];
          const m = expected.get(id);
          if (!m || m !== chat.messages[offset + i] || m.text !== text || m.author !== speaker)
            throw Error('Evidence mismatch');
          sent.add(id);
        }
      }
      return answer;
    },
  };
  let result, issue: string | undefined;
  try {
    result = await runAgent(
      chat,
      guarded,
      telemetry,
      (_, t) => {
        t.annotate({
          'plan.coverage_targets': targets,
          'plan.coverage_input': sent.size,
          'plan.temporal_breaks': breaks?.size ?? 0,
        });
      },
      breaks,
    );
  } catch (err) {
    issue = reasonFor(err);
  }
  const trace = await telemetry.finish();
  if (!result) return { ok: false as const, issue: issue ?? 'agent', trace };
  const received = trace.spans.find((s) => s.name === 'execute_tool retrieve_evidence')?.checks?.messages;
  if (
    sent.size !== chat.messages.length ||
    received !== chat.messages.length ||
    trace.mode !== 'local' ||
    !checkTrace(trace, result.usage)
  )
    return { ok: false as const, issue: 'trace', trace };
  const { activities, updates } = result.proposal;
  const validId = (x: string) => expected.has(x);
  if (
    activities.some((a) => !validId(a.id)) ||
    updates.some((u) => !validId(u.id) || (u.activityId !== null && !validId(u.activityId)))
  )
    return { ok: false as const, issue: 'unknown_ref', trace };
  return {
    ok: true as const,
    trace,
    usage: result.usage,
    observed: observe(chat, result.roster),
    proposal: { activities: activities.map((a) => a.id), updates },
  };
}
