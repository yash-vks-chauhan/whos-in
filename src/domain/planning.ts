import { resolveIdentity, type Chat } from '../chat.js';
import type { Roster } from '../roster.js';
import { daysIn, has, key, list, locate, mentions, topic } from './wording.js';

export type Fact = {
  kind: string;
  value: string;
  participant: string;
  sources: string[];
  owner?: string;
  deadline?: string;
  activity?: string;
  /** Saved activity ID. Two activities can share a title. */
  activityId?: string;
  alternatives?: string[];
  uncertain?: boolean;
};

// The caller supplies only records visible to the person asking. Never infer
// an agreed value or a financial commitment from a chat excerpt.
export type QuestionContext = {
  /** Plan title. Its words mean the whole plan, never one activity. */
  title?: string;
  /** Date in the plan's time zone (YYYY-MM-DD), for "today" and "tomorrow". */
  today?: string;
  chat?: Chat;
  excerpts?: Record<string, string>;
  balances?: Record<string, Record<string, number>>;
  balanceSources?: string[];
  names?: Record<string, string>;
  roster?: Roster;
  /** Replies that cannot be counted yet, by activity ID and person, with the reason. */
  checks?: Record<string, Record<string, string>>;
  /** People without any reply, by activity ID. */
  unanswered?: Record<string, string[]>;
  facts?: Fact[];
  agreed?: Fact[];
  decisions?: Array<{ text: string; sources: string[] }>;
  expenses?: Array<{
    title: string;
    currency: string;
    amount: number;
    shares?: Record<string, number>;
    paidBy?: string;
    /** What people still owe for this bill after confirmed payments. */
    open?: Record<string, number>;
    /** Activity title and date, so "the boat" can find the boat tickets. */
    activity?: string;
    sources: string[];
  }>;
  tasks?: Array<{
    title: string;
    owner?: string;
    deadline?: string;
    status?: string;
    activity?: string;
    sources: string[];
  }>;
  /** Transfers between people. Only confirmed ones are part of the balances. */
  payments?: Array<{
    from: string;
    to: string;
    currency: string;
    amount: number;
    kind: string;
    confirmed: boolean;
    title: string;
    source: string;
  }>;
  approvals?: Array<{
    title: string;
    state: string;
    waiting: string[];
    approved: string[];
    declined: string[];
    sources: string[];
  }>;
  /** Everything the organizer still has to look at. */
  review?: Array<{ kind: string; text: string; people: string[]; refs: string[] }>;
  answers?: Array<{ person: string; question: string; answer: string }>;
  questions?: string[];
  actor?: string;
};

type Answer = { answer: string; sources: string[]; clarification: boolean };
const unique = (values: string[]) => [...new Set(values)];
const clean = (s: string) =>
  s
    .trim()
    .replace(/[\s,.?!;]+$/u, '')
    .trim();
const slots = ['date', 'time', 'venue', 'destination'];

const day =
  /(?:this |next )?(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|somvar|somvaar|mangalvaar|budhvaar|guruvaar|shukravaar|shanivaar|ravivaar)|tomorrow|tonight|today|aaj|kal|parso[n]?/;
const month =
  /(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)/;
const dom = /(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?/;
const written =
  '(?:' + dom.source + ' ' + month.source + '|' + month.source + ' ' + dom.source + ')(?:,? [12]\\d{3})?';
const calendar = '(?:' + written + '|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4})';
const dates = new RegExp('\\b(?:(?:' + day.source + ')(?:,? ' + calendar + ')?|' + calendar + ')\\b', 'giu');
const times =
  /\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:[ap]\.?m\.?|baje))?\b|\b(?:1[0-2]|0?[1-9])(?:\.[0-5]\d)?\s*(?:[ap]\.?m|baje)\b|\b(?:noon|midnight)\b/giu;
const relative = /\b(?:next|this|today|tomorrow|tonight|aaj|kal|parson?)\b|\d+[/.]\d+[/.]\d+/iu;
const tentative = /\b(?:maybe|might|possibly|tentative|shayad|suggest|how about|if|or|ya)\b|\?/iu;
const availability =
  /\b(?:(?:i(?:['’]m| am)?|we(?: are)?|main|mai|hum)\s+(?:not\s+)?(?:free|available|busy|unavailable|can(?:not|['’]t)? make it)|(?:free|available|busy)\s+(?:on|after|from|before|until|till)|works? for me|mujhe .{0,30}time hai|free (?:nahi |nahin )?(?:hu|hoon|hain)|nahi aa paunga)\b/iu;
