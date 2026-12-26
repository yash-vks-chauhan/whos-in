import { resolveIdentity } from '../src/chat.js';
import { assess, type Scenario } from './cases.js';

type Answer = Scenario['expected'];
export type Prediction = { scenario: Scenario; observed?: Answer };

// Multisets matter for parties. Guests are anonymous but must belong to the
// expected speaker and invitation. A correct group total cannot hide a swap.
function metric() {
  let hits = 0,
    predicted = 0,
    reference = 0;
  return {
    record(want: string[], got: string[]) {
      const remaining = new Map<string, number>();
      for (const key of want) remaining.set(key, (remaining.get(key) ?? 0) + 1);
      for (const key of got) {
        const left = remaining.get(key);
        if (left) {
          hits++;
          remaining.set(key, left - 1);
        }
      }
      predicted += got.length;
      reference += want.length;
    },
    summary() {
      return {
        hits,
        predicted,
        reference,
        extra: predicted - hits,
        missed: reference - hits,
        precision: predicted ? hits / predicted : null,
        recall: reference ? hits / reference : null,
      };
    },
  };
}

export function aggregate(rows: Prediction[]) {
  const invitations = metric(),
    confirmed = metric(),
    cancelled = metric(),
    tentative = metric();
  const guests = metric(),
    evidence = metric(),
    reviews = metric();
  let exact = 0,
    counts = 0,
    extraSeats = 0,
    lostSeats = 0,
    errors = 0,
    chatter = 0,
    falseStarts = 0;
  for (const { scenario, observed } of rows) {
    const expected = scenario.expected;
    // Failures contribute all missing reference items and never pass a quiet case.
    const result = observed ?? { counts: {}, people: [], review: [] };
    const score = assess(scenario, result);
    if (!observed) errors++;
    if (observed && score.exact) exact++;
    if (observed && score.counts) counts++;
    if (!Object.keys(expected.counts).length) {
      chatter++;
      if (Object.keys(result.counts).length) falseStarts++;
    }
    extraSeats += score.extraSeats;
    lostSeats += score.lostSeats;
    const ids = resolveIdentity(scenario);
    const keys = (answer: Answer, kind: string) =>
      answer.people.flatMap((line) => {
        const [invite, source, status, extra] = line.split(' ');
        const person = ids.speakers.get(source!) ?? 'unknown:' + source;
        const times =
          kind === 'guest' && status === 'confirmed' ? Number(extra ?? 0) : Number(status === kind);
        return Array<string>(times).fill(JSON.stringify([invite, person]));
      });
    invitations.record(Object.keys(expected.counts), Object.keys(result.counts));
    evidence.record(expected.people, result.people);
    reviews.record(expected.review, result.review);
    for (const [kind, tally] of Object.entries({ confirmed, cancelled, tentative, guest: guests }))
      tally.record(keys(expected, kind), keys(result, kind));
  }
  return {
    total: rows.length,
    errors,
    exact,
    counts,
    chatter,
    falseStarts,
    extraSeats,
    lostSeats,
    invitations: invitations.summary(),
    confirmed: confirmed.summary(),
    cancelled: cancelled.summary(),
    tentative: tentative.summary(),
    guests: guests.summary(),
    reviews: reviews.summary(),
    evidence: evidence.summary(),
  };
}

export function percentile(ms: number[], fraction: number) {
  if (!ms.length) return null;
  const ordered = ms.slice().sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)];
}
