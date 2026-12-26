import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { digest } from '../src/history/windows.js';
import { groupKey, requireApproval, stageHistory, type HistorySource } from '../src/client/history/input.js';
import { verifyHistory } from '../src/client/history/plan.js';

const id = z.string().regex(/^r[1-9]\d*$/);
const decision = z
  .strictObject({
    invitation: id,
    status: z.enum(['confirmed', 'cancelled', 'tentative']),
    extraGuests: z.int().min(0).max(99),
  })
  .refine((d) => d.extraGuests === 0 || d.status === 'confirmed');
const observation = z.strictObject({
  invitation: z.boolean(),
  review: z.boolean(),
  decisions: z.array(decision).max(100),
});
type Answer = z.infer<typeof observation>;
const sample = z.strictObject({
  version: z.literal(1),
  group: groupKey,
  review: z.string().regex(/^[0-9a-f]{64}$/),
  targets: z
    .array(
      z.strictObject({
        row: id,
        sample: z.enum(['uniform', 'cue']),
        answer: observation.or(z.literal('insufficient_context')).nullable(),
      }),
    )
    .min(1)
    .max(18),
});
export type ReviewSheet = z.infer<typeof sample>;

// No prediction or run ID enters the sampling function. Keep a small uniform
// check separate from deliberately oversampled conversational cues.
function targets(source: HistorySource): ReviewSheet['targets'] {
  const rank = (key: string) => digest(['history-v1', source.review, key]);
  const indices = source.rows
    .map((r, i) => ({ i, key: rank(r.id) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const uniform = indices.slice(0, 10);
  const cues = indices
    .slice(10)
    .filter(({ i }) => {
      const r = source.rows[i]!;
      return (
        r.parent ||
        /\?|[👍✅✋]|(?:^|\s)\+\d|\b(?:in|yes|no|maybe|cancel|joining|coming|count|book|kaun|haan|nahi|chalna|paar|mine)\b/iu.test(
          r.text,
        )
      );
    })
    .slice(0, 8);
  return [...uniform, ...cues].map(({ i }, j) => ({
    row: source.rows[i]!.id,
    sample: j < uniform.length ? 'uniform' : 'cue',
    answer: null,
  }));
}
export function historySample(draft: unknown, group: string, approval: string): ReviewSheet {
  const src = stageHistory(draft, group);
  requireApproval(src, approval);
  return sample.parse({ version: 1, group, review: src.review, targets: targets(src) });
}

function checkedSample(draft: unknown, labels: unknown) {
  const sheet = sample.parse(labels);
  const src = stageHistory(draft, sheet.group);
  requireApproval(src, sheet.review);
  const blank = sheet.targets.map((t) => ({ ...t, answer: null }));
  if (!isDeepStrictEqual(blank, targets(src))) throw Error('The sample or its order changed.');
  return { sheet, src };
}

// For an explicit local inspection only. JSON encoding keeps control characters
// escaped on the terminal. Names and links can still be present in message text.
export function historyContext(draft: unknown, labels: unknown, row: string) {
  const { sheet, src } = checkedSample(draft, labels);
  if (!sheet.targets.some((t) => t.row === row)) throw Error('Not a sampled row.');
  const i = src.positions.get(row)!;
  const around = new Set(src.rows.slice(Math.max(i - 6, 0), i + 7).map((r) => r.id));
  for (const key of around) {
    const parent = src.rows[src.positions.get(key)!]?.parent;
    if (parent && src.positions.has(parent)) around.add(parent);
    if (around.size >= 40) break;
  }
  const speaker = src.rows[i]!.speaker;
  const later = src.rows.slice(i + 1).filter((r) => r.speaker === speaker || r.parent === row);
  return {
    target: row,
    context: src.rows.filter((r) => around.has(r.id)),
    later: later.slice(0, 14),
    moreLater: later.length > 14,
  };
}
const sorted = (v: Answer) => ({
  ...v,
  decisions: v.decisions.slice().sort((a, b) => a.invitation.localeCompare(b.invitation)),
});

export function historyGrade(draft: unknown, labels: unknown, report: unknown) {
  const { sheet, src } = checkedSample(draft, labels);
  const { body } = verifyHistory(draft, report, sheet.group);
  const invitations = new Set(body.activities.map((a) => a.id));
  const reviews = new Set(body.questions.map((q) => q.row));
  const decisions = new Map<string, Answer['decisions']>();
  for (const a of body.activities)
    for (const p of a.people) {
      const key = p.evidence.at(-1)!;
      const bucket = decisions.get(key) ?? [];
      bucket.push({ invitation: a.id, status: p.status, extraGuests: p.pendingGuests });
      decisions.set(key, bucket);
    }
  return (['uniform', 'cue'] as const).map((cohort) => {
    const subset = sheet.targets.filter((t) => t.sample === cohort);
    let abstained = 0,
      exact = 0,
      decisionsCorrect = 0,
      expectedDecisions = 0,
      actualDecisions = 0,
      missedReview = 0,
      extraReview = 0,
      missedInvitations = 0,
      extraInvitations = 0;
    const mismatch: string[] = [];
    for (const { row, answer } of subset) {
      if (!answer) throw Error('Complete the blind review first.');
      if (answer === 'insufficient_context') {
        abstained++;
        continue;
      }
      const position = src.positions.get(row)!;
      const wanted = answer.decisions.map((d) => d.invitation);
      if (
        wanted.some((k) => (src.positions.get(k) ?? Infinity) >= position) ||
        new Set(wanted).size !== wanted.length
      )
        throw Error('A decision needs a distinct earlier invitation in the same source.');
      const observed = {
        invitation: invitations.has(row),
        review: reviews.has(row),
        decisions: decisions.get(row) ?? [],
      };
      if (isDeepStrictEqual(sorted(answer), sorted(observed))) exact++;
      else mismatch.push(row);
      if (answer.review && !observed.review) missedReview++;
      if (!answer.review && observed.review) extraReview++;
      if (answer.invitation && !observed.invitation) missedInvitations++;
      if (!answer.invitation && observed.invitation) extraInvitations++;
      expectedDecisions += answer.decisions.length;
      actualDecisions += observed.decisions.length;
      decisionsCorrect += answer.decisions.filter((d) =>
        observed.decisions.some((q) => isDeepStrictEqual(q, d)),
      ).length;
    }
    const scored = subset.length - abstained;
    return {
      cohort,
      sampled: subset.length,
      abstained,
      scored,
      exact,
      rate: scored ? exact / scored : null,
      missedInvitations,
      extraInvitations,
      expectedDecisions,
      actualDecisions,
      decisionsCorrect,
      missedReview,
      extraReview,
      mismatch,
    };
  });
}
