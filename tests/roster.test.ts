import { describe, expect, test } from 'vitest';
import { chatSchema, resolveIdentity, retrieveEvidence } from '../src/chat.js';
import type { Proposal } from '../src/interpret.js';
import { detectConflicts } from '../src/roster.js';
import { loadChat } from '../src/runtime.js';
import { score } from '../src/score.js';

const invite = { id: 'a', author: 'Host', text: 'Bowling?' };
const me = { id: 'r', author: 'Kai', text: 'Me', replyTo: 'a' };
const activities = [{ id: 'a', label: 'Bowling' }];

test('checks message IDs and ordering without inventing missing parent links', () => {
  expect(() => chatSchema.parse({ messages: [invite, invite] })).toThrow();
  expect(() => chatSchema.parse({ messages: [me, invite] })).toThrow();
  expect(() => chatSchema.parse({ messages: [{ ...me, replyTo: 'r' }] })).toThrow();
  const chat = chatSchema.parse({ messages: [me] });
  expect(retrieveEvidence(chat, resolveIdentity(chat))[0]).toMatchObject({ missingParent: true });
});

test('a name shared by two participants is insufficient evidence to merge their replies', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, participantId: 'a1' }, { ...me, id: 's', participantId: 'a2' },
    { ...me, id: 't' },
  ] });
  const updates = ['r','s','t'].map(id => ({ id, activityId: 'a', status: 'confirmed' as const, guests: 0 }));
  const roster = detectConflicts(chat, resolveIdentity(chat), { activities, updates });
  expect(roster.activities[0]?.count).toBe(2);
  expect(roster.activities[0]?.people.map(p => p.participant)).toEqual(['P2', 'P3']);
  expect(roster.questions).toMatchObject([{ messageId: 't', reason: 'identity' }]);
});

test.each(['unclear','confirmed'] as const)('a directly linked maybe is tentative when the model says %s', status => {
  const chat = chatSchema.parse({ messages: [invite, { ...me, text: 'Maybe, need to check' }] });
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'r', activityId: 'a', status, guests: 0 }],
  });
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ status: 'tentative' }] });
  expect(roster.questions).toEqual([]);
});

test('a withdrawal closes the earlier guest question and preserves both source IDs', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, text: 'Me +1' }, { ...me, id: 's', text: 'Neither of us can come' },
  ] });
  const proposal: Proposal = { activities, updates: [
    { id: 'r', activityId: 'a', status: 'confirmed', guests: 1 },
    { id: 's', activityId: 'a', status: 'cancelled', guests: 0 },
  ] };
  const roster = detectConflicts(chat, resolveIdentity(chat), proposal);
  expect(roster.questions).toEqual([]);
  expect(roster.activities[0]).toMatchObject({ count: 0, people: [{ guests: 0, evidence: ['a','r','s'] }] });
});

test('fails closed on unknown evidence', () => {
  const chat = chatSchema.parse({ messages: [invite, me] });
  expect(() => detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'invented', activityId: 'a', status: 'confirmed', guests: 0 }],
  })).toThrow('unknown evidence');
});

test('the evaluator distinguishes two answers with identical headcounts', () => {
  const chat = loadChat('original');
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [{ id: 'q1', label: 'Cab' }, { id: 'q2', label: 'Dinner' }],
    updates: [
      { id: 'r1', activityId: 'q1', status: 'confirmed', guests: 0 },
      { id: 'r2', activityId: 'q2', status: 'confirmed', guests: 0 },
    ],
  });
  expect(score('original', roster).correct).toBe(true);
  expect(score('swapped', roster).correct).toBe(false);
});

test('custom input requires explicit permission before a remote model can see it', () => {
  expect(() => loadChat('examples/goa.json', true)).toThrow('--allow-cloud');
  expect(loadChat('examples/goa.json', true, true)).toEqual(loadChat('goa'));
});

test.each(['missing', 'original'])('an omitted invitation cannot turn a reply into a false confirmation in %s', example => {
  const chat = loadChat(example);
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [{ id: 'q1', label: 'Cab' }],
    updates: ['r1', 'r2'].map(id => ({ id, activityId: 'q1', status: 'confirmed', guests: 0 })),
  });
  expect(roster.activities[0]?.count).toBe(example === 'missing' ? 0 : 1);
  expect(roster.questions.at(-1)).toMatchObject({
    messageId: 'r2', reason: example === 'missing' ? 'missing_link' : 'conflicting_link',
    question: 'Aman, which activity did you mean?',
  });
});

test('a later invitation does not invalidate an earlier reply to the only open question', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { id: 'r', author: 'Kai', text: 'Me' }, { ...invite, id: 'b', text: 'Dinner?' },
  ] });
  const roster = detectConflicts(chat, resolveIdentity(chat), {
    activities: [...activities, {id: 'b', label: 'Dinner'}],
    updates: [{ id: 'r', activityId: 'a', status: 'confirmed', guests: 0 }],
  });
  expect(roster.activities.map(a => a.count)).toEqual([1, 0]);
  expect(roster.questions).toEqual([]);
});

test.each([
  ['Who wants to join the airport cab?', 'Count me in for the airport cab!', 0],
  ['Who is joining for bowling?', "I'm in for bowling.", 0],
  ['Who is joining for bowling?', 'Count me in for bowling +1', 1],
  ['Who is joining for bowling?', 'Count me in with my sister', 1],
  ['Who is joining for couples bowling?', 'Count me in for couples bowling', 1],
] as const)('distinguishes a solo RSVP from a party for %s / %s', (invitation, text, expectedGuests) => {
  const chat = chatSchema.parse({ messages: [{ ...invite, text: invitation }, { id: 'r', author: 'Kai', text }] });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: [{ id: 'r', activityId: 'a', status: 'confirmed', guests: 1 }],
  });
  expect(result.activities[0]?.count).toBe(1 + expectedGuests);
  expect(result.questions).toHaveLength(expectedGuests);
});

