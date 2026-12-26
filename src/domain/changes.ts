import { resolveIdentity, type Chat } from '../chat.js';
import type { Plan } from './plan.js';
import type { Preview } from './proposals.js';

const day = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const switchDays = new RegExp(
  '^' +
    day +
    '(?: night)? (?:nahi|nahin|no)[, ]+ *' +
    day +
    '(?: (?:hi|only))? (?:aaunga|aaungi|aunga|aungi|aana hai)$',
  'iu',
);
const stayOnly = new RegExp(
  '^(?:i(?: am|[’\\x27]m) )?(?:only staying|staying only) ' + day + '(?: night)?(?: now)?$',
  'iu',
);

// Single follow-up from a different app, with no invitation in that excerpt.
// Restrict inference to the person's two agreed nights, never travel or meals.
export function changeOfStay(plan: Plan, chat: Chat, people: Record<string, string>) {
  const result: { changes: Preview['changes']; sources: string[]; review: string[] } = {
    changes: [],
    sources: [],
    review: [],
  };
  const [m] = chat.messages;
  if (chat.messages.length !== 1 || !m || m.replyTo) return result;
  const normalized = m.text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '');
  const pair = switchDays.exec(normalized),
    only = stayOnly.exec(normalized);
  if (!pair && !only) return result;
  const ids = resolveIdentity(chat);
  const person = people[ids.speakers.get(m.id)!];
  if (!person) {
    result.review.push(m.id);
    return result;
  }
  const stays = Object.values(plan.activities).filter(
    (a) =>
      a.attendance[person]?.status === 'confirmed' &&
      /\b(?:stay|hotel|accommodation|hostel|room|lodging)\b/i.test(a.title),
  );
  const dated = stays.map((a) => {
    const days=new Set<string>(
      (a.title + ' ' + (a.date ?? '')).toLowerCase().match(new RegExp('\\b' + day + '\\b', 'g')) ?? [],
    );
    if(a.date&&/^\d{4}-\d{2}-\d{2}$/.test(a.date)){
      const date=new Date(a.date+'T00:00:00Z');
      if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==a.date)days.clear();
      else days.add(date.toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'}).toLowerCase());
    }
    return {a,days};
  });
  const keep = pair?.[2] ?? only?.[1];
  const remaining = dated.filter((x) => x.days.has(keep!));
  const departed = dated.filter((x) => !x.days.has(keep!));
  if (
    stays.length !== 2 ||
    dated.some((x) => x.days.size !== 1 || x.a.attendance[person]?.disputed || x.a.attendance[person]?.reconfirm) ||
    remaining.length !== 1 ||
    departed.length !== 1 ||
    (pair && !departed[0]!.days.has(pair[1]!))
  ) {
    result.review.push(m.id);
    return result;
  }
  result.changes.push({ kind: 'attendance', person, activity: departed[0]!.a.id, after: 'cancelled' });
  result.sources.push(m.id);
  return result;
}
