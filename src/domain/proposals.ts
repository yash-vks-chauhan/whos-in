import { z } from 'zod';
import {
  holdsPlace,
  id,
  label,
  requireThat,
  saveReply,
  sources,
  status,
  type Item,
  type Plan,
  type Proposal,
} from './plan.js';
import { activityLabel, name, names, said } from './attention.js';
import { expenseSchema, split, increases, validateShares } from './money.js';
import type { Telemetry } from '../telemetry.js';
import { sameSubject } from './subject.js';

const changes = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('attendance'), activity: id, person: id, after: status }),
  z.strictObject({ kind: z.literal('task'), task: id, after: id }),
  z
    .strictObject({
      kind: z.literal('split'),
      expense: id,
      newTotal: expenseSchema.shape.total.optional(),
      shares: expenseSchema.shape.shares
        .refine((shares) => {
          const keys = Object.keys(shares);
          return keys.length > 0 && keys.every((key) => id.safeParse(key).success);
        })
        .optional(),
      create: z
        .strictObject({
          activity: id,
          payer: id,
          currency: z.string().regex(/^[A-Z]{3}$/),
          title: label,
          total: z.int().positive(),
        })
        .optional(),
    })
    .refine((c) => !c.create || c.newTotal === undefined, 'Set the initial price in create.total only'),
]);
export const simulation = z.strictObject({
  revision: z.int().positive(),
  changes: z.array(changes).min(1).max(100),
});
export const selection = simulation.extend({
  select: z.array(z.int().nonnegative()).min(1).max(100),
  reason: label,
  sources,
});
export type Preview = z.infer<typeof simulation>;

