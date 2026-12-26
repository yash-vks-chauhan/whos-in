import { z } from 'zod';
import type { Expense, Payment } from './money.js';

export class Problem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export function requireThat(value: unknown, code = 'invalid_request', status = 422): asserts value {
  if (!value) throw new Problem(status, code);
}
export const id = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,48}$/)
  .refine((s) => !(s in Object.prototype) && s !== 'organizer' && s !== 'prototype');
export const label = z.string().trim().min(1).max(120);
export const sources = z.array(id).max(30).default([]);
export const participant = z.strictObject({ id, name: label, host: id.optional() });
export const activity = z.strictObject({
  id,
  title: label,
  date: label.optional(),
  venue: label.optional(),
  destination: label.optional(),
  time: label.optional(),
});
export const createPlan = z.strictObject({
  title: label,
  zone: z
    .string()
    .max(64)
    .refine((timeZone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone });
        return true;
      } catch {
        return false;
      }
    })
    .default('Asia/Kolkata'),
  participants: z.array(participant).max(200).default([]),
  activities: z.array(activity).max(100).default([]),
});
export const status = z.enum(['confirmed', 'tentative', 'cancelled']);
export type RSVP = z.infer<typeof status>;
export type Person = z.infer<typeof participant> & { preference?: string };
export type Activity = z.infer<typeof activity> & {
  version: number;
  rosterVersion: number;
  sources: string[];
  attendance: Record<
    string,
    { status: RSVP; actor: string; sources: string[]; disputed?: RSVP; reconfirm?: boolean }
  >;
};
export type Task = {
  id: string;
  title: string;
  activity: string;
  owner?: string;
  due?: string;
  version: number;
  sources: string[];
};
export type Charge = Expense & { title: string; sources: string[] };
export type Proposal = {
  id: string;
  version: number;
  state: 'pending' | 'declined' | 'applied' | 'stale';
  item: Item;
  reason: string;
  dependencies: string[];
  sources: string[];
  votes: {
    person: string;
    accept: boolean;
    at: string;
    amount?: number;
    verification?: string;
    verifiedAt?: string;
  }[];
};
type Common = { activity: string; version: number; required: string[] };
export type Item = Common &
  (
    | { kind: 'attendance'; person: string; before?: RSVP; after: RSVP; rosterVersion: number }
    | { kind: 'task'; task: string; taskVersion: number; before?: string; after: string }
    | {
        kind: 'split';
        expense: string;
        expenseVersion: number;
        rosterVersion: number;
        before: Record<string, number>;
        after: Record<string, number>;
        currency: string;
        total: number;
        previousTotal?: number;
        payer: string;
        title: string;
      }
  );
export type Question = { id: string; person: string; question: string; answer?: string };
export type Plan = {
  id: string;
  title: string;
  zone: string;
  demo: boolean;
  revision: number;
  participants: Record<string, Person>;
  activities: Record<string, Activity>;
  tasks: Record<string, Task>;
  expenses: Record<string, Charge>;
  payments: Payment[];
  proposals: Proposal[];
  questions: Question[];
  paymentSources: Record<string, string[]>;
  evidence: Record<string, { app: string; parent?: string; time?: string; batch?: string }>;
};
export function addPerson(plan: Plan, p: Person) {
  requireThat(!plan.participants[p.id] && Object.keys(plan.participants).length < 200, 'duplicate_or_full');
  if (p.host) requireThat(plan.participants[p.host] && !plan.participants[p.host]?.host, 'unknown_host');
  plan.participants[p.id] = p;
}
export function addActivity(plan: Plan, a: z.infer<typeof activity>, refs: string[] = []) {
  requireThat(!plan.activities[a.id] && Object.keys(plan.activities).length < 100, 'duplicate_or_full');
  plan.activities[a.id] = { ...a, version: 1, rosterVersion: 1, attendance: {}, sources: refs };
}
export function makePlan(key: string, input: unknown, demo = false): Plan {
  const { zone, title, participants, activities } = createPlan.parse(input);
  const plan: Plan = {
    id: key,
    zone,
    title,
    demo,
    revision: 1,
    participants: {},
    activities: {},
    tasks: {},
    expenses: {},
    payments: [],
    paymentSources: {},
    proposals: [],
    questions: [],
    evidence: {},
  };
  for (const p of participants) if (!p.host) addPerson(plan, p);
  for (const p of participants) if (p.host) addPerson(plan, p);
  for (const a of activities) addActivity(plan, a);
  return plan;
}
export function goa(key: string) {
  const people = ['aman', 'rahul', 'priya', 'neha'];
  const plan = makePlan(
    key,
    {
      title: 'Goa weekend',
      participants: people.map((id) => ({ id, name: id[0]!.toUpperCase() + id.slice(1) })),
      activities: [
        { id: 'fri', title: 'Friday hotel', destination: 'Goa', date: '2027-01-15', time: '14:00', venue: 'Palolem Beach' },
        { id: 'sat', title: 'Saturday hotel', date: '2027-01-16', time: '14:00', venue: 'Palolem Beach' },
        { id: 'ride', title: 'Airport cab', date: '2027-01-17', time: '09:30', venue: 'Hotel lobby' },
      ],
    },
    true,
  );
  const shares = Object.fromEntries(people.map((id) => [id, 150000]));
  for (const a of Object.values(plan.activities))
    for (const p of people) a.attendance[p] = { status: 'confirmed', actor: 'organizer', sources: [] };
  plan.tasks.checkin = {
    id: 'checkin',
    activity: 'fri',
    title: 'Check-in',
    owner: 'aman',
    version: 1,
    sources: [],
  };
  plan.expenses.room = {
    id: 'room',
    activity: 'fri',
    title: 'Friday hotel',
    currency: 'INR',
    payer: 'rahul',
    version: 1,
    total: 600000,
    shares,
    sources: [],
  };
  plan.expenses.taxi = {
    id: 'taxi',
    activity: 'ride',
    title: 'Airport cab',
    currency: 'INR',
    payer: 'priya',
    version: 1,
    total: 120000,
    shares: Object.fromEntries(people.map((id) => [id, 30000])),
    sources: [],
  };
  plan.payments = [
    {
      id: 'deposit',
      expense: 'room',
      source: 'dep1',
      from: 'aman',
      to: 'rahul',
      kind: 'payment',
      amount: 50000,
      status: 'confirmed',
    },
  ];
  return plan;
}
export function recordAttendance(
  plan: Plan,
  activityId: string,
  person: string,
  next: RSVP,
  actor: string,
  refs: string[],
  resolve = false,
) {
  const a = plan.activities[activityId];
  requireThat(a && plan.participants[person], 'unknown_attendance');
  requireThat(actor === 'organizer' || actor === person, 'wrong_person', 403);
  const last = a.attendance[person];
  requireThat(!last?.disputed || resolve, 'resolve_attendance_first', 409);
  const evidence = [...new Set([...(last?.sources ?? []), ...refs])];
  // A conflicting direct response must be reviewed, never silently replace a decision.
  if (last && !last.reconfirm && last.actor !== actor && last.status !== next && !resolve) {
    a.attendance[person] = { ...last, disputed: next, sources: evidence };
  } else {
    if (resolve) requireThat(!!last?.disputed && actor === 'organizer', 'review_required');
    a.attendance[person] = { status: next, actor, sources: evidence };
  }
  if (!last || last.status !== next || last.disputed) a.rosterVersion++;
}
