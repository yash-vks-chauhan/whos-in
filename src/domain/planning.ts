import { resolveIdentity, type Chat } from '../chat.js';
import type { Roster } from '../roster.js';

export type Fact = {
  kind: string;
  value: string;
  participant: string;
  sources: string[];
  owner?: string;
  deadline?: string;
  activity?: string;
  alternatives?: string[];
  uncertain?: boolean;
};

// The caller supplies only records visible to the person asking. Never infer
// an agreed value or a financial commitment from a chat excerpt.
export type QuestionContext = {
  chat?: Chat;
  excerpts?: Record<string, string>;
  balances?: Record<string, Record<string, number>>;
  balanceSources?: string[];
  names?: Record<string, string>;
  roster?: Roster;
  facts?: Fact[];
  agreed?: Fact[];
  decisions?: Array<{ text: string; sources: string[] }>;
  expenses?: Array<{
    title: string;
    currency: string;
    amount: number;
    shares?: Record<string, number>;
    paidBy?: string;
    sources: string[];
  }>;
  tasks?: Array<{ title: string; owner?: string; deadline?: string; status?: string; sources: string[] }>;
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
const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const has = (s: string, phrase: string) => !!phrase && (' ' + key(s) + ' ').includes(' ' + key(phrase) + ' ');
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

function expenseAnswer(
  q: string,
  context: QuestionContext,
  person: string | undefined,
  display: (id: string) => string,
) {
  const payer = /\b(?:who paid|paid by|payer|who covered|kisne)\b/u.test(q);
  const share = /\b(?:shares?|owes?|split|each|contribut\w*|hissa|per person|pay)\b/u.test(q);
  const outstanding = /\b(?:owe|owes|owed|balance\w*|remaining|outstanding|left to pay)\b/u.test(q);
  if ((share || outstanding) && !person && /\b(?:does|my|i|meri|mera)\b/u.test(q))
    return clarify('Whose share should I check?');
  if (outstanding && context.balances) {
    const lines = Object.entries(context.balances).flatMap(([currency, values]) =>
      Object.entries(values)
        .filter(([id]) => !person || id === person)
        .map(
          ([id, amount]) =>
            display(id) +
            (amount > 0 ? ' is owed ' : amount < 0 ? ' owes ' : ' has a zero balance of ') +
            money(currency, Math.abs(amount)),
        ),
    );
    if (!lines.length) return clarify('Which participant has a recorded balance?');
    return answer('Net across all expenses — ' + lines.join('. ') + '.', context.balanceSources);
  }
  const rows = matching(context.expenses ?? [], q, (e) => e.title);
  if (!rows.length) return clarify('Which expense should we add to the plan?');
  const lines: string[] = [];
  const totals = new Map<string, bigint>();
  let missing = false;
  for (const e of rows) {
    const parts = Object.entries(e.shares ?? {}).filter(([id]) => !person || id === person);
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
    totals.set(e.currency, (totals.get(e.currency) ?? 0n) + BigInt(e.amount));
  }
  if (outstanding)
    return clarify(
      lines.join('. ') + '. These are assigned costs. Which payments have already cleared?',
      refs(rows),
    );
  if (rows.length > 1 && /\b(?:total|spent|in all|altogether)\b/u.test(q))
    lines.push(
      'Total by currency — ' + [...totals].map(([currency, total]) => money(currency, total)).join(', '),
    );
  return answer(
    lines.join('. ') + (missing ? '. Some payment details are missing.' : '.'),
    refs(rows),
    missing,
  );
}

function taskAnswer(
  q: string,
  plan: QuestionContext,
  person: string | undefined,
  display: (id: string) => string,
  supplied: Fact[],
) {
  const unassigned = /\b(?:need(?:s)? owners?|unassigned|without (?:an? )?owner|no owner)\b/u.test(q);
  const tasks = matching(
    (plan.tasks ?? []).filter((t) => (!person || t.owner === person) && (!unassigned || !t.owner)),
    q,
    (t) => t.title,
  );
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
    supplied.filter((f) => f.kind === 'task' && (!person || person === f.owner)),
    q,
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
  const deadlines = supplied.filter((f) => f.kind === 'deadline' && (!person || f.owner === person));
  if (deadlines.length)
    return clarify(
      'The chat mentions ' + unique(deadlines.map((f) => f.value)).join(' or ') + '. Which task is this for?',
      refs(deadlines),
    );
  return clarify('Which task and owner should be recorded?');
}

export function askPlan(question: string, plan: QuestionContext): Answer {
  const q = key(question);
  if (!q) return clarify('Which part of the plan would you like to check?');
  const names: Record<string, string> = Object.fromEntries(plan.chat ? resolveIdentity(plan.chat).names : []);
  for (const activity of plan.roster?.activities ?? []) {
    for (const person of activity.people) names[person.participant] = person.name;
  }
  Object.assign(names, plan.names);
  const display = (id: string) => (Object.hasOwn(names, id) ? names[id]! : id);
  const mentioned = Object.keys(names).filter((id) => has(q, names[id]!) || has(q, id));
  if (mentioned.length > 1) return clarify('Which participant do you mean? Please use one participant ID.');
  if (/\b(?:what if|suppose|simulate|hypothetical)\b/u.test(q))
    return clarify('Which attendance, expense or task change should we preview in a simulation?');
  const self = /\b(?:i|me|my|mine|mera|meri)\b/u.test(q.replace(/\b(?:show|tell|give|remind) me\b/u, ''));
  const person = mentioned[0] ?? (self ? plan.actor : undefined);
  if (self && !person) return clarify('Which participant are you asking about?');
  const namedQuery = q.match(
    /^(?:is|did|does|can|why did|why is|why was|how much does) ([\p{L}\d_-]+) (?:joining|in|coming|pay|owe|attend|cancel\w*|confirmed|available|free)\b/u,
  );
  if (!person && namedQuery && !/^(?:everyone|anyone|the|a|we|it|this|that|someone)$/u.test(namedQuery[1]!))
    return clarify('Which participant ID should I check?');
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
    /\b(?:unresolved|clarif\w*|unanswered|conflicts?|open questions?|needs review|still pending|what is missing|still missing|what is undecided)\b/u.test(
      q,
    )
  ) {
    const pending = plan.roster?.questions ?? [];
    const prompts = unique([
      ...(plan.questions ?? []),
      ...pending.map((p) => p.question),
      ...slotQuestions(open),
      ...open.filter((f) => f.kind === 'task' && !f.owner).map((f) => 'Who will ' + f.value + '?'),
    ]);
    return prompts.length
      ? answer(prompts.join(' '), [
          ...pending.map((p) => p.messageId),
          ...refs(open.filter((f) => slots.includes(kind(f)) || f.kind === 'task')),
        ])
      : answer('No open questions are recorded.');
  }
  if (
    /\b(?:expense\w*|cost\w*|spent|pay\w*|paid|owes?|owed|balance\w*|outstanding|split|shares?|budget|bill|how much|money|kharcha|hissa)\b/u.test(
      q,
    )
  )
    return expenseAnswer(q, plan, person, display);

  if (
    /\b(?:tasks?|todo|to do|deadline\w*|due|assigned|unassigned|responsible|handling|owners?|owns|in charge|booking|who will|who (?:is |s )?(?:doing|bringing|handles|arranges|books|organizes)|kaun karega)\b/u.test(
      q,
    )
  )
    return taskAnswer(q, plan, person, display, supplied);

  const personal = /\b(?:availability|available|unavailable|free|busy)\b/u.test(q)
    ? 'availability'
    : /\b(?:prefer\w*|diet\w*|allerg\w*|vegetarian|veg|food choice|pasand)\b/u.test(q)
      ? 'preference'
      : '';
  if (personal) {
    const facts = [...agreed, ...open].filter(
      (f) => f.kind === personal && (!person || person === f.participant),
    );
    if (!facts.length) return clarify('Whose ' + personal + ' should we confirm?');
    return answer(facts.map((f) => display(f.participant) + ' — ' + f.value).join('. '), refs(facts));
  }

  const attendance =
    /\b(?:attend\w*|join\w*|coming|going|booked|rsvp|guests?|cancel\w*|withdraw\w*|tentative|maybe|uncertain|undecided|unconfirmed|who s in|who is in|confirmed|declined|how many|headcount|kaun|kitne|seats?|dropped out|who is on|who s on|who needs)\b/u.test(
      q,
    );
  const why = /\b(?:why|kyun|reason|evidence|proof)\b/u.test(q);
  const desired: string[] = [];
  if (/\b(?:when|kab|date\w*|day)\b/u.test(q)) desired.push('date');
  if (/\b(?:when|kab|time|baje)\b/u.test(q)) desired.push('time');
  if (
    /\b(?:venue|location|meeting point|pickup|kahan mil)\b/u.test(q) ||
    /\b(?:where|kahan|kidhar)\b.*\b(?:meet\w*|mil\w*)\b/u.test(q)
  )
    desired.push('venue');
  if (/\b(?:destination|travel to|going to|headed|trip to|where are we going|kahan ja|kidhar ja)\b/u.test(q))
    desired.push('destination');
  if (!desired.length && /\b(?:where|kahan|kidhar)\b/u.test(q)) desired.push('venue', 'destination');
  if (desired.length && !(attendance && /\b(?:who|how many|kaun)\b/u.test(q))) {
    const activities = unique([
      ...(plan.roster?.activities ?? []).map((a) => a.label),
      ...agreed.flatMap((f) => (f.activity ? [f.activity] : [])),
    ]);
    const relevantLabels = matching(activities, q, (value) => value);
    const relevant = (f: Fact) =>
      desired.includes(kind(f)) &&
      (!f.activity || !activities.includes(f.activity) || relevantLabels.includes(f.activity));
    const chosen = matching(agreed.filter(relevant), q, (f) => f.activity ?? '');
    if (chosen.length) {
      const lines = unique(chosen.map((f) => [f.activity, kind(f), f.value].filter(Boolean).join(' ')));
      return answer('Agreed — ' + lines.join('. ') + '.', refs(chosen));
    }
    const proposed = matching(open.filter(relevant), q, (f) => f.activity ?? '');
    if (!proposed.length) return clarify('What ' + desired.join(' and ') + ' should be agreed?');
    return clarify(
      'Chat suggestions — ' +
        unique(proposed.map((f) => f.value)).join(', ') +
        '. ' +
        (slotQuestions(proposed).join(' ') || 'Can the organizer confirm?'),
      refs(proposed),
    );
  }

  if (attendance || (why && person) || (person && /\b(?:is|am|was)\b.*\bin\b/u.test(q))) {
    const options = plan.roster?.activities ?? [];
    if (!options.length) return clarify('Which attendance list should I check?');
    const selected = matching(options, q, (a) => a.label);
    const unresolved = /\b(?:not confirmed|unconfirmed|hasn t confirmed|has not confirmed)\b/u.test(q);
    const status = /\b(?:cancel\w*|withdraw\w*|dropped out|not coming|declined)\b/u.test(q)
      ? 'cancelled'
      : /\b(?:maybe|tentative|unsure|uncertain|undecided)\b/u.test(q)
        ? 'tentative'
        : 'confirmed';
    const sources: string[] = [],
      lines: string[] = [];
    let quoteFound = false;
    for (const a of selected) {
      const people = a.people.filter((p) =>
        person ? p.participant === person : unresolved ? p.status !== 'confirmed' : p.status === status,
      );
      if (unresolved && !people.length && !person) {
        lines.push(a.label + ' — no tentative or cancelled replies recorded');
        continue;
      }
      if (person && !people.length) continue;
      const roster = people.map((p) => {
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
          p.status +
          ')' +
          (quote ? ' “' + quote + '”' : '')
        );
      });
      lines.push(
        a.label +
          ' — ' +
          (!person && !unresolved && status === 'confirmed'
            ? a.count + ' confirmed' + (people.length ? ', ' : '')
            : '') +
          (roster.join(', ') || (status === 'confirmed' ? '' : 'no ' + status + ' replies recorded')),
      );
    }
    if (!lines.length) return clarify('Which activity has an RSVP from ' + display(person!) + '?');
    if (why && !quoteFound)
      return clarify(
        lines.join('. ') + '. No reason is recorded in the approved excerpts. Which source should I check?',
        sources,
      );
    return answer(lines.join('. '), sources);
  }

  if (
    /\b(?:decid\w*|decisions?|agree|agreed|approved|settled|final\w*|plan|changed|changes|summary|kyun|why)\b/u.test(
      q,
    )
  ) {
    const log = matching(plan.decisions ?? [], q, (d) => d.text);
    const lines = [
      ...log.map((d) => d.text),
      ...agreed.map((f) => [f.activity, kind(f), f.value].filter(Boolean).join(' ')),
    ];
    if (lines.length) return answer(lines.join('. '), [...refs(log), ...refs(agreed)]);
    return clarify('Which decision should the organizer confirm?');
  }
  return clarify(
    'Are you asking about attendance, dates, places, preferences, expenses, tasks or decisions?',
  );
}