const preference =
  /\b(?:prefer(?:s|red|ence)?|rather|would like|i['’]d like|veg(?:an|etarian)?|non[- ]?veg|jain|halal|allerg(?:ic|y)|pasand|better for me|my vote|my choice|gluten[- ]?free)\b/iu;
const taskStart =
  /^(?:(?:ok(?:ay)?|yes|sure|haan|please|pls)[, ]+)?(?:(i['’]ll|i will|i can|i['’]m going to|let me|main|mai|i volunteer to)\s+|(?:can|could|will|would)\s+(?:someone|somebody|anyone|you)\s+|(?:task|todo|to-do)\s*[:-]\s*|([\p{L}][\p{L} '-]{0,35}?)\s*(?:,\s*please |, |will |:\s*|please ))?((?:book|arrange|buy|bring|collect|call|reserve|find|check|confirm|organise|organize|handle|pick up|send|share|pack|pay for|manage|order|get|rent|coordinate|take care of|sort out|take charge of|print|prepare|schedule)\b.+)$/iu;
const takeTask =
  /^(?:yes[, ]+|ok[, ]+|sure[, ]+|haan[, ]+)?(?:i['’]ll (?:do (?:it|that)|handle (?:it|that)|take (?:it|that))|i can do (?:it|that)|i['’]ve got (?:it|this)|leave it to me|main kar (?:lunga|lungi|dunga|dungi))$/iu;
const deadlinePart =
  /\b(?:by|before|due(?: on)?|deadline(?: is)?|no later than)\s*[:=-]?\s+(.+)$|(?:^|\s)((?:kal|aaj|parson?|[a-z]+day|\d{1,2}\s*(?:baje|[ap]m))(?:\s+\d{1,2}\s*(?:baje|[ap]m))?)\s+tak\b/iu;

function taskFrom(line: string, names: Map<string, string>, speaker: string) {
  const end = line.match(deadlinePart);
  const deadline = end && clean(end[1] ?? end[2]!);
  const intent = clean(line.replace(deadlinePart, ''));
  const hindi = intent.match(
    /^(?:mai|main)\s+(.+?\s+(?:book|arrange|confirm|manage|le|bhej|la|kar))\s+(?:kar\s+)?(?:l(?:u|oo)nga|lungi|dunga|dungi|aaunga|aaungi|ta hu|ti hoon)$/iu,
  );
  const match = taskStart.exec(intent);
  const value = hindi?.[1] ?? match?.[3];
  if (
    !value ||
    /^(?:handle (?:it|that|this)|(?:book|reserve|count|put|sign) (?:me|us)|get (?:there|here|back|in|out)|confirm (?:later|tomorrow|soon|after|tonight))\b/iu.test(
      value,
    )
  )
    return;
  let owner: string | undefined;
  if (hindi || match?.[1]) owner = speaker;
  else if (match?.[2]) {
    const matches = [...names].filter(([, name]) => key(name) === key(match[2]!));
    if (!matches.length && !/^[\p{Lu}][\p{L}'-]*$/u.test(match[2]!)) return;
    if (matches.length === 1) owner = matches[0]![0];
  } else if (!/^(?:can |could |will |would |task\b|todo\b|to-do\b|please |pls )/iu.test(intent)) return;
  return { value, ...(owner ? { owner } : {}), ...(deadline ? { deadline } : {}) };
}

function locations(text: string) {
  // Remove schedule prefixes before testing "Saturday at 5 at the cafe".
  const schedule = /\b(?:aaj|kal|parso|shaam|sham|subah|raat|afternoon|morning|evening)\b/giu;
  const unscheduled = text
    .replace(times, ' ')
    .replace(dates, ' ')
    .replace(schedule, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const heading =
    /(?:^|\s)(venue|location|meeting (?:point|place)|pickup(?: point)?|destination)\s*(?:[:=-]\s*|(?:is|will be|hogi|hai)\s+)(.+)/iu.exec(
      unscheduled,
    );
  const to =
    /\b(?:trip to|travel(?:ling|ing)? to|headed to|head(?:ing)? to|going to|go to|leave for|leaving for|drive to|fly to|flying to)\s+(.+)/iu.exec(
      unscheduled,
    );
  const meeting =
    /\b(?:meet(?:ing| up)?|gather|assemble|dinner|lunch|brunch|breakfast|party|pickup|check[- ]?in|start)(?:\s+(?:us|me|is|on))?\s+(?:at|in|near|outside|by)\s+(.+)/iu.exec(
      unscheduled,
    );
  const bare = /^(?:on |today )?(?:at|outside|near)\s+(.+)/iu.exec(unscheduled);
  const hindi =
    /(?:^|[,;]\s*)(.+?)\s+(milte|milenge|milo|chalte|chalenge|chalein|chale|chalo|jayenge|jaayenge|trip)\b/iu.exec(
      unscheduled,
    );
  const tail = heading?.[2] ?? to?.[1] ?? meeting?.[1] ?? bare?.[1] ?? hindi?.[1];
  if (!tail) return [];
  const destination = heading
    ? /^destination$/iu.test(heading[1]!)
    : !!to || (!!hindi && !/^mil/iu.test(hindi[2]!));
  const label = clean(
    tail
      .replace(/^(?:(?:ko|at|on|near|outside|pe|par|in|let['’]s|hum|to)\s+)+/iu, '')
      .split(
        /[,;?!]|\s+(?:at|by|on|from|for|with|around|and|then|after|before|ko|pe|par|mein|hai|ka|se)(?:\s|$)/iu,
      )[0]!,
  );
  if (
    !label ||
    /^(?:us|there|homework|be|do|go|bring|book|come|is|at|up|where|here|me|you|on|later|now|tomorrow|in|with|let['’]s|we|kahan|kab|kya|everyone|to|will|from|ka|hai|pay|cancel|the same|not|don['’]t)\b/iu.test(
      label,
    )
  )
    return [];
  return label
    .split(/\s+(?:or|ya)\s+/iu)
    .filter((part) => /^\p{L}/u.test(part) && part.length <= 72 && part.split(/\s+/u).length <= 8)
    .map((value) => ({ kind: destination ? 'destination' : 'venue', value }));
}

function slotQuestions(facts: Fact[]) {
  const questions: string[] = [];
  for (const slot of slots) {
    const peers = facts.filter((f) => f.kind === slot);
    const options = [...new Map(peers.map((f) => [key(f.value), f.value])).values()];
    if (options.length > 1) {
      questions.push(
        'Which ' +
          slot +
          ' applies, ' +
          options.slice(0, 5).join(' or ') +
          (options.length > 5 ? ' or another option?' : '?'),
      );
    } else if (options.length && peers.every((f) => f.uncertain)) {
      questions.push('Can you confirm the ' + slot + ' for “' + options[0] + '”?');
    }
  }
  return questions;
}

export function extractFacts(chat: Chat): { facts: Fact[]; questions: string[] } {
  const { speakers, names, ambiguous } = resolveIdentity(chat);
  const facts: Fact[] = [],
    questions: string[] = [];
  const requests = new Map<string, Fact | null>();
  const quoted = new Map(chat.messages.map((m) => [m.id, m.text]));
  for (const { id, text, replyTo } of chat.messages) {
    const participant = speakers.get(id)!;
    const add = (kind: string, value: string, uncertain = false, extra: Partial<Fact> = {}) => {
      const fact: Fact = {
        kind,
        value,
        participant,
        sources: [id],
        ...(uncertain ? { uncertain } : {}),
        ...extra,
      };
      facts.push(fact);
      return fact;
    };
    for (const part of text.split(/\n|[;!]|(?<!\d)\.(?=\s|$)/u)) {
      const line = part.trim();
      if (!line || /^(?:>|forwarded\b|example\b|system\s*:|["“])/iu.test(line)) continue;
      const unsure = tentative.test(line) || ambiguous.has(id);
      const parent = replyTo && requests.get(replyTo);
      if (parent && !parent.owner && takeTask.test(clean(line)) && !ambiguous.has(id) && !unsure) {
        parent.owner = participant;
        parent.sources.push(id);
        delete parent.uncertain;
        const due = facts.find(
          (f) => f.kind === 'deadline' && f.sources[0] === replyTo && f.value === parent.deadline,
        );
        if (due) {
          due.owner = participant;
          due.sources.push(id);
        }
        continue;
      }
      const task = taskFrom(line, names, participant);
      if (task) {
        const owner = task.owner === participant && ambiguous.has(id) ? undefined : task.owner;
        const request = add('task', task.value, unsure || !owner || owner !== participant, {
          ...(owner ? { owner } : {}),
          ...(task.deadline ? { deadline: task.deadline } : {}),
        });
        if (task.deadline) add('deadline', task.deadline, unsure, { owner });
        requests.set(id, requests.has(id) ? null : request);
        continue;
      }
      if (/^(?:deadline|due)\b/iu.test(line)) {
        const end = line.match(deadlinePart);
        if (end) add('deadline', clean(end[1] ?? end[2]!), unsure);
        continue;
      }
      const pref = preference.test(line),
        free = availability.test(line);
      if (pref) add('preference', clean(line), unsure);
      if (free) add('availability', clean(line), unsure);
      if (pref || free) continue;
      if (
        /\b(?:yesterday|last (?:week|month|year)|used to|originally|previously|was scheduled|already over)\b/iu.test(
          line,
        )
      )
        continue;
      const candidates = locations(line);
      const prompt = replyTo ? quoted.get(replyTo) : undefined;
      const questionPlace = prompt && /\b(where|kahan|kidhar|which venue|which destination)\b/iu.test(prompt);
      const contextual =
        questionPlace && /\b(meet\w*|mil\w*|venue|destination|trip|ja rahe)\b/iu.test(prompt);
      if (
        contextual &&
        !candidates.length &&
        /^[\p{Lu}][\p{L}0-9 '’-]{1,48}$/u.test(clean(line)) &&
        !/^(?:yes|no|not|i|ok|sure|ask|don't|thanks?|me|maybe|haan|what|will|why|which|sounds)\b/iu.test(
          line,
        ) &&
        !line.match(dates) &&
        !line.match(times) &&
        !line.includes('?')
      ) {
        const kind = /\b(destination|trip|ja rahe)\b/iu.test(prompt!) ? 'destination' : 'venue';
        add(kind, clean(line), true, { sources: [replyTo!, id] });
      }
      for (const [kind, pattern] of [
        ['date', dates],
        ['time', times],
      ] as const) {
        for (const match of line.matchAll(pattern)) {
          if (/(?:not|no|except|avoid|cancel(?:led)?|nahi)\s*$/iu.test(line.slice(0, match.index))) continue;
          candidates.push({ kind, value: match[0] });
        }
      }
      for (const { kind, value } of candidates) {
        const alternatives = unique(
          candidates.filter((c) => c.kind === kind && c.value !== value).map((c) => c.value),
        );
        add(
          kind,
          value,
          unsure || !!alternatives.length || relative.test(value),
          alternatives.length ? { alternatives } : {},
        );
      }
    }
  }
  for (const task of facts.filter((f) => f.kind === 'task')) {
    if (!task.owner) questions.push('Who will ' + task.value + '?');
    else if (task.uncertain)
      questions.push('Can ' + (names.get(task.owner) ?? task.owner) + ' confirm “' + task.value + '”?');
  }
  return { facts, questions: unique([...questions, ...slotQuestions(facts)]) };
}

const answer = (text: string, sources: string[] = [], clarification = false): Answer => ({
  answer: text,
  sources: unique(sources),
  clarification,
});
const clarify = (text: string, sources: string[] = []): Answer => answer(text, sources, true);
const refs = (rows: { sources: string[] }[]) => rows.flatMap((r) => r.sources);

function matching<T>(rows: T[], question: string, title: (row: T) => string) {
  const terms = (s: string) =>
    key(s)
      .replace(/\btaxi\b/gu, 'cab')
      .replace(/\bcheckin\b/gu, 'check in');
  const query = terms(question);
  const ranked = rows.map((row) => {
    const label = terms(title(row));
    const words = key(label)
      .split(' ')
      .filter((w) => w.length > 2 && !/^(the|and|for|our|from|with)$/u.test(w));
    const score = has(query, label) ? 100 + words.length : words.filter((w) => has(query, w)).length;
    return { row, score };
  });
  const best = Math.max(0, ...ranked.map((r) => r.score));
  return ranked.filter((r) => r.score === best).map((r) => r.row);
}

// Numeric amounts come from the validated ledger, in the currency's minor
// units. Formatting through an integer string avoids rounding large values.
export function money(currency: string, minor: number | bigint) {
  const code = currency.toUpperCase();
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const amount = minor.toString().padStart(digits + 1, '0');
  return code + ' ' + (digits ? amount.slice(0, -digits) + '.' + amount.slice(-digits) : amount);
}

type Ask = {
  /** The question in lower case without punctuation, names and titles. */
  q: string;
  question: string;
  plan: QuestionContext;
  /** People named in the question, or the person asking. Empty means everyone. */
  people: string[];
  /** Names and plan title. These words never name an activity or a bill. */
  names: string[];
  display: (id: string) => string;
};
const about = ({ people }: Ask, id?: string) => !people.length || (!!id && people.includes(id));
const labels = <T>(rows: T[], title: (row: T) => string) => list(unique(rows.map(title)));

/** Says what the plan does not have, then what it does have. */
function absent(missing: string, kind: 'activity' | 'expense' | 'task', known: string) {
  const near = /^(?:today|tonight|tomorrow|aaj)$/u.test(missing);
  const day = near || /^(?:\p{Lu}|\d)/u.test(missing);
  const start =
    kind === 'activity'
      ? day
        ? 'Nothing in this plan is ' + (near ? '' : 'on ') + missing + '.'
        : 'I can’t find “' + missing + '” in this plan.'
      : 'No ' + kind + ' for ' + (day ? missing : '“' + missing + '”') + ' is recorded.';
  const title = { activity: 'Activities', expense: 'Expenses', task: 'Tasks' }[kind];
  return clarify(start + (known ? ' ' + title + ': ' + known + '.' : ''));
}
function find<T extends { title: string; activity?: string }>(
  ask: Ask,
  rows: T[],
  days = (r: T) => daysIn([r.title, r.activity].join(' ')),
) {
  return locate(rows, ask.question, (r) => r.title, {
    also: (r) => r.activity ?? '',
    days,
    names: ask.names,
    today: ask.plan.today,
    // "The bill for brunch" does not mean the "Dinner bill".
    generic: /^(?:bills?|costs?|expenses?|payments?|fees?|shares?|tickets?|total)$/u,
  });
}

function balanceLines({ plan, people, display }: Ask, owing = false) {
  return Object.entries(plan.balances ?? {}).flatMap(([currency, values]) =>
    Object.entries(values)
      .filter(([id, amount]) => (!people.length || people.includes(id)) && (!owing || amount < 0))
      .map(
        ([id, amount]) =>
          display(id) +
          (amount > 0 ? ' is owed ' : amount < 0 ? ' owes ' : ' has a zero balance of ') +
          money(currency, Math.abs(amount)),
      ),
  );
}

/** What is still open on single bills, for "Who has not paid for the cab?". */
function openLines({ people, display }: Ask, bills: NonNullable<QuestionContext['expenses']>) {
  return bills.flatMap((e) => {
    const same = new Map<number, string[]>();
    for (const [id, amount] of Object.entries(e.open ?? {}))
      if (!people.length || people.includes(id)) same.set(amount, [...(same.get(amount) ?? []), display(id)]);
    return [...same].map(
      ([amount, who]) =>
        list(who, 30) +
        (who.length > 1 ? ' still owe ' : ' still owes ') +
        (e.paidBy ? display(e.paidBy) + ' ' : '') +
        money(e.currency, amount) +
        (who.length > 1 ? ' each' : '') +
        ' for ' +
        e.title,
    );
  });
}

const whoPaid = /\bwho (?:has |have |all )?(?:already )?(?:paid|sent|gave|given|refunded|reimbursed) (?:back )?somebody\b/u;
// "Has Neha paid?" is about money that moved, so it needs the recorded
// transfers and the balance. A list of bills would not answer it.
function paymentAnswer(ask: Ask) {
  const { q, plan, people, display } = ask;
  const all = plan.payments!;
  const bills = plan.expenses ?? [];
  const picked = find(ask, bills);
  if (picked.missing && bills.length) return absent(picked.missing, 'expense', labels(bills, (e) => e.title));
  const chosen = new Set(picked.rows.map((e) => e.title));
  const named = picked.rows.length < bills.length ? picked.rows : [];
  // "Who has paid Rahul?" asks for the money that he got.
  const receiver = people.length === 1 && whoPaid.test(q);
  const rows = all.filter(
    (p) =>
      chosen.has(p.title) &&
      (people.length > 1
        ? people.includes(p.from) && people.includes(p.to)
        : !people.length ||
          (receiver ? people[0] === p.to : people[0] === p.from || (p.kind !== 'payment' && people[0] === p.to))),
  );
  const describe = (p: (typeof all)[number]) =>
    display(p.from) +
    (p.kind === 'refund' ? ' refunded ' : p.kind === 'adjustment' ? ' corrected a payment with ' : ' paid ') +
    display(p.to) +
    ' ' +
    money(p.currency, p.amount) +
    ' for ' +
    p.title +
    (p.confirmed ? '' : ' (' + display(p.to) + ' has not confirmed it yet)');
  const sources = (list: typeof all) => [...list.map((p) => p.source), ...(plan.balanceSources ?? [])];
  if (/\b(?:pending|waiting|unconfirmed|reported|await\w*|to confirm|not (?:yet |been )*confirmed|(?:isn|aren|hasn|haven) t (?:been )?confirmed)\b/u.test(q)) {
    const open = rows.filter((p) => !p.confirmed);
    return answer(
      open.length ? open.map(describe).join('. ') + '.' : 'No payments are waiting for confirmation.',
      open.map((p) => p.source),
    );
  }
  const owing = balanceLines(ask, true);
  if (receiver && !negative.test(q)) {
    const due = openLines({ ...ask, people: [] }, picked.rows.filter((e) => e.paidBy === people[0]));
    return answer(
      [...(rows.length ? rows.map(describe) : ['No payment to ' + display(people[0]!) + ' is recorded']), ...due].join('. ') + '.',
      sources(rows),
    );
  }
  // "Who has not paid Rahul?" is about everyone else.
  if (
    people.length
      ? /\bwho\b/u.test(q) && negative.test(q)
      : negative.test(q) || /\b(?:everyone|everybody|all|anyone|anybody|to pay|unpaid)\b/u.test(q)
  ) {
    const everyone = { ...ask, people: [] };
    const lines = named.length ? openLines(everyone, named) : balanceLines(everyone, true);
    return answer(
      lines.length
        ? lines.join('. ') + '.'
        : 'Nobody owes money ' + (named.length ? 'for ' + list(named.map((e) => e.title)) : 'right now') + '.',
      sources(rows),
    );
  }
  const paid = people.length === 1 ? bills.filter((e) => chosen.has(e.title) && e.paidBy === people[0]) : [];
  const lines = [
    ...paid.map((e) => display(e.paidBy!) + ' paid the bill for ' + e.title + ', ' + money(e.currency, e.amount)),
    ...rows.map(describe),
  ];
  const left = people.length ? openLines(ask, named) : [];
  if (!lines.length)
    lines.push(
      people.length > 1
        ? 'No payment between ' + list(people.map(display)) + ' is recorded'
        : 'No payment' + (people.length ? ' from ' + display(people[0]!) : ' between people') + ' is recorded',
    );
  const net = people.length ? balanceLines(ask) : owing;
  return answer(
    [...lines, ...left].join('. ') + '.' + (net.length ? ' Net across all expenses — ' + net.join('. ') + '.' : ''),
    sources(rows),
  );
}

function expenseAnswer(ask: Ask) {
  const { q, plan: context, people, display } = ask;
  const payer = /\b(?:who paid|who has paid (?:for|the)|paid by|payer|who covered|kisne)\b/u.test(q);
  const back = people.length === 1 && whoPaid.test(q);
  const share = /\b(?:shares?|owes?|split|each|contribut\w*|hissa|per person|pay|paying)\b/u.test(q);
  const outstanding =
    /\b(?:owe|owes|owed|balance\w*|remaining|outstanding|left to pay|debts?|settle\w*|dena|dene|hisaab|hisab|udhaar|udhar)\b/u.test(
      q,
    ) ||
    // "How much should Neha pay Rahul?"
    (people.length > 1 && /\bpay\b/u.test(q));
  const moved =
    /\b(?:has|have|had|did|hasn|haven|didn|not)\b.*\b(?:paid|pay|spent|spend|sent|transferred|reimbursed|refunded)\b|\bwho paid (?:back|whom)\b|\b(?:payments?|refunds?|transfers?|reimburse\w*)\b/u.test(
      q,
    );
  if ((share || outstanding) && !people.length && /\b(?:does|my|i|meri|mera)\b/u.test(q) && !/\b(?:each|every\w*|all)\b/u.test(q))
    return clarify('Whose share should I check? Use their name, such as “How much does Neha owe?”.');
  const total = /\b(?:total|we spen[dt]|spent|in all|altogether)\b/u.test(q);
  if ((moved || back) && (!payer || back) && context.payments && !(total && !people.length)) return paymentAnswer(ask);
  if (outstanding && context.balances) {
    // "Who owes Rahul?" is about everyone else.
    const asked = /\bwho (?:all |still )?owes?\b/u.test(q) ? { ...ask, people: [] } : ask;
    const lines = balanceLines(asked);
    if (!lines.length)
      return people.length
        ? answer('No costs or payments are recorded for ' + list(people.map(display)) + '.')
        : clarify('No costs or payments are recorded yet.');
    const bills = context.expenses ?? [], picked = find(ask, bills);
    const named = picked.missing || picked.rows.length === bills.length ? [] : picked.rows;
    const open = openLines(asked, named);
    const titles = list(named.map((e) => e.title));
    if (named.length && !open.length)
      open.push((asked.people.length ? list(asked.people.map(display)) + ' owe' + (asked.people.length > 1 ? '' : 's') + ' nothing' : 'Nobody owes money') + ' for ' + titles);
    return answer(
      open.map((line) => line + '. ').join('') + 'Net across all expenses — ' + lines.join('. ') + '.',
      context.balanceSources,
    );
  }
  const all = context.expenses ?? [];
  const { rows, missing: unknown, other } = find(ask, all);
  // "How much was the dinner on Saturday?", but the dinner was on Friday.
  if (other) return clarify(other.map((e) => e.title + ' is for ' + (e.activity ?? 'another day')).join('. ') + '.', refs(other));
  if (unknown) return absent(unknown, 'expense', labels(all, (e) => e.title));
  if (!rows.length) return clarify('No expenses are recorded yet.');
  const lines: string[] = [];
  const totals = new Map<string, bigint>();
  let missing = false;
  for (const e of rows) {
    const parts = Object.entries(e.shares ?? {}).filter(([id]) => about(ask, id));
    // A bill without this person says nothing about their share.
    if (share && people.length && !parts.length && e.shares) continue;
    const paid = e.paidBy ? 'paid by ' + display(e.paidBy) : '';
    if (payer && !paid) missing = true;
    if (share && !parts.length) missing = true;
    const detail = parts.map(([id, amount]) => display(id) + ' ' + money(e.currency, amount)).join(', ');
    lines.push(
      e.title +
        ' — ' +
        [money(e.currency, e.amount), paid, share ? 'shares ' + (detail || 'unrecorded') : '']
          .filter(Boolean)
          .join(', '),
    );
    const cost = share && people.length ? parts.reduce((sum, [, amount]) => sum + amount, 0) : e.amount;
    totals.set(e.currency, (totals.get(e.currency) ?? 0n) + BigInt(cost));
  }
  if (!lines.length)
    return answer(list(people.map(display)) + (people.length > 1 ? ' have' : ' has') + ' no share in ' + labels(rows, (e) => e.title) + '.', refs(rows));
  if (outstanding)
    return clarify(
      lines.join('. ') + '. These are assigned costs. Which payments have already cleared?',
      refs(rows),
    );
  if (lines.length > 1 && total)
    lines.push(
      (share && people.length ? 'Total for ' + list(people.map(display)) : 'Total by currency') + ' — ' + [...totals].map(([currency, total]) => money(currency, total)).join(', '),
    );
  return answer(
    lines.join('. ') + (missing ? '. Some payment details are missing.' : '.'),
    refs(rows),
    missing,
  );
}

function taskAnswer(ask: Ask, supplied: Fact[]) {
  const { q, plan, people, display } = ask;
  const unassigned = /\b(?:need(?:s)? owners?|unassigned|without (?:an? )?owner|no owner)\b/u.test(q);
  const all = plan.tasks ?? [];
  const mine = all.filter((t) => about(ask, t.owner) && (!unassigned || !t.owner));
  // "What is due on Friday?" asks for the deadline, not for the day of the activity.
  const due = /\b(?:due|deadlines?)\b/u.test(q);
  const { rows: tasks, missing: unknown } = find(ask, mine, due ? (t) => daysIn(t.deadline ?? '') : undefined);
  const day = daysIn(ask.question, plan.today);
  if (due && !tasks.length && all.length && (day.dates.size || day.week.size))
    return answer('No task is due ' + (/^(?:today|tomorrow)$/u.test(day.labels[0]!) ? '' : 'on ') + day.labels.join(' and ') + '.', refs(all));
  if (unassigned && !tasks.length && plan.tasks)
    return answer('No unassigned tasks are recorded.', refs(plan.tasks));
  if (tasks.length) {
    const lines = tasks.map((t) =>
      [t.title, t.owner ? display(t.owner) : 'unassigned', t.deadline && 'due ' + t.deadline, t.status]
        .filter(Boolean)
        .join(' — '),
    );
    const missing = tasks.some((t) => !t.owner || (!t.deadline && /\b(?:when|deadline|due)\b/u.test(q)));
    return answer(
      lines.join('. ') + (missing ? '. Please confirm the missing assignment or deadline.' : '.'),
      refs(tasks),
      missing,
    );
  }
  const candidates = matching(
    supplied.filter((f) => f.kind === 'task' && about(ask, f.owner)),
    ask.question,
    (f) => f.value,
  );
  if (candidates.length)
    return clarify(
      'Proposed tasks — ' +
        candidates
          .map((t) =>
            [t.value, t.owner ? display(t.owner) : 'unassigned', t.deadline && 'due ' + t.deadline]
              .filter(Boolean)
              .join(', '),
          )
          .join('. ') +
        '. Can the organizer confirm?',
      refs(candidates),
    );
  const deadlines = supplied.filter((f) => f.kind === 'deadline' && about(ask, f.owner));
  if (deadlines.length)
    return clarify(
      'The chat mentions ' + unique(deadlines.map((f) => f.value)).join(' or ') + '. Which task is this for?',
      refs(deadlines),
    );
  if (all.length && people.length && !mine.length) {
    const asked = (plan.approvals ?? []).filter(
      (p) => p.state === 'pending' && p.title.startsWith('the task ') && p.waiting.some((id) => people.includes(id)),
    );
    return answer(
      list(people.map(display)) +
        (people.length > 1 ? ' have' : ' has') +
        ' no tasks.' +
        asked.map((p) => ' Waiting for an answer: ' + p.title + '.').join(''),
      refs(asked),
    );
  }
  if (all.length && unknown) return absent(unknown, 'task', labels(all, (t) => t.title));
  return clarify('No tasks are recorded yet.');
}

function approvalAnswer(ask: Ask) {
  const { q, plan, people, display } = ask;
  const all = plan.approvals!;
  const open = all.filter((p) => p.state === 'pending');
  if (people.length || /\bwho (?:has |have )?(?:already )?(?:approved|declined|voted|agreed)\b/u.test(q)) {
    const no = /\bdeclin\w*\b/u.test(q);
    const lines = all.flatMap((p) => {
      const done = (no ? p.declined : [...p.approved, ...p.declined]).filter((id) => about(ask, id));
      const wait = p.state === 'pending' ? p.waiting.filter((id) => about(ask, id)) : [];
      return [
        ...done.map((id) => display(id) + (p.declined.includes(id) ? ' declined ' : ' approved ') + p.title),
        ...(people.length ? wait.map((id) => display(id) + ' still has to decide on ' + p.title) : []),
      ];
    });
    return answer(
      lines.length
        ? lines.join('. ') + '.'
        : people.length
          ? 'No approval by ' + list(people.map(display)) + ' is recorded or waiting.'
          : 'No approvals are recorded yet.',
      refs(all),
    );
  }
  if (!open.length) return answer('No approvals are waiting.');
  return answer(
    open.map((p) => p.title + ' — waiting for ' + list(p.waiting.map(display))).join('. ') + '.',
    refs(open),
  );
}

const noActivities = 'There are no activities in this plan yet. Add one to collect replies.';
const negative =
  /\b(?:isn|aren|wasn|weren|won|can|couldn|wouldn|hasn|haven|hadn|didn|doesn|don) t\b|\b(?:not|never|cannot|cant|wont|isnt|arent|hasnt|havent|didnt|doesnt|dont|nahi|nahin)\b/u;
const replying = /\b(?:repl(?:y|ied|ies|ying)|respond(?:ed|ing)?|response|answer(?:ed|ing)?|rsvp(?: d|d|ed)?)\b/u;

function attendanceAnswer(ask: Ask, why: boolean) {
  const { q, question, plan, people, display } = ask;
  const options = plan.roster?.activities ?? [];
  if (!options.length) return clarify(noActivities);
  const { rows: selected, missing, other } = locate(options, question, (a) => a.label, placing(ask));
  if (missing) {
    if (other) return anotherDay(ask, other);
    // "Are the rooms booked?" may be about a task instead.
    if (plan.tasks?.length && !find(ask, plan.tasks).missing && topical(ask)) return taskAnswer(ask, []);
    return absent(missing, 'activity', labels(options, (a) => a.label));
  }
  const no = negative.test(q);
  const silent =
    replying.test(q) &&
    (no || /\b(?:yet to|still|no (?:reply|response|answer|rsvp)|missing|everyone|everybody|(?:has|have|needs?) to|must)\b/u.test(q));
  // "Who has replied?" means every answer, not only a yes.
  const replied = replying.test(q) && !silent && !people.length && !why;
  // "Who must confirm again?" is about answers from before a change.
  const again = /\b(?:again|reconfirm\w*|fresh)\b/u.test(q) && /\bconfirm\w*|\breconfirm\w*/u.test(q);
  const unresolved =
    /\b(?:not confirmed|unconfirmed|(?:hasn|haven) t confirmed|(?:has|have) not confirmed|(?:hasnt|havent) confirmed|yet to confirm|(?:needs?|has|have|still) to confirm)\b/u.test(
      q,
    );
  const status =
    /\b(?:withdr[ae]w\w*|dropp?(?:ed|ing|s)? out|declin\w*|skip\w*|sa(?:id|ys?) no|absent|opt\w* out|bail\w*|back\w* out|pull\w* out|(?:is|are|s) out|cancel\w*)\b/u.test(
      q,
    ) ||
    (no &&
      /\b(?:comm?ing|come|comes|going|go|goes|attend\w*|join\w*|make it|be there|in|aa|aana|aaega|aayega|aaenge|aayenge|jaa|ja|jayega|jayenge)\b/u.test(
        q,
      ))
      ? 'cancelled'
      : /\b(?:maybe|might|tentative|unsure|uncertain|undecided|not sure|shayad)\b/u.test(q)
        ? 'tentative'
        : 'confirmed';
  const cancelled = (a: (typeof options)[number]) =>
    a.people.some((p) => people.includes(p.participant) && p.status === 'cancelled');
  // "Why did Aman cancel?" is only about what he cancelled.
  const gone = why && status === 'cancelled' && selected.some(cancelled);
  const sources: string[] = [],
    lines: string[] = [];
  let quoteFound = false;
  for (const a of selected) {
    const checks = plan.checks?.[a.id] ?? {};
    const quiet = (plan.unanswered?.[a.id] ?? []).filter((id) => about(ask, id));
    if (again) {
      const late = Object.keys(checks).filter((id) => about(ask, id) && /\bagain\b/u.test(checks[id]!));
      if (late.length) lines.push(a.label + ' — ' + late.map((id) => display(id) + ' ' + checks[id]).join(', '));
      sources.push(a.id);
      continue;
    }
    if (silent) {
      const waiting = [
        ...quiet.map((id) => display(id) + ' (no reply)'),
        ...Object.keys(checks)
          .filter((id) => about(ask, id))
          .map((id) => display(id) + ' (' + checks[id] + ')'),
      ];
      const missing = /\bhow many\b/u.test(q) && waiting.length ? waiting.length + ' missing: ' : '';
      lines.push(a.label + ' — ' + missing + (waiting.join(', ') || (people.length ? 'already replied' : 'everyone has replied')));
      sources.push(a.id);
      continue;
    }
    const held = (id: string) => Object.hasOwn(checks, id);
    const listed = a.people.filter((p) =>
      people.length
        ? people.includes(p.participant) && (!gone || p.status === 'cancelled')
        : held(p.participant)
          ? false
          : replied || (unresolved
            ? p.status !== 'confirmed'
            : p.status === status),
    );
    const roster = listed.map((p) => {
      sources.push(...p.evidence);
      const last = p.evidence.at(-1);
      const quote =
        why && last
          ? (plan.excerpts?.[last] ?? plan.chat?.messages.find((m) => m.id === last)?.text)
          : undefined;
      if (quote) quoteFound = true;
      return (
        display(p.participant) +
        (p.guests ? ' +' + p.guests : '') +
        ' (' +
        (checks[p.participant] ?? p.status) +
        ')' +
        (quote ? ' “' + quote + '”' : '')
      );
    });
    if (!gone && (people.length || unresolved)) roster.push(...quiet.map((id) => display(id) + ' (no reply)'));
    // A reply that conflicts, or that came before a change, is not a yes or a no.
    const toCheck = people.length
      ? []
      : a.people.filter((p) => held(p.participant)).map((p) => display(p.participant) + ' (' + checks[p.participant] + ')');
    if (people.length && !roster.length) continue;
    const counted = !people.length && !unresolved && !replied && status === 'confirmed';
    lines.push(
      a.label +
        ' — ' +
        (counted ? a.count + ' confirmed' + (roster.length ? ', ' : '') : '') +
        (roster.join(', ') ||
          (counted
            ? ''
            : replied
              ? toCheck.length ? '' : 'no replies yet'
            : unresolved
              ? toCheck.length
                ? ''
                : 'no tentative or cancelled replies recorded'
              : 'no ' + status + ' replies recorded')) +
        (toCheck.length ? (counted || roster.length || !(unresolved || replied) ? '. To check: ' : 'to check: ') + toCheck.join(', ') : '') +
        (replied && quiet.length ? '. No reply yet: ' + list(quiet.map(display), 30) : ''),
    );
  }
  if (again && !lines.length)
    return answer((people.length ? list(people.map(display)) + ' does not have' : 'Nobody has') + ' to confirm again.', sources);
  if (!lines.length) return clarify('Which activity has an RSVP from ' + list(people.map(display)) + '?');
  if (why && status === 'cancelled' && people.length && !gone)
    return answer('No cancellation is recorded. ' + lines.join('. '), sources);
  if (why && !quoteFound)
    return clarify(
      lines.join('. ') + '. No reason is recorded in the approved excerpts. Which source should I check?',
      sources,
    );
  // Only a task can say that something is booked. Attendance cannot.
  if (/\b(?:booked|reserved)\b/u.test(q)) {
    const booking = (plan.tasks ?? []).filter(
      (t) => /\b(?:book|reserve)/iu.test(t.title) && selected.some((a) => t.activity?.startsWith(a.label)),
    );
    const known = booking.map((t) => t.title + ' — ' + (t.owner ? display(t.owner) : 'unassigned'));
    return answer(
      (known.length ? known.join('. ') : 'No booking is recorded') + '. ' + lines.join('. '),
      [...refs(booking), ...sources],
    );
  }
  return answer(lines.join('. '), sources);
}

const topical = ({ question, names }: Ask) => !!topic(question, names);

/** "Who is coming to the hike on Sunday?", but the hike is on Saturday. */
function anotherDay(ask: Ask, rows: { id: string; label: string }[]) {
  const asked = daysIn(ask.question, ask.plan.today).labels.join(' and ');
  const when = (a: { id: string; label: string }) =>
    (ask.plan.agreed ?? []).find((f) => f.kind === 'date' && (f.activityId ? f.activityId === a.id : f.activity === a.label))?.value;
  return clarify(
    rows.map((a) => a.label + (when(a) ? ' is on ' + when(a) : ' has no date yet')).join('. ') +
      ', not ' + (/^(?:today|tonight|tomorrow|aaj)$/u.test(asked) ? '' : 'on ') + asked + '.',
    rows.map((a) => a.id),
  );
}

/** Saved date and place of each activity, used to find it in a question. */
function placing({ plan, names }: Ask) {
  const facts = (a: { id: string; label: string }) =>
    (plan.agreed ?? []).filter((f) => (f.activityId ?? f.activity) === (f.activityId ? a.id : a.label));
  const values = (a: { id: string; label: string }, kinds: string[]) =>
    facts(a)
      .filter((f) => kinds.includes(f.kind))
      .map((f) => f.value)
      .join(' ');
  return {
    also: (a: { id: string; label: string }) => values(a, ['venue', 'destination', 'location']),
    days: (a: { id: string; label: string }) => daysIn(a.label + ' ' + values(a, ['date'])),
    names,
    today: plan.today,
  };
}

const lost =
  'Are you asking about attendance, dates, places, preferences, expenses, tasks or decisions? Try “Who is coming?”, “Who owes what?” or “What needs review?”.';

export function askPlan(question: string, plan: QuestionContext): Answer {
  const names = { ...(plan.chat ? Object.fromEntries(resolveIdentity(plan.chat).names) : {}), ...plan.names };
  // "Costa Coffee" is no question about costs, and "Is Payal coming?" is none about a payment.
  let q = ' ' + key(question) + ' ';
  const hide = (phrases: string[], word: string) => {
    for (const phrase of unique(phrases.map(key)).filter(Boolean).sort((a, b) => b.length - a.length))
      q = q.replaceAll(' ' + phrase + ' ', ' ' + word + ' ');
  };
  hide((plan.roster?.activities ?? []).map((a) => a.label.replace(/ \([^)]*\)$/u, '')), 'something');
  hide(mentions(question, names).ids.flatMap((id) => [names[id]!, names[id]!.split(' ')[0]!]), 'somebody');
  const found = respond(question, plan, q.trim());
  return found.answer === lost ? respond(question, plan, key(question)) : found;
}

function respond(question: string, plan: QuestionContext, q: string): Answer {
  if (!q) return clarify('Which part of the plan would you like to check?');
  const names: Record<string, string> = Object.fromEntries(plan.chat ? resolveIdentity(plan.chat).names : []);
  for (const activity of plan.roster?.activities ?? []) {
    for (const person of activity.people) names[person.participant] = person.name;
  }
  Object.assign(names, plan.names);
  const display = (id: string) =>
    Object.hasOwn(names, id) ? names[id]! : id === 'organizer' ? 'the organizer' : id;
  const mentioned = mentions(question, names);
  if (mentioned.unclear) {
    const options = unique(mentioned.unclear.map(display));
    return clarify(
      options.length > 1
        ? 'Do you mean ' + options.join(' or ') + '? Please use the full name.'
        : 'More than one person is called ' + options[0] + '. I can’t tell which one you mean.',
    );
  }
  if (/\b(?:what if|suppose|simulate|hypothetical)\b/u.test(q))
    return clarify('Which attendance, expense or task change should we preview in a simulation?');
  const reviewing =
    /\b(?:unresolved|clarif\w*|unanswered|conflict\w*|clash\w*|open questions?|needs? (?:a |my |your |our )?(?:review|attention)|(?:to|should i) (?:review|check)|pending|what is missing|still missing|what is undecided|what s left|left to (?:do|decide|settle)|still open|open (?:points?|decisions?)|waiting (?:on|for))\b/u.test(
      q,
    );
  // "What needs my review?" is the organizer speaking, not one participant.
  const self =
    !(reviewing && !plan.actor) &&
    /\b(?:i|me|my|mine|mera|meri)\b/u.test(q.replace(/\b(?:show|tell|give|remind) me\b/u, ''));
  const people = mentioned.ids.length ? mentioned.ids : self && plan.actor ? [plan.actor] : [];
  if (
    self &&
    !people.length &&
    /\b(?:ow(?:e|ed|es|ing)|pay|paid|shares?|costs?|spen[dt]|balance|tasks?|responsible|bring|buy|book|do i|am i|have i|mine|my|coming|going|repl(?:y|ied)|confirmed|due|mera|meri|dena)\b/u.test(q)
  )
    return clarify('Which participant are you asking about? Use a name, such as “How much does Neha owe?”.');
  const subject = key(question).match(
    /^(?:is|are|did|does|do|has|have|can|will|was|why (?:did|is|was)|how much (?:does|did|has|is)|what (?:does|did|has)) ((?:[\p{L}\d]+ ){1,3}?)(?:not )?(?:joining|coming|comming|going|in|attending|paying|pay|paid|owe|owes|owed|attend|come|cancel\w*|confirmed|available|free|replied|answered|approved|responsible|skipping|skip)\b/u,
  )?.[1];
  if (!people.length && subject) {
    const { missing } = locate([{}], 'about ' + subject, () => '', { names: [plan.title ?? ''] });
    const known = [
      ...(plan.roster?.activities ?? []).map((a) => a.label),
      ...(plan.expenses ?? []).map((e) => e.title),
      ...(plan.tasks ?? []).map((t) => t.title),
    ].join(' ');
    if (missing && !missing.split(' ').some((w) => has(known, w))) {
      const typed = question.match(new RegExp(missing.replaceAll(' ', '[^\\p{L}\\p{N}]+'), 'iu'))?.[0] ?? missing;
      const everyone = unique(Object.values(names));
      return clarify(
        'I can’t find ' + typed + ' in this plan.' + (everyone.length ? ' People: ' + list(everyone) + '.' : ''),
      );
    }
  }
  const words = [...Object.values(names), ...people, plan.title ?? ''];
  const ask: Ask = { q, question, plan, people, names: words, display };
  const supplied = plan.facts ?? (plan.chat ? extractFacts(plan.chat).facts : []);
  const agreed = plan.agreed ?? [];
  const kind = (f: Fact) => (f.kind === 'location' ? 'venue' : f.kind);
  const open = supplied.filter(
    (f) =>
      !agreed.some(
        (a) =>
          kind(a) === kind(f) &&
          (!a.activity || a.activity === f.activity) &&
          (slots.includes(kind(a)) || a.participant === f.participant),
      ),
  );

  if (
    plan.approvals &&
    (/\b(?:approvals?|sign off|vot(?:e|es|ed|ing)|(?:to|yet|not|t|has|have|did|who) (?:(?:everyone|everybody|anyone|anybody|all|they) )?(?:already )?approved?)\b/u.test(q) ||
      (people.length > 0 && /\bapprov\w*\b/u.test(q)))
  )
    return approvalAnswer(ask);
  const costs =
    /\b(?:expense\w*|cost\w*|spen[dt]\w*|pay\w*|paid|owes?|owed|balance\w*|outstanding|split|shares?|budget|bills?|how much|money|kharcha|hissa|debts?|refund\w*|reimburs\w*|settled? up|prices?|paisa|paise|hisaab|hisab|udhaar|udhar|dena hai|dene hai)\b|\b(?:everything|everyone|everybody|all|we|are) (?:\w+ )?settled\b/u.test(
      q,
    );
  if (reviewing && !(costs && plan.payments && /\bpayments?\b/u.test(q))) {
    const pending = plan.roster?.questions ?? [];
    const clash = /\b(?:conflict\w*|clash\w*)\b/u.test(q);
    const review = (plan.review ?? []).filter(
      (r) => (!people.length || r.people.some((id) => people.includes(id))) && (!clash || r.kind === 'conflict'),
    );
    if (clash && plan.review && !review.length) return answer('No conflicting replies are recorded.');
    if (clash && review.length) return answer(review.map((r) => r.text).join(' '), review.flatMap((r) => r.refs));
    const prompts = unique([
      ...(plan.questions ?? []),
      ...review.map((r) => r.text),
      ...pending.map((p) => p.question),
      ...slotQuestions(open),
      ...open.filter((f) => f.kind === 'task' && !f.owner).map((f) => 'Who will ' + f.value + '?'),
    ]);
    return prompts.length
      ? answer(prompts.join(' '), [
          ...review.flatMap((r) => r.refs),
          ...pending.map((p) => p.messageId),
          ...refs(open.filter((f) => slots.includes(kind(f)) || f.kind === 'task')),
        ])
      : answer(people.length ? 'Nothing is open for ' + list(people.map(display)) + '.' : 'Nothing needs review right now.');
  }
  if (/\bwhen did\b.*\b(?:confirm|repl(?:y|ied)|answer|cancel|decline|approve|pay|drop out|join)\b/u.test(q))
    return answer('Plan history shows when each reply, payment and decision was saved.');
  const length = q.match(/\bhow (?:many (days?|nights?)|long)\b/u);
  if (length) {
    const saved = agreed.filter((f) => f.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/u.test(f.value));
    const dates = unique(saved.map((f) => f.value)).sort();
    if (!dates.length) return clarify('No date is agreed yet.');
    const days = Math.round((Date.parse(dates.at(-1)!) - Date.parse(dates[0]!)) / 86400000) + 1;
    const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');
    return answer(
      `The plan runs from ${dates[0]} to ${dates.at(-1)}: ${count(days, 'day')}, ${count(days - 1, 'night')}.`,
      refs(saved),
    );
  }
  const replies = (plan.answers ?? []).filter((a) => about(ask, a.person));
  if (replies.length && /\b(?:what|which)\b.*\b(?:answer\w*|say|said|repl(?:y|ied))\b/u.test(q))
    return answer(
      replies.map((a) => display(a.person) + ' — ' + a.question + ' ' + a.answer).join('. ') + '.',
      replies.map((a) => a.person),
    );
  if (costs) return expenseAnswer(ask);

  if (
    /\b(?:tasks?|todo|to do|deadline\w*|due|assigned|unassigned|responsible|handling|owners?|owns|in charge|booking|who will|who (?:is |s )?(?:doing|bringing|handles|arranges|arranging|books|buying|carrying|cooking|driving|getting|organizes|organi[sz]ing)|kaun karega)\b/u.test(
      q,
    ) &&
    // "Who will come?" and "Who will not join?" are about attendance.
    !/\bwho will (?:not )?(?:come|be there|attend|join|make it|go)\b/u.test(q)
  )
    return taskAnswer(ask, supplied);

  const personal = /\b(?:availability|available|unavailable|free|busy)\b/u.test(q)
    ? 'availability'
    : /\b(?:prefer\w*|diet\w*|allerg\w*|vegetarian|veg|food choice|pasand)\b/u.test(q)
      ? 'preference'
      : '';
  if (personal) {
    const facts = [...agreed, ...open].filter((f) => f.kind === personal && about(ask, f.participant));
    // "Veg or non-veg?" was answered on the personal page.
    const told = (plan.answers ?? []).filter(
      (a) => about(ask, a.person) && (personal === 'preference' ? /\b(?:non ?-?)?veg\w*|\bdiet\w*|\ballerg\w*|\bfood\b|\beat\w*|\bmeals?\b|\bprefer\w*/iu : /\b(?:free|busy|available|availability)\b/iu).test(a.question + ' ' + a.answer),
    );
    const lines = [
      ...facts.map((f) => display(f.participant) + ' — ' + f.value),
      ...told.map((a) => display(a.person) + ' — ' + a.question + ' ' + a.answer.replace(/[.!]+$/u, '')),
    ];
    if (!lines.length) return clarify('Whose ' + personal + ' should we confirm?');
    return answer(lines.join('. '), refs(facts));
  }

  const attendance =
    /\b(?:attend\w*|join\w*|come|comes|comm?ing|going|booked|rsvp\w*|guests?|cancel\w*|withdr[ae]w\w*|tentative|maybe|might|unsure|uncertain|undecided|unconfirmed|who s in|whos in|who is in|who s out|who is out|be there|(?:re)?confirm\w*|declined|skip\w*|absent|sure|sa(?:id|ys?) no|not in|make it|how many|headcount|kaun|kitne|seats?|drop\w* out|back\w* out|who is on|who s on|who needs)\b/u.test(
      q,
    ) ||
    (replying.test(q) && (negative.test(q) || /\b(?:who|yet|still|no|has|have|did)\b/u.test(q)));
  const why = /\b(?:why|kyun|reason|evidence|proof)\b/u.test(q);
  const when = /\b(?:when|kab|date\w*|day|time|baje)\b/u.test(q);
  const where = /\b(?:where|kahan|kidhar|venue|location|address|meeting point|pickup|destination|headed)\b/u.test(q);
  const desired: string[] = [];
  if (/\b(?:when|kab|date\w*|day)\b/u.test(q)) desired.push('date');
  if (/\b(?:when|kab|time|baje)\b/u.test(q)) desired.push('time');
  if (
    /\b(?:venue|location|address|meeting point|pickup|kahan mil)\b/u.test(q) ||
    /\b(?:where|kahan|kidhar)\b.*\b(?:meet\w*|mil\w*)\b/u.test(q)
  )
    desired.push('venue');
  if (/\b(?:destination|travel to|going to|headed|trip to|where are we going|kahan ja|kidhar ja)\b/u.test(q))
    desired.push('destination');
  if (!desired.length && /\b(?:where|kahan|kidhar)\b/u.test(q)) desired.push('venue', 'destination');
  const agenda =
    /\b(?:happening|itinerary|schedule|agenda|programme|program|(?:what|whats) (?:s |is )?on|plans? for|(?:what s|what is|whats|show me|show|tell me|give me) (?:the |our )?(?:whole |full )?plan|what (?:are|do) we do(?:ing)?|kya plan)\b/u.test(
      q,
    );
  if (agenda && !attendance && !desired.length) desired.push('date', 'time', 'venue', 'destination');
  // "Is Aman going to the hotel?" asks about Aman, not about a destination.
  const activities = [...(plan.roster?.activities ?? []).map(({ id, label }) => ({ id, label }))];
  for (const f of agreed)
    if (f.activity && !activities.some((a) => a.id === f.activityId || a.label === f.activity))
      activities.push({ id: f.activityId ?? f.activity, label: f.activity });
  const roll = attendance && (/\b(?:who|whos|how many|kaun|kitne)\b/u.test(q) || (people.length > 0 && !when && !where));
  const belongs = (f: Fact, rows: typeof activities) =>
    !f.activity ||
    !activities.some((a) => a.label === f.activity) ||
    rows.some((a) => (f.activityId ? a.id === f.activityId : a.label === f.activity));
  if (desired.length && !roll) {
    let { rows, missing, other } = locate(activities, question, (a) => a.label, placing(ask));
    // "When is check-in?" names a task. Its activity has the date and place.
    const tasks = missing && plan.tasks?.length ? find(ask, plan.tasks) : undefined;
    const task = tasks && !tasks.missing && tasks.rows.length === 1 ? tasks.rows[0] : undefined;
    if (task) {
      const known = agreed.filter((f) => desired.includes(kind(f)) && f.activity && task.activity?.startsWith(f.activity));
      if (known.length)
        return answer(
          (task.deadline ? `${task.title} is due ${task.deadline}. ` : '') + `${task.title} is a task for ${known[0]!.activity}: ${known.map((f) => f.value).join(' ')}.`,
          [...refs([task]), ...refs(known)],
        );
    }
    // Without such a task, check-in belongs to the place where people sleep.
    const stays = activities.filter((a) => /\b(?:hotel|hostel|homestay|guest ?house|villa|resort|lodge|room|apartment|airbnb|stay)s?\b/iu.test(a.label));
    if (/^check-(?:in|out)$/u.test(missing ?? '') && stays.length)
      ({ rows, missing, other } = locate(stays, question.replace(/\bcheck[ -]?(?:in|out)\b/iu, ' '), (a) => a.label, placing(ask)));
    if (other) return anotherDay(ask, other);
    if (missing) return absent(missing, 'activity', labels(activities, (a) => a.label));
    const relevant = (f: Fact) => desired.includes(kind(f)) && belongs(f, rows);
    // "Where are we going?" can only name the venue when no destination is saved.
    const places = /\b(?:where|kahan|kidhar)\b/u.test(q) && !desired.includes('venue');
    if (places && ![...agreed, ...open].some(relevant)) desired.push('venue');
    const chosen = agreed.filter(relevant);
    if (chosen.length) {
      const lines = unique(chosen.map((f) => [f.activity, kind(f), f.value].filter(Boolean).join(' ')));
      return answer('Agreed — ' + lines.join('. ') + '.', refs(chosen));
    }
    const proposed = matching(open.filter(relevant), question, (f) => f.activity ?? '');
    if (!proposed.length)
      return clarify(
        rows.length && rows.length < activities.length
          ? 'No ' + desired.join(' or ') + ' is set for ' + labels(rows, (a) => a.label) + ' yet.'
          : activities.length
            ? 'No ' + desired.join(' or ') + ' is agreed yet.'
            : noActivities,
      );
    return clarify(
      'Chat suggestions — ' +
        unique(proposed.map((f) => f.value)).join(', ') +
        '. ' +
        (slotQuestions(proposed).join(' ') || 'Can the organizer confirm?'),
      refs(proposed),
    );
  }

  const counted = q.match(/\bhow many (?!people|persons?|guests?|friends?|folks|seats?|of|are|is|were|will|have|has|had|do|did|can|for|in|on|to|more|others?|confirm\w*|going|coming|came|said|repl\w+)(\p{L}+)/u)?.[1];
  if (counted) return clarify('The plan does not record how many ' + counted + '. Ask “How many people are coming?”.');
  if (attendance || (why && people.length) || (people.length && /\b(?:is|am|was|are)\b.*\bin\b/u.test(q))) {
    const replies = attendanceAnswer(ask, why);
    // A cost or a task can be declined too.
    const declined = /\bdeclin\w*\b/u.test(q)
      ? (plan.approvals ?? []).filter((p) => p.declined.some((id) => about(ask, id)))
      : [];
    if (!declined.length) return replies;
    const lines = declined.map(
      (p) => list(p.declined.filter((id) => about(ask, id)).map(display)) + ' declined ' + p.title + '.',
    );
    return answer(lines.join(' ') + ' ' + replies.answer, [...refs(declined), ...replies.sources]);
  }

  if (/\b(?:decid\w*|decisions?|agree|agreed|approved|settled|final\w*|change[ds]?|summary|kyun|why)\b/u.test(q)) {
    const { rows, missing } = locate(activities, question, (a) => a.label, placing(ask));
    const all = plan.decisions ?? [];
    const named = missing ? all.filter((d) => missing.split(' ').some((w) => has(d.text, w))) : [];
    if (missing && !named.length && activities.length)
      return clarify('No decision about “' + missing + '” is recorded.');
    const some = !missing && rows.length < activities.length;
    const log = missing ? named : some ? all.filter((d) => rows.some((a) => d.text.startsWith(a.label))) : matching(all, question, (d) => d.text);
    // The saved schedule does not tell what changed. Only decisions do.
    if (/\bchange[ds]?\b/u.test(q))
      return answer(
        log.length
          ? log.map((d) => d.text).join('. ')
          : 'No decided changes are recorded' + (some ? ' for ' + labels(rows, (a) => a.label) : '') + '. Plan history lists every edit.',
        refs(log),
      );
    const settled = missing ? [] : agreed.filter((f) => belongs(f, rows));
    const lines = [
      ...log.map((d) => d.text),
      ...settled.map((f) => [f.activity, kind(f), f.value].filter(Boolean).join(' ')),
    ];
    if (lines.length) return answer(lines.join('. '), [...refs(log), ...refs(settled)]);
    return clarify('Nothing is agreed yet.');
  }
  // "What about Sunday?" and "And the cab?" name a day or an activity only.
  if (activities.length) {
    const { rows, missing, other } = locate(activities, question, (a) => a.label, placing(ask));
    const day = daysIn(question, plan.today);
    if (other) return anotherDay(ask, other);
    if (missing && (day.week.size || day.dates.size))
      return absent(missing, 'activity', labels(activities, (a) => a.label));
    const facts = agreed.filter((f) => f.activity && slots.includes(kind(f)) && belongs(f, rows));
    if (rows.length < activities.length && !missing && facts.length)
      return answer(
        'Agreed — ' + facts.map((f) => [f.activity, kind(f), f.value].join(' ')).join('. ') + '.',
        refs(facts),
      );
  }
  return clarify(lost);
}
