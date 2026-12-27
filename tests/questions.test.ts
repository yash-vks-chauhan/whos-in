import { beforeEach, describe, expect, test } from 'vitest';
import { attention, inOrder } from '../src/domain/attention.js';
import { addPerson, goa, makePlan, recordAttendance, type Plan } from '../src/domain/plan.js';
import { decide, prepare, simulate } from '../src/domain/proposals.js';
import { starters } from '../src/domain/starters.js';
import { mentions } from '../src/domain/wording.js';
import { ask } from '../src/server/workspace.js';

// Friday 15 January 2027, before noon in India.
const now = Date.parse('2027-01-15T06:00:00Z');
let plan: Plan;
beforeEach(() => {
  plan = makePlan('trip', {
    title: 'Coorg long weekend',
    zone: 'Asia/Kolkata',
    participants: [
      { id: 'a', name: 'Aman Verma' },
      { id: 'n', name: 'Neha' },
      { id: 'p', name: 'Priya' },
      { id: 'r', name: 'Rahul' },
      { id: 'w', name: 'Will' },
      { id: 'z', name: 'Zoya' },
    ],
    activities: [
      { id: 'train', title: 'Train to Mysuru', date: '2027-01-15', time: '06:30', venue: 'KSR station' },
      { id: 'home', title: 'Homestay', date: '2027-01-15', time: '14:00', venue: 'Madikeri' },
      { id: 'walk', title: 'Coffee estate walk', date: '2027-01-16', time: '09:00' },
      { id: 'sat', title: 'Dinner', date: '2027-01-16', time: '20:00', venue: 'Raintree' },
      { id: 'sun', title: 'Dinner', date: '2027-01-17' },
    ],
  });
  const replies = { a: 'confirmed', n: 'confirmed', p: 'cancelled', r: 'tentative', w: 'confirmed' } as const;
  for (const activity of ['train', 'home', 'walk', 'sat'])
    for (const [person, status] of Object.entries(replies))
      recordAttendance(plan, activity, person, status, 'organizer', []);
  const bill = { currency: 'INR', version: 1, sources: [] };
  plan.expenses.rooms = {
    ...bill,
    id: 'rooms',
    activity: 'home',
    title: 'Rooms',
    total: 900000,
    payer: 'a',
    shares: { a: 300000, n: 300000, w: 300000 },
  };
  plan.expenses.tickets = {
    ...bill,
    id: 'tickets',
    activity: 'train',
    title: 'Train tickets',
    total: 120000,
    payer: 'n',
    shares: { a: 30000, n: 30000, p: 30000, w: 30000 },
  };
  plan.tasks.book = { id: 'book', title: 'Book the rooms', activity: 'home', owner: 'a', version: 1, sources: [] };
  plan.tasks.snacks = { id: 'snacks', title: 'Bring snacks', activity: 'train', version: 1, sources: [] };
  plan.tasks.speaker = {
    id: 'speaker',
    title: 'Carry the speaker',
    activity: 'sat',
    owner: 'p',
    version: 1,
    sources: [],
  };
  plan.payments.push({
    id: 'x',
    expense: 'rooms',
    source: 's',
    from: 'n',
    to: 'a',
    kind: 'payment',
    amount: 100000,
    status: 'reported',
  });
  plan.questions.push(
    { id: 'q1', person: 'w', question: 'Can you drive?', answer: 'Yes, but not at night' },
    { id: 'q2', person: 'n', question: 'Any food allergy?' },
  );
  plan.participants.n!.preference = 'No spicy food';
});
const reply = (q: string) => ask(plan, q, {}, now);

