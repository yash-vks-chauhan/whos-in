import { z } from 'zod';
import {
  activity,
  addActivity,
  addPerson,
  date,
  details,
  id,
  label,
  participant,
  recordAttendance,
  requireThat,
  sources,
  status,
  text,
  type Plan,
} from '../domain/plan.js';
import { activityLabel, attention, awaiting, inOrder, withoutShare } from '../domain/attention.js';
import { evidence, references, register } from '../domain/evidence.js';
import { balances, paymentSchema } from '../domain/money.js';
import { askPlan, money, type Fact } from '../domain/planning.js';
import { whatIf } from '../domain/what-if.js';
import { decide, overruled, prepare, selection } from '../domain/proposals.js';
import { token } from './auth.js';
import type { SQL } from './db.js';

export function ledger(plan: Plan) {
  try {
    return balances(
      Object.values(plan.expenses).map(({ title, sources, ...bill }) => bill),
      plan.payments,
    );
  } catch {
    requireThat(false, 'invalid_payment_or_balance');
  }
}
const today = (zone: string, now: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const outcome = { applied: 'approved', declined: 'declined' } as const;
export function ask(
  plan: Plan,
  q: string,
  excerpts: Record<string, string> = {},
  now = Date.now(),
): ReturnType<typeof askPlan> | NonNullable<ReturnType<typeof whatIf>> {
  const hypothesis = whatIf(plan, q, today(plan.zone, now));
  if (hypothesis) return hypothesis;
  const people = plan.participants;
  const names = Object.fromEntries(Object.values(people).map((p) => [p.id, p.name]));
  const agreed: Fact[] = [];
  const checks: Record<string, Record<string, string>> = {};
  const unanswered: Record<string, string[]> = {};
  const place = (activity: string) => {
    const label = activityLabel(plan, activity),
      date = plan.activities[activity]!.date;
    return date ? label + ' ' + date : label;
  };
  const activities = Object.values(plan.activities).map((a) => {
    const label = activityLabel(plan, a.id);
    for (const kind of ['date', 'time', 'destination', 'venue'] as const) {
      const value = a[kind];
      if (value)
        agreed.push({
          kind,
          value,
          participant: 'organizer',
          sources: a.sources.length ? a.sources : [a.id],
          activity: label,
          activityId: a.id,
        });
    }
    const attendees = Object.entries(a.attendance).map(([person, row]) => ({
      participant: person,
      name: names[person]!,
      status: row.status,
      guests: 0,
      evidence: row.sources.length ? row.sources : [a.id],
    }));
    // Neither of two conflicting replies counts, and an old yes does not
    // cover a changed date or place. Say so instead of counting them.
    const held = Object.entries(a.attendance).flatMap(([person, row]) =>
      row.disputed
        ? [[person, 'conflicting replies: ' + row.status + ' and ' + row.disputed]]
        : row.reconfirm
          ? [[person, 'must confirm again after a change']]
          : [],
    );
    checks[a.id] = Object.fromEntries(held);
    unanswered[a.id] = Object.keys(people).filter((id) => !a.attendance[id]);
    return {
      id: a.id,
      label,
      people: attendees,
      count: attendees.filter((p) => p.status === 'confirmed' && !checks[a.id]![p.participant]).length,
    };
  });
  for (const p of Object.values(people))
    if (p.preference)
      agreed.push({ kind: 'preference', value: p.preference, participant: p.id, sources: [p.id] });
  const describe = (p: Plan['proposals'][number]) => {
    const i = p.item,
      label = activityLabel(plan, i.activity);
    return i.kind === 'attendance'
      ? names[i.person] + ' as ' + i.after + ' for ' + label
      : i.kind === 'task'
        ? 'the task ' + plan.tasks[i.task]!.title + ' for ' + names[i.after]
        : 'the new cost of ' + i.title;
  };
  const context = {
    title: plan.title,
    today: today(plan.zone, now),
    excerpts,
    balances: ledger(plan),
    balanceSources: [
      ...Object.keys(plan.expenses),
      ...plan.payments.filter((p) => p.status === 'confirmed').map((p) => p.source),
    ],
    decisions: plan.proposals.flatMap((p) =>
      p.state === 'applied' || p.state === 'declined'
        ? [
            {
              text: [activityLabel(plan, p.item.activity), p.item.kind, outcome[p.state], p.reason].join(' '),
              sources: [p.id, ...p.sources],
            },
          ]
        : [],
    ),
    approvals: plan.proposals
      .filter((p) => p.state !== 'stale')
      .map((p) => ({
        title: describe(p),
        state: p.state,
        // The organizer can confirm a reply too, so waiting for one person is not a dead end.
        waiting: p.state === 'pending' ? [...awaiting(p), ...(p.item.kind === 'attendance' ? ['organizer'] : [])] : [],
        approved: p.votes.filter((v) => v.accept).map((v) => v.person),
        declined: p.votes.filter((v) => !v.accept).map((v) => v.person),
        sources: [p.id],
      })),
    review: attention(plan, (minor, currency) => money(currency, minor)),
    payments: plan.payments.map((p) => ({
      from: p.from,
      to: p.to,
      amount: p.amount,
      kind: p.kind,
      confirmed: p.status === 'confirmed',
      currency: plan.expenses[p.expense]!.currency,
      title: plan.expenses[p.expense]!.title,
      source: p.source,
    })),
    answers: plan.questions.flatMap((q) =>
      q.answer ? [{ person: q.person, question: q.question, answer: q.answer }] : [],
    ),
  };
  return askPlan(q, {
    ...context,
    names,
    agreed,
    checks,
    unanswered,
    roster: { activities, questions: [] },
    tasks: Object.values(plan.tasks).map((t) => ({
      title: t.title,
      owner: t.owner,
      deadline: t.due,
      status: t.owner ? 'accepted' : 'open',
      activity: place(t.activity),
      sources: t.sources.length ? t.sources : [t.id],
    })),
    expenses: Object.values(plan.expenses).map((e) => ({
      title: e.title,
      currency: e.currency,
      amount: e.total,
      shares: e.shares,
      paidBy: e.payer,
      open: Object.fromEntries(
        Object.entries(e.shares)
          .map(([id, share]) => [id, id === e.payer ? 0 : share - paidToward(plan, e.id, id, true)] as const)
          .filter(([, left]) => left > 0),
      ),
      activity: place(e.activity),
      sources: e.sources.length ? e.sources : [e.id],
    })),
  });
}

export function personal(plan: Plan, actor: string, scope: string) {
  const routine = scope !== 'finance',
    finance = scope !== 'routine';
  const proposals = plan.proposals
    .filter((p) => p.item.required.includes(actor) && (p.item.kind === 'split' ? finance : routine))
    .map((p) => {
      const i = p.item;
      return {
        id: p.id,
        version: p.version,
        kind: i.kind,
        state: p.state,
        reason: p.reason,
        activity: activityLabel(plan, i.activity),
        waiting: p.dependencies.some((d) => plan.proposals.find((x) => x.id === d)?.state !== 'applied'),
        responded: p.votes.some((v) => v.person === actor),
        ...(i.kind === 'split'
          ? {
              title: i.title,
              currency: i.currency,
              amount: i.after[actor],
              was: i.before[actor] ?? 0,
              increase: i.after[actor]! - (i.before[actor] ?? 0),
              // Whoever approves a share can check it against the whole bill.
              total: i.total,
              sharing: Object.values(i.after).filter(Boolean).length,
              payer: plan.participants[i.payer]!.name,
            }
          : i.kind === 'task'
            ? { task: plan.tasks[i.task]!.title, due: plan.tasks[i.task]!.due }
            : { after: i.after }),
      };
    });
  return {
    title: plan.title,
    demo: plan.demo,
    person: plan.participants[actor]!.name,
    proposals,
    ...(routine
      ? {
          activities: inOrder(plan).map(
            ({ id, title, version, date, time, venue, destination, attendance, rosterVersion }) => ({
              id,
              title,
              version,
              rosterVersion,
              date,
              time,
              venue,
              destination,
              status: attendance[actor]?.status,
              disputed: !!attendance[actor]?.disputed,
              // What this person said, when the organizer recorded something else.
              ...(attendance[actor]?.disputed
                ? {
                    answer:
                      attendance[actor].actor === actor
                        ? attendance[actor].status
                        : attendance[actor].disputed,
                  }
                : {}),
              reconfirm: !!attendance[actor]?.reconfirm,
            }),
          ),
          preference: plan.participants[actor]!.preference,
          questions: plan.questions
            .filter((q) => q.person === actor)
            .map(({ id, question, answer }) => ({ id, question, answer })),
          tasks: Object.values(plan.tasks)
            .filter((t) => t.owner === actor)
            .map(({ title, due }) => ({ title, due })),
        }
      : {}),
    ...(finance
      ? {
          payments: plan.payments
            .filter((p) => p.to === actor || p.from === actor)
            .map((p) => ({
              id: p.id,
              incoming: p.to === actor,
              // Two equal amounts are easy to mix up without a name.
              person: plan.participants[p.to === actor ? p.from : p.to]!.name,
              amount: p.amount,
              status: p.status,
              kind: p.kind,
              currency: plan.expenses[p.expense]!.currency,
              title: plan.expenses[p.expense]!.title,
            })),
          charges: Object.values(plan.expenses)
            .filter((e) => e.shares[actor] !== undefined)
            .map((e) => ({
              title: e.title,
              amount: e.shares[actor],
              currency: e.currency,
              total: e.total,
              sharing: Object.values(e.shares).filter(Boolean).length,
              payer: plan.participants[e.payer]!.name,
            })),
        }
      : {}),
  };
}
const response = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('attendance'),
    items: z
      .array(z.strictObject({ activity: id, version: z.int(), rosterVersion: z.int(), status }))
      .min(1)
      .max(100),
  }),
  z.strictObject({ kind: z.literal('preference'), value: label }),
  z.strictObject({ kind: z.literal('answer'), id, answer: label }),
]);
export function reply(plan: Plan, person: string, body: unknown, at = new Date().toISOString()) {
  const command = response.parse(body);
  if (command.kind === 'attendance') {
    requireThat(
      new Set(command.items.map((i) => i.activity)).size === command.items.length,
      'duplicate_response',
    );
    for (const i of command.items) {
      const a = plan.activities[i.activity];
      requireThat(a?.version === i.version && a.rosterVersion === i.rosterVersion, 'review_activity', 409);
      // Giving the answer that a request asks for also answers the request.
      const asked = plan.proposals.find(
        ({ state, item }) =>
          state === 'pending' &&
          item.kind === 'attendance' &&
          item.person === person &&
          item.activity === i.activity &&
          item.after === i.status,
      );
      if (asked) decide(plan, asked.id, asked.version, person, true, at);
      else recordAttendance(plan, i.activity, person, i.status, person, []);
    }
  } else if (command.kind === 'preference') plan.participants[person]!.preference = command.value;
  else {
    const q = plan.questions.find((q) => q.id === command.id && q.person === person);
    requireThat(q && !q.answer, 'question_unavailable', 409);
    q.answer = command.answer;
  }
}

