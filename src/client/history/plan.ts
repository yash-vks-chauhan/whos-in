import { z } from 'zod';
import { checkDraft } from '../imports/index.js';
import { digest } from '../../history/windows.js';
import { activity, createPlan, id, label, participant, status } from '../../domain/plan.js';
import { references } from '../../domain/evidence.js';
import { selection } from '../../domain/proposals.js';
import { groupKey, stageHistory, requireApproval } from './input.js';

const row = z.string().regex(/^r[1-9]\d*$/);
const person = z.string().regex(/^u[1-9]\d*$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const reportSchema = z.object({
  version: z.literal(1),
  review: hash,
  platform: z.string(),
  selected: z.int().positive(),
  skipped: z.int().nonnegative(),
  activities: z.array(
    z.strictObject({
      id: row,
      confirmedSpeakers: z.int().nonnegative(),
      pendingGuests: z.int().nonnegative(),
      people: z.array(
        z.strictObject({
          speaker: person,
          status,
          pendingGuests: z.int().nonnegative().max(99),
          evidence: z.array(row).min(2),
        }),
      ),
    }),
  ),
  questions: z.array(
    z.strictObject({
      row,
      speaker: person,
      reason: z.string().regex(/^[a-z_]+$/),
    }),
  ),
  traces: z.array(z.string().regex(/^[a-f0-9]{32}$/)).min(1),
  fingerprint: hash,
  mode: z.literal('local'),
  progress: z.object({
    processed: z.int().positive(),
    selected: z.int().positive(),
  }),
});
export function verifyHistory(value: unknown, report: unknown, group: string) {
  const src = stageHistory(value, group);
  const { fingerprint, mode: _, progress, ...body } = reportSchema.parse(report);
  requireApproval(src, body.review);
  if (
    digest(body) !== fingerprint ||
    body.selected !== src.rows.length ||
    body.skipped !== src.skipped ||
    body.selected !== progress.selected ||
    progress.processed !== body.selected ||
    body.platform !== src.platform ||
    new Set(body.activities.map((a) => a.id)).size !== body.activities.length ||
    new Set(body.traces).size !== body.traces.length
  )
    throw Error('The run changed or is incomplete. Reanalyze the approved source.');
  const rows = new Map(src.rows.map((r) => [r.id, r]));
  const questions = new Set<string>();
  for (const q of body.questions) {
    const key = q.row + ':' + q.reason;
    if (rows.get(q.row)?.speaker !== q.speaker || questions.has(key))
      throw Error('Review question must reference its original speaker and message.');
    questions.add(key);
  }
  for (const a of body.activities) {
    if (
      !rows.has(a.id) ||
      new Set(a.people.map((p) => p.speaker)).size !== a.people.length ||
      a.confirmedSpeakers !== a.people.filter((p) => p.status === 'confirmed').length ||
      a.pendingGuests !== a.people.reduce((n, p) => n + p.pendingGuests, 0)
    )
      throw Error('Invalid invitation.');
    for (const p of a.people) {
      if (p.status !== 'confirmed' && p.pendingGuests) throw Error('Invalid guest attribution.');
      let last = src.positions.get(a.id)!;
      if (p.evidence[0] !== a.id) throw Error('Missing original invitation.');
      for (const ref of p.evidence.slice(1)) {
        const i = src.positions.get(ref);
        if (i === undefined || i <= last || rows.get(ref)?.speaker !== p.speaker)
          throw Error('Evidence must belong to this person, source and invitation.');
        last = i;
      }
    }
  }
  return { body, src, rows, fingerprint };
}

const planChoice = z.strictObject({
  group: groupKey,
  report: hash,
  title: label,
  zone: z.string().optional(),
  participants: z.record(person, participant.omit({ host: true })),
  activities: z.record(row, activity),
});
const unique = (ids: string[]) => new Set(ids).size === ids.length;

// A scaffold has no attendance, expenses, contact details or submitted votes.
// Only organizer-supplied titles and display names can be shared.
export function historyPlan(value: unknown, report: unknown, choice: unknown) {
  const c = planChoice.parse(choice);
  const { body, src, fingerprint } = verifyHistory(value, report, c.group);
  const speakers = new Set(src.rows.map((r) => r.speaker));
  if (
    fingerprint !== c.report ||
    !Object.keys(c.activities).length ||
    Object.keys(c.activities).some((k) => !body.activities.some((a) => a.id === k)) ||
    Object.keys(c.participants).some((k) => !speakers.has(k)) ||
    !unique(Object.values(c.activities).map((a) => a.id)) ||
    !unique(Object.values(c.participants).map((p) => p.id))
  )
    throw Error('Check the reviewed participants and activities.');
  return createPlan.parse({
    title: c.title,
    zone: c.zone,
    participants: Object.values(c.participants),
    activities: Object.values(c.activities),
  });
}

const decision = z.strictObject({
  group: groupKey,
  report: hash,
  planId: id,
  revision: z.int().positive(),
  invitation: row,
  speaker: person,
  last: row,
  after: status,
  activity: id,
  person: id,
  approve: z.literal(true),
});
const snapshot = z.object({
  id,
  revision: z.int().positive(),
  participants: z.record(id, z.object({ id })),
  activities: z.record(
    id,
    z.object({
      id,
      attendance: z.record(id, z.object({ status, disputed: status.optional() })),
    }),
  ),
});

// Forward one explicitly reviewed decision at a time so each proposal cites
// only its own evidence. The API still checks revision, ownership and approval.
// No code here can write the plan, allocate an expense or accept a proposal.
export function historyProposal(value: unknown, report: unknown, state: unknown, choice: unknown) {
  const c = decision.parse(choice);
  const { body, rows, src, fingerprint } = verifyHistory(value, report, c.group);
  const wrapper = z.object({ plan: z.unknown() }).safeParse(state);
  const plan = snapshot.parse(wrapper.success && wrapper.data.plan ? wrapper.data.plan : state);
  if (c.report !== fingerprint || c.planId !== plan.id || c.revision !== plan.revision)
    throw Error('Review this report against the current plan revision.');
  if (plan.activities[c.activity]?.id !== c.activity || plan.participants[c.person]?.id !== c.person)
    throw Error('Map the person and activity first.');
  const suggestion = body.activities
    .find((a) => a.id === c.invitation)
    ?.people.find((p) => p.speaker === c.speaker);
  if (
    !suggestion ||
    suggestion.evidence.at(-1) !== c.last ||
    suggestion.status !== c.after ||
    suggestion.pendingGuests
  )
    throw Error('Resolve questions, unverified guests and missing evidence before proposing.');
  const prior = plan.activities[c.activity]!.attendance[c.person];
  if (prior?.disputed || prior?.status === c.after)
    throw Error('Review existing attendance before proposing.');
  const originals = new Map(checkDraft(value).messages.map((m) => [m.id, m]));
  const selected = new Set(suggestion.evidence);
  // Include nested reply anchors with their own provenance. A missing or stale
  // parent cannot be represented as proof of an unambiguous decision.
  for (const ref of selected) {
    const parent = rows.get(ref)?.parent;
    if (parent === 'missing') throw Error('Review the missing parent.');
    if (parent) selected.add(parent);
    if (selected.size > 30) throw Error('Review a shorter evidence chain.');
  }
  // Earlier unresolved replies stop being relevant only after a reliable
  // thread boundary. Never drop a linked parent or an identity/order issue.
  let start = 0;
  const invitation = src.positions.get(c.invitation)!;
  for (let i = 1; i <= invitation; i++) {
    const gap = src.rows[i]!.gap;
    if (gap < 0) {
      start = 0;
      break;
    }
    if (gap > 180) start = i;
  }
  if (
    body.questions.some(
      (q) =>
        selected.has(q.row) ||
        (q.speaker === c.speaker &&
          (q.reason === 'identity' || q.reason === 'uncertain_order' || src.positions.get(q.row)! >= start)),
    )
  )
    throw Error('Resolve questions about this person or thread before proposing.');
  const batch = 'hist_' + src.review.slice(0, 24);
  const key = (r: string) => batch + '_' + r;
  const proof = references.parse(
    [...selected]
      .sort((a, b) => src.positions.get(a)! - src.positions.get(b)!)
      .map((r) => {
        const time = originals.get(r)!.at,
          parent = rows.get(r)!.parent;
        return {
          ref: key(r),
          app: src.platform,
          batch,
          ...(time ? { time } : {}),
          ...(parent ? { parent: key(parent) } : {}),
        };
      }),
  );
  const request = {
    ...selection.parse({
      revision: c.revision,
      select: [0],
      sources: [],
      reason: 'Organizer reviewed an imported attendance change',
      changes: [
        {
          kind: 'attendance',
          person: c.person,
          activity: c.activity,
          after: c.after,
        },
      ],
    }),
    proof,
  };
  return {
    planId: plan.id,
    operation: 'history_' + digest({ plan: plan.id, request }).slice(0, 32),
    request,
  };
}