test('a repeated opt-in can retain previously declared guests', () => {
  const chat = chatSchema.parse({ messages: [
    invite, { ...me, text: 'Count me in +1' }, { ...me, id:'s', text: 'Count me in for bowling!' },
  ] });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities, updates: ['r','s'].map(id => ({ id, activityId:'a',status:'confirmed' as const,guests:1 })),
  });
  expect(result.activities[0]?.count).toBe(2);
});

type Line = [id: string, author: string, text: string, replyTo?: string];
type Row = [id: string, activityId: string | null, status?: Proposal['updates'][number]['status'], guests?: number];
/** Runs the rules on a short chat and lists the people and the open questions. */
function read(lines: Line[], events: [id: string, label: string][], rows: Row[], breaks?: string[]) {
  const chat = chatSchema.parse({
    messages: lines.map(([id, author, text, replyTo]) => ({ id, author, text, ...(replyTo ? { replyTo } : {}) })),
  });
  const result = detectConflicts(chat, resolveIdentity(chat), {
    activities: events.map(([id, label]) => ({ id, label })),
    updates: rows.map(([id, activityId, status = 'confirmed', guests = 0]) => ({ id, activityId, status, guests })),
  }, breaks && new Set(breaks));
  return {
    ...result,
    people: result.activities.flatMap(a => a.people.map(p =>
      a.id + ' ' + p.name + ' ' + p.status + (p.guests ? ' +' + p.guests : ''))),
    asked: result.questions.map(q => q.messageId + ' ' + q.reason),
  };
}
const dinner: Line = ['q', 'Priya', 'Dinner on Friday, who is coming?'];
const onlyDinner: [string, string][] = [['q', 'Dinner']];

test.each([
  'I am going to the match on Sunday, who else is coming?',
  'Match on Sunday, who is coming? I am in of course',
  "I'm playing on Sunday. Who else?",
  'Sunday match, main ja raha hoon, aur kaun aayega?',
])('the host can answer in the invitation itself: %s', text => {
  const lines: Line[] = [['q', 'Priya', text], ['r', 'Asha', 'Me', 'q'], ['s', 'Priya', 'Sorry, I have to drop out', 'q']];
  const result = read(lines, [['q', 'Match']], [['q', 'q'], ['r', 'q']]);
  expect(result.people).toEqual(['q Priya confirmed', 'q Asha confirmed']);
  expect(result.activities[0]!.people[0]!.evidence).toEqual(['q']);
  // The model missed that the host dropped out later.
  expect(result.questions).toMatchObject([{ messageId: 's', participant: 'P1', activityId: 'q', reason: 'unclear' }]);
  // If the model leaves the host out, or misreads the words, somebody has to ask.
  for (const rows of [[], [['q', 'q', 'cancelled']]] as Row[][]) {
    const unsure = read(lines, [['q', 'Match']], [...rows, ['r', 'q']]);
    expect(unsure.people).toEqual(['q Asha confirmed']);
    expect(unsure.questions).toMatchObject([{ messageId: 'q', participant: 'P1', activityId: 'q', reason: 'unclear' }]);
  }
  const later = read(lines, [['q', 'Match']], [['q', 'q'], ['r', 'q'], ['s', 'q', 'cancelled']]);
  expect(later.activities[0]!.people[0]).toMatchObject({ status: 'cancelled', evidence: ['q', 's'] });
});

test.each([
  'Match on Sunday, who is in?',
  "I'm going to book the bus to the match, who is coming?",
  'I am going home on Friday. Match on Sunday, who is in?',
  'I am in charge of the match on Sunday, who is coming?',
])('an answer that the host never gave is dropped alone: %s', text => {
  const result = read([['q', 'Priya', text], ['r', 'Asha', 'Me', 'q']], [['q', 'Match']], [['q', 'q'], ['r', 'q']]);
  expect(result.people).toEqual(['q Asha confirmed']);
  expect(result.questions).toEqual([]);
});

test('a single answer taken for its own invitation needs a check', () => {
  const result = read([['q', 'Asha', 'Friday nahi, Saturday hi aaunga']], [['q', 'Friday']], [['q', 'q']]);
  expect(result.people).toEqual([]);
  expect(result.asked).toEqual(['q unclear']);
});

