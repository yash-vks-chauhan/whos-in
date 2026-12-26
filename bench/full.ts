import { createHash } from 'node:crypto';
import { chatSchema, type Chat } from '../src/chat.js';
import { runAgent } from '../src/agent.js';
import { createTelemetry } from '../src/telemetry.js';
import { LocalModelLimit } from '../src/providers.js';
import type { Provider } from '../src/contracts.js';
import { checkTrace } from '../src/score.js';
import { observe } from './cases.js';
import { signalChat, signalInstructions, focusedInstructions } from './signals.js';
import { signupRuns } from '../src/signup-runs.js';

export type Row = { id: string; speaker: string; gap: number; text: string };
export type Window = { start: number; end: number; left: number; right: number };
export const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

// Limit the entire payload, including context. Each row belongs to exactly one
// half-open target interval. Avoid cuts through a burst of related replies.
const weight = (r: Row) => Buffer.byteLength(JSON.stringify(r.text)) + 24;
export function windowFor(rows: Row[], start: number, end: number, bridge = true): Window {
  let left = start,
    right = end;
  if (bridge) {
    let spare = 600;
    while (left > 0 && start - left < 5 && rows[left]!.gap <= 180 && (spare -= weight(rows[left - 1]!)) >= 0)
      left--;
    while (
      right < rows.length &&
      right - end < 2 &&
      rows[right]!.gap <= 180 &&
      (spare -= weight(rows[right]!)) >= 0
    )
      right++;
  }
  return { start, end, left, right };
}
export function partition(rows: Row[]) {
  const parts: Window[] = [];
  for (let start = 0; start < rows.length;) {
    let end = start,
      size = 0;
    while (end < rows.length && end - start < 180) {
      const n = weight(rows[end]!);
      if (end > start && size + n > 9200) break;
      size += n;
      end++;
    }
    if (end < rows.length) {
      let maxGap = 60,
        stop = end;
      for (let j = end; j > start + Math.floor((end - start) * 0.76); j--) {
        if (rows[j]!.gap > maxGap) {
          maxGap = rows[j]!.gap;
          stop = j;
        }
      }
      end = stop;
    }
    parts.push(windowFor(rows, start, end));
    start = end;
  }
  return parts;
}
export function makeChat(rows: Row[], w: Window): Chat {
  const names = new Map<string, string>();
  return chatSchema.parse({
    messages: rows.slice(w.left, w.right).map((r, i) => {
      const name = names.get(r.speaker) ?? 'P' + (names.size + 1);
      names.set(r.speaker, name);
      return { id: 'm' + String(i + 1).padStart(3, '0'), author: name, participantId: name, text: r.text };
    }),
  });
}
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

// Keep time on the device. A negative gap also means chronology is uncertain.
export function breaksFor(rows: Row[], w: Window) {
  const breaks = new Set<string>();
  for (let i = w.left + 1; i < w.right; i++) {
    if (rows[i]!.gap > 180 || rows[i]!.gap < 0) breaks.add('m' + String(i - w.left + 1).padStart(3, '0'));
  }
  return breaks;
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

export type Inventory = { id: string; total: number; sourceIds: string[]; inputDigest: string };
export function plansFor(groups: Record<string, Row[]>, manifest: Inventory[]) {
  if (
    !manifest.length ||
    new Set(manifest.map((g) => g.id)).size !== manifest.length ||
    Object.keys(groups).length !== manifest.length
  )
    throw Error('Invalid inventory.');
  return manifest.map((g) => {
    const rows = groups[g.id];
    if (
      !/^W[0-9]{2,4}$/.test(g.id) ||
      !rows ||
      !rows.length ||
      digest(rows) !== g.inputDigest ||
      rows.length !== g.total ||
      g.sourceIds.length !== g.total ||
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some((r, i) => r.id !== g.sourceIds[i] || !/^r[1-9]\d*$/.test(r.id))
    )
      throw Error('Mismatched inventory.');
    return { id: g.id, rows, parts: partition(rows) };
  });
}
export type Receipt = Window & { id: string; sha: string } & Awaited<ReturnType<typeof attempt>>;
export function validReceipt(r: Receipt, model: string, id: string, w: Window, sha: string) {
  if (
    r.sha !== sha ||
    r.id !== id ||
    r.start !== w.start ||
    r.end !== w.end ||
    r.left !== w.left ||
    r.right !== w.right ||
    r.trace.mode !== 'local'
  )
    return false;
  if (!r.ok) return typeof r.issue === 'string';
  const root = r.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent');
  const lookup = r.trace.spans.find((s) => s.name === 'execute_tool retrieve_evidence');
  return (
    root?.checks?.coverage_targets === w.end - w.start &&
    root.checks.coverage_input === w.right - w.left &&
    lookup?.checks?.messages === w.right - w.left &&
    checkTrace(r.trace, r.usage) &&
    r.trace.spans
      .filter((s) => s.op === 'gen_ai.chat')
      .every(
        (s) =>
          s.name === 'chat ' + model &&
          s.usage &&
          s.usage.input > 0 &&
          s.usage.input < 6656 &&
          s.usage.output > 0 &&
          s.usage.output < 1536,
      )
  );
}

// When segmentation has left a reply without its invitation, do not keep
// asking the same isolated question. Re-read the group context with the real
// evidence lookup. Only the missing interval is credited for coverage.
export function retryModel(base: Provider): Provider {
  if (base.name !== 'ollama') throw Error('Local model required.');
  return {
    ...base,
    complete(req) {
      if (!req.history.length) return base.complete(req);
      const hint =
        'Validate every reference before returning. A message can be an invitation or a reply, never both. An update needs a separate response message. Use only supplied IDs. An activityId must refer to an earlier invitation in the activities list. If nothing asks people to participate, return {"activities":[],"updates":[]}. Do not classify generic information, acknowledgements or ordinary social messages as invitations.';
      return base.complete({ ...req, instructions: req.instructions + '\n' + hint });
    },
  };
}
export function retryWindow(rows: Row[], start: number, end: number, reach: number): Window {
  let left = start,
    right = end;
  let bytes = 0;
  for (let step = 0; step < reach; step++) {
    if (left > 0 && rows[left]!.gap <= 180 && bytes + weight(rows[left - 1]!) <= 3000) {
      left--;
      bytes += weight(rows[left]!);
    }
    if (right < rows.length && rows[right]!.gap <= 180 && bytes + weight(rows[right]!) <= 3000) {
      bytes += weight(rows[right]!);
      right++;
    }
  }
  return { start, end, left, right };
}
