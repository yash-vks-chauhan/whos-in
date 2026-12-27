import { activityLabel, name } from './attention.js';
import { type Activity, holdsPlace, type Plan, Problem } from './plan.js';
import { money } from './planning.js';
import { type Preview, simulate } from './proposals.js';
import { type Days, daysIn, fold, key, list, onDay, subjectOf } from './wording.js';

type Changes = Preview['changes'];
/** The question cannot be previewed yet. The message says what to clear up. */
class Unclear extends Error {}

const spaced = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[-_\s]+/gu, ' ')
    .trim();
const opening = /^(?:what (?:if|happens (?:if|when)|would happen if)|suppose(?: that)?|simulate|if) (.+?)[?.! ]*$/iu;
// "How much would Neha pay if Aman skips Friday?", but not "Do you know if Aman is coming?"
const trailing = /^(?:how much|who|what)\b(?=.*\b(?:would|will|pays?|owes?|costs?|shares?)\b)(?!.*\b(?:know|sa(?:y|ys|id)|tell|ask\w*|check|sure)\b).* if (.+?)[?.! ]*$/iu;
// "isn't coming", "won't make it" and "cannot join" all mean "skips".
const declines =
  /(?:\s|['’])(?:s|is|are|does|do|did|will|would|can|could|wo|ca) ?(?:not|n['’]?t) (?:come|coming|join|joining|attend|attending|go|going|make it|show up|be there|stay|staying)(?: (?:to|on|for|at))?(?= |$)/giu;

const cancels =
  /^(?:(leaves?)|drops?(?: out)?|pulls? out|backs? out|opts? out|cancels?|skips?|miss(?:es)?)(?: of)?(?: (.+))?$/u;
const comes = /^(?:comes?|arrives?|joins?|returns?)(?: back)?(?: (?:on|for|to|at))?(?: (.+))?$/u;
const takes = /^(?:checks? us in|(?:takes? over|handles?) (.+?))(?: on (.+))?$/u;

type Clause = { people: string[]; verb: 'cancel' | 'come' | 'take'; targets: string[]; leaves?: boolean };

/** The person a clause starts with. The longest saved name wins. */
function subject(plan: Plan, words: string[]) {
  const found = Object.values(plan.participants).flatMap((p) =>
    [fold(p.name), fold(p.id), fold(p.name).split(' ')[0]!].flatMap((form, i) => {
      const parts = form.split(' ');
      return form && parts.every((w, j) => words[j] === w)
        ? [{ id: p.id, size: parts.length, exact: i < 2 }]
        : [];
    }),
  );
  const size = Math.max(0, ...found.map((f) => f.size));
  const longest = found.filter((f) => f.size === size);
  const chosen = longest.some((f) => f.exact) ? longest.filter((f) => f.exact) : longest;
  const ids = [...new Set(chosen.map((f) => f.id))];
  if (ids.length > 1)
  {
    const called = [...new Set(ids.map((id) => name(plan, id)))];
    throw new Unclear(
      called.length > 1
        ? `Do you mean ${called.join(' or ')}? Use the full name.`
        : `More than one person is called “${called[0]}”. I can’t tell which one you mean.`,
    );
  }
  const guests = Object.values(plan.participants).filter((p) => p.host === ids[0]);
  if (size && words[size] === 's' && words[size + 1] === 'guest' && guests.length === 1)
    return { id: guests[0]!.id, size: size + 2 };
  return { id: ids[0], size };
}

