import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { assess, observe, stressSuite, suite } from '../bench/cases.js';
import { resolveIdentity } from '../src/chat.js';
import { prepare } from '../src/client/imports/index.js';
import { segment, stageHistory } from '../src/client/history/input.js';
import { reconcile } from '../src/client/history/reconcile.js';
import { proposalSchema } from '../src/interpret.js';
import { detectConflicts } from '../src/roster.js';

const read = (file: string) => readFileSync(new URL('../docs/evidence/' + file, import.meta.url), 'utf8');
const report = z.strictObject({
  name: z.string(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  trace: z.string().regex(/^[a-f0-9]{32}$/),
  observed: z.strictObject({
    counts: z.record(z.string(), z.int().nonnegative()),
    people: z.array(z.string()),
    review: z.array(z.string()),
  }),
  proposal: proposalSchema,
});
const recorded = report
  .array()
  .length(4)
  .parse(JSON.parse(read('regressions.json')));
const scenarios = [...stressSuite(), ...suite(false, true)];
const [columns, ...ledger] = read('resilience.csv')
  .trim()
  .split('\n')
  .map((row) => row.split(','));
const index = (name: string) => columns!.indexOf(name);

test.each([
  ['stress-copy-list', 'ask who confirmed the names on a shared list'],
  ['stress-two-days-long', 'move one reservation across a long interruption'],
  ['parents', 'cite the withdrawal and keep the explanation out of the roster'],
  ['outing', 'do not offer two dinners for one signup'],
])('replay %s and %s', (name) => {
  const item = recorded.find((entry) => entry.name === name)!;
  const scenario = scenarios.find((entry) => entry.name === name)!;
  expect(createHash('sha256').update(JSON.stringify(scenario)).digest('hex')).toBe(item.fingerprint);
  const matching = ledger.filter((row) => row[index('trace_id')] === item.trace);
  expect(matching).toHaveLength(1);
  const row = matching[0]!;
  expect(row[index('case')]).toBe(name);
  expect(row[index('messages')]).toBe(String(scenario.messages.length));
  const old = assess(scenario, item.observed);
  expect(old.exact).toBe(false);
  expect(row[index('exact')]).toBe('0');
  expect(row[index('extra_seats')]).toBe(String(old.extraSeats));
  expect(row[index('lost_seats')]).toBe(String(old.lostSeats));
  expect(row[index('extra_questions')]).toBe(String(old.extraReview.length));
  expect(row[index('missed_questions')]).toBe(String(old.missedReview.length));

  // Hold the exact structured model output fixed. Only rerun the local rules.
  const now = detectConflicts(scenario, resolveIdentity(scenario), item.proposal);
  expect(assess(scenario, observe(scenario, now)).exact).toBe(true);
});

test.each(recorded)('reconcile the same $name proposal across private history windows', (item) => {
  const scenario = scenarios.find((entry) => entry.name === item.name)!;
  const records = scenario.messages.map((m) => ({
    nativeId: m.id,
    speakerId: m.participantId,
    author: m.author,
    text: m.text,
    parent: m.replyTo,
  }));
  const source = stageHistory(prepare([{ platform: 'whatsapp', records, warnings: [] }]), 'fixture');
  expect(source.blocked).toEqual([]);
  expect(source.rows).toHaveLength(records.length);
  const keys = new Map(records.map((r, i) => [r.nativeId, source.rows[i]!.id]));
  const row = (id: string) => {
    const result = keys.get(id);
    if (!result) throw Error('Unmapped fixture source');
    return result;
  };
  const original = (id: string, speaker?: string) => {
    const i = source.positions.get(id)!;
    if (speaker) expect(source.rows[i]!.speaker).toEqual(speaker);
    return records[i]!.nativeId;
  };
  // These are partitions of one stored proposal, not new model extractions.
  const parts = source.ranges.map((range, i) => {
    const { target, uncertain } = segment(source, range);
    return {
      trace: 'partition-' + i,
      targets: [...target],
      uncertain: [...uncertain],
      activities: item.proposal.activities.map((a) => row(a.id)).filter((id) => target.has(id)),
      updates: item.proposal.updates
        .map((u) => ({ ...u, id: row(u.id), activityId: u.activityId ? row(u.activityId) : null }))
        .filter((u) => target.has(u.id)),
    };
  });
  const { activities, questions } = reconcile(source, parts, []);
  const score = assess(scenario, {
    counts: Object.fromEntries(
      activities.map((a) => [original(a.id), a.confirmedSpeakers + a.pendingGuests]),
    ),
    people: activities.flatMap((a) =>
      a.people.map((p) => {
        const last = original(p.evidence.at(-1)!, p.speaker);
        return [original(a.id), last, p.status].join(' ') + (p.pendingGuests ? ' +' + p.pendingGuests : '');
      }),
    ),
    review: questions.map((q) => original(q.row, q.speaker) + ' ' + q.reason),
  });
  expect(score.exact).toBe(true);
});
