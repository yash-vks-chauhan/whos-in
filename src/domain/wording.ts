// Works out what a typed question refers to: people, days and saved items.
// Everything here is plain text matching. It never guesses a person or a day.

export const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export const has = (s: string, phrase: string) =>
  !!phrase && (' ' + key(s) + ' ').includes(' ' + key(phrase) + ' ');
/** Like key, and "Zoe" also finds "Zoë". */
export const fold = (s: string) =>
  key(s.normalize('NFKD').replace(/([a-z])\p{Mn}+/giu, '$1').normalize('NFC'));
const wordSet = (text: string) => new Set(text.trim().split(/\s+/u));

// Words that shape a question. They never name something in the plan.
const grammar = wordSet(`
  a about again all already also am an and any are aren as at be been before being by can could couldn d did didn do
  does doesn doing don done for from had has hasn have haven he her here him his how i if in into is isn it its just let
  like ll m many may me might more most much my no nor not now of off on only or our out over please re s shall she
  should so still such t than that the their them then there these they this those to too under until up us ve very was
  wasn we were weren what when where which who whom whos whose why will with won would wouldn yes yet you your
  ask answer answered answers approve approved approves arrange arranged arranges arranging attend attended attending
  attends begin begins book booked books bring bringing brings buy buying buys cancel cancelled canceled cancels
  cancelling change changed changes charge come comes coming comming confirm confirmed confirms reconfirm cover covered covers decide
  decided decline declined end ends find follow get gets getting give given go goes going gone gonna handle handled handles
  handling happen happening happens join joined joining joins keep kept know leave leaves leaving left list look make
  makes making meet meeting meets missing move moved need needed needs organise organised organises organising organize
  organized organizes organizing owe owed owes owing paid pay paying pays remain remaining replied replies reply
  respond responded review said saw say says see seen send sent settle settled share shared shares show skip skipped
  skipping skips spend spending spends spent split start started starts stay staying take taken takes taking tell think
  travel travelling wait waiting want wants work works
  arrive arrives arriving back both due each either finish home neither per reach return returning
  aa aana aaj aur ayega aayega aayenge aaenge aaega baje dena dene hai hain hua ho hoga jaa ja jayega jayenge kab kahan
  karega karna karo kaun kidhar kisko kitna kitne ko ke ki ka kya kyun main mai mein mera meri nahi nahin raha rahe rahi
  se tak ya
`);
// Everyday nouns that apply to any plan, so they never point at one item.
const general = wordSet(`
  activities activity address amount anybody anyone approval approvals attendance balance balances bill bills booking
  bookings budget cash clash clashes conflict conflicts cost costs date dates day days deadline deadlines debt debts decision
  decisions destination detail details else equal equally event events everybody everyone everything expense expenses
  few folks friend friends group guest guests guys half headcount hisaab hisab hissa info information issue issues
  kharcha last later least list location lot map maybe meeting members minute moment money month months most name names next
  night nights nobody note notes number numbers one ones open option options order others outstanding owner owners paisa
  paise part participant participants payer payment payments pending people person persons place places plan
  planned plans point possible preference preferences price prices problem problems question questions real reason reasons
  receipt receipts refund refunds reminder rest right rsvp rsvps schedule seat seats somebody someone something spot
  spots status stuff sum summary sure task tasks team thing things time times today todo todos tomorrow tonight total
  totals trip trips two three unassigned venue venues vote votes way week weekend weeks whole year years yesterday
  afternoon evening midnight morning noon early late soon far near good ready responsible charge first second third
  itinerary agenda programme program final absent unsure uncertain undecided tentative unconfirmed withdrawn withdrew
  drop dropped dropping drops opted backed pulled bailed available unavailable busy free vegetarian vegan veg diet allergy
  allergies allergic headed assigned complete completed finished pickup unanswered unresolved unpaid
`);
const plain = (word: string) => grammar.has(word) || general.has(word) || /^\d/u.test(word);

const week: Record<string, number> = {};
for (const [i, names] of [
  'sun sunday ravivaar ravivar itvaar itvar',
  'mon monday somvaar somvar',
  'tue tues tuesday mangalvaar mangalvar',
  'wed weds wednesday budhvaar budhvar',
  'thu thur thurs thursday guruvaar guruvar',
  'fri friday shukravaar shukravar',
  'sat saturday shanivaar shanivar',
].entries())
  for (const name of names.split(' ')) week[name] = i;
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const short = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = /\b(\d{4}) (\d{2}) (\d{2})\b/gu;
const written = new RegExp(
  '\\b(?:(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (' + months + ')|(' + months + ') (\\d{1,2})(?:st|nd|rd|th)?)\\b',
  'gu',
);
const real = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : undefined;
};
const stamp = (month: number, day: number) => month + '-' + day;

export type Days = { week: Set<number>; dates: Set<string>; labels: string[] };

/**
 * Weekdays and calendar dates in a text. A full date also gives its weekday.
 * `today` (YYYY-MM-DD) makes "today" and "tomorrow" count as dates.
 */