/** Joins the words of saved titles, so "Movie and dinner" is not read as two things. */
function keepTitles(plan: Plan, text: string) {
  const titles = [...Object.values(plan.activities), ...Object.values(plan.tasks)]
    .map((x) => spaced(x.title))
    .filter((t) => /,| and /iu.test(t))
    .sort((a, b) => b.length - a.length);
  for (const t of titles) {
    const pattern = new RegExp(t.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'giu');
    text = text.replace(pattern, (found) => found.replace(/,| (?=and )|(?<= and) /giu, '·'));
  }
  return text;
}
/** "Aman and Neha skip Friday and Priya checks us in" has two clauses. */
function read(plan: Plan, request: string, quote: (words: string) => string) {
  const clauses: Clause[] = [];
  let waiting: string[] = [];
  for (const part of request.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu)) {
    const words = fold(part).split(' ').filter(Boolean);
    if (!words.length) continue;
    const { id, size } = subject(plan, words);
    const rest = words.slice(size).join(' ');
    if (id && !rest) {
      waiting.push(id);
      continue;
    }
    const last = clauses.at(-1);
    // "If Aman skips Friday, who pays more?" The preview answers the second half.
    if (last && !waiting.length && /^(?:who|what|how|which|then|does|do|will|is|are)\b/u.test(words.join(' '))) break;
    const cancel = rest.match(cancels),
      come = rest.match(comes),
      take = rest.match(takes);
    if (!cancel && !come && !take) {
      // "skips Friday and Saturday" names a second activity for the same verb.
      if (!id && !waiting.length && last?.verb === 'cancel') {
        last.targets.push(rest);
        continue;
      }
      const verb = rest.search(/ (?:drop|pull|back|opt|cancel|skip|miss|come|arrive|join|return|check|take|handle)/u);
      if (!id && verb > 0 && !/\b(?:or|not|t|everyone|everybody|nobody|we|they|i|he|she|it|the|is|are|was|does|do|did|gets?|might|may|could|would|will|should|only|never)\b/u.test(rest.slice(0, verb)))
        throw new Unclear(`I can’t find ${quote(rest.slice(0, verb))} in this plan.`);
      throw new Unclear('');
    }
    // "Aman skips Friday and cancels the cab" is about Aman twice.
    const people = id || waiting.length ? [...waiting, ...(id ? [id] : [])] : (last?.people ?? []);
    if (!people.length) throw new Unclear('');
    waiting = [];
    clauses.push({
      people,
      verb: cancel ? 'cancel' : come ? 'come' : 'take',
      targets: take ? [take[1] ?? 'check in', take[2] ?? ''] : [(cancel?.[2] ?? come?.[1] ?? '').trim()],
      leaves: !!cancel?.[1],
    });
  }
  if (waiting.length || !clauses.length) throw new Unclear('');
  return clauses;
}

const dayOf = (a: Activity): Days => {
  const title = daysIn(a.title),
    date = daysIn(a.date ?? '');
  // The organizer's own words win if a title and a date disagree.
  return {
    week: title.week.size ? title.week : date.week,
    dates: new Set([...title.dates, ...date.dates]),
    labels: [],
  };
};
/** Rows whose title has every word of the request. A complete title wins. */
function titled<T>(rows: T[], words: string[], title: (row: T) => string) {
  const same = rows.filter((row) => subjectOf(title(row)).join(' ') === words.join(' '));
  if (words.length && same.length) return same;
  const within = (some: string[]) =>
    rows.filter((row) => {
      const own = new Set(subjectOf(title(row)));
      return some.every((w) => own.has(w));
    });
  const all = within(words);
  return all.length
    ? all
    : within(words.filter((w) => !/^(?:night|evening|morning|afternoon|event|plan|booking)$/u.test(w)));
}
const nights =
  /\b(?:hotel|stay|room|accommodation|hostel|villa|resort|homestay|guesthouse|cottage|camp|airbnb)$/u;
const overnight = (a: Activity) =>
  nights.test(
    subjectOf(a.title)
      .filter((w) => w !== 'night' && !/^\d+$/u.test(w))
      .join(' '),
  );
/** The thing a target names. Empty when it names only a day. */
const thing = (target: string) => subjectOf(target).filter((w) => !/^(?:today|tonight|tomorrow)$/u.test(w));
const calendar = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/u.test(s) ? s : undefined);

