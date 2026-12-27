import { expect, test } from 'vitest';
import { addActivity, addPerson, goa } from '../src/domain/plan.js';
import { type Preview } from '../src/domain/proposals.js';
import { whatIf } from '../src/domain/what-if.js';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { database } from '../src/server/db.js';
import { ask } from '../src/server/workspace.js';

const prompt = 'What if Aman comes Saturday and Priya checks us in on Friday?';
function response(q: string, plan = goa('trip')) {
  const copy = structuredClone(plan);
  const result = ask(plan, q);
  expect(plan).toEqual(copy);
  if (!('preview' in result)) throw Error(result.answer);
  return result;
}

test('the question previews only Friday, identifies new approvers and preserves the deposit', () => {
  const r = response(prompt);
  expect(r.sources).toEqual(['fri', 'checkin', 'room']);
  expect(r.answer).toContain('Aman or the organizer must confirm');
  expect(r.answer).toContain('from Aman to Priya');
  for (const who of ['Rahul', 'Neha', 'Priya'])
    expect(r.answer).toContain(who + ' INR 1500.00 → INR 2000.00');
  expect(r.preview.items).toMatchObject([
    {
      item: { kind: 'attendance', before: 'confirmed', after: 'cancelled', person: 'aman', activity: 'fri' },
    },
    { item: { kind: 'task', before: 'aman', after: 'priya', required: ['priya'] } },
    {
      item: { kind: 'split', expense: 'room', after: { priya: 200000, neha: 200000, rahul: 200000 } },
      dependsOn: [0],
    },
  ]);
});

test('a different trip, names, nights and task title use the actual plan records', () => {
  const p = goa('another');
  p.participants.aman!.name = 'Kai Lee';
  p.participants.priya!.name = 'Amal';
  p.activities.fri!.title = 'Sunday stay';
  p.activities.sat!.title = 'Monday stay';
  p.tasks.checkin!.title = 'Key collection';
  const result = response(
    'Suppose Kai Lee arrives on Monday and Amal takes over key collection on Sunday?',
    p,
  );
  expect(result.answer).toContain('Kai Lee would skip Sunday stay');
  expect(result.answer).toContain('from Kai Lee to Amal');
  expect(result.preview.items).toHaveLength(3);
});

test('two people leaving the trip recomputes the hotel and cab with separate dependencies', () => {
  const r = response('What if Aman and Neha drop out of the trip?');
  expect(r.changes).toHaveLength(6);
  expect(r.preview.warnings).toContain('Aman is responsible for Check-in. Choose a new owner if needed.');
  const expenses = r.preview.items.filter((i) => i.item.kind === 'split');
  expect(expenses).toHaveLength(2);
  for (const { item, dependsOn } of expenses) {
    expect(dependsOn).toHaveLength(2);
    expect(dependsOn.map((i) => r.changes[i])).toMatchObject([
      { activity: item.activity, person: 'aman' },
      { activity: item.activity, person: 'neha' },
    ]);
    const share = item.activity === 'fri' ? 300000 : 60000;
    expect(item.after).toEqual({ rahul: share, priya: share });
  }
});

test('two independent clauses can affect separate activities or combine a cancellation and a task', () => {
  expect(response('What if Aman skips Friday and Priya takes over check-in?').changes).toEqual(
    response(prompt).changes,
  );
  const r = response('What if Aman skips Friday and Neha skips the airport cab?');
  expect(r.changes).toEqual([
    { kind: 'attendance', activity: 'fri', person: 'aman', after: 'cancelled' },
    { kind: 'attendance', activity: 'ride', person: 'neha', after: 'cancelled' },
  ]);
  expect(r.preview.items).toHaveLength(4);
});

test('a ride-only cancellation keeps both nights and pending RSVPs separate', () => {
  const p = goa('trip');
  p.activities.sat!.attendance.aman!.status = 'tentative';
  const r = response('What if Aman cancels the taxi?', p);
  expect(r.sources).toEqual(['ride', 'taxi']);
  expect(r.preview.items).toHaveLength(2);
  expect(response('What if Aman leaves the trip?', p).changes).toHaveLength(2);
  expect(whatIf(p, 'Who is coming on Friday?')).toBeUndefined();
});

