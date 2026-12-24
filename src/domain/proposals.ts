import { z } from 'zod';
import { id, label, requireThat, sources, status, type Plan, type Item, type Proposal } from './plan.js';
import { expenseSchema, split, increases, validateShares } from './money.js';
import type { Telemetry } from '../telemetry.js';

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
  return new Set(Object.keys(a.attendance).filter((key) => a.attendance[key]!.status === 'confirmed'));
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
  tool(trace, 'simulate_change', () => {
    for (const c of input.changes) {
      if (c.kind === 'attendance') {
        const a = plan.activities[c.activity];
        requireThat(a && plan.participants[c.person], 'unknown_attendance');
        once(seen, 'seat:' + a.id + ':' + c.person);
        const after = impact.get(a.id) ?? active(plan, a.id);
        if (c.after === 'confirmed') after.add(c.person);
        else after.delete(c.person);
        const before = a.attendance[c.person]?.status;
        requireThat(before !== c.after, 'unchanged_attendance');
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
      if (!impact.has(e.activity) || costs.some((c) => c.expense === e.id)) continue;
      if (!impact.get(e.activity)!.size) {
        warnings.push('No remaining participants for ' + e.id + '. Existing charge stays agreed.');
        continue;
      }
      costs.push({ kind: 'split', expense: e.id });
    }
    for (const t of Object.values(plan.tasks))
      if (
        t.owner &&
        impact.has(t.activity) &&
        !impact.get(t.activity)!.has(t.owner) &&
        !seen.has('task:' + t.id)
      )
        warnings.push('Review owner of ' + t.id + '.');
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
      const people = impact.get(e.activity) ?? active(plan, e.activity);
      requireThat(plan.participants[e.payer] && a, 'unknown_payer');
      if (!c.shares && [...people].some((key) => plan.participants[key]?.host)) {
        if (input.changes.includes(c)) requireThat(false, 'guest_shares_require_review');
        warnings.push('Choose guest shares explicitly for ' + c.expense + '.');
        continue;
      }
      requireThat(c.shares ? Object.keys(c.shares).length : people.size, 'empty_contributors');
      const after = c.shares ?? split(total, [...people]);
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
    const matches = plan.proposals.filter(
      ({ item: x }) =>
        x.kind === item.kind &&
        (x.kind === 'attendance' && item.kind === 'attendance'
          ? x.activity === item.activity && x.person === item.person
          : x.kind === 'task' && item.kind === 'task'
            ? x.task === item.task
            : x.kind === 'split' && item.kind === 'split' && x.expense === item.expense),
    );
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
) {
  const p = openProposal(plan, id, version, actor, amount),
    i = p.item;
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
    const a = plan.activities[i.activity]!;
    a.attendance[i.person] = {
      actor,
      status: i.after,
      sources: [...new Set([...(a.attendance[i.person]?.sources ?? []), ...p.sources])],
    };
    a.rosterVersion++;
    p.state = 'applied';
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
