import { type Activity, type Plan, Problem } from './plan.js';
import { money } from './planning.js';
import { type Preview, simulate } from './proposals.js';

type Changes = Preview['changes'];
const words = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[-_\s]+/gu, ' ')
    .trim();
const only = <T>(matches: T[]) => (matches.length === 1 ? matches[0] : undefined);
const week = 'monday tuesday wednesday thursday friday saturday sunday'.split(' ');

function matchActivity(activities: Activity[], target: string) {
  const title = target.replace(/^the /u, '').replace(/\btaxi\b/gu, 'cab');
  if (!title) return;
  return only(
    activities.filter((a) => {
      const label = words(a.title).replace(/\btaxi\b/gu, 'cab');
      return (' ' + label + ' ').includes(' ' + title + ' ') || words(a.id) === title;
    }),
  );
}

// Infer a missed night only for adjacent, explicitly day-labelled stays.
// Unrelated activities (such as an undated airport ride) stay as agreed.
function arrival(activities: Activity[], person: string, when: string) {
  if (!week.includes(when)) return;
  const previous = week[(week.indexOf(when) + 6) % 7]!;
  const first = matchActivity(activities, previous);
  const next = matchActivity(activities, when);
  if (!first || !next || first.id === next.id) return;
  if (!words(first.title).startsWith(previous + ' ') || !words(next.title).startsWith(when + ' ')) return;
  const stay = (a: Activity) => words(a.title).match(/^(?:\w+) (hotel|stay|room|accommodation)$/u)?.[1];
  if (!stay(first) || stay(first) !== stay(next)) return;
  const confirmed = activities.filter((a) => a.attendance[person]?.status === 'confirmed' && stay(a));
  if (confirmed.length !== 2 || !confirmed.includes(first) || !confirmed.includes(next)) return;
  if (next.attendance[person]?.disputed || next.attendance[person]?.reconfirm) return;
  return first;
}

function interpret(plan: Plan, request: string): Changes | undefined {
  const people = Object.values(plan.participants);
  const activities = Object.values(plan.activities);
  const identify = (name: string) =>
    only(people.filter((p) => words(p.name) === name || words(p.id) === name));
  const parts = request.split(' and ');
  if (parts.length > 2) return;
  const changes: Changes = [];
  const cancellation = /^(.+?) (?:drops? out of|cancels?|skips?|leaves?) (.+)$/u;
  const drop = request.match(cancellation);
  // Distinguish two subjects with one verb from two independent clauses.
  const clauses = drop && !drop[2]!.includes(' and ') ? [request] : parts;
  for (const part of clauses) {
    const cancel = part.match(cancellation);
    if (cancel) {
      const names = cancel[1]!.split(' and ');
      const target = cancel[2]!;
      if (names.length > 1 && identify(cancel[1]!)) return;
      const all = /^(?:the )?trip$/u.test(target);
      const activity = matchActivity(activities, target);
      if (all && activities.some((a) => /\btrip\b/u.test(words(a.title)) || words(a.id) === 'trip')) return;
      if (!all && !activity) return;
      for (const name of names) {
        const person = identify(name);
        if (!person || person.host || people.some((p) => p.host === person.id)) return;
        const targets = all
          ? activities.filter((a) => a.attendance[person.id]?.status === 'confirmed')
          : [activity!];
        if (!targets.length) return;
        for (const a of targets) {
          if (a.attendance[person.id]?.status !== 'confirmed') return;
          changes.push({ kind: 'attendance', person: person.id, activity: a.id, after: 'cancelled' });
        }
      }
      continue;
    }
    const later = part.match(/^(.+?) (?:comes|arrives|joins)(?: on)? (\w+)$/u);
    if (later) {
      const person = identify(later[1]!);
      if (!person || person.host || people.some((p) => p.host === person.id)) return;
      const missed = arrival(activities, person.id, later[2]!);
      if (!missed) return;
      changes.push({ kind: 'attendance', person: person.id, activity: missed.id, after: 'cancelled' });
      continue;
    }
    const handoff = part.match(/^(.+?) (?:checks us in|takes over (?:the )?(.+?))(?: on (\w+))?$/u);
    if (!handoff) return;
    const who = identify(handoff[1]!);
    const title = handoff[2] ?? 'check in';
    const target = handoff[3] ? matchActivity(activities, handoff[3]) : undefined;
    if (!who || who.host || (handoff[3] && !target)) return;
    const task = only(
      Object.values(plan.tasks).filter(
        (t) => words(t.title) === title && (!target || t.activity === target.id),
      ),
    );
    if (!task || task.owner === who.id) return;
    const record = plan.activities[task.activity]!.attendance[who.id];
    if (record?.status !== 'confirmed' || record.disputed || record.reconfirm) return;
    changes.push({ kind: 'task', task: task.id, after: who.id });
  }
  if (!changes.length || changes.length > 100) return;
  for (const change of changes) {
    if (change.kind !== 'attendance') continue;
    const a = plan.activities[change.activity]!;
    if (
      Object.entries(a.attendance).some(
        ([id, r]) => r.disputed || r.reconfirm || (r.status === 'confirmed' && plan.participants[id]?.host),
      )
    )
      return;
    if (
      changes.some(
        (c) => c.kind === 'task' && c.after === change.person && plan.tasks[c.task]?.activity === a.id,
      )
    )
      return;
  }
  return changes;
}

function summarize(plan: Plan, preview: ReturnType<typeof simulate>) {
  const sources = new Set<string>();
  const name = (id: string) => plan.participants[id]!.name;
  const lines = ['Preview only.'];
  for (const { item } of preview.items) {
    const a = plan.activities[item.activity]!;
    sources.add(a.id);
    if (item.kind === 'attendance') {
      lines.push(
        name(item.person) +
          ' would skip ' +
          a.title +
          '. ' +
          name(item.person) +
          ' or the organizer must confirm.',
      );
    } else if (item.kind === 'task') {
      const task = plan.tasks[item.task]!;
      sources.add(task.id);
      lines.push(
        task.title +
          ' would move from ' +
          (item.before ? name(item.before) : 'unassigned') +
          ' to ' +
          name(item.after) +
          ', who must accept.',
      );
    } else {
      sources.add(item.expense);
      const amounts = item.required.map(
        (id) =>
          name(id) +
          ' ' +
          money(item.currency, item.before[id] ?? 0) +
          ' → ' +
          money(item.currency, item.after[id]!),
      );
      lines.push(item.title + ' needs approval for each increase (' + amounts.join(', ') + ').');
    }
  }
  return { answer: [...lines, ...preview.warnings].join(' '), sources: [...sources] };
}

type ScenarioAnswer = {
  answer: string;
  sources: string[];
} & ({ clarification: true } | (Preview & { clarification: false; preview: ReturnType<typeof simulate> }));

export function whatIf(plan: Plan, question: string): ScenarioAnswer | undefined {
  const hypothetical = words(question).match(/^(?:what if|suppose|simulate) (.+?)\??$/u);
  if (!hypothetical) return;
  const clarify = {
    answer: 'Which confirmed participant and activity or task should I use for the preview?',
    sources: [] as string[],
    clarification: true as const,
  };
  const changes = interpret(plan, hypothetical[1]!.trim());
  if (!changes) return clarify;
  try {
    const preview = simulate(plan, { revision: plan.revision, changes });
    return { ...summarize(plan, preview), clarification: false, revision: plan.revision, changes, preview };
  } catch (e) {
    if (e instanceof Problem && ['duplicate_change', 'resolve_attendance_first'].includes(e.code))
      return clarify;
    throw e;
  }
}