export function daysIn(text: string, today?: string): Days {
  const found: Days = { week: new Set(), dates: new Set(), labels: [] };
  let q = key(text);
  const date = (year: number | undefined, month: number, day: number, label: string) => {
    if (!real(year ?? 2028, month, day)) return;
    found.dates.add(stamp(month, day));
    found.labels.push(label);
    if (year) found.week.add(real(year, month, day)!.getUTCDay());
  };
  q = q.replace(iso, (all, y: string, m: string, d: string) => {
    date(Number(y), Number(m), Number(d), all.replaceAll(' ', '-'));
    return ' ';
  });
  q = q.replace(written, (all, d1?: string, m1?: string, m2?: string, d2?: string) => {
    const month = short.indexOf((m1 ?? m2)!.slice(0, 3)) + 1;
    date(undefined, month, Number(d1 ?? d2), all.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase()));
    return ' ';
  });
  for (const word of q.split(' ')) {
    const day = Object.hasOwn(week, word) ? week[word] : undefined;
    if (day !== undefined && !found.week.has(day)) {
      found.week.add(day);
      found.labels.push(dayNames[day]!);
    }
    const ahead = { today: 0, tonight: 0, aaj: 0, tomorrow: 1 }[word];
    if (ahead !== undefined && today) {
      const next = new Date(today + 'T00:00:00Z');
      next.setUTCDate(next.getUTCDate() + ahead);
      found.dates.add(stamp(next.getUTCMonth() + 1, next.getUTCDate()));
      found.labels.push(word);
    }
  }
  return found;
}
const dayWord = (word: string) =>
  Object.hasOwn(week, word) || new RegExp('^(?:' + months + ')$', 'u').test(word);
/** The words that name a thing, without its day: "the Friday night taxi" is "night cab". */
export const subjectOf = (text: string) =>
  terms(key(text).replace(iso, ' ').replace(written, ' '))
    .replace(/\bcheck (in|out)\b/gu, 'check$1')
    .split(' ')
    .filter((w) => w && !dayWord(w) && !/^(?:the|our|a|an|on|at|to|for|of|in)$/u.test(w))
    .map(singular);
/** Whether an item takes place on any of the days in a question. */
export function onDay(asked: Days, item: Days) {
  // A calendar date is more precise than the weekday that came with it.
  if (asked.dates.size && item.dates.size) return [...asked.dates].some((d) => item.dates.has(d));
  return [...asked.week].some((d) => item.week.has(d));
}

const singular = (word: string) => (word.length > 3 ? word.replace(/(?<!s)s$/u, '') : word);
const terms = (text: string) =>
  fold(text)
    .replace(/\btaxis?\b/gu, 'cab')
    .replace(/\bcheckin\b/gu, 'check in')
    .replace(/\bcheckout\b/gu, 'check out');

/**
 * The thing a question asks about when it is not a person, a day or an
 * everyday word: "dinner" in "Who is coming to the dinner?".
 */
export function topic(question: string, names: Iterable<string> = []) {
  const skip = new Set([...names].flatMap((n) => fold(n).split(' ')));
  const words = fold(question)
    .replace(/\bcheck (in|out)\b/gu, 'check$1')
    .split(' ');
  // A topic follows an article, a preposition or a verb such as "bringing".
  const lead =
    /^(?:the|our|if|for|to|at|about|is|are|was|a|an|with|from|during|after|before|of|this|that|coming|joining|attending|skipping|bringing|handling|booking|buying|arranging|organizing|organising|bring|handle|book|buy|arrange|did|does)$/u;
  for (let i = 1; i < words.length; i++) {
    if (!lead.test(words[i - 1]!)) continue;
    const phrase: string[] = [];
    for (let j = i; j < words.length; j++) {
      const word = words[j]!;
      if (grammar.has(word) || skip.has(word)) break;
      phrase.push(word);
    }
    const named = phrase.filter((w) => !plain(w) && !dayWord(w));
    if (named.length) return named.join(' ').replace(/\bcheck(in|out)\b/gu, 'check-$1');
  }
}

/**
 * Finds the saved items a question means. With no hint every item applies.
 * `missing` holds the words that match nothing, so the caller can say so
 * instead of answering about something else. `other` holds the items that have
 * these words on another day.
 */
