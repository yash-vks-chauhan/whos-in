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
// PostgreSQL cannot store a zero character or half an emoji. One of them, for
// example from text cut in the middle, would make the whole save fail.
export const text = (max: number) =>
  z
    .string()
    .overwrite((s) => s.replace(/[\0\p{Cs}]/gu, ''))
    .trim()
    .min(1)
    .max(max);
export const label = text(120);
// Words such as "next Friday" are fine. A date or a clock time in digits must exist.
export const date = label.refine((s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(s)) return true;
  const day = new Date(s + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(s);
}, 'This date does not exist');
const time = label.refine(
  (s) => !/^\d{1,2}:\d{2}$/u.test(s) || /^(?:[01]?\d|2[0-3]):[0-5]\d$/u.test(s),
  'This time does not exist',
);
export const sources = z.array(id).max(30).default([]);
export const participant = z.strictObject({ id, name: label, host: id.optional() });
export const activity = z.strictObject({
  id,
  title: label,
  date: date.optional(),
  venue: label.optional(),
  destination: label.optional(),
  time: time.optional(),
});
/** Changed details of an activity. A null clears the saved one. */
export const details = z
  .strictObject({
    title: label,
    date: date.nullable(),
    time: time.nullable(),
    venue: label.nullable(),
    destination: label.nullable(),
  })
  .partial();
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
  /** The organizer has seen how this closed request ended. */
  seen?: true;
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
  /** People who go without a share on purpose, by bill. */
  left?: Record<string, string[]>;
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
type Row = Activity['attendance'][string];
/** Going, or asked to confirm again after a change. A change alone is not a "no". */
export const holdsPlace = (row?: Row) => row?.status === 'confirmed' || !!row?.reconfirm;
const sharesCost = (plan: Plan, activity: string, person: string) =>
  Object.values(plan.expenses).some((e) => e.activity === activity && e.shares[person]) ||
  plan.proposals.some(
    (p) =>
      p.state === 'pending' && p.item.kind === 'split' && p.item.activity === activity && p.item.after[person],
  );
/**
 * Saves a reply. The roster version changes only when the reply can change a
 * cost split: a "no" from someone who never had a place or a share must not
 * cancel approvals that other people already gave.
 */
export function saveReply(plan: Plan, activity: string, person: string, row: Row) {
  const a = plan.activities[activity]!,
    last = a.attendance[person];
  a.attendance[person] = row;
  if (
    last?.disputed !== row.disputed ||
    !!last?.reconfirm !== !!row.reconfirm ||
    holdsPlace(last) !== holdsPlace(row) ||
    (last?.status !== row.status && sharesCost(plan, activity, person))
  )
    a.rosterVersion++;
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
  const sources = [...new Set([...(last?.sources ?? []), ...refs])];
  let row: Row;
  if (last?.disputed && actor === person && !resolve) {
    // People can always correct their own answer. The conflict ends only when
    // both records say the same. Otherwise the organizer still has to review it.
    const own = last.actor === person ? last.status : last.disputed;
    const other = last.actor === person ? last.disputed : last.status;
    if (next === other) row = { status: next, actor, sources };
    else if (next === own) return;
    else row = { ...last, [last.actor === person ? 'status' : 'disputed']: next, sources };
  } else {
    requireThat(!last?.disputed || resolve, 'resolve_attendance_first', 409);
    if (resolve) requireThat(!!last?.disputed && actor === 'organizer', 'review_required');
    // A conflicting direct response must be reviewed, never silently replace a decision.
    if (last && !last.reconfirm && last.actor !== actor && last.status !== next && !resolve)
      row = { ...last, disputed: next, sources };
    else {
      // Accepting or repeating a person's own answer leaves it their answer.
      const said = last?.disputed && last.actor !== person ? last.disputed : last?.status;
      const own = !!last && !last.reconfirm && (last.actor === person || !!last.disputed) && said === next;
      row = { status: next, actor: own ? person : actor, sources };
    }
  }
  saveReply(plan, activityId, person, row);
}
