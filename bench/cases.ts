import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { chatSchema, resolveIdentity } from '../src/chat.js';
import { expected as controls } from '../src/score.js';
import { parseWhatsApp } from '../src/whatsapp.js';

const schema = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]+$/), focus: z.string().min(1),
  messages: chatSchema.shape.messages,
  expected: z.strictObject({
    counts: z.record(z.string(), z.int().nonnegative()),
    people: z.array(z.string().regex(/^\S+ \S+ (confirmed( \+[1-9]\d?)?|tentative|cancelled)$/)),
    review: z.array(z.string().regex(/^\S+ (unclear|guest_name|missing_parent|identity|missing_link|conflicting_link|invalid_reference)$/)),
  }),
});

type Answer = z.infer<typeof schema>['expected'];
export type Scenario = z.infer<typeof schema> & { group: string; split: 'control' | 'development' | 'holdout' };
const read = (path: string) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const lastSources: Record<string, string[]> = {
  original: ['r1', 'r2'], swapped: ['r2', 'r1'], missing: [],
  goa: ['r3', 'r4'], maybe: ['r1', 'r2'], hinglish: ['r3', 'r2'],
};

export function validate(c: Scenario) {
  const { messages } = chatSchema.parse({ messages: c.messages });
  const pos = new Map(messages.map((m, i) => [m.id, i]));
  const ids = resolveIdentity({ messages });
  const counts = new Map(Object.keys(c.expected.counts).map(k => [k, 0]));
  const seen = new Set<string>();
  for (const id of counts.keys()) if (!pos.has(id)) throw Error(c.name + ' invalid invitation ' + id);
  for (const line of c.expected.people) {
    const [invite, source, status, extra] = line.split(' ');
    const key = invite + ':' + ids.speakers.get(source!);
    if (seen.has(key) || !counts.has(invite!) || !pos.has(source!) || pos.get(invite!)! >= pos.get(source!)!)
      throw Error(c.name + ' invalid source or duplicate person ' + line);
    seen.add(key);
    if (status === 'confirmed') counts.set(invite!, counts.get(invite!)! + 1 + Number(extra ?? 0));
    if (extra && !c.expected.review.includes(source + ' guest_name')) throw Error(c.name + ' missing guest review');
  }
  if (!isDeepStrictEqual(Object.fromEntries(counts), c.expected.counts))
    throw Error(c.name + ' counts disagree with roster ' + JSON.stringify(Object.fromEntries(counts)));
  for (const q of c.expected.review) if (!pos.has(q.split(' ')[0]!)) throw Error(c.name + ' invalid review ' + q);
  if (new Set(c.expected.review).size !== c.expected.review.length) throw Error(c.name + ' duplicate review');
}

export function fieldSuite(): Scenario[] {
  const names = new Set<string>();
  const sources = new Set<string>();
  const cases: Scenario[] = [];
  for (const split of ['development', 'holdout'] as const) {
    const size = split === 'development' ? 100 : 50;
    const items = z.array(schema).length(size).parse(read('scenarios/field/' + split + '.json'));
    for (const item of items) {
      const c = { ...item, group: 'field', split };
      const messages = JSON.stringify(item.messages);
      if (names.has(c.name) || sources.has(messages)) throw Error('Duplicate case or chat ' + c.name);
      validate(c);
      cases.push(c);
      names.add(c.name);
      sources.add(messages);
    }
  }
  return cases;
}

// These are new development checks. Keep the published 197-case comparison
// reproducible and report these results separately. Only neutral chatter is
// inserted before the final message in each long variation.
export function stressSuite(): Scenario[] {
  const examples = z.array(schema).length(32).parse(read('scenarios/stress.json'));
  const cases: Scenario[] = examples.map(c => ({ ...c, group:'stress', split:'development' }));
  const noise = [
    'The file finished uploading.',
    'Photo saved in the shared album.',
    'I fixed a typo in the caption.',
    'The network is back.',
    'Thanks for posting the photos.',
    'That is a great picture.',
  ];
  for (const [key, size] of [['train',130],['nested',240],['quote-churn',410],['two-days',640]] as const) {
    const original = cases.find(c=>c.name==='stress-'+key);
    if (!original) throw Error('Missing stress fixture.');
    const messages = original.messages.slice();
    const filler = Array.from({length:size},(_,i)=>({
      id:'f'+(i+1), author:'Reader '+(i%9), participantId:'reader'+(i%9),
      text:noise[i%noise.length]!,
    }));
    messages.splice(messages.length-1,0,...filler);
    cases.push({...original, name:original.name+'-long', messages, group:'stress-long'});
  }
  if(new Set(cases.map(c=>c.name)).size!==cases.length) throw Error('Duplicate stress case.');
  for (const c of cases) validate(c);
  return cases;
}