export function locate<T>(
  rows: T[],
  question: string,
  title: (row: T) => string,
  options: {
    also?: (row: T) => string;
    days?: (row: T) => Days;
    names?: string[];
    today?: string;
    /** Words that many titles have, such as "bill". They find nothing on their own. */
    generic?: RegExp;
  } = {},
): { rows: T[]; missing?: string; other?: T[] } {
  const asked = daysIn(question, options.today);
  let pool = rows;
  if (rows.length && (asked.week.size || asked.dates.size)) {
    const day = options.days ?? ((row: T) => daysIn(title(row)));
    pool = rows.filter((row) => onDay(asked, day(row)));
  }
  const query = new Set(
    terms(question)
      .split(' ')
      .filter((w) => !dayWord(w))
      .map(singular),
  );
  const wordsIn = (text: string) => {
    const words = terms(text)
      .split(' ')
      .filter((w) => (w.length > 2 || /^\d+$/u.test(w)) && !dayWord(w) && !/^(?:the|and|for|our|from|with)$/u.test(w));
    const telling = words.filter((w) => !options.generic?.test(w));
    return telling.length ? telling : words;
  };
  const score = (text: string, query: Set<string>) => {
    const words = wordsIn(text);
    return words.length && words.every((w) => query.has(singular(w)))
      ? 100 + words.length
      : words.filter((w) => query.has(singular(w))).length;
  };
  const nothing = (missing: string) => {
    const other = pool.length < rows.length ? rows.filter((row) => score(title(row), query)) : [];
    return { rows: [], missing, ...(other.length ? { other } : {}) };
  };
  if (rows.length && !pool.length) return nothing(asked.labels.join(' and '));
  // "Goa" in a plan called "Goa weekend" means the whole plan, not one stop.
  const whole = new Set((options.names ?? []).flatMap((n) => terms(n).split(' ')).map(singular));
  const narrow = new Set([...query].filter((w) => !whole.has(w)));
  for (const [text, words] of [
    [title, query],
    [options.also, narrow],
  ] as const) {
    if (!text) continue;
    const ranked = pool.map((row) => ({ row, score: score(text(row), words) }));
    const best = Math.max(0, ...ranked.map((r) => r.score));
    if (!best) continue;
    const found = ranked.filter((r) => r.score === best).map((r) => r.row);
    // "Dinner and brunch" are two items, even if only one of them is called just that.
    if (/\b(?:and|or|aur|plus)\b|[,&]/iu.test(question)) {
      const used = new Set(found.flatMap((row) => wordsIn(text(row))).map(singular));
      const fresh = new Set([...words].filter((w) => !used.has(w)));
      const next = pool.filter((row) => !found.includes(row)).map((row) => ({ row, score: score(text(row), fresh) }));
      const second = Math.max(0, ...next.map((r) => r.score));
      if (second) found.push(...next.filter((r) => r.score === second).map((r) => r.row));
    }
    return { rows: pool.filter((row) => found.includes(row)) };
  }
  const missing = rows.length ? topic(question, options.names) : undefined;
  return missing ? nothing(missing) : { rows: pool };
}

type Found = { ids: string[]; unclear?: string[] };
/**
 * People named in a question. The longest saved name wins, so "Sam K" never
 * means Sam. A first name counts when only one person has it.
 */
export function mentions(question: string, names: Record<string, string>): Found {
  const words = fold(question).split(' ');
  const typed = question.normalize('NFC').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  // A name such as Will, May or Bill is also an everyday word. Count it only
  // when it is written as a name, and not as the first word of the question.
  const everyday = (phrase: string) =>
    plain(phrase) || dayWord(phrase) || ['will', 'may', 'bill', 'mark'].includes(phrase);
  // "on Friday" and "the Friday hotel" name the day, even if a person is called Friday.
  const timed = (i: number, phrase: string) =>
    dayWord(phrase) && /^(?:on|in|the|this|next|last|every|by|until|till|for|from|to|of|since|before|after|\d+)$/u.test(words[i - 1] ?? '');
  const written = (phrase: string) =>
    !everyday(phrase) ||
    typed.some((w, i) => i > 0 && fold(w) === phrase && w[0] !== w[0]!.toLowerCase());
  type Match = { id: string; start: number; size: number; exact: boolean };
  const matches: Match[] = [];
  const look = (id: string, phrase: string, exact: boolean) => {
    const parts = phrase.split(' ');
    if (!phrase || !written(phrase)) return;
    for (let i = 0; i + parts.length <= words.length; i++)
      if (parts.every((p, j) => words[i + j] === p) && !timed(i, phrase))
        matches.push({ id, start: i, size: parts.length, exact });
  };
  for (const [id, name] of Object.entries(names)) {
    look(id, fold(name), true);
    look(id, fold(id), true);
    const first = fold(name).split(' ');
    if (first.length > 1 && first[0]!.length > 1) look(id, first[0]!, false);
  }
  const ids: string[] = [];
  for (let i = 0; i < words.length; ) {
    const here = matches.filter((m) => m.start === i);
    if (!here.length) {
      i++;
      continue;
    }
    const size = Math.max(...here.map((m) => m.size));
    const longest = here.filter((m) => m.size === size);
    const chosen = longest.some((m) => m.exact) ? longest.filter((m) => m.exact) : longest;
    const people = [...new Set(chosen.map((m) => m.id))];
    if (people.length > 1) return { ids: [], unclear: people };
    if (!ids.includes(people[0]!)) ids.push(people[0]!);
    i += size;
  }
  return { ids };
}

/** "Aman, Neha and Priya", or a count once a list gets long. */
export function list(names: string[], most = 8) {
  if (names.length > most) return names.slice(0, most - 1).join(', ') + ' and ' + (names.length - most + 1) + ' more';
  return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
}