function active(plan: Plan, activity: string) {
  const a = plan.activities[activity];
  requireThat(a, 'unknown_activity');
  requireThat(!Object.values(a.attendance).some((v) => v.disputed), 'resolve_attendance_first', 409);
  return new Set(Object.keys(a.attendance).filter((key) => holdsPlace(a.attendance[key])));
}
function once(seen: Set<string>, key: string) {
  requireThat(!seen.has(key), 'duplicate_change');
  seen.add(key);
}
function tool<T>(trace: Telemetry | undefined, name: string, run: () => T) {
  return trace ? trace.tool(name, run) : run();
}
export function simulate(plan: Plan, input: Preview, trace?: Telemetry) {
  requireThat(plan.revision === input.revision, 'refresh_preview', 409);
  const rows: Item[] = [];
  const seen = new Set<string>();
  const impact = new Map<string, Set<string>>();
  const warnings: string[] = [];
  const costs = input.changes.filter((c) => c.kind === 'split');
  // People who share a bill that is split again only because the roster changed.
  const sharing = new Map<string, string[]>();
  tool(trace, 'simulate_change', () => {
    for (const c of input.changes) {
      if (c.kind === 'attendance') {
        const a = plan.activities[c.activity];
        requireThat(a && plan.participants[c.person], 'unknown_attendance');
        once(seen, 'seat:' + a.id + ':' + c.person);
        const after = impact.get(a.id) ?? active(plan, a.id);
        if (c.after === 'confirmed') after.add(c.person);
        else after.delete(c.person);
        const last = a.attendance[c.person],
          before = last?.status;
        requireThat(before !== c.after || last?.reconfirm, 'unchanged_attendance');
        const who = name(plan, c.person);
        if (last?.reconfirm && c.after === 'confirmed')
          warnings.push(
            activityLabel(plan, a.id) +
              ` changed after ${who} said yes. Make sure this answer is about the new details.`,
          );
        else if (last?.actor === c.person && before !== c.after)
          warnings.push(
            (last.reconfirm
              ? `${who} said yes before ${activityLabel(plan, a.id)} changed.`
              : `${who} answered “${said[last.status]}” for ${activityLabel(plan, a.id)}.`) +
              ` Check with ${who} before you change that.`,
          );
        impact.set(a.id, after);
        rows.push({ ...c, before, version: a.version, rosterVersion: a.rosterVersion, required: [c.person] });
      } else if (c.kind === 'task') {
        const task = plan.tasks[c.task];
        requireThat(task && plan.participants[c.after] && task.owner !== c.after, 'invalid_task');
        once(seen, 'task:' + task.id);
        rows.push({
          ...c,
          activity: task.activity,
          before: task.owner,
          version: plan.activities[task.activity]!.version,
          taskVersion: task.version,
          required: [c.after],
        });
      }
    }
    for (const e of Object.values(plan.expenses)) {
      const going = impact.get(e.activity);
      if (!going || costs.some((c) => c.expense === e.id)) continue;
      const replies = Object.fromEntries(
        Object.entries(plan.activities[e.activity]!.attendance).map(([key, row]) => [key, row.status]),
      );
      for (const r of rows)
        if (r.kind === 'attendance' && r.activity === e.activity) replies[r.person] = r.after;
      const changed = (key: string) =>
        rows.some((r) => r.kind === 'attendance' && r.activity === e.activity && r.person === key);
      // People leave a bill when they say no, not because someone else answered
      // first. Whoever has not replied yet keeps the share they agreed to.
      const paying = Object.keys(e.shares).filter((key) => e.shares[key]);
      const next = [
        ...paying.filter((key) => going.has(key) || (!changed(key) && replies[key] !== 'cancelled')),
        ...[...going].filter((key) => changed(key) && !paying.includes(key)),
      ];
      if (!next.length) {
        warnings.push(`Nobody is left to share ${e.title}. The agreed shares stay until you change them.`);
        continue;
      }
      // Someone chose these amounts. An equal split would silently undo that.
      const amounts = paying.map((key) => e.shares[key]!);
      if (Math.max(...amounts) - Math.min(...amounts) > 1) {
        warnings.push(`${e.title} has custom shares. Choose the new shares yourself.`);
        continue;
      }
      const outside = [...going].filter((key) => !next.includes(key));
      if (outside.length && ![...going].some((key) => plan.participants[key]?.host))
        warnings.push(
          `${names(plan, outside)} ${outside.length > 1 ? 'are' : 'is'} going but ${outside.length > 1 ? 'have' : 'has'} no share of ${e.title}. Split it equally to include everyone.`,
        );
      sharing.set(e.id, next);
      costs.push({ kind: 'split', expense: e.id });
    }
    for (const t of Object.values(plan.tasks))
      if (
        t.owner &&
        impact.has(t.activity) &&
        !impact.get(t.activity)!.has(t.owner) &&
        !seen.has('task:' + t.id)
      )
        warnings.push(`${name(plan, t.owner)} is responsible for ${t.title}. Choose a new owner if needed.`);
  });
  tool(trace, 'calculate_expenses', () => {
    for (const c of costs) {
      once(seen, 'split:' + c.expense);
      const old = plan.expenses[c.expense];
      requireThat(Boolean(old) !== Boolean(c.create), 'unknown_or_existing_expense');
      requireThat(old || c.newTotal === undefined, 'reprice_existing_expense_only');
      const e = old ?? c.create!;
      const total = c.newTotal === undefined ? e.total : expenseSchema.shape.total.parse(c.newTotal);
      const a = plan.activities[e.activity];
      const going = impact.get(e.activity) ?? active(plan, e.activity);
      const people = sharing.get(c.expense) ?? [...going];
      requireThat(plan.participants[e.payer] && a, 'unknown_payer');
      if (!c.shares && [...going].some((key) => plan.participants[key]?.host)) {
        if (input.changes.includes(c)) requireThat(false, 'guest_shares_require_review');
        warnings.push(`A guest is going. Choose the shares for ${e.title} yourself.`);
        continue;
      }
      requireThat(c.shares ? Object.keys(c.shares).length : people.length, 'empty_contributors');
      const after = c.shares ?? split(total, people);
      // An equal split on request counts everybody who is going. Say whom it changes.
      if (old && !c.shares && !sharing.has(c.expense)) {
        const paying = Object.keys(old.shares).filter((key) => old.shares[key]);
        const amounts = paying.map((key) => old.shares[key]!);
        const leaves = (key: string) =>
          input.changes.some(
            (x) => x.kind === 'attendance' && x.activity === e.activity && x.person === key && x.after === 'cancelled',
          );
        const out = paying.filter(
          (key) => !going.has(key) && a!.attendance[key]?.status !== 'cancelled' && !leaves(key),
        );
        if (Math.max(...amounts) - Math.min(...amounts) > 1)
          warnings.push(`${e.title} had custom shares. This split makes them equal.`);
        if (out.length)
          warnings.push(
            `${names(plan, out)} ${out.length > 1 ? 'have' : 'has'} not said yes to ${activityLabel(plan, e.activity)}, so this split leaves ${out.length > 1 ? 'them' : names(plan, out)} out.`,
          );
      }
      requireThat(
        Object.keys(after).every((key) => Object.hasOwn(plan.participants, key)),
        'unknown_contributor',
      );
      validateShares(total, after);
      const before = { ...old?.shares };
      const required = increases(before, after);
      if (!required.length) {
        if (!old || total === old.total) continue;
        // A lower bill can still increase someone's share. Only a pure reduction reaches here.
        requireThat(total < old.total, 'invalid_reduction');
        required.push('organizer');
        // The payer decides nothing here, but is owed less than before.
        if (total - (after[e.payer] ?? 0) < old.total - (before[e.payer] ?? 0))
          warnings.push(
            `${name(plan, e.payer)} paid for ${e.title} and will get less back. Tell ${name(plan, e.payer)}.`,
          );
      }
      rows.push({
        kind: 'split',
        activity: e.activity,
        expense: c.expense,
        before,
        after: { ...after },
        required,
        expenseVersion: old?.version ?? 0,
        rosterVersion: a.rosterVersion,
        version: a.version,
        title: e.title,
        payer: e.payer,
        currency: e.currency,
        total,
        ...(old && old.total !== total ? { previousTotal: old.total } : {}),
      });
    }
  });
  // One of the people without a clear yes may still answer no. Say so.
  for (const item of rows) {
    if (item.kind !== 'split') continue;
    const roster = plan.activities[item.activity]!.attendance;
    const open = Object.keys(item.after).filter(
      (key) =>
        item.after[key] &&
        !(roster[key]?.status === 'confirmed' || roster[key]?.status === 'cancelled') &&
        !rows.some((r) => r.kind === 'attendance' && r.activity === item.activity && r.person === key),
    );
    if (open.length)
      warnings.push(
        `${names(plan, open)} ${open.length > 1 ? 'have' : 'has'} not confirmed ${activityLabel(plan, item.activity)} yet. The new split of ${item.title} still counts them.`,
      );
  }
  return tool(trace, 'request_approval', () => ({
    revision: plan.revision,
    warnings,
    items: rows.map((item, index) => ({
      index,
      item,
      dependsOn:
        item.kind === 'split'
          ? rows.flatMap((r, i) => (r.kind === 'attendance' && r.activity === item.activity ? [i] : []))
          : [],
    })),
  }));
}