test.each([
  'Aman skips the hotel',
  'Aman comes Sunday',
  'Aman and Aman drop out of the trip',
  'Aman and Sam cancel the cab',
  'Priya comes Saturday and Priya checks us in on Friday',
  'Aman comes Saturday and Neha pays for him',
  'Aman comes Saturday and Priya checks us in on Saturday',
  'Aman cancels the cab and book the hotel',
  'Aman does not cancel the cab',
  'Aman leaves the trip except for Friday',
  'Aman might come Saturday',
  'the hotel costs more',
])('clarifies the whole request without a partial action for %s', (q) => {
  const p = goa('trip');
  const r = ask(p, 'What if ' + q + '?');
  expect(r.clarification).toBe(true);
  expect(r).not.toHaveProperty('preview');
  expect(r).not.toHaveProperty('changes');
});

test('ambiguous names, other Friday plans, unconfirmed guests and disputed attendance require review', () => {
  for (const edit of [
    (p: ReturnType<typeof goa>) => addPerson(p, { id: 'other', name: 'Aman' }),
    (p: ReturnType<typeof goa>) => addActivity(p, { id: 'dinner', title: 'Friday dinner' }),
    (p: ReturnType<typeof goa>) => addPerson(p, { id: 'guest', name: 'Plus one', host: 'aman' }),
    (p: ReturnType<typeof goa>) => {
      p.activities.fri!.attendance.rahul!.disputed = 'cancelled';
    },
    (p: ReturnType<typeof goa>) => {
      p.activities.sat!.attendance.aman!.reconfirm = true;
    },
  ]) {
    const p = goa('trip');
    edit(p);
    expect(ask(p, prompt)).toMatchObject({ clarification: true });
  }
});

const aman = (activity: string, after: 'cancelled' | 'confirmed' = 'cancelled') => ({
  kind: 'attendance',
  person: 'aman',
  activity,
  after,
});
const checkin = { kind: 'task', task: 'checkin', after: 'priya' };
test.each([
  ['Priya checks us in on Friday and Aman skips Friday', [checkin, aman('fri')]],
  ['Priya takes over check-in and Aman comes Saturday', [checkin, aman('fri')]],
  ['Aman doesn’t come on Friday', [aman('fri')]],
  ["Aman can't make it on Friday", [aman('fri')]],
  ['Aman is not coming on Friday', [aman('fri')]],
  ['Aman skips the Friday night hotel', [aman('fri')]],
  ['Aman skips 15 January', [aman('fri')]],
  ['Aman skips Friday and Saturday', [aman('fri'), aman('sat')]],
  ['Aman skips both hotels', [aman('fri'), aman('sat')]],
  ['Aman skips both nights', [aman('fri'), aman('sat')]],
  ['Aman skips Friday, and cancels the cab', [aman('fri'), aman('ride')]],
  ['Aman skips the weekend', [aman('fri'), aman('sat'), aman('ride')]],
  ['Aman, Neha and Priya skip Friday', ['aman', 'neha', 'priya'].map((person) => ({ ...aman('fri'), person }))],
])('reads the natural wording “%s”', (q, changes) => {
  expect(response('What if ' + q + '?').changes).toEqual(changes);
});

test.each([
  ['Vikram skips Friday', 'I can’t find “Vikram” in this plan.'],
  ['Aman skips Monday', 'I can’t find “Monday” in this plan.'],
  ['Aman skips dinner on Friday', 'I can’t find “dinner on Friday” in this plan.'],
  ['Aman skips the hotel', '“the hotel” matches Friday hotel and Saturday hotel. Name one of them.'],
  ['Aman takes over check-in', 'Aman already has Check-in.'],
  ['Priya takes over cooking', 'I can’t find the task “cooking”.'],
  ['Aman comes on Friday', 'Aman is already going to Friday hotel. Name the activity that Aman would skip.'],
  // He may still be there on Friday, so this is not the same as skipping it.
  ['Aman leaves Friday', 'Does Aman skip that day or travel home on it?'],
  ['Aman never skips Friday', 'For example: “What if Aman skips Friday hotel?”'],
  ['nobody skips Friday', 'For example: “What if Aman skips Friday hotel?”'],
])('says what is unclear about “%s”', (q, reason) => {
  const r = ask(goa('trip'), 'What if ' + q + '?');
  expect(r).toMatchObject({ clarification: true });
  expect(r.answer).toContain(reason);
});

