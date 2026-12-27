import { expect, test } from 'vitest';
import type { Provider } from '../src/contracts.js';
import { chatSchema, resolveIdentity } from '../src/chat.js';
import { detectConflicts, type Roster } from '../src/roster.js';
import { addActivity, addPerson, makePlan, recordAttendance, type Plan } from '../src/domain/plan.js';
import { prepare } from '../src/domain/proposals.js';
import { suggest } from '../src/domain/suggestions.js';
import { analyze } from '../src/server/analysis.js';

const people = { P1: 'host', P2: 'asha', P3: 'dev' };
function group(): Plan {
  const plan = makePlan('trip', { title: 'Weekend', zone: 'Asia/Kolkata' });
  for (const [id, name] of [
    ['host', 'Meera'],
    ['asha', 'Asha'],
    ['dev', 'Dev'],
  ])
    addPerson(plan, { id: id!, name: name! });
  addActivity(plan, { id: 'din', title: 'Dinner' });
  addActivity(plan, { id: 'mov', title: 'Movie' });
  return plan;
}
type Line = [author: string, text: string, replyTo?: string];
const chat = (...lines: Line[]) => ({
  messages: lines.map(([author, text, replyTo], i) => ({
    id: 'm00' + (i + 1),
    author,
    text,
    ...(replyTo ? { replyTo } : {}),
  })),
});
type Update = { id: string; activityId: string; status: string; guests?: number };
/** Runs the real agent and rules with a fixed model answer. */
async function run(plan: Plan, lines: Line[], events: Record<string, string>, updates: Update[]) {
  const model: Provider = {
    name: 'ollama',
    model: 'fixture',
    complete: async (req) => ({
      model: 'fixture',
      usage: { input: 1, output: 1 },
      text: req.history.length
        ? JSON.stringify({
            activities: Object.keys(events).map((id) => ({ id, label: plan.activities[events[id]!]!.title })),
            updates: updates.map((u) => ({ guests: 0, ...u })),
          })
        : '',
      calls: req.history.length ? [] : [{ name: 'retrieve_evidence', id: 'tool1', args: {} }],
    }),
  };
  return analyze(
    plan,
    {
      revision: plan.revision,
      reviewed: true,
      chat: chat(...lines),
      people: Object.fromEntries(Object.entries(people).filter(([alias]) => lines.some((l) => l[0] === alias))),
      activities: events,
    },
    model,
  );
}
const yes = (person: string, activity: string) => ({
  kind: 'attendance',
  person,
  activity,
  after: 'confirmed',
});

test('an unclear answer about one event keeps the clear answer about another', async () => {
  const plan = group();
  const out = await run(
    plan,
    [
      ['P1', 'Dinner on Friday, who is in?'],
      ['P2', 'I am in for dinner', 'm001'],
      ['P3', 'Count me in', 'm001'],
      ['P1', 'Movie on Saturday, who is coming?'],
      ['P2', 'Let me check', 'm004'],
    ],
    { m001: 'din', m004: 'mov' },
    [
      { id: 'm002', activityId: 'm001', status: 'confirmed' },
      { id: 'm003', activityId: 'm001', status: 'confirmed' },
      { id: 'm005', activityId: 'm004', status: 'unclear' },
    ],
  );
  expect(out.roster.questions).toHaveLength(1);
  expect(out.changes).toEqual([yes('asha', 'din'), yes('dev', 'din')]);
  expect(out.preview?.items).toHaveLength(2);
});

test('a conflict in the plan or in the chat is explained and never removes other suggestions', async () => {
  const plan = group();
  recordAttendance(plan, 'mov', 'host', 'confirmed', 'host', []);
  plan.activities.mov!.attendance.host!.disputed = 'cancelled';
  const out = await run(
    plan,
    [
      ['P1', 'Dinner on Friday, who is in?'],
      ['P2', 'I am in for dinner', 'm001'],
      ['P1', 'Reminder: dinner on Friday, please answer here'],
      ['P2', 'Sorry, I cannot make it', 'm003'],
      ['P3', 'Count me in', 'm003'],
      ['P1', 'Movie on Saturday, who is coming?'],
      ['P3', 'I will come to the movie', 'm006'],
    ],
    { m001: 'din', m003: 'din', m006: 'mov' },
    [
      { id: 'm002', activityId: 'm001', status: 'confirmed' },
      { id: 'm004', activityId: 'm003', status: 'cancelled' },
      { id: 'm005', activityId: 'm003', status: 'confirmed' },
      { id: 'm007', activityId: 'm006', status: 'confirmed' },
    ],
  );
  expect(out.changes).toEqual([yes('dev', 'din')]);
  expect(out.notes).toEqual([
    {
      text: 'Asha gave different answers for Dinner: going and not going. Check which one is right.',
      sources: ['m002', 'm004'],
    },
    {
      text: 'Meera has two different replies for Movie. Resolve that under People, then import this chat again.',
      sources: ['m007'],
    },
  ]);
  // Only message references. The organizer never sees an internal code.
  expect(out.review).toEqual(['m002', 'm004', 'm007']);
});

