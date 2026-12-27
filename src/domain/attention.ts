import type { Activity, Plan, RSVP } from './plan.js';
import { sameSubject } from './subject.js';
import { list } from './wording.js';

// One list of what the organizer still has to look at. The planner's answers
// and the browser both use it, so they can never disagree about "up to date".
export type Attention = {
  kind:
    | 'conflict'
    | 'reconfirm'
    | 'approval'
    | 'closed'
    | 'share'
    | 'guest'
    | 'owner'
    | 'question'
    | 'payment'
    | 'reply';
  text: string;
  people: string[];
  /** Saved records behind this item. */
  refs: string[];
  activity?: string;
  expense?: string;
  task?: string;
  proposal?: string;
};

export const said: Record<RSVP, string> = { confirmed: 'going', tentative: 'maybe', cancelled: 'not going' };
export const name = (plan: Plan, id: string) =>
  id === 'organizer' ? 'the organizer' : (plan.participants[id]?.name ?? 'Unknown person');
export const names = (plan: Plan, ids: string[]) => list(ids.map((id) => name(plan, id)));
/** A few names and a number, so that a big group does not fill the screen. */
const crowd = (plan: Plan, ids: string[]) =>
  ids.length > 8
    ? ids
        .slice(0, 6)
        .map((id) => name(plan, id))
        .join(', ') + ` and ${ids.length - 6} others`
    : names(plan, ids);
/** The saved title, with the date when two activities share one title. */
export function activityLabel(plan: Plan, id: string) {
  const a = plan.activities[id]!;
  const twin = Object.values(plan.activities).some((x) => x.id !== id && x.title === a.title);
  return twin ? `${a.title} (${a.date ?? 'no date'})` : a.title;
}

/** Activities by date and time. Ideas without a date come last. */
export function inOrder(plan: Plan) {
  const when = (a: Activity) => (a.date ?? '\uffff') + ' ' + (a.time ?? '');
  return Object.values(plan.activities).sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
}

/** People who are going but share nothing of an equal bill. Custom amounts leave people out on purpose. */
export function withoutShare(plan: Plan, expense: string) {
  const e = plan.expenses[expense]!,
    amounts = Object.values(e.shares).filter(Boolean);
  if (amounts.length < 2 || Math.max(...amounts) - Math.min(...amounts) > 1) return [];
  return Object.entries(plan.activities[e.activity]!.attendance)
    .filter(([id, row]) => row.status === 'confirmed' && !row.disputed && !e.shares[id])
    .map(([id]) => id);
}

/** People who still have to answer a pending proposal. */
export function awaiting(p: Plan['proposals'][number]) {
  return p.item.required.filter((id) => !p.votes.some((v) => v.person === id));
}