export function longSuite(): Scenario[] {
  return ['wedding','apartments','relay','outing','parents'].map(name=>{
    const input = read('scenarios/long/' + name + '.json');
    if (name === 'relay' || name === 'apartments') {
      const exported = readFileSync(new URL('../scenarios/long/'+name+'.txt', import.meta.url),'utf8');
      input.messages = parseWhatsApp(exported).messages;
    }
    const c: Scenario = {...schema.parse(input), group:'whatsapp',
      split:name === 'outing' ? 'holdout' : 'development'};
    if (c.name !== name || c.messages.length < 200) throw Error('Check long fixture ' + name);
    validate(c);
    return c;
  });
}

export function suite(unseen = false, long = false): Scenario[] {
  if (long && unseen) throw Error('Choose --long or --unseen');
  if (long) return longSuite();
  if (unseen) {
    const blind = z.array(schema).length(6).parse(read('scenarios/unseen.json'))
      .map(c => ({...c, group:'unseen', split:'holdout' as const}));
    const names = new Set(suite().map(c => c.name));
    for (const c of blind) {
      if (names.has(c.name)) throw Error('Duplicate scenario name');
      names.add(c.name);
      validate(c);
    }
    return blind;
  }
  const cases: Scenario[] = Object.entries(controls).map(([name, answer]) => {
    const { messages } = chatSchema.parse(read('examples/' + name + '.json'));
    const people = answer.people.map((row, index) => {
      const source = lastSources[name]![index]!;
      const message = messages.find(m => m.id === source)!;
      if (message.author !== row.split(' ')[1]) throw Error('Check control ' + name);
      return row.replace(' ' + message.author + ' ', ' ' + source + ' ');
    });
    return { name, focus: 'Original regression control', messages, group: 'controls', split: 'control',
      expected: { ...answer, people } };
  });
  for (const group of ['changes', 'threads', 'noisy']) {
    const items = z.array(schema).length(10).parse(read('scenarios/' + group + '.json'));
    items.forEach((c, i) => cases.push({ ...c, group, split: i >= 8 ? 'holdout' : 'development' }));
  }
  if (new Set(cases.map(c => c.name)).size !== cases.length) throw Error('Duplicate scenario name');
  for (const c of cases) validate(c);
  return cases;
}

export { observe } from '../src/history/observation.js';

function difference(a: string[], b: string[]) {
  const remaining = b.slice();
  return a.filter(x => {
    const i = remaining.indexOf(x);
    if (i < 0) return true;
    remaining.splice(i, 1);
    return false;
  });
}

export function assess(c: Scenario, observed: Answer) {
  const expected = c.expected;
  const missing = difference(expected.people, observed.people);
  const extra = difference(observed.people, expected.people);
  const missedReview = difference(expected.review, observed.review);
  const extraReview = difference(observed.review, expected.review);
  const counts = isDeepStrictEqual(expected.counts, observed.counts);
  // A changed evidence reference alone fails strict matching but does not add a wrong passenger.
  const ids = resolveIdentity(c);
  const seats = (rows: string[]) => rows.flatMap(row => {
    const [invite, source, status, extra] = row.split(' ');
    const key = invite + ':' + (ids.speakers.get(source!) ?? source);
    return status === 'confirmed' ? [key, ...Array<string>(Number(extra ?? 0)).fill(key + ':guest')] : [];
  });
  const actualSeats = seats(observed.people);
  const expectedSeats = seats(expected.people);
  return {
    exact: counts && !(missing.length || extra.length || missedReview.length || extraReview.length),
    counts, missing, extra, missedReview, extraReview,
    extraSeats: difference(actualSeats, expectedSeats).length,
    lostSeats: difference(expectedSeats, actualSeats).length,
  };
}