test('the same answer to an invitation and its reminder is one suggestion with both sources', async () => {
  const out = await run(
    group(),
    [
      ['P1', 'Dinner on Friday, who is in?'],
      ['P2', 'I am in for dinner', 'm001'],
      ['P1', 'Reminder: dinner on Friday, please answer here'],
      ['P2', 'Yes, still in for dinner', 'm003'],
    ],
    { m001: 'din', m003: 'din' },
    [
      { id: 'm002', activityId: 'm001', status: 'confirmed' },
      { id: 'm004', activityId: 'm003', status: 'confirmed' },
    ],
  );
  expect(out.changes).toEqual([yes('asha', 'din')]);
  expect(out.citations[0]!.sources).toEqual(expect.arrayContaining(['m002', 'm004']));
  expect(out.notes).toEqual([]);
});

function roster(
  answers: [person: string, event: string, status: string, evidence: string[], guests?: number][],
  questions: Roster['questions'] = [],
): Roster {
  const events = [...new Set(answers.map((a) => a[1]))];
  return {
    questions,
    activities: events.map((id) => ({
      id,
      label: id === 'm001' ? 'Dinner' : 'Movie',
      count: 0,
      people: answers
        .filter((a) => a[1] === id)
        .map(([participant, , status, evidence, guests = 0]) => ({
          participant,
          name: participant,
          status: status as 'confirmed',
          guests,
          evidence,
        })),
    })),
  };
}
const lines = chat(
  ['P1', 'Dinner?'],
  ['P1', 'Movie?'],
  ['P2', 'In for dinner'],
  ['P3', 'In for dinner'],
  ['P2', 'I have to cancel'],
  ['P1', 'Guys, dinner is off'],
  ['P2', 'I will be at the movie'],
  ['P3', 'me too'],
);
const links = { people, activities: { m001: 'din', m002: 'mov' } };
const asked = (messageId: string, participant?: string, activityId?: string) => ({
  messageId,
  reason: 'unclear',
  question: '?',
  ...(participant ? { participant } : {}),
  ...(activityId ? { activityId } : {}),
});

test('an unclear withdrawal holds back earlier answers only, and a later answer settles it', () => {
  const answers = roster(
    [
      ['P2', 'm001', 'confirmed', ['m001', 'm003']],
      ['P2', 'm002', 'confirmed', ['m002', 'm007']],
    ],
    [asked('m005', 'P2')],
  );
  const out = suggest(group(), lines, answers, links);
  expect(out.changes).toEqual([yes('asha', 'mov')]);
  expect(out.notes).toEqual([
    {
      text: 'Asha seems to be going for Dinner, but a later message is unclear. Ask first.',
      sources: ['m003', 'm005'],
    },
  ]);
  // "me too" about something unknown cannot take back a yes.
  const agree = roster([['P3', 'm001', 'confirmed', ['m001', 'm004']]], [asked('m008', 'P3')]);
  expect(suggest(group(), lines, agree, links).changes).toEqual([yes('dev', 'din')]);
});

test('a question about the whole event holds back everyone who answered before it', () => {
  const answers = roster(
    [
      ['P2', 'm001', 'confirmed', ['m001', 'm003']],
      ['P3', 'm001', 'confirmed', ['m001', 'm004']],
      ['P2', 'm002', 'confirmed', ['m002', 'm007']],
    ],
    [asked('m006', undefined, 'm001')],
  );
  const out = suggest(group(), lines, answers, links);
  expect(out.changes).toEqual([yes('asha', 'mov')]);
  expect(out.notes.map((n) => n.sources)).toEqual([
    ['m003', 'm006'],
    ['m004', 'm006'],
  ]);
});

