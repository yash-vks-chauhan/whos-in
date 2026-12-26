import { expect, test } from 'vitest';
import { evaluateIntent, trainIntent, type Intent } from '../bench/intent.js';
import { suite } from '../bench/cases.js';

const classify = trainIntent();

test.each([
  ['Who wants to join Friday’s bike ride?', 'invitation'],
  ['Anyone coming to dinner tonight?', 'invitation'],
  ['Kaun kaun aa raha hai?', 'invitation'],
  ['Count me in!', 'response'],
  ['I’m in for the early bus', 'response'],
  ['Maybe, depends on work', 'response'],
  ["I can't make it to the ride today.", 'response'],
  ['Naan varen', 'response'],
  ['happy birthday buddy', 'other'],
  ['What time is the meeting?', 'other'],
  ['https://example.org/count-me-in', 'other'],
  ['', 'other'],
  ['Me too', 'uncertain'],
  ['👍🏽', 'uncertain'],
  ['YES!', 'uncertain'],
  ['+1', 'uncertain'],
  ['Forwarded: count me in!', 'uncertain'],
  ['Rae said she was coming', 'uncertain'],
  ['POLL:\nAnyone coming tonight?\nOPTION: Yes (3 votes)\nOPTION: No (1 vote)', 'uncertain'],
] as const)('flags the role of a fictional message without deciding attendance (%#)', (text, expected) => {
  expect(classify(text)).toBe(expected);
});

test('normalization and prior queries do not change the role of a message', () => {
  const query = 'COUNT    ME IN!';
  const before = classify(query);
  for (let i = 0; i < 25; i++) classify('Who is coming to lunch tomorrow?');
  expect(classify('Ｃｏｕｎｔ ｍｅ ｉｎ')).toBe(before);
  expect(trainIntent()(query)).toBe(before);
  expect(before).toBe('response');
});

test('a text-only question or acknowledgement is insufficient evidence of an RSVP', () => {
  for (const text of [
    "Who's got my keys?",
    'I like dancing',
    'Please send the photo to me',
    "I'm in class",
  ]) {
    expect(['other', 'uncertain']).toContain(classify(text));
  }
});

test('evaluation uses only short fictional holdouts and accounts for each excluded row', () => {
  const held = suite().filter((s) => s.split === 'holdout');
  const result = evaluateIntent(classify);
  expect(result.scenarios).toBe(6);
  expect(result.evaluated + result.excluded).toBe(held.reduce((n, s) => n + s.messages.length, 0));
  const sum = (counts: Record<Intent, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
  expect(sum(result.confusion.invitation)).toBe(
    held.reduce((n, s) => n + Object.keys(s.expected.counts).length, 0),
  );
  const replyCount = held.reduce(
    (n, s) => n + new Set(s.expected.people.map((p) => p.split(' ')[1])).size,
    0,
  );
  expect(sum(result.confusion.response)).toBe(replyCount);
  expect(
    Object.values(result.confusion)
      .map(sum)
      .reduce((a, b) => a + b),
  ).toBe(result.evaluated);
  expect(result.falsePositives + result.misses + result.roleSwaps).toBeGreaterThan(0);
  expect(result.confusion.invitation.invitation).toBeGreaterThan(0);
  expect(result.confusion.response.response).toBeGreaterThan(0);
});

test('the report exposes missed intent, role swaps and false positives separately', () => {
  const abstain = evaluateIntent(() => 'uncertain');
  const { invitation, response, other } = abstain.confusion;
  expect(abstain.misses).toBe(invitation.uncertain + response.uncertain);
  expect(abstain.falsePositives).toBe(0);
  const flagAll = evaluateIntent(() => 'invitation');
  expect(flagAll.falsePositives).toBe(other.uncertain);
  expect(flagAll.roleSwaps).toBe(response.uncertain);
  expect(flagAll.misses).toBe(0);
});
