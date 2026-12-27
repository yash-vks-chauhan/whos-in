import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  plansFor,
  digest,
  makeChat,
  breaksFor,
  validReceipt,
  retryWindow,
  type Receipt,
  type Window,
  type Row,
} from './full.js';
import { resolveIdentity } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';
import { observe } from './cases.js';
import { isExportedPoll } from '../src/whatsapp.js';
import { isDeepStrictEqual } from 'node:util';

export const keyFor = (id: string, w: Window) => [id, w.start, w.end, w.left, w.right].join('-');

export function inventory(dir: string) {
  const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const plans = plansFor(read('work.json'), read('inventory.json'));
  const groups = new Map(plans.map((p) => [p.id, p.rows]));
  const claims = new Map<string, Set<number>>(plans.map((p) => [p.id, new Set<number>()]));
  const failures = new Map<string, number>();
  const successes: (Receipt & { ok: true })[] = [];
  const missing = new Map<string, Set<number>>(plans.map((p) => [p.id, new Set<number>()]));
  const traces = new Set<string>();
  let spans = 0;
  for (const file of readdirSync(join(dir, 'attempts')).sort()) {
    if (!file.endsWith('.json')) continue;
    const r: Receipt = read('attempts/' + file);
    const rows = groups.get(r.id);
    if (
      !rows ||
      r.left < 0 ||
      r.left > r.start ||
      r.start >= r.end ||
      r.end > r.right ||
      r.right > rows.length ||
      ![r.left, r.right, r.start, r.end].every(Number.isInteger)
    )
      throw Error('Invalid range.');
    const sha = digest(makeChat(rows, r));
    const key = file.replace(/(?:-try\d+)?\.json$/, '');
    if ('repair' in r && r.repair === true) {
      if (
        !/^repair-[0-9a-f-]{36}\.json$/.test(file) ||
        r.end !== r.start + 1 ||
        ![5, 10, 2].some((n) => keyFor(r.id, retryWindow(rows, r.start, r.end, n)) === keyFor(r.id, r))
      )
        throw Error('Invalid repair.');
    } else if (key !== keyFor(r.id, r)) throw Error('Invalid checkpoint key.');
    if (!validReceipt(r, 'qwen3.5:4b', r.id, r, sha) || !r.trace.traceId || traces.has(r.trace.traceId))
      throw Error('Invalid checkpoint.');
    traces.add(r.trace.traceId);
    spans += r.trace.spans.length;
    const set = claims.get(r.id)!;
    if (!r.ok) {
      failures.set(r.issue, (failures.get(r.issue) ?? 0) + 1);
      if (r.end - r.start === 1) missing.get(r.id)!.add(r.start);
      continue;
    }
    for (let i = r.start; i < r.end; i++) {
      if (set.has(i)) throw Error('Duplicate target.');
      set.add(i);
    }
    successes.push(r);
  }
  const totals = plans.map((p) => ({ id: p.id, covered: claims.get(p.id)!.size, total: p.rows.length }));
  const singles = plans.flatMap(({ id, rows }) =>
    [...missing.get(id)!].filter((i) => !claims.get(id)!.has(i)).map((index) => ({ id, rows, index })),
  );
  return {
    groups,
    successes,
    singles,
    summary: {
      totals,
      total: totals.reduce((a, g) => a + g.total, 0),
      covered: totals.reduce((a, g) => a + g.covered, 0),
      failures: Object.fromEntries(failures),
      traces: traces.size,
      spans,
    },
  };
}

export function replay(rows: Row[], r: Receipt & { ok: true }) {
  const chat = makeChat(rows, r);
  // Labels do not participate in the decision logic and are never persisted.
  const proposal = {
    activities: r.proposal.activities.map((id) => ({ id, label: id })),
    updates: r.proposal.updates,
  };
  const roster = detectConflicts(chat, resolveIdentity(chat), proposal, breaksFor(rows, r));
  return observe(chat, roster);
}

type Observation = ReturnType<typeof observe>;
type Accepted = Receipt & { ok: true };
type Totals = {
  activities: number;
  confirmed: number;
  guests: number;
  cancelled: number;
  tentative: number;
  review: Record<string, number>;
};
const empty = (): Totals => ({
  activities: 0,
  confirmed: 0,
  guests: 0,
  cancelled: 0,
  tentative: 0,
  review: {},
});
function pos(id: string, r: Accepted) {
  if (!/^m\d{3}$/.test(id)) throw Error('Invalid source.');
  const i = r.left + Number(id.slice(1)) - 1;
  if (i < r.left || i >= r.right) throw Error('Out of range.');
  return i;
}
function target(r: Accepted, index: number) {
  return index >= r.start && index < r.end;
}

function tally(totals: Totals, rows: Row[], r: Accepted, answer: Observation) {
  const speakers = new Set<string>();
  const seats: Record<string, number> = {};
  for (const activity of Object.keys(answer.counts)) {
    seats[activity] = 0;
    if (target(r, pos(activity, r))) totals.activities++;
  }
  for (const line of answer.people) {
    const [a, id, status, extra] = line.split(' ');
    const index = pos(id!, r);
    const key = a + '-' + rows[index]!.speaker;
    // A host can answer in the invitation itself: "I am going, who else?"
    if (!(a! in seats) || index < pos(a!, r) || speakers.has(key) || isExportedPoll(rows[index]!.text))
      throw Error('Unsafe source.');
    speakers.add(key);
    if (status !== 'confirmed' && status !== 'tentative' && status !== 'cancelled')
      throw Error('Unknown outcome.');
    const guests = Number(extra ?? 0);
    if (status === 'confirmed') seats[a!] = seats[a!]! + guests + 1;
    if (target(r, index)) {
      totals[status]++;
      totals.guests += guests;
    }
  }
  for (const [a, count] of Object.entries(answer.counts))
    if (count !== seats[a]) throw Error('Seat total mismatch.');
  for (const review of answer.review) {
    const [id, reason] = review.split(' ');
    if (target(r, pos(id!, r))) totals.review[reason!] = (totals.review[reason!] ?? 0) + 1;
  }
}

export function audit(run: ReturnType<typeof inventory>) {
  const before = empty(),
    after = empty();
  let changes = 0,
    calls = 0,
    input = 0,
    output = 0,
    context = 0;
  for (const r of run.successes) {
    const rows = run.groups.get(r.id)!;
    const revised = replay(rows, r);
    tally(before, rows, r, r.observed);
    tally(after, rows, r, revised);
    if (!isDeepStrictEqual(revised, r.observed)) changes++;
    input += r.usage.input;
    output += r.usage.output;
    calls += r.trace.spans.filter((s) => s.op === 'gen_ai.chat').length;
    context += r.right - r.left - (r.end - r.start);
  }
  return {
    ...run.summary,
    accepted: run.successes.length,
    context,
    calls,
    input,
    output,
    changes,
    before,
    after,
  };
}
