import type { Provider } from '../../contracts.js';
import type { Proposal } from '../../interpret.js';
import { attempt } from '../../history/measure.js';
import { digest, retryModel, retryWindow, windowFor, type Window } from '../../history/windows.js';
import { ollamaProvider } from '../../providers.js';
import { signupRuns } from '../../signup-runs.js';
import { isExportedPoll } from '../../whatsapp.js';
import { completed, type Cache, type Completed } from './checkpoints.js';
import { historyDiagnostic, type HistoryDiagnostic } from './diagnostics.js';
import {
  HistoryError,
  quotedBy,
  requireApproval,
  segment,
  stageHistory,
  type HistorySource,
} from './input.js';
import { reconcile, type Extraction } from './reconcile.js';
import { startLocalAnalysis } from './lock.js';

// Bump this when changing extraction or the serialized inference contract.
// Redacted inputs, model, identity map, selection and context are also bound.
export const historyVersion = 1;
export type Progress = {
  processed: number;
  selected: number;
  unread: number;
  attempts: number;
  failures: number;
  reused: number;
  batches: number;
  focused: number;
  input: number;
  output: number;
  spans: number;
  issues: Record<string, number>;
};
export type HistoryOptions = {
  group: string;
  approval: string;
  provider?: Provider;
  cache?: Cache;
  current?: () => boolean;
  progress?: (p: Progress) => void;
  diagnostic?: (attempt: HistoryDiagnostic) => void;
};
type Segment = ReturnType<typeof segment>;

// The conflict tool already rejected these vote counts and reported them
// in the trace. Do not store them as personal decisions. An invitation
// automatically prompts a review. Otherwise retain one unassigned marker
// so the reviewer still sees the poll, even when several votes were claimed.
function checkpointUpdates(part: Segment, proposal: Pick<Completed, 'activities' | 'updates'>) {
  const polls = new Set(part.chat.messages.filter((m) => isExportedPoll(m.text)).map((m) => m.id));
  if (!polls.size) return proposal.updates;
  const reviewed = new Set(proposal.activities);
  const updates: Completed['updates'] = [];
  for (const u of proposal.updates) {
    if (!polls.has(u.id)) updates.push(u);
    else if (!reviewed.has(u.id)) {
      reviewed.add(u.id);
      updates.push({ id: u.id, activityId: null, status: 'unclear', guests: 0 });
    }
  }
  return updates;
}

// Nothing is saved for the rows that failed, so the next run tries them again.
const incomplete = (reason: string, advice: string) =>
  new HistoryError('Local history analysis incomplete. ' + reason + ' Finished windows are saved. ' + advice);

function unpack(cached: Completed, part: Segment): Extraction {
  const packet = completed.parse(cached);
  const original = (id: string) => {
    const row = part.ids.get(id);
    if (!row) throw Error('Unknown source in history checkpoint.');
    return row;
  };
  const activities = packet.activities.map(original);
  const updates = packet.updates.map((u) => ({
    ...u,
    id: original(u.id),
    activityId: u.activityId && original(u.activityId),
  }));
  const invites = new Set(activities);
  const pairs = new Set<string>();
  if (invites.size !== activities.length) throw Error('Duplicate history invitation.');
  for (const u of updates) {
    const key = u.id + ':' + u.activityId;
    if (invites.has(u.id) || pairs.has(key)) throw Error('Invalid history response.');
    pairs.add(key);
  }
  return {
    targets: [...part.target],
    uncertain: [...part.uncertain],
    activities: activities.filter((k) => part.target.has(k)),
    updates: updates.filter((u) => part.target.has(u.id)),
    trace: packet.trace,
  };
}