export function prepare(plan: Plan, input: z.infer<typeof selection>, key: () => string) {
  const { items } = simulate(plan, input);
  const chosen = new Set(input.select);
  requireThat(
    chosen.size === input.select.length && input.select.every((i) => items[i]),
    'invalid_selection',
  );
  for (const i of chosen)
    requireThat(
      items[i]!.dependsOn.every((dep) => chosen.has(dep)),
      'include_attendance_changes',
      409,
    );
  const keys = items.map(() => key());
  const created: Proposal[] = [];
  for (const { item, index, dependsOn } of items) {
    if (!chosen.has(index)) continue;
    const matches = plan.proposals.filter(({item:x})=>sameSubject(x,item));
    for (const p of matches) if (p.state === 'pending') p.state = 'stale';
    const entry: Proposal = {
      id: keys[index]!,
      version: matches.length + 1,
      state: 'pending',
      sources: [...input.sources],
      item,
      reason: input.reason,
      dependencies: dependsOn.map((i) => keys[i]!),
      votes: [],
    };
    created.push(entry);
  }
  plan.proposals.push(...created);
  invalidate(plan);
  return structuredClone(created);
}
function appliedDependencies(plan: Plan, p: Proposal) {
  return p.dependencies.filter((dep) => plan.proposals.some((x) => x.id === dep && x.state === 'applied'))
    .length;
}
export function invalidate(plan: Plan) {
  for (const p of plan.proposals) {
    if (p.state !== 'pending') continue;
    const i = p.item,
      a = plan.activities[i.activity]!;
    let stale = a.version !== i.version;
    if (i.kind === 'task') stale ||= plan.tasks[i.task]?.version !== i.taskVersion;
    if (i.kind === 'attendance')
      stale ||= a.attendance[i.person]?.status !== i.before || !!a.attendance[i.person]?.disputed;
    if (i.kind === 'split')
      stale ||=
        (plan.expenses[i.expense]?.version ?? 0) !== i.expenseVersion ||
        (i.previousTotal !== undefined && plan.expenses[i.expense]?.total !== i.previousTotal) ||
        a.rosterVersion !== i.rosterVersion + appliedDependencies(plan, p) ||
        p.dependencies.some(
          (id) =>
            !plan.proposals.some((x) => x.id === id && (x.state === 'pending' || x.state === 'applied')),
        );
    if (stale) p.state = 'stale';
  }
}
export function requiresVerification(item: Item): boolean {
  return (
    item.kind === 'split' &&
    !(
      item.previousTotal !== undefined &&
      item.total < item.previousTotal &&
      item.required.length === 1 &&
      item.required[0] === 'organizer'
    )
  );
}
/** The person's own reply that an organizer would replace by accepting this proposal. */
export function overruled(plan: Plan, item: Item) {
  if (item.kind !== 'attendance') return;
  const row = plan.activities[item.activity]?.attendance[item.person];
  return row?.actor === item.person && !row.reconfirm && row.status !== item.after ? row.status : undefined;
}
export function openProposal(plan: Plan, key: string, version: number, actor: string, amount?: number) {
  invalidate(plan);
  const p = plan.proposals.find((p) => p.id === key);
  requireThat(p?.state === 'pending' && p.version === version, 'proposal_closed', 409);
  const i = p.item;
  requireThat(
    i.required.includes(actor) || (actor === 'organizer' && i.kind === 'attendance'),
    'wrong_person',
    403,
  );
  requireThat(appliedDependencies(plan, p) === p.dependencies.length, 'waiting_for_attendance', 409);
  requireThat(!p.votes.some((v) => v.person === actor), 'already_decided', 409);
  if (i.kind === 'split') {
    requireThat(amount === (requiresVerification(i) ? i.after[actor] : undefined), 'changed_amount', 409);
    validateShares(i.total, i.after);
  }
  return p;
}
export function decide(
  plan: Plan,
  id: string,
  version: number,
  actor: string,
  accept: boolean,
  at: string,
  amount?: number,
  verifiedAt?: string,
  resolve = false,
) {
  const p = openProposal(plan, id, version, actor, amount),
    i = p.item;
  // An organizer may know better, but must see that the person said otherwise.
  requireThat(
    !accept || actor !== 'organizer' || resolve || !overruled(plan, i),
    'review_direct_reply',
    409,
  );
  const verify = requiresVerification(i);
  if (verify) requireThat(verifiedAt, 'verification_required', 403);
  p.votes.push({
    person: actor,
    accept,
    at,
    ...(verify ? { amount, verifiedAt, verification: plan.demo ? 'simulated' : 'email' } : {}),
  });
  if (!accept) p.state = 'declined';
  else if (i.kind === 'attendance') {
    const a = plan.activities[i.activity]!,
      roster = a.rosterVersion;
    p.state = 'applied';
    saveReply(plan, i.activity, i.person, {
      actor,
      status: i.after,
      sources: [...new Set([...(a.attendance[i.person]?.sources ?? []), ...p.sources])],
    });
    // A cost change that depends on this reply expects exactly one new version.
    if (plan.proposals.some((x) => x.dependencies.includes(p.id))) a.rosterVersion = roster + 1;
  } else if (i.kind === 'task') {
    const t = plan.tasks[i.task]!;
    t.owner = i.after;
    t.version++;
    t.sources = p.sources;
    p.state = 'applied';
  } else if (
    i.required.every((person) =>
      p.votes.some((v) => v.person === person && v.accept && (!verify || v.amount === i.after[person])),
    )
  ) {
    plan.expenses[i.expense] = {
      id: i.expense,
      activity: i.activity,
      title: i.title,
      currency: i.currency,
      total: i.total,
      payer: i.payer,
      version: i.expenseVersion + 1,
      shares: { ...i.after },
      sources: [...p.sources],
    };
    p.state = 'applied';
  }
  invalidate(plan);
  return p.state;
}