function interpret(plan: Plan, request: string, today?: string): Changes {
  const text = spaced(request);
  const quote = (words: string) => {
    const at = text.toLowerCase().indexOf(words);
    return '“' + (at < 0 ? words : text.slice(at, at + words.length)) + '”';
  };
  const activities = Object.values(plan.activities);
  const title = (a: Activity) => activityLabel(plan, a.id);
  const matching = (target: string) => {
    const byId = activities.filter((a) => key(a.id) === key(target));
    if (byId.length) return byId;
    const asked = daysIn(target, today);
    const timed = asked.week.size || asked.dates.size;
    const pool = timed ? activities.filter((a) => onDay(asked, dayOf(a))) : activities;
    return titled(pool, thing(target), (a) => a.title);
  };
  const pick = (target: string, person: string) => {
    const found = matching(target);
    if (found.length === 1) return found[0]!;
    if (!target && found.length) throw new Unclear(`Which activity do you mean for ${name(plan, person)}?`);
    throw new Unclear(
      found.length
        ? `${quote(target)} matches ${list(found.map(title), 5)}. Name one of them.`
        : `I can’t find ${quote(target)} in this plan.`,
    );
  };
  const settled = (a: Activity, person: string) => {
    if (a.attendance[person]?.disputed)
      throw new Unclear(`${name(plan, person)} has two different replies for ${title(a)}. Resolve them first.`);
    return a.attendance[person];
  };

  const changes: Changes = [];
  const clauses = read(plan, keepTitles(plan, text.replace(declines, ' skips')), quote);
  const cancelling = new Set(clauses.flatMap((c) => (c.verb === 'cancel' ? c.people : [])));
  const cancel = (person: string, a: Activity) => {
    // Nobody can tell from the question whether a guest would still come alone.
    const guest = Object.values(plan.participants).find((p) => {
      if (p.host !== person || cancelling.has(p.id)) return false;
      const row = a.attendance[p.id];
      return row ? row.status !== 'cancelled' : !activities.some((x) => x.attendance[p.id]);
    });
    if (guest)
      throw new Unclear(
        `${guest.name} is a guest of ${name(plan, person)}. Name both if both skip ${title(a)}, or change ${name(plan, person)} under People.`,
      );
    changes.push({ kind: 'attendance', person, activity: a.id, after: 'cancelled' });
  };

  for (const { people, verb, targets, leaves } of clauses) {
    if (verb === 'take') {
      const who = people[0]!;
      const [work, day] = targets as [string, string];
      const days = daysIn(day, today);
      const open = Object.values(plan.tasks).filter(
        (t) => !day || onDay(days, dayOf(plan.activities[t.activity]!)),
      );
      const found = titled(open, subjectOf(work), (t) => t.title);
      if (people.length > 1) throw new Unclear('One person is responsible for a task. Name only one.');
      if (found.length !== 1)
        throw new Unclear(
          found.length
            ? `More than one task matches ${quote(work)}. Use the full name of the task.`
            : `I can’t find the task ${quote(work)}${day ? ' on ' + day.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : ''}.`,
        );
      const task = found[0]!;
      if (task.owner === who) throw new Unclear(`${name(plan, who)} already has ${task.title}.`);
      const a = plan.activities[task.activity]!;
      const row = settled(a, who);
      if (row?.status !== 'confirmed' || row.reconfirm || plan.participants[who]!.host)
        throw new Unclear(`${name(plan, who)} has not confirmed ${title(a)}, so cannot take ${task.title} yet.`);
      changes.push({ kind: 'task', task: task.id, after: who });
      continue;
    }
    for (const person of people) {
      const who = name(plan, person);
      if (verb === 'cancel') {
        for (const target of targets) {
          const words = thing(target);
          const whole =
            words.length > 0 &&
            words.every((w) => /^(?:whole|entire|trip|everything)$/u.test(w) || subjectOf(plan.title).includes(w)) &&
            !activities.some((a) => words.some((w) => subjectOf(a.title).includes(w)));
          if (whole) {
            const going = activities.filter((a) => holdsPlace(settled(a, person)));
            if (!going.length) throw new Unclear(`${who} has not confirmed anything in this plan.`);
            for (const a of going) cancel(person, a);
            continue;
          }
          // Somebody who "leaves Friday" may still be there on Friday.
          if (leaves && !words.length)
            throw new Unclear(`Does ${who} skip that day or travel home on it? Say “${who} skips …” with the activity.`);
          const every = target.match(/^(both|all)(?: of)? (.+)$/u);
          // "Both nights" means the places where people sleep, not the cab.
          const sleeping = !!every && thing(every[2]!).join(' ') === 'night';
          const found = every
            ? matching(every[2]!).filter((a) => !sleeping || overnight(a))
            : [pick(target, person)];
          if (every && found.length < 2) throw new Unclear(`I can’t find ${quote(target)} in this plan.`);
          if (every?.[1] === 'both' && found.length > 2)
            throw new Unclear(`More than two activities match ${quote(target)}. Name the ones that ${who} would skip.`);
          for (const a of found) {
            if (settled(a, person)?.status === 'cancelled')
              throw new Unclear(`${who} is already not going to ${title(a)}.`);
            cancel(person, a);
          }
        }
        continue;
      }
      const target = targets[0]!;
      const here = matching(target);
      const nightsHere = here.filter(overnight);
      const next = !thing(target).length && nightsHere.length === 1 ? nightsHere[0]! : pick(target, person);
      const row = settled(next, person);
      if (!holdsPlace(row)) {
        changes.push({ kind: 'attendance', person, activity: next.id, after: 'confirmed' });
        continue;
      }
      if (row!.reconfirm) throw new Unclear(`${who} must confirm ${title(next)} again first. Its details changed.`);
      if (thing(target).length || !overnight(next))
        throw new Unclear(`${who} is already going to ${title(next)}. Name the activity that ${who} would skip.`);
      // Arriving later misses the nights before. It says nothing about later plans.
      const arrival = calendar(next.date);
      const [weekday] = dayOf(next).week;
      const before = (a: Activity) => {
        const date = calendar(a.date);
        if (arrival && date) return date < arrival;
        return weekday !== undefined && dayOf(a).week.has((weekday + 6) % 7);
      };
      const missed = activities.filter((a) => a.id !== next.id && a.attendance[person]?.status !== 'cancelled' && before(a));
      const skipped = missed.filter((a) => overnight(a) && holdsPlace(settled(a, person)));
      const other = missed.filter((a) => !skipped.includes(a));
      if (!skipped.length)
        throw new Unclear(`${who} is already going to ${title(next)}. Name the activity that ${who} would skip.`);
      if (other.length)
        throw new Unclear(
          `${who} may also miss ${list(other.map(title), 5)}. Name every activity that ${who} skips, for example “${who} skips ${list([...skipped, ...other].map(title), 5)}”.`,
        );
      for (const a of skipped) cancel(person, a);
    }
  }
  for (const c of changes) {
    if (c.kind !== 'attendance') continue;
    const a = plan.activities[c.activity]!;
    for (const person of Object.keys(a.attendance)) settled(a, person);
    const task = changes.find(
      (t) => t.kind === 'task' && t.after === c.person && plan.tasks[t.task]!.activity === a.id,
    );
    if (task && c.after === 'cancelled')
      throw new Unclear(
        `${name(plan, c.person)} cannot skip ${title(a)} and take a task there at the same time.`,
      );
  }
  if (!changes.length || changes.length > 100) throw new Unclear('');
  return changes;
}