test('the same answer settles a conflict, and only a hundred changes fit into one request', () => {
  const plan = group();
  const din = plan.activities.din!.attendance;
  din.asha = { status: 'confirmed', actor: 'organizer', sources: [] };
  din.dev = { status: 'confirmed', actor: 'organizer', sources: [], disputed: 'cancelled' };
  const both = roster([
    ['P2', 'm001', 'confirmed', ['m001', 'm003']],
    ['P3', 'm001', 'confirmed', ['m001', 'm004']],
  ]);
  const out = suggest(plan, lines, both, links);
  // Asha is going already. Dev has two different replies, so the organizer hears about it.
  expect(out.changes).toEqual([]);
  expect(out.notes.map((n) => n.text)).toEqual([
    'Dev has two different replies for Dinner. Resolve that under People, then import this chat again.',
  ]);

  const big = makePlan('big', { title: 'Party', zone: 'Asia/Kolkata' });
  addActivity(big, { id: 'din', title: 'Dinner' });
  const names = Array.from({ length: 103 }, (_, i) => 'P' + (i + 1));
  for (const id of names) addPerson(big, { id: id.toLowerCase(), name: 'Guest ' + id });
  const crowd = chat(['P1', 'Dinner?'], ...names.map((id): Line => [id, 'In for dinner']));
  crowd.messages.forEach((m, i) => (m.id = 'm' + String(i + 1).padStart(3, '0')));
  const all = suggest(
    big,
    crowd,
    roster(names.map((id, i) => [id, 'm001', 'confirmed', ['m001', crowd.messages[i + 1]!.id]])),
    { people: Object.fromEntries(names.map((id) => [id, id.toLowerCase()])), activities: { m001: 'din' } },
  );
  expect(all.changes).toHaveLength(100);
  expect(all.notes).toMatchObject([
    { text: 'Only the first 100 changes are listed. Save them, then import the rest.' },
  ]);
  expect(all.notes[0]!.sources).toHaveLength(3);
});

test('missing matches and guests are named in plain words', () => {
  const answers = roster([
    ['P2', 'm001', 'confirmed', ['m001', 'm003'], 2],
    ['P9', 'm001', 'confirmed', ['m001', 'm004']],
    ['P3', 'm002', 'confirmed', ['m002', 'm008']],
  ]);
  const out = suggest(group(), lines, answers, { people, activities: { m001: 'din' } });
  expect(out.changes).toEqual([]);
  expect(out.notes.map((n) => n.text)).toEqual([
    'Asha also answered for 2 more people at Dinner. Add guests under People, then record these replies there.',
    'P9 is not matched to a person in this plan.',
    '“Movie” is not matched to an activity in this plan.',
  ]);
});

test('answers with an open request are not suggested again, and a plain no does not wait for the event', async () => {
  const plan = group();
  const change = { kind: 'attendance' as const, person: 'asha', activity: 'din', after: 'confirmed' as const };
  prepare(plan, { revision: plan.revision, changes: [change], select: [0], reason: 'Chat', sources: [] }, () => 'ask1');
  const lines: Line[] = [
    ['P1', 'Dinner on Friday, who is in?'],
    ['P2', 'I am in for dinner', 'm001'],
    ['P3', 'Can’t come to dinner, sorry', 'm001'],
    ['P1', 'Dinner is cancelled guys, rain'],
  ];
  const updates: Update[] = [
    { id: 'm002', activityId: 'm001', status: 'confirmed' },
    { id: 'm003', activityId: 'm001', status: 'cancelled' },
  ];
  const out = await run(plan, lines.slice(0, 3), { m001: 'din' }, updates);
  expect(out.changes).toEqual([{ ...yes('dev', 'din'), after: 'cancelled' }]);
  expect(out.notes.map((n) => n.text)).toEqual(['These answers already have an open request under Decisions.']);
  // The host calls dinner off. That only matters for a yes.
  const later = await run(group(), lines, { m001: 'din' }, updates);
  expect(later.changes).toEqual([{ ...yes('dev', 'din'), after: 'cancelled' }]);
  expect(later.notes).toHaveLength(1);
});

test('forty answers in a row all belong to the invitation', async () => {
  const id = (i: number) => 'm' + String(i + 1).padStart(3, '0');
  const messages = Array.from({ length: 41 }, (_, i) => ({
    id: id(i),
    author: i ? 'Guest ' + String.fromCharCode(64 + Math.ceil(i / 2)) + (i % 2) : 'Host',
    text: i ? 'I am in' : 'Dinner on Friday, who is in?',
  }));
  const chat = chatSchema.parse({ messages });
  const updates = messages.slice(1).map((m) => ({ id: m.id, activityId: id(0), status: 'confirmed' as const, guests: 0 }));
  const roster = detectConflicts(chat, resolveIdentity(chat), { activities: [{ id: id(0), label: 'Dinner' }], updates });
  expect(roster.questions).toEqual([]);
  expect(roster.activities[0]!.count).toBe(40);
});
