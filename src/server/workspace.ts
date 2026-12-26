import { z } from 'zod';
import {
  activity,
  addActivity,
  addPerson,
  id,
  label,
  participant,
  recordAttendance,
  requireThat,
  sources,
  status,
  type Plan,
} from '../domain/plan.js';
import { evidence, references, register } from '../domain/evidence.js';
import { balances, paymentSchema } from '../domain/money.js';
import { askPlan, type Fact } from '../domain/planning.js';
import { whatIf } from '../domain/what-if.js';
import { prepare, selection } from '../domain/proposals.js';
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
export function ask(
  plan: Plan,
  q: string,
  excerpts: Record<string, string> = {},
): ReturnType<typeof askPlan> | NonNullable<ReturnType<typeof whatIf>> {
  const hypothesis = whatIf(plan, q);
  if (hypothesis) return hypothesis;
  const people = plan.participants;
  const names = Object.fromEntries(Object.values(people).map((p) => [p.id, p.name]));
  const agreed: Fact[] = [];
  const activities = Object.values(plan.activities).map((a) => {
    for (const kind of ['date', 'time', 'destination', 'venue'] as const) {
      const value = a[kind];
      if (value)
        agreed.push({
          kind,
          value,
          participant: 'organizer',
          sources: a.sources.length ? a.sources : [a.id],
          activity: a.title,
        });
    }
    const attendees = Object.entries(a.attendance).map(([person, row]) => ({
      participant: person,
      name: names[person]!,
      status: row.status,
      guests: 0,
      evidence: row.sources.length ? row.sources : [a.id],
    }));
    return {
      id: a.id,
      label: a.title,
      people: attendees,
      count: attendees.filter((p) => p.status === 'confirmed').length,
    };
  });
  for (const p of Object.values(people))
    if (p.preference)
      agreed.push({ kind: 'preference', value: p.preference, participant: p.id, sources: [p.id] });
  const context = {
    excerpts,
    balances: ledger(plan),
    balanceSources: [
      ...Object.keys(plan.expenses),
      ...plan.payments.filter((p) => p.status === 'confirmed').map((p) => p.source),
    ],
    decisions: plan.proposals
      .filter((p) => p.state === 'applied' || p.state === 'declined')
      .map((p) => ({
        text: [plan.activities[p.item.activity]!.title, p.item.kind, p.state, p.reason].join(' '),
        sources: [p.id, ...p.sources],
      })),
  };
  return askPlan(q, {
    ...context,
    names,
    agreed,
    roster: { activities, questions: [] },
    tasks: Object.values(plan.tasks).map((t) => ({
      title: t.title,
      owner: t.owner,
      deadline: t.due,
      status: t.owner ? 'accepted' : 'open',
      sources: t.sources.length ? t.sources : [t.id],
    })),
    expenses: Object.values(plan.expenses).map((e) => ({
      title: e.title,
      currency: e.currency,
      amount: e.total,
      shares: e.shares,
      paidBy: e.payer,
      sources: e.sources.length ? e.sources : [e.id],
    })),
    questions: [
      ...plan.questions.filter((x) => !x.answer).map((x) => x.question),
      ...Object.values(plan.activities).flatMap((a) =>
        Object.values(a.attendance).some((v) => v.disputed)
          ? ['Review disputed attendance for ' + a.title]
          : [],
      ),
    ],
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
        activity: plan.activities[i.activity]!.title,
        waiting: p.dependencies.some((d) => plan.proposals.find((x) => x.id === d)?.state !== 'applied'),
        responded: p.votes.some((v) => v.person === actor),
        ...(i.kind === 'split'
          ? {
              title: i.title,
              currency: i.currency,
              amount: i.after[actor],
              was: i.before[actor] ?? 0,
              increase: i.after[actor]! - (i.before[actor] ?? 0),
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
          activities: Object.values(plan.activities).map(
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
              amount: p.amount,
              status: p.status,
              kind: p.kind,
              currency: plan.expenses[p.expense]!.currency,
              title: plan.expenses[p.expense]!.title,
            })),
          charges: Object.values(plan.expenses)
            .filter((e) => e.shares[actor] !== undefined)
            .map((e) => ({ title: e.title, amount: e.shares[actor], currency: e.currency })),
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
export function reply(plan: Plan, person: string, body: unknown) {
  const command = response.parse(body);
  if (command.kind === 'attendance') {
    requireThat(
      new Set(command.items.map((i) => i.activity)).size === command.items.length,
      'duplicate_response',
    );
    for (const i of command.items) {
      const a = plan.activities[i.activity];
      requireThat(a?.version === i.version && a.rosterVersion === i.rosterVersion, 'review_activity', 409);
      recordAttendance(plan, i.activity, person, i.status, person, []);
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
  text: z.string().trim().min(1).max(1200),
  approved: z.literal(true),
});
const organizerCommands = {
  participants: z.strictObject({ revision, participant }),
  identify: z.strictObject({ revision, guest: id, name: label }),
  activities: z.strictObject({ revision, activity, sources }),
  schedule: z.strictObject({
    revision,
    activity: id,
    update: activity.omit({ id: true }).partial(),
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
  tasks: z.strictObject({ revision, id, title: label, activity: id, due: label.optional(), sources }),
  questions: z.strictObject({ revision, id, person: id, question: label }),
  evidence: evidence.extend({ revision }),
  excerpts: approvedExcerpt.extend({ revision }),
  proposals: selection.extend({
    proof: references.optional(),
    excerpts: z.array(approvedExcerpt).min(1).max(30).optional(),
  }),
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
      const reschedule = (['date', 'time', 'venue', 'destination'] as const).some(
        (k) => v.update[k] !== undefined && v.update[k] !== a[k],
      );
      Object.assign(a, v.update);
      a.sources = v.sources;
      a.version++;
      if (reschedule) {
        for (const r of Object.values(a.attendance))
          if (r.status === 'confirmed') {
            r.status = 'tentative';
            r.reconfirm = true;
          }
        a.rosterVersion++;
      }
      break;
    }
    case 'attendance': {
      const v = parse(verb);
      recordAttendance(plan, v.activity, v.person, v.status, 'organizer', v.sources, v.resolve);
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
    case 'import-payment': {
      const { proof, currency, reviewed, ...transfer } = parse(verb);
      const charge = plan.expenses[transfer.expense];
      requireThat(
        charge && charge.currency === currency && charge.payer === transfer.to,
        'review_payment_target',
      );
      const [source, ...other] = register(plan, proof);
      requireThat(!other.some((k) => hasProof(plan, k)), 'duplicate_payment', 409);
      await organizer(sql, plan, 'payments', { ...transfer, source, kind: 'payment' });
      if (other.length) plan.paymentSources[transfer.id] = other;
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
      const { revision, distinct, ...p } = parse(verb);
      requireThat(
        plan.participants[p.from] && plan.participants[p.to] && plan.expenses[p.expense],
        'unknown_payment_party',
      );
      requireThat(
        !plan.payments.some((x) => x.id === p.id) && !hasProof(plan, p.source),
        'duplicate_payment',
        409,
      );
      requireThat(
        distinct ||
          !plan.payments.some(
            (x) => x.expense === p.expense && x.from === p.from && x.to === p.to && x.amount === p.amount,
          ),
        'review_possible_duplicate',
        409,
      );
      plan.payments.push(paymentSchema.parse({ ...p, status: 'reported' }));
      break;
    }
  }
  return {};
}

function hasProof(plan: Plan, source: string) {
  return (
    plan.payments.some((p) => p.source === source) ||
    Object.values(plan.paymentSources).some((refs) => refs.includes(source))
  );
}