export function attention(plan: Plan, amount: (minor: number, currency: string) => string): Attention[] {
  const items: Attention[] = [];
  const activities = Object.values(plan.activities).map((a) => ({ ...a, title: activityLabel(plan, a.id) }));
  const open = plan.proposals.filter((p) => p.state === 'pending');

  for (const a of activities)
    for (const [person, row] of Object.entries(a.attendance))
      if (row.disputed)
        items.push({
          kind: 'conflict',
          activity: a.id,
          people: [person],
          refs: [a.id, ...row.sources],
          text: `${name(plan, person)} has two different replies for ${a.title}: ${said[row.status]} and ${said[row.disputed]}. Check with ${name(plan, person)}.`,
        });
  for (const a of activities) {
    const people = Object.keys(a.attendance).filter((id) => a.attendance[id]!.reconfirm);
    if (people.length)
      items.push({
        kind: 'reconfirm',
        activity: a.id,
        people,
        refs: [a.id],
        text: `${a.title} changed. ${crowd(plan, people)} must confirm again.`,
      });
  }
  for (const p of open) {
    const i = p.item,
      title = activityLabel(plan, i.activity);
    const people = awaiting(p);
    const held = p.dependencies.some((id) => plan.proposals.find((x) => x.id === id)?.state !== 'applied');
    items.push({
      kind: 'approval',
      proposal: p.id,
      activity: i.activity,
      people,
      refs: [p.id, ...p.sources],
      text:
        i.kind === 'attendance'
          ? `${name(plan, i.person)} or the organizer must confirm this change: ${name(plan, i.person)} is ${said[i.after]} for ${title}.`
          : i.kind === 'task'
            ? `${name(plan, i.after)} must accept the task ${plan.tasks[i.task]!.title}.`
            : `${people.includes('organizer') ? 'The organizer' : names(plan, people)} must approve the new cost of ${i.title}.` +
              (held ? ' The attendance change comes first.' : ''),
    });
  }
  // How a request ended, until the organizer has seen it or has sent a new one.
  const latest = (p: Plan['proposals'][number]) =>
    !plan.proposals.some((x) => x.version > p.version && sameSubject(x.item, p.item));
  const refused = (p: Plan['proposals'][number]) => {
    const person = p.votes.find((v) => !v.accept)?.person;
    return p.state === 'declined' && person !== 'organizer' ? person : undefined;
  };
  for (const p of plan.proposals) {
    const i = p.item,
      person = refused(p);
    if (p.seen || (p.state !== 'stale' && !person) || !latest(p)) continue;
    const title = activityLabel(plan, i.activity);
    let text: string | undefined;
    if (i.kind === 'attendance') {
      const row = plan.activities[i.activity]!.attendance[i.person];
      if (person)
        text = `${name(plan, person)} declined this change: ${name(plan, i.person)} is ${said[i.after]} for ${title}.`;
      // Without a reply, or with one that needs a fresh answer, this person is on the list already.
      else if (row && !row.reconfirm && row.status !== i.after)
        text = `This request expired because the plan changed: ${name(plan, i.person)} is ${said[i.after]} for ${title}.`;
    } else if (i.kind === 'task') {
      const { owner, title: task } = plan.tasks[i.task]!;
      if (owner && owner !== i.after)
        text =
          (person
            ? `${name(plan, person)} declined the task ${task}.`
            : `The request to ${name(plan, i.after)} for the task ${task} expired because the plan changed.`) +
          ` ${name(plan, owner)} is still responsible.`;
    } else {
      const bill = plan.expenses[i.expense];
      const agreed =
        bill?.total === i.total &&
        Object.keys({ ...bill.shares, ...i.after }).every(
          (id) => (bill.shares[id] ?? 0) === (i.after[id] ?? 0),
        );
      // The cost followed an attendance change that did not happen, not even without a request.
      const moot = p.dependencies.some((id) => {
        const first = plan.proposals.find((x) => x.id === id);
        if (!first || first.state === 'applied') return false;
        const wanted = first.item;
        return (
          wanted.kind !== 'attendance' ||
          plan.activities[wanted.activity]?.attendance[wanted.person]?.status !== wanted.after
        );
      });
      if (!agreed && !moot)
        text =
          (person
            ? `${name(plan, person)} declined the new cost of ${i.title}.`
            : `The request for the new cost of ${i.title} expired because the plan changed.`) +
          (bill ? ' The agreed shares stay as they are.' : ' The bill is not agreed yet.');
    }
    if (text)
      items.push({
        kind: 'closed',
        proposal: p.id,
        activity: i.activity,
        ...(i.kind === 'split' ? { expense: i.expense } : i.kind === 'task' ? { task: i.task } : {}),
        people: person ? [person] : [],
        refs: [p.id, ...p.sources],
        text,
      });
  }
  for (const e of Object.values(plan.expenses)) {
    if (open.some((p) => p.item.kind === 'split' && p.item.expense === e.id)) continue;
    const a = activities.find((x) => x.id === e.activity)!;
    for (const [person, share] of Object.entries(e.shares)) {
      const row = a.attendance[person];
      if (!share || row?.status !== 'cancelled' || row.disputed) continue;
      items.push({
        kind: 'share',
        expense: e.id,
        activity: a.id,
        people: [person],
        refs: [e.id, a.id],
        text: `${name(plan, person)} is not going to ${a.title} but still pays ${amount(share, e.currency)}${a.title.startsWith(e.title) ? '' : ' for ' + e.title}. Review the split.`,
      });
    }
    const joined = withoutShare(plan, e.id).filter((id) => !plan.left?.[e.id]?.includes(id));
    if (joined.length)
      items.push({
        kind: 'share',
        expense: e.id,
        activity: a.id,
        people: joined,
        refs: [e.id, a.id],
        text: `${crowd(plan, joined)} ${joined.length > 1 ? 'are' : 'is'} going to ${a.title} but ${joined.length > 1 ? 'have' : 'has'} no share${a.title.startsWith(e.title) ? '' : ' of ' + e.title}.`,
      });
  }
  for (const a of activities)
    for (const [person, row] of Object.entries(a.attendance)) {
      const host = plan.participants[person]?.host;
      if (!host || row.status !== 'confirmed' || a.attendance[host]?.status !== 'cancelled') continue;
      items.push({
        kind: 'guest',
        activity: a.id,
        people: [person, host],
        refs: [a.id],
        text: `${name(plan, host)} is not going to ${a.title}, but the guest ${name(plan, person)} is still counted.`,
      });
    }
  for (const t of Object.values(plan.tasks)) {
    if (open.some((p) => p.item.kind === 'task' && p.item.task === t.id)) continue;
    const a = activities.find((x) => x.id === t.activity)!;
    const row = t.owner ? a.attendance[t.owner] : undefined;
    if (t.owner && (row?.status !== 'cancelled' || row.disputed)) continue;
    const no = plan.proposals.find((p) => p.item.kind === 'task' && p.item.task === t.id && refused(p) && latest(p));
    items.push({
      kind: 'owner',
      task: t.id,
      activity: a.id,
      people: t.owner ? [t.owner] : [],
      refs: [t.id],
      text: t.owner
        ? `${name(plan, t.owner)} is responsible for ${t.title} but is not going to ${a.title}. Choose a new owner.`
        : no
          ? `${name(plan, refused(no)!)} declined the task ${t.title}. It still has no owner.`
          : `The task ${t.title} has no owner.`,
    });
  }
  for (const q of plan.questions)
    if (!q.answer)
      items.push({
        kind: 'question',
        people: [q.person],
        refs: [q.person],
        text: `${name(plan, q.person)} has not answered: ${q.question}`,
      });
  for (const p of plan.payments)
    if (p.status === 'reported') {
      const e = plan.expenses[p.expense]!;
      items.push({
        kind: 'payment',
        expense: e.id,
        people: [p.to, p.from],
        refs: [p.source],
        text: `${name(plan, p.to)} must confirm ${amount(p.amount, e.currency)} from ${name(plan, p.from)} for ${e.title}.`,
      });
    }
  for (const a of activities) {
    const people = Object.keys(plan.participants).filter((id) => !a.attendance[id]);
    if (people.length)
      items.push({
        kind: 'reply',
        activity: a.id,
        people,
        refs: [a.id],
        text: `No reply yet for ${a.title}: ${crowd(plan, people)}.`,
      });
  }
  return items;
}
