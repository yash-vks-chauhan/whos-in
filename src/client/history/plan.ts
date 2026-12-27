import { z } from 'zod';
import { checkDraft } from '../imports/index.js';
import { digest } from '../../history/windows.js';
import { activity, createPlan, id, label, participant, status } from '../../domain/plan.js';
import { references } from '../../domain/evidence.js';
import { selection } from '../../domain/proposals.js';
import { groupKey, HistoryError, quotedBy, stageHistory, requireApproval } from './input.js';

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
      activity: row.optional(),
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
  const unread = body.questions.filter((q) => q.reason === 'unread').length;
  if (
    digest(body) !== fingerprint ||
    body.selected !== src.rows.length ||
    body.skipped !== src.skipped ||
    body.selected !== progress.selected ||
    progress.processed + unread !== body.selected ||
    body.platform !== src.platform ||
    new Set(body.activities.map((a) => a.id)).size !== body.activities.length ||
    new Set(body.traces).size !== body.traces.length
  )
    throw new HistoryError('The run changed or is incomplete. Reanalyze the approved source.');
  const rows = new Map(src.rows.map((r) => [r.id, r]));
  const questions = new Set<string>();
  for (const q of body.questions) {
    const key = [q.row, q.reason, q.activity].join(':');
    if (
      rows.get(q.row)?.speaker !== q.speaker ||
      questions.has(key) ||
      (q.activity && !body.activities.some((a) => a.id === q.activity))
    )
      throw new HistoryError('Review question must reference its original speaker and message.');
    questions.add(key);
  }
  for (const a of body.activities) {
    if (
      !rows.has(a.id) ||
      new Set(a.people.map((p) => p.speaker)).size !== a.people.length ||
      a.confirmedSpeakers !== a.people.filter((p) => p.status === 'confirmed').length ||
      a.pendingGuests !== a.people.reduce((n, p) => n + p.pendingGuests, 0)
    )
      throw new HistoryError('Invalid invitation.');
    for (const p of a.people) {
      if (p.status !== 'confirmed' && p.pendingGuests) throw new HistoryError('Invalid guest attribution.');
      let last = src.positions.get(a.id)!;
      if (p.evidence[0] !== a.id) throw new HistoryError('Missing original invitation.');
      for (const ref of p.evidence.slice(1)) {
        const i = src.positions.get(ref);
        if (i === undefined || i <= last || rows.get(ref)?.speaker !== p.speaker)
          throw new HistoryError('Evidence must belong to this person, source and invitation.');
        last = i;
      }
    }
  }
  return { body, src, rows, fingerprint };
}

// Messages whose questions the organizer has settled by reading them.
const reviewed = z.array(row).optional();
const planChoice = z.strictObject({
  group: groupKey,
  report: hash,
  reviewed,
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
    throw new HistoryError('Check the reviewed participants and activities.');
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
  reviewed,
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
    throw new HistoryError('Review this report against the current plan revision.');
  if (plan.activities[c.activity]?.id !== c.activity || plan.participants[c.person]?.id !== c.person)
    throw new HistoryError('Map the person and activity first.');
  const suggestion = body.activities
    .find((a) => a.id === c.invitation)
    ?.people.find((p) => p.speaker === c.speaker);
  if (
    !suggestion ||
    suggestion.evidence.at(-1) !== c.last ||
    suggestion.status !== c.after ||
    suggestion.pendingGuests
  )
    throw new HistoryError('Resolve questions, unverified guests and missing evidence before proposing.');
  const prior = plan.activities[c.activity]!.attendance[c.person];
  if (prior?.disputed || prior?.status === c.after)
    throw new HistoryError('Review existing attendance before proposing.');
  const originals = new Map(checkDraft(value).messages.map((m) => [m.id, m]));
  const selected = new Set(suggestion.evidence);
  // Include nested reply anchors with their own provenance. A missing or stale
  // parent cannot be represented as proof of an unambiguous decision.
  for (const ref of selected) {
    const parent = rows.get(ref)?.parent;
    if (parent === 'missing') throw new HistoryError('Review the missing parent.');
    if (parent) selected.add(parent);
    if (selected.size > 30) throw new HistoryError('Review a shorter evidence chain.');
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
  // An unread message can hold an answer, or the invitation that a short reply
  // belongs to. It matters to its own thread and to the same conversation.
  const together = (a: number, b: number) => {
    const gaps = src.rows.slice(Math.min(a, b) + 1, Math.max(a, b) + 1).map((r) => r.gap);
    return gaps.every((gap) => gap <= 180) || gaps.some((gap) => gap < 0);
  };
  const near = (id: string) =>
    quotedBy(src, id).some((ref) => selected.has(ref)) ||
    suggestion.evidence.some((ref) => together(src.positions.get(ref)!, src.positions.get(id)!));
  // "[name] can't make it" in the three days after an answer can be about that person.
  const soonAfter = (id: string) => {
    const [from, to] = [src.positions.get(c.last)!, src.positions.get(id)!];
    const minutes = src.rows.slice(from + 1, to + 1).reduce((sum, r) => sum + Math.max(0, r.gap), 0);
    return to > from && minutes <= 3 * 24 * 60;
  };
  // Reading a message settles what it says, not who sent it or when.
  const fixed = (reason: string) => reason === 'identity' || reason === 'uncertain_order';
  const open = body.questions.filter(
    (q) =>
      (fixed(q.reason) || !c.reviewed?.includes(q.row)) &&
      // Only a yes or a maybe depends on whether the event still happens.
      (q.reason === 'about_somebody_else'
        ? c.after !== 'cancelled' && soonAfter(q.row)
        : q.activity
        ? q.activity === c.invitation && c.after !== 'cancelled'
        : selected.has(q.row) ||
          (q.speaker === c.speaker && (fixed(q.reason) || src.positions.get(q.row)! >= start)) ||
          (q.reason === 'unread' && near(q.row))),
  );
  const list = (questions: typeof open) => [...new Set(questions.map((q) => q.row))].join(', ');
  const doubts = open.filter((q) => fixed(q.reason));
  if (doubts.length)
    throw new HistoryError(
      'Resolve questions about the sender or the order of ' +
        list(doubts) +
        ' in the draft before proposing.',
    );
  const unread = open.filter((q) => q.reason === 'unread');
  const off = open.filter((q) => q.activity);
  const other = open.filter((q) => q.reason === 'about_somebody_else');
  if (open.length)
    throw new HistoryError(
      (unread.length ? 'The local model could not read ' + list(unread) + '. ' : '') +
        (off.length ? 'The host may have called this event off in ' + list(off) + '. ' : '') +
        (other.length ? 'Somebody may say that this person cannot come in ' + list(other) + '. ' : '') +
        'Resolve questions about ' +
        list(open) +
        ' before proposing. If you have read these messages and they do not change this decision, ' +
        'list them under reviewed in the choice file.',
    );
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