describe('questions about people', () => {
  test.each([
    ['Who is coming to dinner on Saturday?', ['3 confirmed', 'Aman Verma', 'Neha', 'Will'], ['Homestay', '2027-01-17']],
    ['Who is on the train?', ['Train to Mysuru — 3 confirmed'], ['Homestay', 'Dinner']],
    ['Who will not come to the walk?', ['Coffee estate walk — Priya (cancelled)'], ['Neha', '3 confirmed']],
    ['Is anyone not coming on Friday?', ['Priya (cancelled)'], ['Neha', 'Dinner']],
    ['Kaun nahi aa raha Friday ko?', ['Priya (cancelled)'], ['Neha (confirmed)']],
    ['Who has not replied for the train?', ['Zoya (no reply)'], ['Rahul', 'Neha', 'Priya']],
    ['Who is still undecided about the walk?', ['Rahul (tentative)'], ['Zoya', 'Neha']],
    // "Will" is a name here only when it is used as one.
    ['Is Will coming to the walk?', ['Coffee estate walk — Will (confirmed)'], ['Neha']],
    ['Who will come to the walk?', ['3 confirmed', 'Neha'], []],
    ['Has Zoya replied?', ['Zoya (no reply)'], ['Neha (']],
    ['Are Aman and Neha coming to the walk?', ['Aman Verma (confirmed)', 'Neha (confirmed)'], ['Will']],
  ])('%s', (q, says, never) => {
    const { answer } = reply(q);
    for (const words of says) expect(answer).toContain(words);
    for (const words of never) expect(answer).not.toContain(words);
  });

  test('a conflicting reply or an old yes is never counted as going', () => {
    recordAttendance(plan, 'walk', 'n', 'cancelled', 'n', []);
    Object.assign(plan.activities.walk!.attendance.w!, { status: 'tentative', reconfirm: true });
    const { answer } = reply('Who is coming to the walk?');
    expect(answer).toContain('1 confirmed');
    expect(answer).toMatch(/Neha \(conflicting replies/u);
    expect(answer).toMatch(/Will \(must confirm again/u);
    expect(reply('Is Neha coming to the walk?').answer).toMatch(/conflicting replies/u);
  });

  test('two people with one first name are never mixed up', () => {
    addPerson(plan, { id: 'a2', name: 'Aman Singh' });
    const r = reply('Is Aman coming to the walk?');
    expect(r.clarification).toBe(true);
    expect(r.answer).toContain('Aman Verma');
    expect(r.answer).toContain('Aman Singh');
    expect(reply('Is Aman Singh coming to the walk?').answer).toContain('Aman Singh (no reply)');
    const names = { x: 'Sam', y: 'Sam K', z: 'Zoë', b: 'Bill' };
    expect(mentions('Is Sam K coming?', names)).toEqual({ ids: ['y'] });
    expect(mentions('Is Sam coming?', names)).toEqual({ ids: ['x'] });
    expect(mentions('Is Zoe coming?', names)).toEqual({ ids: ['z'] });
    expect(mentions('How much is the bill?', names)).toEqual({ ids: [] });
    expect(mentions('Has Bill paid?', names)).toEqual({ ids: ['b'] });
  });
});

describe('questions about days, places and things', () => {
  test.each([
    ['When is the Saturday dinner?', ['2027-01-16', '20:00'], ['2027-01-17', 'Homestay']],
    ['What is happening today?', ['Train to Mysuru', 'Homestay'], ['Dinner', 'Coffee']],
    ['What’s on tomorrow?', ['Coffee estate walk', 'Raintree'], ['Train', 'Homestay']],
    ['What about Sunday?', ['2027-01-17'], ['Raintree', 'Coffee']],
    ['Where is dinner on Saturday?', ['Raintree'], ['Madikeri']],
    ['What time is dinner on Sunday?', ['No time is set for Dinner (2027-01-17) yet.'], ['20:00']],
    ['Who is coming to the movie?', ['movie'], ['confirmed)']],
    ['Who is coming on Monday?', ['Monday'], ['confirmed)']],
    ['How much is dinner?', ['No expense for “dinner” is recorded.'], ['INR 9000']],
    ['How much is the train?', ['Train tickets — INR 1200.00'], ['Rooms']],
    ['Who is driving?', ['No task for “driving” is recorded.'], ['Bring snacks —']],
    ['What did Will answer?', ['Can you drive? Yes, but not at night'], ['allergy']],
    ['What does Neha prefer?', ['No spicy food'], ['drive']],
  ])('%s', (q, says, never) => {
    const { answer } = reply(q);
    for (const words of says) expect(answer).toContain(words);
    for (const words of never) expect(answer).not.toContain(words);
  });
});

test('a number in a title counts', () => {
  const p = makePlan('trip', {
    title: 'Cup',
    zone: 'Asia/Kolkata',
    participants: [{ id: 'a', name: 'Aman' }, { id: 'n', name: 'Neha' }],
    activities: [
      { id: 'm1', title: 'Match 1', date: '2027-01-15', time: '10:00' },
      { id: 'm2', title: 'Match 2', date: '2027-01-15', time: '15:00' },
    ],
  });
  recordAttendance(p, 'm1', 'a', 'confirmed', 'organizer', []);
  recordAttendance(p, 'm2', 'n', 'confirmed', 'organizer', []);
  expect(ask(p, 'Who is coming to Match 2?', {}, now).answer).toBe('Match 2 — 1 confirmed, Neha (confirmed)');
  expect(ask(p, 'What time is match 1?', {}, now).answer).toBe('Agreed — Match 1 time 10:00.');
  expect(ask(p, 'Who is coming to the match?', {}, now).answer).toContain('Match 1 — 1 confirmed, Aman (confirmed). Match 2');
});

test('check-in is the time of the hotel when no task has that name', () => {
  const p = goa('stay');
  delete p.tasks.checkin;
  const answer = (q: string) => ask(p, q, {}, now).answer;
  expect(answer('What time is check in on Friday?')).toBe('Agreed — Friday hotel time 14:00.');
  expect(answer('When is check-out on Saturday?')).toContain('Saturday hotel date 2027-01-16');
  const day = makePlan('trip', { title: 'Day out', zone: 'Asia/Kolkata', activities: [{ id: 'a', title: 'Dinner', date: '2027-01-15' }] });
  expect(ask(day, 'What time is check in?', {}, now).answer).toContain('I can’t find “check-in” in this plan.');
});

test('names and titles do not decide what a question is about', () => {
  const p = makePlan('trip', {
    title: 'Weekend',
    zone: 'Asia/Kolkata',
    participants: ['Payal', 'Grant Thomas', 'Neha'].map((name, i) => ({ id: 'u' + i, name })),
    activities: ['Costa Coffee', 'Free walking tour', 'Trip to Split', 'Final match', 'Skip Bo night'].map((title, i) => ({
      id: 'a' + i,
      title,
      date: '2027-01-1' + (5 + (i % 3)),
    })),
  });
  for (const activity of Object.keys(p.activities)) recordAttendance(p, activity, 'u0', 'confirmed', 'organizer', []);
  const answer = (q: string) => ask(p, q, {}, now).answer;
  for (const { title } of Object.values(p.activities))
    expect(answer(`Who is going to ${title}?`)).toBe(`${title} — 1 confirmed, Payal (confirmed)`);
  expect(answer('Is Payal coming to the final match?')).toBe('Final match — Payal (confirmed)');
  expect(answer('Is Grant coming to Costa Coffee?')).toBe('Costa Coffee — Grant Thomas (no reply)');
  expect(answer('When is the free walking tour?')).toContain('Free walking tour date 2027-01-16');
  expect(answer('Has Payal paid for Costa Coffee?')).toContain('No payment from Payal is recorded');
});

describe('questions about due dates, replies and days', () => {
  beforeEach(() => {
    plan.tasks.book!.due = '2027-01-15';
    plan.tasks.snacks!.due = '2027-01-14';
    delete plan.activities.sat!.attendance.z;
    Object.assign(plan.activities.walk!.attendance.a!, { status: 'tentative', reconfirm: true });
  });
  test.each([
    ['What is due today?', ['Book the rooms — Aman Verma — due 2027-01-15'], ['snacks']],
    ['What is due on Thursday?', ['Bring snacks — unassigned — due 2027-01-14'], ['rooms']],
    ['What is due on Sunday?', ['No task is due on Sunday.'], ['rooms', 'snacks']],
    ['When must the rooms be booked?', ['Book the rooms is due 2027-01-15.'], []],
    ['Who has replied to dinner on Saturday?', ['Priya (cancelled)', 'Rahul (tentative)', 'No reply yet: Zoya'], ['3 confirmed']],
    ['Has everyone replied to the Saturday dinner?', ['Zoya (no reply)'], ['confirmed']],
    ['How many replies are missing for dinner on Saturday?', ['1 missing: Zoya (no reply)'], []],
    ['Who has to reply to dinner on Saturday?', ['Zoya (no reply)'], ['Neha']],
    ['Who must confirm again?', ['Coffee estate walk — Aman Verma must confirm again after a change'], ['Dinner', 'nobody']],
    ['Who needs to reconfirm the homestay?', ['Nobody has to confirm again.'], ['can’t find']],
    ['Who must confirm the walk again?', ['Aman Verma must confirm again after a change'], ['Neha', 'confirmed,']],
    ['Who is coming to the walk on Sunday?', ['Coffee estate walk is on 2027-01-16, not on Sunday.'], ['can’t find']],
    ['Is there a homestay on Sunday?', ['Homestay is on 2027-01-15, not on Sunday.'], ['can’t find']],
    ['Who is coming to the homestay and the walk?', ['Homestay — 3 confirmed', 'Coffee estate walk — 2 confirmed'], ['Train']],
    ['What changed for the walk?', ['No decided changes are recorded for Coffee estate walk.'], []],
    ['What is left to decide?', ['Aman Verma must confirm again.'], ['is agreed']],
  ])('%s', (q, says, never) => {
    const { answer } = reply(q);
    for (const words of says) expect(answer).toContain(words);
    for (const words of never) expect(answer).not.toContain(words);
  });
});

describe('questions about money', () => {
  test('a saved answer tells what somebody eats', () => {
    plan.questions.push({ id: 'food', person: 'a', question: 'Veg or non-veg?', answer: 'Veg.' });
    expect(reply('Is Aman vegetarian?').answer).toBe('Aman Verma — Veg or non-veg? Veg');
    expect(reply('Who is vegetarian?').answer).toBe('Neha — No spicy food. Aman Verma — Veg or non-veg? Veg');
  });

  test.each([
    ['Has Neha paid for the rooms?', ['Neha paid Aman Verma INR 1000.00', 'has not confirmed it yet'], []],
    ['What payments are pending?', ['Neha paid Aman Verma INR 1000.00'], ['Will']],
    ['Who still has to pay?', ['Neha owes INR 2100.00', 'Will owes INR 3300.00'], ['is owed']],
    ['How much does Neha owe?', ['Neha owes INR 2100.00'], ['Will', 'Priya']],
    // One bill has its own debts. Neha paid the tickets, so she owes nothing for them.
    [
      'Who has not paid for the train tickets?',
      ['Aman Verma, Priya and Will still owe Neha INR 300.00 each for Train tickets.'],
      ['Neha owes', 'Rooms'],
    ],
    ['Has everyone paid for the rooms?', ['Neha and Will still owe Aman Verma INR 3000.00 each for Rooms.'], ['tickets']],
    ['Who has paid Aman?', ['Neha paid Aman Verma INR 1000.00 for Rooms', 'Neha and Will still owe Aman Verma'], ['Net across']],
    ['Which payments are not confirmed?', ['Neha paid Aman Verma INR 1000.00', 'has not confirmed it yet'], ['owes']],
    ['How much were the rooms on Sunday?', ['Rooms is for Homestay 2027-01-15.'], ['No expense']],
    ['How much did breakfast cost?', ['No expense for “breakfast” is recorded.'], ['paid by']],
    ['What is Priya’s share?', ['Train tickets — INR 1200.00, paid by Neha, shares Priya INR 300.00'], ['unrecorded', 'INR 9000']],
    ['How much does each person pay?', ['shares Aman Verma INR 3000.00, Neha INR 3000.00, Will INR 3000.00'], ['Whose']],
    ['How much does Will pay in total?', ['Total for Will — INR 3300.00'], ['Total by currency']],
    ['How much would Neha pay if Will skips the homestay?', ['Preview only.', 'Neha INR 3000.00 → INR 4500.00'], []],
    ['How much does Will owe for the rooms?', ['Will still owes Aman Verma INR 3000.00 for Rooms', 'Will owes INR 3300.00'], ['Neha']],
    ['How much does Neha owe for the train tickets?', ['Neha owes nothing for Train tickets', 'Neha owes INR 2100.00'], ['still owes']],
    ['Has Will paid for the rooms?', ['No payment from Will', 'Will still owes Aman Verma INR 3000.00'], ['Priya']],
    ['What is Will’s share of the rooms?', ['Will INR 3000.00'], ['Neha INR', 'Train']],
    ['How much have we spent so far?', ['Total by currency — INR 10200.00'], []],
  ])('%s', (q, says, never) => {
    const { answer } = reply(q);
    for (const words of says) expect(answer).toContain(words);
    for (const words of never) expect(answer).not.toContain(words);
  });
});

test('everything open is in one list, and the list is empty only when nothing is open', () => {
  const answer = reply('What needs review?').answer;
  for (const words of [
    'Priya is not going to Train to Mysuru but still pays INR 300.00',
    'The task Bring snacks has no owner.',
    'Priya is responsible for Carry the speaker but is not going to Dinner (2027-01-16).',
    'Neha has not answered: Any food allergy?',
    'Aman Verma must confirm INR 1000.00 from Neha for Rooms.',
    'No reply yet',
  ])
    expect(answer).toContain(words);
  expect(reply('What is still pending?').answer).toBe(answer);

  const quiet = goa('quiet');
  expect(attention(quiet, String)).toEqual([]);
  expect(ask(quiet, 'What needs review?', {}, now).answer).not.toMatch(/must|has not/u);
  const preview = simulate(quiet, {
    revision: 1,
    changes: [{ kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' }],
  });
  quiet.proposals = preview.items.map(({ item, index }) => ({
    id: 'p' + index,
    version: 1,
    state: 'pending',
    sources: [],
    item,
    reason: 'Test',
    dependencies: index ? ['p0'] : [],
    votes: [],
  }));
  expect(attention(quiet, String).map((x) => [x.kind, x.people])).toEqual([
    ['approval', ['aman']],
    ['approval', ['neha', 'priya', 'rahul']],
  ]);
  quiet.proposals = [];
  recordAttendance(quiet, 'fri', 'aman', 'cancelled', 'aman', []);
  expect(attention(quiet, String).map((x) => x.kind)).toEqual(['conflict']);
  recordAttendance(quiet, 'fri', 'aman', 'cancelled', 'organizer', [], true);
  expect(attention(quiet, String).map((x) => x.kind)).toEqual(['share', 'owner']);
});

describe('a request that ended without a result', () => {
  const fee = { kind: 'split', expense: 'fee', create: { title: 'Scuba fee', currency: 'INR', payer: 'rahul', activity: 'sat', total: 90000 } };
  let n = 0;
  const propose = (p: Plan, changes: object[]) =>
    prepare(p, { revision: 1, changes, select: changes.map((_, i) => i), reason: 'Test', sources: [] } as never, () => 'k' + ++n);
  const open = (p: Plan) => attention(p, String).map((x) => x.text);

  test('a refused or expired cost stays on the list until it is replaced or dismissed', () => {
    const p = goa('closed');
    const [bill] = propose(p, [fee]);
    decide(p, bill!.id, 1, 'neha', false, 'now', 22500, 'now');
    expect(open(p)).toEqual(['Neha declined the new cost of Scuba fee. The bill is not agreed yet.']);
    expect(ask(p, 'What needs review?', {}, now).answer).toContain('Neha declined the new cost of Scuba fee.');
    expect(ask(p, 'Who declined?', {}, now).answer).toMatch(/^Neha declined the new cost of Scuba fee\. /u);
    expect(ask(p, 'Did Rahul decline?', {}, now).answer).not.toContain('Scuba');

    const [again] = propose(p, [fee]);
    expect(attention(p, String).map((x) => x.kind)).toEqual(['approval']);
    recordAttendance(p, 'sat', 'aman', 'cancelled', 'organizer', []);
    propose(p, []);
    expect(p.proposals.find((x) => x.id === again!.id)!.state).toBe('stale');
    expect(open(p)).toEqual([
      'The request for the new cost of Scuba fee expired because the plan changed. The bill is not agreed yet.',
    ]);
    p.proposals.at(-1)!.seen = true;
    expect(open(p)).toEqual([]);
  });

  test('says who refused a change of plan or a task', () => {
    const p = goa('refused');
    const [rsvp, task] = propose(p, [
      { kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' },
      { kind: 'task', task: 'checkin', after: 'priya' },
    ]);
    decide(p, rsvp!.id, 1, 'aman', false, 'now');
    decide(p, task!.id, 1, 'priya', false, 'now');
    expect(open(p)).toEqual([
      'Aman declined this change: Aman is not going for Friday hotel.',
      'Priya declined the task Check-in. Aman is still responsible.',
    ]);
    delete p.tasks.checkin!.owner;
    expect(open(p)[1]).toBe('Priya declined the task Check-in. It still has no owner.');
  });

  test('a cost request does not vanish when its attendance change is saved directly', () => {
    const p = goa('joined');
    addPerson(p, { id: 'zoya', name: 'Zoya' });
    const changes = [{ kind: 'attendance', person: 'zoya', activity: 'fri', after: 'confirmed' }];
    const [rsvp, cost] = prepare(
      p,
      { revision: 1, changes, select: [0, 1], reason: 'Test', sources: [] } as never,
      () => 'k' + ++n,
    );
    expect(cost!.dependencies).toEqual([rsvp!.id]);
    recordAttendance(p, 'fri', 'zoya', 'confirmed', 'organizer', []);
    propose(p, []);
    expect(open(p)).toContain(
      'The request for the new cost of Friday hotel expired because the plan changed. The agreed shares stay as they are.',
    );
  });

  test('an expired request about a task or a reply stays visible', () => {
    const p = goa('expired');
    recordAttendance(p, 'sat', 'neha', 'cancelled', 'organizer', []);
    propose(p, [{ kind: 'task', task: 'checkin', after: 'priya' }]);
    propose(p, [{ kind: 'attendance', person: 'neha', activity: 'sat', after: 'confirmed' }]);
    for (const x of p.proposals) x.state = 'stale';
    expect(open(p)).toEqual(
      expect.arrayContaining([
        'The request to Priya for the task Check-in expired because the plan changed. Aman is still responsible.',
        'This request expired because the plan changed: Neha is going for Saturday hotel.',
      ]),
    );
    p.tasks.checkin!.owner = 'priya';
    recordAttendance(p, 'sat', 'neha', 'confirmed', 'organizer', []);
    expect(open(p).join(' ')).not.toContain('expired');
  });

  test('stays quiet when the organizer declined it or the result was reached another way', () => {
    const p = goa('quiet');
    const [mine] = propose(p, [{ kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' }]);
    decide(p, mine!.id, 1, 'organizer', false, 'now');
    propose(p, [{ kind: 'attendance', person: 'neha', activity: 'fri', after: 'cancelled' }]);
    recordAttendance(p, 'fri', 'neha', 'cancelled', 'neha', []);
    recordAttendance(p, 'fri', 'neha', 'cancelled', 'organizer', [], true);
    propose(p, []);
    expect(attention(p, String).map((x) => x.kind)).toEqual(['share']);
  });
});

test('ideas without a date come after the dated activities', () => {
  const p = makePlan('order', {
    title: 'Order',
    activities: [
      { id: 'idea', title: 'Scuba, if we get time' },
      { id: 'late', title: 'Cab', date: '2027-01-17', time: '09:30' },
      { id: 'early', title: 'Hotel', date: '2027-01-15' },
      { id: 'noon', title: 'Lunch', date: '2027-01-17', time: '12:00' },
    ],
  });
  expect(inOrder(p).map((a) => a.id)).toEqual(['early', 'late', 'noon', 'idea']);
});

describe('questions about bookings, length and tasks', () => {
  test.each([
    ['Is the homestay booked?', 'Book the rooms — Aman Verma. Homestay — 3 confirmed'],
    ['Has the train been booked?', 'No booking is recorded. Train to Mysuru — 3 confirmed'],
    ['How many nights are we staying?', 'The plan runs from 2027-01-15 to 2027-01-17: 3 days, 2 nights.'],
    ['How long is the trip?', 'The plan runs from 2027-01-15 to 2027-01-17: 3 days, 2 nights.'],
    ['How many rooms do we need?', 'The plan does not record how many rooms.'],
    ['When did Neha confirm?', 'Plan history shows when each reply'],
    ['When do we bring snacks?', 'Bring snacks is a task for Train to Mysuru: 2027-01-15 06:30.'],
    ['Did everyone approve the cost?', 'No approvals are waiting.'],
    ['Who has not paid Aman?', 'Neha owes INR'],
    ['What should I pack?', 'Are you asking about attendance'],
  ])('%s', (q, start) => {
    expect(ask(plan, q, {}, now).answer.slice(0, start.length)).toBe(start);
  });

  test('“How many people are coming?” still counts people', () => {
    expect(ask(plan, 'How many people are coming on Friday?', {}, now).answer).toContain('3 confirmed');
    expect(ask(plan, 'How many are going to the homestay?', {}, now).answer).toContain('3 confirmed');
  });

  test('a person called Friday does not hide the day', () => {
    const p = makePlan('day', {
      title: 'Weekend',
      participants: [
        { id: 'x', name: 'Friday' },
        { id: 'n', name: 'Neha' },
      ],
      activities: [{ id: 'fri', title: 'Friday hotel', date: '2027-01-15' }],
    });
    recordAttendance(p, 'fri', 'x', 'confirmed', 'x', []);
    recordAttendance(p, 'fri', 'n', 'confirmed', 'n', []);
    expect(ask(p, 'Who is coming on Friday?', {}, now).answer).toContain('2 confirmed');
    expect(ask(p, 'Is Friday coming?', {}, now).answer).toBe('Friday hotel — Friday (confirmed)');
  });

  test('a title with “and” or a comma is one thing in a what-if question', () => {
    const p = makePlan('and', {
      title: 'Weekend',
      participants: [
        { id: 'a', name: 'Aman' },
        { id: 'n', name: 'Neha' },
      ],
      activities: [
        { id: 'one', title: 'Movie and dinner' },
        { id: 'two', title: 'Lunch, games and tea' },
      ],
    });
    for (const activity of ['one', 'two'])
      for (const person of ['a', 'n']) recordAttendance(p, activity, person, 'confirmed', person, []);
    const changes = (q: string) => (ask(p, q, {}, now) as { changes?: object[] }).changes;
    expect(changes('What if Aman skips movie and dinner?')).toEqual([
      { kind: 'attendance', person: 'a', activity: 'one', after: 'cancelled' },
    ]);
    expect(changes('What if Aman and Neha skip Lunch, games and tea and Movie and dinner?')).toHaveLength(4);
  });
});

test.each([
  ['Who is coming?', 'There are no activities in this plan yet. Add one to collect replies.'],
  ['When do we start?', 'There are no activities in this plan yet. Add one to collect replies.'],
  ['What are the open tasks?', 'No tasks are recorded yet.'],
  ['Who paid?', 'No expenses are recorded yet.'],
  ['Who owes what?', 'No costs or payments are recorded yet.'],
  ['Give me a summary', 'Nothing is agreed yet.'],
  ['What still needs review?', 'Nothing needs review right now.'],
])('an empty plan says what is missing: %s', (q, answer) => {
  expect(ask(makePlan('empty', { title: 'Empty' }), q, {}, now).answer).toBe(answer);
});

test('every example question gets a real answer', () => {
  const people = (...names: string[]) => names.map((name, i) => ({ id: 'p' + i, name }));
  const plans: [string[], string[]][] = [
    [[], []],
    [['Aman', 'Neha'], []],
    [[], ['Lunch']],
    [['Aman', 'Neha'], ['Movie and dinner']],
    [['Neha', 'Aman'], ['Dinner', 'Birthday dinner']],
    [['Aman 🎉', 'नेहा'], ['Dinner 🍕', 'पार्टी']],
    [['Neha’s cousin', 'Neha'], ['Trek']],
    [['Sam', 'Sam K'], ['Lunch', 'Lunch']],
    [['Will', 'May'], ['Friday']],
    [['Dinner', 'Aman'], ['Dinner']],
  ];
  for (const [names, titles] of plans)
    for (const replied of [true, false]) {
      const p = makePlan('s', {
        title: 'Weekend',
        participants: people(...names),
        activities: titles.map((title, i) => ({ id: 'a' + i, title, date: '2027-01-1' + (6 + i) })),
      });
      if (replied)
        for (const a of Object.keys(p.activities))
          for (const id of Object.keys(p.participants)) recordAttendance(p, a, id, 'confirmed', 'organizer', []);
      for (const q of starters(p)) {
        const r = ask(p, q, {}, now);
        if (q.startsWith('What if')) expect(r, q).toMatchObject({ clarification: false, preview: expect.anything() });
        else expect(r.answer, q).not.toMatch(/Are you asking about|Which /u);
      }
    }
  const trip = goa('s');
  expect(starters(trip)).toContain('Who owes what?');
  for (const q of starters(trip)) expect(ask(trip, q, {}, now).answer, q).not.toMatch(/Are you asking about|Which /u);
});