function summarize(plan: Plan, preview: ReturnType<typeof simulate>) {
  const sources = new Set<string>();
  const lines = ['Preview only.'];
  for (const { item } of preview.items) {
    sources.add(item.activity);
    if (item.kind === 'attendance') {
      const who = name(plan, item.person);
      lines.push(
        `${who} would ${item.after === 'confirmed' ? 'join' : 'skip'} ${activityLabel(plan, item.activity)}. ${who} or the organizer must confirm.`,
      );
    } else if (item.kind === 'task') {
      const task = plan.tasks[item.task]!;
      sources.add(task.id);
      lines.push(
        `${task.title} would move from ${item.before ? name(plan, item.before) : 'unassigned'} to ${name(plan, item.after)}, who must accept.`,
      );
    } else {
      sources.add(item.expense);
      const amounts = item.required.map(
        (id) =>
          `${name(plan, id)} ${money(item.currency, item.before[id] ?? 0)} → ${money(item.currency, item.after[id] ?? 0)}`,
      );
      lines.push(`${item.title} needs approval for each increase (${amounts.join(', ')}).`);
    }
  }
  return { answer: [...lines, ...preview.warnings].join(' '), sources: [...sources] };
}

type ScenarioAnswer = {
  answer: string;
  sources: string[];
} & ({ clarification: true } | (Preview & { clarification: false; preview: ReturnType<typeof simulate> }));

/** A question this plan can answer, so the hint never names something that does not exist. */
function example(plan: Plan) {
  for (const a of Object.values(plan.activities)) {
    const going = Object.keys(a.attendance).find(
      (id) => a.attendance[id]!.status === 'confirmed' && !Object.values(plan.participants).some((p) => p.host === id),
    );
    if (going) return ` For example: “What if ${name(plan, going)} skips ${activityLabel(plan, a.id)}?”`;
  }
  return ' Someone must confirm an activity first.';
}

export function whatIf(plan: Plan, question: string, today?: string): ScenarioAnswer | undefined {
  const hypothetical = spaced(question).match(opening) ?? spaced(question).match(trailing);
  if (!hypothetical) return;
  try {
    const changes = interpret(plan, hypothetical[1]!, today);
    const preview = simulate(plan, { revision: plan.revision, changes });
    return { ...summarize(plan, preview), clarification: false, revision: plan.revision, changes, preview };
  } catch (e) {
    if (!(e instanceof Unclear) && !(e instanceof Problem)) throw e;
    const reason = e instanceof Unclear ? e.message : '';
    // "If dinner moves, when is it?" is an ordinary question.
    if (!reason && /^if /iu.test(spaced(question))) return;
    return {
      answer:
        reason ||
        'I can preview who skips or joins an activity and who takes over a task. Name the person and the activity or task.' +
          example(plan),
      sources: [],
      clarification: true,
    };
  }
}