test('a new idea can cancel an earlier seat of its author', () => {
  const lines: Line[] = [dinner, ['r', 'Asha', 'Me', 'q'], ['s', 'Dev', 'Me', 'q'],
    ['n', 'Asha', 'Can’t do Friday dinner. Who wants to do lunch on Saturday instead?'],
    ['t', 'Dev', 'Lunch works for me', 'n']];
  const events: [string, string][] = [['q', 'Dinner'], ['n', 'Lunch']];
  const rows: Row[] = [['r', 'q'], ['s', 'q'], ['t', 'n']];
  const result = read(lines, events, [...rows, ['n', 'q', 'cancelled']]);
  expect(result.people).toEqual(['q Asha cancelled', 'q Dev confirmed', 'n Dev confirmed']);
  expect(result.questions).toEqual([]);
  const missed = read(lines, events, rows);
  expect(missed.questions).toMatchObject([{ messageId: 'n', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
});

test.each([
  [['Movie, Saturday', 'Brunch, Sunday']], [['Movie Saturday and brunch Sunday']], [['Weekend']],
])('nobody is counted for a message with two events (%s)', labels => {
  const lines: Line[] = [
    ['q', 'Priya', 'Movie on Saturday 6 p.m. and brunch on Sunday 11am. Who’s in?'],
    ['r', 'Asha', 'In for both!', 'q'], ['s', 'Dev', 'Only brunch for me', 'q'], ['t', 'Ravi', 'Me', 'q'], ['u', 'Neha', 'In'],
    ['x', 'Priya', 'Who needs a cab on Monday?'], ['y', 'Asha', 'Me', 'x'],
  ];
  const result = read(lines, [...labels.map((l): [string, string] => ['q', l]), ['x', 'Cab']],
    [['r', 'q'], ['s', 'q'], ['s', 'q', 'cancelled'], ['y', 'x']]);
  expect(result.people).toEqual(['x Asha confirmed']);
  expect(result.questions).toEqual([{ messageId: 'q', activityId: 'q', reason: 'unclear',
    question: 'This message invites to more than one event: ' + labels.join(' and ') + '. Who is coming to which one?' }]);
});

test.each([
  ['Dinner on Friday, who is in? Also don’t forget the match on Sunday', 'Dinner Friday'],
  ['Goa trip: trek on Saturday, party on Sunday. Who is in?', 'Goa trip'],
  ['Trek on Saturday, back on Sunday. Who is in?', 'Trek, Saturday to Sunday'],
  ['Dinner on Friday, reply by Thursday. Who is in?', 'Dinner, Friday'],
])('one event with a second date is still one event: %s', (text, label) => {
  const result = read([['q', 'Priya', text], ['r', 'Asha', 'Me', 'q']], [['q', label], ['q', label.toLowerCase()]], [['r', 'q']]);
  expect(result.people).toEqual(['q Asha confirmed']);
  expect(result.questions).toEqual([]);
});

test('a small slip in the answer of the model costs nobody their reply', () => {
  const lines: Line[] = [dinner, ['r', 'Asha', 'Me', 'q'], ['s', 'Dev', 'Count me in', 'q'], ['t', 'Ravi', 'Let me see', 'q']];
  const long = 'Dinner '.repeat(20);
  const result = read(lines, [['q', long], ['q', long.trim()]],
    [['r', 'q'], ['r', 'q'], ['s', 'q'], ['t', 'q'], ['t', 'q', 'cancelled'], ['t', 'q']]);
  expect(result.people).toEqual(['q Asha confirmed', 'q Dev confirmed']);
  expect(result.activities[0]!.label).toHaveLength(100);
  expect(result.questions).toMatchObject([{ messageId: 't', participant: 'P4', activityId: 'q', reason: 'unclear' }]);
  expect(read(lines, [['q', ' ']], [['r', 'q']]).activities[0]!.label).toBe(dinner[2]);
});

test.each(['Out', 'Me', 'No', 'Yes', '👍', 'Maybe'])('an unsure reading of a short reply is never dropped: %s', word => {
  const lines: Line[] = [dinner, ['r', 'Asha', 'Me', 'q'], ['n', 'Priya', 'Venue changed to Toit'], ['s', 'Asha', word, 'n']];
  const result = read(lines, onlyDinner, [['r', 'q'], ['s', 'q', 'unclear']]);
  expect(result.people).toEqual(['q Asha confirmed']);
  expect(result.questions).toMatchObject([{ messageId: 's', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
  const unknown = read(lines, onlyDinner, [['r', 'q'], ['s', null, 'unclear']]);
  expect(unknown.asked).toEqual(['s unclear']);
});

test('a question names its event and its person only when they are known', () => {
  const lines: Line[] = [dinner, ['m', 'Priya', 'Movie on Saturday, who is coming?'],
    ['r', 'Asha', 'Me +1', 'q'], ['s', 'Dev', 'Let me check', 'm'], ['t', 'Ravi', 'Me too']];
  const { questions } = read(lines, [['q', 'Dinner'], ['m', 'Movie']], [['r', 'q', 'confirmed', 1], ['s', 'm', 'unclear'], ['t', 'q']]);
  expect(questions).toEqual([
    { messageId: 's', participant: 'P3', activityId: 'm', reason: 'unclear', question: 'Dev, are you joining Movie?' },
    { messageId: 't', participant: 'P4', reason: 'missing_link', question: 'Ravi, which activity did you mean (Dinner or Movie)?' },
    { messageId: 'r', participant: 'P2', activityId: 'q', reason: 'guest_name', question: 'Asha, who is joining you for Dinner?' },
  ]);
});

const reply = (text: string, status: Row[2], guests = 0, invitation = dinner[2], before: [string, Row[2], number][] = [], link = 'q') =>
  read([['q', 'Priya', invitation], ...before.map(([t], i): Line => ['b' + i, 'Asha', t, 'q']), ['r', 'Asha', text, link]],
    onlyDinner, [...before.map(([, st, g], i): Row => ['b' + i, 'q', st, g]), ['r', 'q', status, guests]]);

test.each(['No', 'Out', 'Not coming, sorry', 'Can’t make it', 'Remove me please', 'Nahi aa paunga', "I won't be able to come"])(
  'a plain no is never counted as a yes: %s', text => {
    for (const guests of [0, 1]) {
      const wrong = reply(text, 'confirmed', guests);
      expect(wrong.people).toEqual([]);
      expect(wrong.questions).toMatchObject([{ messageId: 'r', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
    }
    expect(reply(text, 'cancelled').people).toEqual(['q Asha cancelled']);
    expect(reply(text, 'cancelled').questions).toEqual([]);
  });

test.each(['Yes, count me in', 'Me', 'Coming!', "I'll be there", 'aaunga', 'Maybe'])(
  'a plain yes or maybe is never taken for a cancellation: %s', text => {
    expect(reply(text, 'cancelled')).toMatchObject({ people: [], asked: ['r unclear'] });
    expect(reply(text, text === 'Maybe' ? 'tentative' : 'confirmed').questions).toEqual([]);
  });

test.each(['I might join', 'May come', 'Depends on work', 'Might come if work ends early', "I'll try to make it", 'Will confirm later', 'Shayad aaunga'])(
  'an open answer is neither a yes nor a no: %s', text => {
    for (const status of ['confirmed', 'cancelled'] as const) expect(reply(text, status)).toMatchObject({ people: [], asked: ['r unclear'] });
    expect(reply(text, 'tentative')).toMatchObject({ people: ['q Asha tentative'], questions: [] });
  });

test.each([
  ["Who can't make it on Friday?", 'Me', 'cancelled'],
  ['Let me know if you can’t come on Friday', 'Me', 'cancelled'],
  ['Any problem with Friday for dinner?', 'No', 'confirmed'],
  ["Who can't make it on Friday?", "I'm in", 'confirmed'],
  ['Eating out on Friday, who is in?', 'Me', 'confirmed'],
  ["Dinner on Friday, who's in? Let me know if you can't make it", 'Me', 'confirmed'],
  ['Why not dinner on Friday?', 'Yes', 'confirmed'],
  ['Dinner on Friday, coming or not?', 'No', 'cancelled'],
] as const)('the question decides what a short answer means: %s / %s', (invitation, text, status) => {
  expect(reply(text, status, 0, invitation)).toMatchObject({ people: ['q Asha ' + status], questions: [] });
  const opposite = status === 'confirmed' ? 'cancelled' : 'confirmed';
  expect(reply(text, opposite, 0, invitation)).toMatchObject({ people: [], asked: ['r unclear'] });
});

test.each(['Me and my wife', '+1', 'Me +1', 'Yes me and my sister', 'In with a friend', 'Me + Ravi', 'One seat for me and one for my son'])(
  'a second person in the words is not lost: %s', text => {
    const lost = reply(text, 'confirmed');
    // The writer comes in any case. The number is open.
    expect(lost.people).toEqual(['q Asha confirmed']);
    expect(lost.questions).toMatchObject([{ activityId: 'q', reason: 'unclear',
      question: 'Asha, how many places did you want to reserve, including yourself?' }]);
    expect(reply(text, 'confirmed', 1).people).toEqual(['q Asha confirmed +1']);
  });

test.each([
  ['One seat for me and two for my parents', 2, dinner[2]],
  ['1 spot for me and one for Ravi', 1, dinner[2]],
  ['Book 1 place for me and 3 for my cousins', 3, dinner[2]],
  ['2 seats for me and 2 for my brother and his wife', 3, dinner[2]],
  ['Two seats including me and one more for my son', 2, dinner[2]],
  ['In', 1, 'Movie tickets come as a set of 2 seats. Who is in?'],
  ['Me', 1, 'Each reply books 2 tickets. Who wants?'],
  ['Yes', 3, 'Say yes and I will book a table of 4 for your household'],
] as const)('no seat is taken away from the number the model read: %s', (text, guests, invitation) => {
  expect(reply(text, 'confirmed', guests, invitation)).toMatchObject({
    people: ['q Asha confirmed +' + guests], asked: ['r guest_name'],
  });
});

test.each(['Yes I am in, see you there', 'Still coming, see you at 8!', 'On my way, 10 mins', 'Confirmed for 7:30 pm'])(
  'a later yes keeps the guest: %s', text => {
    expect(reply(text, 'confirmed', 0, dinner[2], [['Me +1', 'confirmed', 1]])).toMatchObject({
      people: ['q Asha confirmed +1'], asked: ['r guest_name'],
    });
  });

test.each(['Just me now', "My wife can't come, so just me", 'One seat only', 'Ravi isn’t coming but I am'])(
  'a guest who drops out is removed: %s', text => {
    expect(reply(text, 'confirmed', 0, dinner[2], [['Me +1', 'confirmed', 1]])).toMatchObject({
      people: ['q Asha confirmed'], questions: [],
    });
  });

describe('a party that says it is out', () => {
  const party: [string, Row[2], number][] = [['Me +1', 'confirmed', 1]];
  const say = (text: string, row?: Row) => read([dinner, ['b0', 'Asha', 'Me +1', 'q'], ['r', 'Asha', text, 'q']], onlyDinner,
    [['b0', 'q', 'confirmed', 1], ...(row ? [row] : [])]);
  test.each(["We're out, reaching in 10 mins", "We're out. See you at 8!", 'We are out for shopping, will reach by 8',
    "We're out for drinks first, then dinner"])('keeps its seats when it is on the way: %s', text => {
    for (const row of [undefined, ['r', 'q', 'confirmed', 1], ['r', 'q', 'confirmed', 0]] as (Row | undefined)[])
      expect(say(text, row)).toMatchObject({ people: ['q Asha confirmed +1'], asked: [expect.stringContaining('guest_name')] });
    expect(reply(text, 'cancelled', 0, dinner[2], party)).toMatchObject({
      people: ['q Asha confirmed +1'], asked: ['r unclear', 'b0 guest_name'],
    });
  });
  test('leaves only when the event is meant', () => {
    for (const text of ["We're both out for dinner", 'We are out for Friday', 'Count us out', 'Neither of us can come'])
      expect(say(text)).toMatchObject({ people: ['q Asha cancelled'], questions: [] });
    for (const text of ['Count us out for dessert', "We're out for shopping", 'We are out of snacks.'])
      expect(say(text)).toMatchObject({ people: ['q Asha confirmed +1'], asked: ['b0 guest_name'] });
    expect(say("We're out")).toMatchObject({ people: ['q Asha confirmed +1'], asked: ['r unclear', 'b0 guest_name'] });
    expect(say("We're out", ['r', 'q', 'cancelled'])).toMatchObject({ people: ['q Asha cancelled'], questions: [] });
  });
  test('a reason that mentions coming back is still a cancellation', () => {
    expect(reply('Scratch dinner for me, I need to be back at the shop', 'cancelled', 0, dinner[2], [['Me', 'confirmed', 0]]))
      .toMatchObject({ people: ['q Asha cancelled'], questions: [] });
  });
});

test.each([
  ['Maybe', 'tentative', "I'm in", 'confirmed'], ['Maybe', 'tentative', 'Yes', 'confirmed'], ['Maybe', 'tentative', 'No', 'cancelled'],
  ['Me', 'confirmed', 'Out', 'cancelled'], ['Me', 'confirmed', 'Maybe', 'tentative'], ['Out', 'cancelled', "I'm in", 'confirmed'],
] as const)('a short reply to one’s own "%s" (%s) counts: %s', (first, was, text, status) => {
  expect(reply(text, status, 0, dinner[2], [[first, was, 0]], 'b0')).toMatchObject({ people: ['q Asha ' + status], questions: [] });
});

test.each(['Yes', '👍', 'Me'])('"%s" to one’s own "Out" can mean either', text => {
  expect(reply(text, 'confirmed', 0, dinner[2], [['Out', 'cancelled', 0]], 'b0')).toMatchObject({
    people: ['q Asha cancelled'], asked: ['r unclear'],
  });
});

describe('a short answer to a reminder', () => {
  const lines = (reminder: string, by = 'Priya'): Line[] => [dinner, ['a', 'Asha', 'Me', 'q'], ['n', by, reminder],
    ['r', 'Dev', 'Me', 'n'], ['s', 'Ravi', 'Count me in', 'n'], ['t', 'Asha', 'Out', 'n']];
  const first: Row = ['a', 'q'], right: Row[] = [first, ['r', 'q'], ['s', 'q'], ['t', 'q', 'cancelled']];
  test.each(['Last call for dinner', 'Reminder: dinner tomorrow at 8!', 'Dinner is tomorrow. Who else is coming?',
    'Table is booked under my name, 8pm sharp', 'Venue changed to Toit', 'Everyone still coming?', 'Final count please'])(
    'belongs to the only open event: %s', reminder => {
      const result = read(lines(reminder), onlyDinner, right);
      expect(result.people).toEqual(['q Asha cancelled', 'q Dev confirmed', 'q Ravi confirmed']);
      expect(result.questions).toEqual([]);
    });
  test('of a friend counts only if the reminder names the event', () => {
    expect(read(lines('Last call for dinner', 'Neha'), onlyDinner, right).questions).toEqual([]);
    expect(read(lines('Last call guys', 'Neha'), onlyDinner, right).asked).toEqual(
      ['r conflicting_link', 's conflicting_link', 't conflicting_link']);
  });
  test.each(['Who can bring a cake for dinner?', 'I need a lift from the station', 'Can someone pick me up at 7?', 'Dinner was great last time'])(
    'stays a question if the message wants something else: %s', other => {
      const result = read(lines(other), onlyDinner, right);
      expect(result.people).toEqual(['q Asha confirmed']);
      expect(result.asked).toEqual(['r conflicting_link', 's conflicting_link', 't conflicting_link']);
    });
  test('needs one event that it can mean', () => {
    const movie: Line = ['m', 'Priya', 'Movie on Sunday, who is coming?'], both: [string, string][] = [['q', 'Dinner'], ['m', 'Movie']];
    const [invite, ...rest] = lines('Last call for dinner');
    expect(read([invite!, movie, ...rest], both, right).people).toEqual(['q Asha cancelled', 'q Dev confirmed', 'q Ravi confirmed']);
    const [again, ...others] = lines('Last call guys');
    expect(read([again!, movie, ...others], both, right).asked).toEqual(['r conflicting_link', 's conflicting_link', 't conflicting_link']);
  });
  test('is asked about when the model left it out', () => {
    const missed = read(lines('Reminder: dinner tomorrow at 8!'), onlyDinner, [first]);
    expect(missed.people).toEqual(['q Asha confirmed']);
    expect(missed.questions.map(q => [q.messageId, q.activityId, q.reason])).toEqual([['r', 'q', 'unclear'], ['s', 'q', 'unclear'], ['t', 'q', 'unclear']]);
    // A thumbs-up only says that the reminder was read, unless it asks for an answer.
    const thumb = (reminder: string) => read([dinner, ['n', 'Priya', reminder], ['r', 'Dev', '👍', 'n']], onlyDinner, []).asked;
    expect(thumb('Reminder: dinner tomorrow at 8!')).toEqual([]);
    expect(thumb('Everyone still coming?')).toEqual(['r unclear']);
  });
  test('may be typed right after it', () => {
    const after = (text: string) => read([dinner, ['a', 'Asha', 'Me', 'q'], ['n', 'Priya', 'Everyone still coming?'], ['r', 'Asha', text]], onlyDinner, [first]);
    expect(after('No').questions).toMatchObject([{ messageId: 'r', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
    expect(after('Yes').questions).toEqual([]);
  });
});

test.each(['What time?', 'Did anyone see my charger?', 'Where is it?', 'Is there parking?', 'Can someone share the location?', '8 pm?', 'Kitne baje?'])(
  'a question about details is not a second invitation: %s', question => {
    const answers: Line[] = [['r', 'Ravi', 'In'], ['s', 'Neha', 'Me too'], ['t', 'Kabir', 'Count me in'], ['u', 'Meera', 'Out']];
    const rows: Row[] = [['r', 'q'], ['s', 'q'], ['t', 'q'], ['u', 'q', 'cancelled']];
    const people = ['q Ravi confirmed', 'q Neha confirmed', 'q Kabir confirmed', 'q Meera cancelled'];
    for (const lines of [[dinner, ['d', 'Dev', question], ['e', 'Priya', 'Will check'], ['f', 'Priya', 'Posted above'], ...answers],
      [['d', 'Dev', question], ['e', 'Neha', 'Nope'], dinner, ...answers]] as Line[][])
      expect(read(lines, onlyDinner, rows)).toMatchObject({ people, questions: [] });
  });

test.each(['How about Sunday?', 'Who is driving?', 'Movie tonight?', 'Anyone for chai?', 'Does anyone need a ride?', 'Trek on Sunday. What time works?'])(
  'another offer still makes a bare answer unclear: %s', question => {
    expect(read([dinner, ['d', 'Dev', question], ['e', 'Priya', 'Hmm'], ['r', 'Ravi', 'In']], onlyDinner, [['r', 'q']]))
      .toMatchObject({ people: [], asked: ['r missing_link'] });
  });

test('an answer right after a question about details may belong to it', () => {
  const after = (question: string, text: string, row: Row) => read([dinner, ['d', 'Dev', question], ['r', 'Ravi', text]], onlyDinner, [row]).asked;
  expect(after('Did anyone see my charger?', 'Me', ['r', 'q'])).toEqual(['r missing_link']);
  expect(after('Is there parking?', 'Yes', ['r', 'q'])).toEqual(['r missing_link']);
  expect(after('Which bus should I get?', 'Me', ['r', null, 'unclear'])).toEqual(['r missing_link']);
  expect(after('Which bus should I get?', 'Me', ['r', 'q'])).toEqual(['r missing_link']);
  expect(after('Which bus should I get?', "I'm in", ['r', 'q'])).toEqual([]);
  expect(after('What time?', 'Me', ['r', 'q'])).toEqual([]);
  expect(after('Did anyone see my charger?', 'Count me in', ['r', 'q'])).toEqual([]);
});

describe('a short answer that the model missed', () => {
  const lines = (text: string): Line[] => [dinner, ['a', 'Asha', 'Me', 'q'], ['b', 'Dev', 'Me', 'q'], ['x', 'Asha', text]];
  const rows: Row[] = [['a', 'q'], ['b', 'q']];
  test.each(['Out', "I'm out", 'Not coming', "Can't make it guys", 'No', 'Maybe', '+1'])('is asked about, also after a pause: %s', text => {
    for (const pause of [undefined, ['x']]) {
      const result = read(lines(text), onlyDinner, rows, pause);
      expect(result.people).toEqual(['q Asha confirmed', 'q Dev confirmed']);
      expect(result.questions).toMatchObject([{ messageId: 'x', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
    }
  });
  test('is no question when it changes nothing or belongs to other talk', () => {
    for (const text of ["I'm coming", 'Me', 'Yes', '👍']) for (const pause of [undefined, ['x']])
      expect(read(lines(text), onlyDinner, rows, pause).questions).toEqual([]);
    const later = (extra: Line[], pause: string) => read([...lines('Nice'), ...extra], onlyDinner, rows, [pause]).questions;
    expect(later([['y', 'Dev', 'Is the train late?'], ['z', 'Asha', 'No']], 'y')).toEqual([]);
    expect(later([['y', 'Dev', 'Who has the keys?'], ['z', 'Asha', 'Me']], 'y')).toEqual([]);
    expect(later([['y', 'Dev', 'The train is late'], ['z', 'Asha', '👍']], 'y')).toEqual([]);
    const far = Array.from({ length: 501 }, (_, i): Line => ['n' + i, 'Dev', 'The file is ready']);
    expect(later([...far, ['z', 'Asha', 'Out']], 'z')).toEqual([]);
  });
  test('may come after other talk that follows the pause', () => {
    const later = (talk: string, text: string) => read([...lines('Nice'), ['y', 'Dev', talk], ['z', 'Asha', text]], onlyDinner, rows, ['y']).questions;
    for (const [talk, text] of [['The train is late', 'No'], ['The train is late', 'Maybe'], ['Is the train late?', 'Out'], ['Who has the keys?', 'Not coming']] as const)
      expect(later(talk, text)).toMatchObject([{ messageId: 'z', participant: 'P2', activityId: 'q', reason: 'unclear' }]);
  });
  test('can mean any open event after a pause', () => {
    const movie: Line = ['m', 'Priya', 'Movie on Sunday, who is coming?'];
    const result = read([dinner, movie, ['y', 'Dev', 'The train is late'], ['x', 'Ravi', 'Me']], [['q', 'Dinner'], ['m', 'Movie']], [], ['x']);
    expect(result.questions).toEqual([{ messageId: 'x', participant: 'P3', reason: 'unclear', question: 'Ravi, which activity did you mean?' }]);
  });
});

describe('an event that its host calls off', () => {
  const lines = (text: string, link?: string): Line[] => [dinner, ['h', 'Priya', 'I am in too', 'q'], ['a', 'Asha', 'Me', 'q'], ['x', 'Priya', text, link]
    .filter(Boolean) as Line];
  const rows: Row[] = [['h', 'q'], ['a', 'q']], people = ['q Priya confirmed', 'q Asha confirmed'];
  const open = { messageId: 'x', activityId: 'q', reason: 'unclear', question: 'Is Dinner still happening?' };
  test.each(['Dinner is cancelled guys, rain', 'Oh no. Dinner is off then, sorry all', "I'm afraid dinner is cancelled", 'guys dinner cancelled', 'aaj ka dinner cancel', 'Dinner is called off', 'Dinner not happening today',
    'Dinner postponed to next week', 'Sorry all, no dinner tonight. The restaurant is closed', "Dinner's off guys", "Let's do dinner another day",
    'I have to cancel the dinner', 'Friday dinner moved to Sunday', 'dinner nahi ho raha', 'Plan cancelled, sorry', "Dinner won't happen", 'Not doing dinner tonight',
    "Let's skip dinner this week", 'Cancelling Friday, only two confirmed', 'There will be no dinner on Friday', 'Dinner is a no go guys', 'Dinner next week instead',
    'The restaurant called, so dinner is off'])('is one question for the organizer: %s', text => {
    for (const row of [[], [['x', 'q', 'unclear']], [['x', 'q', 'cancelled']]] as Row[][])
      expect(read(lines(text), onlyDinner, [...rows, ...row])).toMatchObject({ people, questions: [open] });
  });
  test.each(['Cancelled guys', 'Not happening, sorry', "Can't host tonight"])('needs a reply link if nothing names the event: %s', text => {
    expect(read(lines(text, 'q'), onlyDinner, [...rows, ['x', 'q', 'cancelled']])).toMatchObject({ people, questions: [open] });
  });
  test('is asked about once, for the latest message', () => {
    const result = read([...lines('Dinner is cancelled'), ['y', 'Dev', 'Oh no'], ['z', 'Priya', 'Reminder, dinner is cancelled']], onlyDinner, rows);
    expect(result.questions).toEqual([{ ...open, messageId: 'z' }]);
  });
  test('does not touch another event of the same host', () => {
    const lunch: Line = ['l', 'Priya', 'Lunch on Sunday, who is coming?'], both: [string, string][] = [['q', 'Dinner'], ['l', 'Lunch']];
    const chat = (text: string) => read([lunch, ...lines(text), ['b', 'Dev', 'Me', 'l']], both, [...rows, ['b', 'l']]).questions;
    expect(chat('Dinner is cancelled guys')).toEqual([open]);
    expect(chat('Sunday is cancelled, but lunch is moved to Monday')).toMatchObject([{ activityId: 'l' }]);
  });
  test.each(['I have to cancel', 'Sorry, have to cancel', "I can't make it", 'Cancel my dinner please', "I'll skip dinner", "I'm not doing dinner today"])('is not the same as a seat that the host gives up: %s', text => {
    expect(read(lines(text), onlyDinner, [...rows, ['x', 'q', 'cancelled']])).toMatchObject({ people: ['q Priya cancelled', 'q Asha confirmed'], questions: [] });
  });
  test.each(['Dinner is not cancelled', 'If it rains, dinner is cancelled', 'My flight got cancelled, but dinner is on', 'The cake order for dinner is cancelled',
    'We might postpone dinner', 'Dinner is off the main road', 'Dinner moved to Toit', '50% off on dinner tonight', 'Off to dinner now', 'Please drop it off at 8',
    'Movie is cancelled but dinner is on', 'Dinner is not at Toit, it is at Byg', 'Nobody cancelled dinner', 'Dinner starts at 8, kick off at 9'])('is not assumed: %s', text => {
    expect(read(lines(text), onlyDinner, rows)).toMatchObject({ people, questions: [] });
  });
});

describe('a message about somebody else', () => {
  const lines = (text: string, dev = 'Me'): Line[] => [dinner, ['a', 'Asha', 'Me', 'q'], ['d', 'Dev', dev, 'q'], ['x', 'Asha', text, 'q']];
  const rows: Row[] = [['a', 'q'], ['d', 'q']], people = ['q Asha confirmed', 'q Dev confirmed'];
  const claims: Row[][] = [[], [['x', 'q', 'unclear']], [['x', 'q', 'cancelled']], [['x', 'q', 'confirmed', 1]]];
  const aboutDev = { messageId: 'x', participant: 'P3', activityId: 'q', reason: 'unclear', question: 'Dev, are you joining Dinner?' };
  test.each(["Dev can't make it, he has fever", 'dev is not coming', "Guys, Dev won't be there", 'Dev dropped out', 'Dev nahi aa raha', "Dev said he can't come",
    "Spoke to Dev, he can't make it", 'Dev might not come'])('asks that person and leaves the writer alone: %s', text => {
    for (const row of claims) expect(read(lines(text), onlyDinner, [...rows, ...row])).toMatchObject({ people, questions: [aboutDev] });
  });
  test('knows the short names that a private import uses', () => {
    const chat = (text: string) => read([['q', 'P1', dinner[2]], ['a', 'P2', 'Me', 'q'], ['d', 'P3', 'Me', 'q'], ['x', 'P2', text, 'q']],
      onlyDinner, [...rows, ['x', 'q', 'cancelled']]);
    expect(chat("P3 can't make it")).toMatchObject({ people: ['q P2 confirmed', 'q P3 confirmed'], questions: [{ participant: 'P3' }] });
    // Nobody knows who was hidden, so no answer is in doubt.
    expect(chat("[name] can't make it").questions).toEqual([{ messageId: 'x', reason: 'unclear',
      question: 'This message is about somebody else. Who is it, and are they joining Dinner?' }]);
  });
  test('asks who it is if the name is not in the chat', () => {
    for (const text of ['Zoya is also coming', "Zoya can't make it"]) for (const row of claims) {
      const result = read(lines(text), onlyDinner, [...rows, ...row]);
      // If the model counted one more person, that person is a guest without a name.
      const guest = text.includes('also') && row[0]?.[3] === 1;
      expect(result.people).toEqual(guest ? ['q Asha confirmed +1', people[1]] : people);
      expect(result.questions).toMatchObject([guest ? { messageId: 'x', participant: 'P2', reason: 'guest_name' } : { messageId: 'x', reason: 'unclear',
        question: 'This message is about somebody else. Who is it, and are they joining Dinner?' }]);
    }
    expect(read(lines('My neighbour told me she is coming'), onlyDinner, [...rows, ['x', 'q', 'unclear']]).questions[0]).not.toHaveProperty('participant');
  });
  test('is no question if that person already said the same', () => {
    for (const row of [[], [['x', 'q', 'cancelled']]] as Row[][])
      expect(read(lines("Dev can't make it", 'Out'), onlyDinner, [['a', 'q'], ['d', 'q', 'cancelled'], ...row]))
        .toMatchObject({ people: ['q Asha confirmed', 'q Dev cancelled'], questions: [] });
  });
  test('can carry an answer of the writer too', () => {
    const chat = (text: string, status: Row[2]) => read(lines(text), onlyDinner, [...rows, ['x', 'q', status]]);
    expect(chat("Dev can't make it and neither can I", 'cancelled')).toMatchObject({ people: ['q Asha cancelled', 'q Dev confirmed'], questions: [aboutDev] });
    expect(chat("I'm still in. Dev can't make it", 'confirmed')).toMatchObject({ people, questions: [aboutDev] });
    expect(chat("Dev can't make it so I'll bring the cake", 'cancelled')).toMatchObject({ people, questions: [aboutDev] });
  });
  test('about the host may be said to the host', () => {
    expect(read(lines("Priya can't make it"), onlyDinner, [...rows, ['x', 'q', 'cancelled']]))
      .toMatchObject({ people, questions: [{ participant: 'P2', activityId: 'q', question: 'Asha, are you joining Dinner?' }] });
    expect(read(lines("Priya can't make it, she has fever"), onlyDinner, [...rows, ['x', 'q', 'cancelled']]))
      .toMatchObject({ people, questions: [{ participant: 'P1', activityId: 'q' }] });
  });
  test('can be about the guest of the writer', () => {
    const chat = (guests: number) => read([dinner, ['a', 'Asha', 'Me and Zoya', 'q'], ['x', 'Asha', "Zoya can't make it", 'q']], onlyDinner,
      [['a', 'q', 'confirmed', 1], ['x', 'q', 'confirmed', guests]]);
    expect(chat(0)).toMatchObject({ people: ['q Asha confirmed'], questions: [] });
    expect(chat(1)).toMatchObject({ people: ['q Asha confirmed +1'], asked: ['x unclear', 'a guest_name'] });
  });
  test.each(["Can't make it", "Dev, can't make it", "Sorry Dev, I can't come", "Unfortunately can't make it", "Asha can't make it",
    "My parents are in town, so I can't come", "Flight cancelled, can't make it", 'Class got cancelled :( not coming'])('is not every message with a name or a relative: %s', text => {
    expect(read(lines(text), onlyDinner, [...rows, ['x', 'q', 'cancelled']]))
      .toMatchObject({ people: ['q Asha cancelled', 'q Dev confirmed'], questions: [] });
  });
  test.each(['Dev has the tickets', 'Dev is driving', 'Thanks Dev', 'Uber is not coming, will be late', 'She is coming to pick me up', 'Movie is cancelled',
    'Mom is coming to town', 'Dev is not coming on Sunday'])(
    'can be plain talk: %s', text => expect(read(lines(text), onlyDinner, rows).questions).toEqual([]));
});

describe('a sign-up list that goes round', () => {
  const cricket: Line = ['q', 'Priya', 'Cricket on Sunday, who is in?'], event: [string, string][] = [['q', 'Cricket']];
  const list = (title: string, names: string[]) => (title && title + '\n') + names.map((n, i) => i + 1 + '. ' + n).join('\n');
  test.each(['Cricket Sunday', 'Final list', 'Dinner 14th', 'Sunday 7am cricket', '*Football* ⚽', 'Updated', ''])('is a list under any title: "%s"', title => {
    for (const link of ['q', undefined]) for (const row of [[], [['x', 'q', 'confirmed', 3]]] as Row[][]) {
      const copy = ['x', 'Dev', list(title, ['Kabir', 'Neha (veg)', 'Ravi +1', 'Dev']), link].filter(Boolean) as Line;
      expect(read([cricket, copy], event, row)).toMatchObject({ people: [], questions: [{ messageId: 'x', reason: 'unclear',
        question: 'This looks like a shared list or repeated announcement. Who signed up personally?' }] });
    }
  });
  test.each(['1️⃣ Asha\n2️⃣ Dev\n3️⃣ Ravi', '✅ Asha\n✅ Dev\n❌ Ravi', 'Sunday\n1 Asha\n2 Dev\n3 Ravi', 'Paid\n1. *Asha* 200\n2. Dev 200\n3. Ravi 200\n4.'])(
    'can be written in many ways (%#)', text => {
      expect(read([cricket, ['x', 'Dev', text, 'q']], event, [['x', 'q']])).toMatchObject({ people: [], asked: ['x unclear'] });
    });
  test.each(['Where should we go?\n1. Goa\n2. Pondicherry\n3. Gokarna', 'Menu\n- Paneer\n- Dal\n- Naan', 'Timings\n1. Reach by 7\n2. Cricket at 8\n3. Leave at 10'])(
    'is not a list of places, food or times (%#)', text => {
      expect(read([cricket, ['x', 'Dev', text, 'q']], event, []).questions).toEqual([]);
    });
  test('is asked about once, and personal answers stay clear', () => {
    const names = ['Asha', 'Dev', 'Ravi', 'Neha', 'Kabir', 'Meera'];
    const copies = names.map((n, i): Line => ['c' + i, n, list('Cricket Sunday', names.slice(0, Math.max(3, i + 1)))]);
    for (const claimed of [[], copies.map((c): Row => [c[0], 'q'])]) {
      const result = read([cricket, ['r', 'Zoya', 'Count me in', 'q'], ...copies], event, [['r', 'q'], ...claimed]);
      expect(result.people).toEqual(['q Zoya confirmed']);
      expect(result.asked).toEqual(['c5 unclear']);
      expect(result.questions[0]).not.toHaveProperty('participant');
    }
  });
  test('can have a title about a plan if people of the chat are on it', () => {
    const chat = (names: string[]) => read([cricket, ['a', 'Asha', 'Me', 'q'], ['x', 'Dev', list('Plan', names), 'q']], event, [['a', 'q']]).asked;
    expect(chat(['Asha', 'Dev', 'Priya'])).toEqual(['x unclear']);
    expect(chat(['Dadar', 'Lonavala', 'Pune'])).toEqual([]);
  });
  test.each(["- I'm in\n- bringing chips\n- will be 10 min late", '1. Yes coming\n2. Veg\n3. Need a pickup from the station',
    '• Count me in\n• No onion please\n• Reaching at 8'])('is not a personal answer with bullet points (%#)', text => {
    expect(read([cricket, ['x', 'Dev', text, 'q']], event, [['x', 'q']])).toMatchObject({ people: ['q Dev confirmed'], questions: [] });
  });
});