async function collect(src: HistorySource, options: HistoryOptions, model: Provider) {
  const assertFresh = () => {
    if (options.current && !options.current())
      throw new HistoryError('History review expired. Preview the source again.');
  };
  assertFresh();
  const safe: Provider = {
    ...model,
    async complete(request) {
      assertFresh();
      const reply = await model.complete(request);
      assertFresh();
      return reply;
    },
  };
  const progress: Progress = {
    processed: 0,
    selected: src.rows.length,
    unread: 0,
    attempts: 0,
    failures: 0,
    reused: 0,
    batches: 0,
    focused: 0,
    input: 0,
    output: 0,
    spans: 0,
    issues: {},
  };
  const seen = new Set<string>();
  const broad: Extraction[] = [],
    focus: Extraction[] = [];
  const unread = new Set<string>();
  let failing = 0; // unread rows in a row
  const memo = options.cache;

  async function run(w: Window, narrow = false, widened = false, depth = 0): Promise<void> {
    assertFresh();
    const size = w.end - w.start;
    const part = segment(src, w);
    const key = digest({
      v: historyVersion,
      model: model.model,
      group: src.group,
      platform: src.platform,
      narrow,
      widened,
      entries: part.entries,
      owners: part.entries.map((r) => src.identities.get(r.speaker)),
      target: [...part.target],
      breaks: [...part.breaks],
    });
    const split = async () => {
      if (size <= 1 || depth >= 10 || narrow) throw Error('Cannot safely split the selected evidence.');
      const mid = w.start + Math.floor(size / 2);
      for (const [start, end] of [
        [w.start, mid],
        [mid, w.end],
      ] as const)
        await run(windowFor(src.rows, start, end, end - start > 4), false, false, depth + 1);
    };
    const widen = () => {
      if (widened || narrow) throw Error('Invalid history retry.');
      return run(retryWindow(src.rows, w.start, w.end, 8), false, true, depth);
    };
    const hit = memo?.read(key);
    if (hit && typeof hit === 'object' && 'kind' in hit) {
      if (hit.kind === 'split') return split();
      if (hit.kind === 'widen') return widen();
    }
    let receipt: Completed;
    if (hit !== undefined) {
      receipt = completed.parse(hit);
      progress.reused++;
    } else {
      let outcome,
        answered = false;
      for (let i = 0; i < 2; i++) {
        assertFresh();
        progress.attempts++;
        outcome = await attempt(part.chat, widened || i ? retryModel(safe) : safe, size, part.breaks);
        assertFresh();
        options.diagnostic?.(
          historyDiagnostic(outcome.trace, outcome.ok ? undefined : outcome.issue, {
            size,
            depth,
            narrow,
            widened,
            retry: i > 0,
          }),
        );
        progress.spans += outcome.trace.spans.length;
        for (const span of outcome.trace.spans) {
          progress.input += span.usage?.input ?? 0;
          progress.output += span.usage?.output ?? 0;
        }
        if (outcome.ok) break;
        // The first short call asks for the messages. It never depends on them.
        answered ||= outcome.trace.spans.some((s) => s.op === 'gen_ai.execute_tool');
        progress.failures++;
        const code = outcome.issue;
        progress.issues[code] = (progress.issues[code] ?? 0) + 1;
        if (
          !narrow &&
          !widened &&
          ['evidence', 'unknown_ref', 'reference', 'activity', 'missed_burst'].includes(code)
        ) {
          memo?.write(key, { kind: 'widen' });
          return widen();
        }
        if (['context', 'generation'].includes(code)) break;
      }
      if (!outcome || !outcome.ok) {
        if (narrow) {
          // Preserve broad coverage, but mark these rows for human verification.
          focus.push({
            targets: [...part.target],
            activities: [],
            updates: [],
            uncertain: [...part.target],
            trace: '',
          });
          return;
        }
        const issue = outcome?.issue ?? 'unknown';
        const first = src.rows[w.start]!.id,
          last = src.rows[w.end - 1]!.id;
        if (!answered || issue === 'provider' || issue === 'trace')
          throw incomplete(
            'The local model did not answer for ' + (size > 1 ? first + ' to ' + last : first) + '.',
            'Check that Ollama works, then run the same command again.',
          );
        if (size > 1) {
          // A slow computer can recover. Keep that split only when all of it is done.
          if (issue !== 'timeout') memo?.write(key, { kind: 'split' });
          await split();
          if (issue === 'timeout') memo?.write(key, { kind: 'split' });
          return;
        }
        // One message must not hold up the rest. A reply can fail because of the
        // unread message that it quotes. Many other failures in a row mean that
        // the model does not work, or that the computer is too slow for it now.
        if (!quotedBy(src, first).some((id) => unread.has(id))) failing++;
        unread.add(first);
        seen.add(first);
        progress.unread++;
        options.progress?.(structuredClone(progress));
        if (failing >= (issue === 'timeout' ? 5 : 20))
          throw incomplete(
            'The local model failed on ' + failing + ' messages in a row, up to ' + first + '.',
            'Check the model and other programs that keep the computer busy, then run the same command again.',
          );
        return;
      }
      receipt = completed.parse({
        kind: 'done',
        activities: outcome.proposal.activities,
        updates: checkpointUpdates(part, outcome.proposal),
        trace: outcome.trace.traceId,
        spans: outcome.trace.spans.length,
        input: outcome.usage.input,
        output: outcome.usage.output,
      });
    }
    const extracted = unpack(receipt, part);
    assertFresh();
    if (!hit) memo?.write(key, receipt);
    if (narrow) {
      focus.push(extracted);
      progress.focused++;
    } else {
      for (const id of part.target) {
        if (seen.has(id)) throw Error('Repeated history target.');
        seen.add(id);
      }
      broad.push(extracted);
      failing = 0;
      progress.processed += size;
      progress.batches++;
    }
    options.progress?.(structuredClone(progress));
  }
  for (const w of src.ranges) await run(w);
  if (seen.size !== src.rows.length || src.rows.some((r) => !seen.has(r.id)))
    throw Error('Incomplete history.');
  if (!broad.length)
    throw incomplete(
      'The local model could not read ' + [...unread].join(', ') + '.',
      'Check the model, then run the same command again.',
    );
  // Read consecutive unthreaded sign-ups by themselves when the wide read
  // missed a question or its replies. Never use proximity as consent.
  const messages = src.rows.map((r) => ({ id: r.id, author: r.speaker, text: r.text, replyTo: r.parent }));
  const invitations = new Set(broad.flatMap((b) => b.activities));
  const replies = new Map<string, Proposal['updates']>();
  for (const b of broad)
    for (const u of b.updates) {
      const updates = replies.get(u.id) ?? [];
      updates.push(u);
      replies.set(u.id, updates);
    }
  for (const { start, end } of signupRuns(messages)) {
    if (end - start > 80 || src.rows.slice(start + 1, end).some((r) => r.gap < 0 || r.gap > 180)) continue;
    const question = src.rows[start]!.id;
    if (
      invitations.has(question) &&
      src.rows
        .slice(start + 1, end)
        .every((r) =>
          replies.get(r.id)?.some((u) => u.activityId === question && u.status !== 'unclear' && !u.guests),
        )
    )
      continue;
    await run(windowFor(src.rows, start, end, false), true);
  }
  assertFresh();
  return {
    ...reconcile(src, broad, focus, [...unread]),
    progress,
    model: model.model,
    mode: 'local' as const,
  };
}

// Deliberately does not read .env. This entry point has no cloud transport.
export async function analyzeHistory(value: unknown, options: HistoryOptions) {
  const src = stageHistory(value, options.group);
  requireApproval(src, options.approval);
  const model = options.provider ?? ollamaProvider('qwen3.5:4b', true);
  if (model.name !== 'ollama') throw Error('Full history requires a local model.');
  const finish = startLocalAnalysis();
  try {
    return await collect(src, options, model);
  } finally {
    finish();
  }
}

export type HistoryReport = Awaited<ReturnType<typeof analyzeHistory>>;