const revision = z.int().positive();
const approvedExcerpt = z.strictObject({
  ref: id,
  text: text(1200),
  approved: z.literal(true),
});
export const organizerCommands = {
  participants: z.strictObject({ revision, participant }),
  identify: z.strictObject({ revision, guest: id, name: label }),
  activities: z.strictObject({ revision, activity, sources }),
  schedule: z.strictObject({
    revision,
    activity: id,
    update: details,
    sources,
  }),
  attendance: z.strictObject({
    revision,
    activity: id,
    person: id,
    status,
    sources,
    resolve: z.boolean().optional(),
  }),
  tasks: z.strictObject({ revision, id, title: label, activity: id, due: date.optional(), sources }),
  questions: z.strictObject({ revision, id, person: id, question: label }),
  evidence: evidence.extend({ revision }),
  excerpts: approvedExcerpt.extend({ revision }),
  proposals: selection.extend({
    proof: references.optional(),
    excerpts: z.array(approvedExcerpt).min(1).max(30).optional(),
  }),
  dismiss: z.union([
    z.strictObject({ revision, proposal: id }),
    z.strictObject({ revision, expense: id }),
  ]),
  'import-payment': z.strictObject({
    revision,
    id,
    expense: id,
    from: id,
    to: id,
    amount: z.int().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    proof: references,
    reviewed: z.literal(true),
    distinct: z.boolean().optional(),
    excess: z.boolean().optional(),
  }),
  proof: z.strictObject({ revision, payment: id, source: id, confirmed: z.literal(true) }),
  payments: z.strictObject({
    revision,
    id,
    expense: id,
    from: id,
    to: id,
    amount: z.int().positive(),
    source: id,
    kind: z.enum(['payment', 'refund', 'adjustment']),
    adjusts: id.optional(),
    distinct: z.boolean().optional(),
    excess: z.boolean().optional(),
  }),
};
export async function organizer(sql: SQL, plan: Plan, verb: string, body: unknown) {
  requireThat(Object.hasOwn(organizerCommands, verb), 'unknown_operation', 404);
  const parse = <K extends keyof typeof organizerCommands>(key: K) => {
    const v = organizerCommands[key].parse(body) as z.infer<(typeof organizerCommands)[K]>;
    requireThat(v.revision === plan.revision, 'refresh_plan', 409);
    if ('sources' in v)
      requireThat(
        v.sources.every((ref) => plan.evidence[ref]),
        'unknown_evidence',
      );
    return v;
  };
  switch (verb) {
    case 'participants':
      addPerson(plan, parse(verb).participant);
      break;
    case 'identify': {
      const v = parse(verb),
        p = plan.participants[v.guest];
      requireThat(p?.host, 'unknown_guest');
      p.name = v.name;
      delete p.host;
      break;
    }
    case 'activities': {
      const v = parse(verb);
      addActivity(plan, v.activity, v.sources);
      break;
    }
    case 'schedule': {
      const v = parse(verb),
        a = plan.activities[v.activity];
      requireThat(a && Object.keys(v.update).length, 'unknown_activity');
      const { title = a.title, ...changed } = v.update;
      a.title = title;
      let reschedule = false;
      for (const k of ['date', 'time', 'venue', 'destination'] as const) {
        if (changed[k] === undefined || (changed[k] ?? undefined) === a[k]) continue;
        reschedule = true;
        if (changed[k] === null) delete a[k];
        else a[k] = changed[k];
      }
      // The saved messages support the old details, so they go only with those.
      if (reschedule || v.sources.length) a.sources = v.sources;
      // Correcting a title does not change what people answered or approved.
      if (reschedule) {
        a.version++;
        // Neither side of a conflict was about the new details.
        for (const r of Object.values(a.attendance))
          if (r.status === 'confirmed' || r.disputed) {
            r.status = 'tentative';
            r.reconfirm = true;
            delete r.disputed;
          }
        a.rosterVersion++;
      }
      break;
    }
    case 'attendance': {
      const v = parse(verb);
      // Saving what an open request asks for answers that request, so its costs stay open.
      const asked = plan.proposals.find(
        ({ state, item }) =>
          state === 'pending' &&
          item.kind === 'attendance' &&
          item.person === v.person &&
          item.activity === v.activity &&
          item.after === v.status,
      );
      // The person's own answer is only replaced on purpose. Until then both are kept as a conflict.
      const settled = !plan.activities[v.activity]?.attendance[v.person]?.disputed;
      if (asked && !v.sources.length && settled && (v.resolve || !overruled(plan, asked.item)))
        decide(plan, asked.id, asked.version, 'organizer', true, new Date().toISOString(), undefined, undefined, v.resolve);
      else recordAttendance(plan, v.activity, v.person, v.status, 'organizer', v.sources, v.resolve);
      break;
    }
    case 'tasks': {
      const { revision, ...t } = parse(verb);
      requireThat(!plan.tasks[t.id] && plan.activities[t.activity], 'invalid_task');
      plan.tasks[t.id] = { ...t, version: 1 };
      break;
    }
    case 'questions': {
      const { revision, ...q } = parse(verb);
      requireThat(
        plan.participants[q.person] && !plan.questions.some((v) => v.id === q.id),
        'invalid_question',
      );
      plan.questions.push(q);
      break;
    }
    case 'evidence': {
      const { revision, ref, ...e } = parse(verb);
      requireThat(!plan.evidence[ref] && ref !== e.parent, 'invalid_source');
      register(plan, [{ ref, ...e }]);
      break;
    }
    case 'excerpts': {
      const v = parse(verb);
      requireThat(plan.evidence[v.ref], 'unknown_evidence');
      await sql.rows(
        'insert into whos.excerpts(plan_id,ref,body,saved_revision) values($1,$2,$3,$4) on conflict(plan_id,ref) do update set body=excluded.body,saved_revision=excluded.saved_revision',
        [plan.id, v.ref, v.text, plan.revision + 1],
      );
      break;
    }
    case 'proposals': {
      const { proof, excerpts, ...input } = parse(verb);
      if (excerpts) {
        const available = new Set(proof?.map(s => s.ref));
        // Consent is per new reference. Never replace a previous excerpt by
        // resubmitting its reference with an unrelated proposal.
        for (const row of excerpts) {
          requireThat(!plan.evidence[row.ref] && available.delete(row.ref),'review_excerpts');
        }
      }
      if (proof) {
        const attached = register(plan, proof);
        input.sources = sources.parse([...new Set([...input.sources, ...attached])]);
      }
      const created = prepare(plan, input, token);
      // The proposal, references and opted-in text share one transaction.
      // Body text stays out of the plan snapshots and operation receipts.
      for(const row of excerpts ?? []) {
        await sql.rows(
          'insert into whos.excerpts(plan_id,ref,body,saved_revision) values($1,$2,$3,$4)',
          [plan.id,row.ref,row.text,plan.revision+1],
        );
      }
      return { proposals: created.map(({ id, version, state }) => ({ id, version, state })) };
    }
    case 'dismiss': {
      const v = parse(verb);
      if ('expense' in v) {
        // The organizer has seen who goes without a share of this bill.
        requireThat(plan.expenses[v.expense], 'unknown_request', 404);
        (plan.left ??= {})[v.expense] = withoutShare(plan, v.expense);
        break;
      }
      const p = plan.proposals.find((x) => x.id === v.proposal);
      requireThat(p && p.state !== 'pending', 'unknown_request', 404);
      p.seen = true;
      break;
    }
    case 'import-payment': {
      const { proof, currency, reviewed, ...transfer } = parse(verb);
      const charge = plan.expenses[transfer.expense];
      requireThat(
        charge && charge.currency === currency && charge.payer === transfer.to,
        'review_payment_target',
      );
      const [source, ...other] = register(plan, proof);
      const refs = [source!, ...other];
      const known = plan.payments.filter((p) =>
        [p.source, ...(plan.paymentSources[p.id] ?? [])].some((ref) => refs.includes(ref)),
      );
      // "I paid Rahul ₹500 and Neha ₹300" is one message about two payments.
      const second = known.length > 0 && known.every((p) => p.from === transfer.from && p.to !== transfer.to);
      requireThat(!known.length || second, 'duplicate_payment', 409);
      await organizer(sql, plan, 'payments', {
        ...transfer,
        source: second ? transfer.id : source,
        kind: 'payment',
      });
      const more = second ? refs : other;
      if (more.length) plan.paymentSources[transfer.id] = more;
      return { payment: transfer.id, status: 'reported' };
    }
    case 'proof': {
      const { payment, source } = parse(verb);
      requireThat(
        plan.payments.some((x) => x.id === payment) && plan.evidence[source],
        'unknown_payment_or_evidence',
      );
      requireThat(!hasProof(plan, source), 'duplicate_payment', 409);
      (plan.paymentSources[payment] ??= []).push(source);
      break;
    }
    case 'payments': {
      const { revision, distinct, excess, ...p } = parse(verb);
      const bill = plan.expenses[p.expense];
      requireThat(plan.participants[p.from] && plan.participants[p.to] && bill, 'unknown_payment_party');
      requireThat(
        !plan.payments.some((x) => x.id === p.id) && !hasProof(plan, p.source),
        'duplicate_payment',
        409,
      );
      if (p.kind === 'adjustment') {
        // Count corrections that still wait for confirmation. Otherwise two of
        // them could together undo more than the payment, and one would be stuck.
        const original = plan.payments.find((x) => x.id === p.adjusts);
        const undone = plan.payments
          .filter((x) => x.adjusts === p.adjusts)
          .reduce((sum, x) => sum + x.amount, p.amount);
        requireThat(original && undone <= original.amount, 'correction_too_large', 409);
      }
      requireThat(
        distinct ||
          !plan.payments.some(
            (x) => x.expense === p.expense && x.from === p.from && x.to === p.to && x.amount === p.amount,
          ),
        'review_possible_duplicate',
        409,
      );
      if (p.kind !== 'adjustment' && !excess) {
        const person = p.kind === 'payment' ? p.from : p.to;
        const paid = paidToward(plan, p.expense, person);
        if (p.kind === 'payment')
          requireThat(paid + p.amount <= (bill.shares[person] ?? 0), 'review_overpayment', 409);
        else requireThat(p.amount <= paid, 'review_refund', 409);
      }
      plan.payments.push(paymentSchema.parse({ ...p, status: 'reported' }));
      break;
    }
  }
  return {};
}

/** What this person has paid toward one bill so far, including reports not confirmed yet. */
function paidToward(plan: Plan, expense: string, person: string, confirmed = false) {
  return plan.payments
    .filter((p) => p.expense === expense && (!confirmed || p.status === 'confirmed'))
    .reduce((sum, p) => sum + (p.from === person ? p.amount : p.to === person ? -p.amount : 0), 0);
}
/** Removes a report that nobody confirmed. Confirmed money is corrected, never erased. */
export function withdrawPayment(plan: Plan, key: string) {
  const p = plan.payments.find((x) => x.id === key);
  requireThat(p, 'unknown_payment', 404);
  requireThat(p.status === 'reported', 'payment_confirmed', 409);
  plan.payments = plan.payments.filter((x) => x !== p);
  delete plan.paymentSources[key];
}
function hasProof(plan: Plan, source: string) {
  return (
    plan.payments.some((p) => p.source === source) ||
    Object.values(plan.paymentSources).some((refs) => refs.includes(source))
  );
}