test('days come from saved dates, first names are enough and a declined place can be filled again', () => {
  const p = goa('trip');
  p.participants.aman!.name = 'Zoë Lee';
  p.activities.fri!.title = 'Hotel night 1';
  p.activities.sat!.title = 'Hotel night 2';
  for (const q of ['Zoe comes Saturday', 'Zoë skips Friday', 'Zoe Lee skips hotel night 1'])
    expect(response('What if ' + q + '?', p).changes).toEqual([aman('fri')]);
  p.activities.fri!.attendance.aman!.status = 'cancelled';
  expect(ask(p, 'What if Zoe skips Friday?').answer).toBe('Zoë Lee is already not going to Hotel night 1.');
  const back = response('What if Zoe comes back on Friday?', p);
  expect(back.changes).toEqual([aman('fri', 'confirmed')]);
  expect(back.answer).toContain('Zoë Lee would join Hotel night 1.');
  addPerson(p, { id: 'other', name: 'Zoe Khan' });
  expect(ask(p, 'What if Zoe skips Saturday?').answer).toBe(
    'Do you mean Zoë Lee or Zoe Khan? Use the full name.',
  );
  expect(response('What if Zoe Lee skips Saturday?', p).changes).toEqual([aman('sat')]);
});

test('guests, conflicts and other plans on the missed day are named instead of guessed', () => {
  const p = goa('trip');
  addPerson(p, { id: 'guest', name: 'Zoya', host: 'aman' });
  p.activities.fri!.attendance.guest = { status: 'confirmed', actor: 'organizer', sources: [] };
  expect(ask(p, 'What if Aman skips Friday?').answer).toContain('Zoya is a guest of Aman.');
  expect(response('What if Aman and Zoya skip Friday?', p).changes).toHaveLength(2);
  expect(response('What if Aman’s guest skips Friday?', p).changes).toMatchObject([{ person: 'guest' }]);
  const other = response('What if Neha skips Friday?', p);
  expect(other.preview.warnings).toEqual(['A guest is going. Choose the shares for Friday hotel yourself.']);

  const c = goa('trip');
  c.activities.fri!.attendance.rahul!.disputed = 'cancelled';
  expect(ask(c, 'What if Aman skips Friday?').answer).toBe(
    'Rahul has two different replies for Friday hotel. Resolve them first.',
  );
  expect(response('What if Aman skips the cab?', c).changes).toEqual([aman('ride')]);

  const d = goa('trip');
  addActivity(d, { id: 'dinner', title: 'Dinner', date: '2027-01-15' });
  expect(ask(d, 'What if Aman comes Saturday?').answer).toContain(
    'Aman may also miss Dinner. Name every activity that Aman skips',
  );
  expect(response('What if Aman skips Friday hotel and dinner?', d).changes).toEqual([aman('fri'), aman('dinner')]);
});

test('organizer-only preview expires on an actual roster edit and cannot be shared', async () => {
  const db = await database();
  try {
    const api = createApi(db, { secret: token() });
    const post = (path: string, body: unknown, bearer?: string) =>
      api({ method: 'POST', path: '/api/' + path, operation: token(), body, bearer });
    const { id, token: owner } = (await post('demos', {})).data as { id: string; token: string };
    const root = 'plans/' + id + '/';
    const link = (await post(root + 'links', { person: 'aman' }, owner)).data as { token: string };
    expect((await post(root + 'ask', { question: prompt }, link.token)).status).toBe(403);
    const preview = await post(root + 'ask', { question: prompt }, owner);
    expect(preview.status).toBe(200);
    const { revision, changes } = preview.data as Preview;
    expect(
      (
        await post(
          root + 'attendance',
          { revision, activity: 'fri', person: 'neha', status: 'cancelled' },
          owner,
        )
      ).status,
    ).toBe(200);
    const stale = await post(
      root + 'proposals',
      { revision, changes, select: [0, 1, 2], reason: 'late arrival' },
      owner,
    );
    expect(stale.status).toBe(409);
    const view = await api({ method: 'GET', path: '/api/plans/' + id, bearer: owner });
    expect(view.data).toMatchObject({
      plan: { proposals: [], expenses: { room: { total: 600000 } }, tasks: { checkin: { owner: 'aman' } } },
    });
  } finally {
    await db.close();
  }
}, 30000);
