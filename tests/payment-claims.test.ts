import { expect, test } from 'vitest';
import { chatSchema, type Message } from '../src/chat.js';
import { exportChat, parseSource, prepare } from '../src/client/imports/index.js';
import { ocrSource } from '../src/client/imports/sources.js';
import { paymentClaims } from '../src/domain/payment-claims.js';

const apps = { m1: 'whatsapp', m2: 'screenshot', m3: 'telegram', m4: 'instagram', m5: 'messenger' };
const message = (id: string, text = 'I paid ₹1,200', author = 'P1'): Message => ({
  id,
  text,
  author,
  participantId: author,
});
const chat = (...messages: Message[]) => chatSchema.parse({ messages });

test('Case E keeps both approved WhatsApp and OCR references in one suggestion without confirming it', () => {
  const draft = prepare([
    parseSource('14/02/2027, 08:25 - Finch: I paid ₹1,200', { format: 'whatsapp' }),
    ocrSource([{ text: 'Robin: I paid ₹1,200', confidence: 0.91 }]),
  ]);
  draft.messages[1]!.status = 'include';
  draft.participants[1]!.aliasOf = draft.participants[0]!.id;
  draft.aliasesReviewed = true;
  const selected = exportChat(draft, { approve: true });
  const before = structuredClone(selected);
  const claims = paymentClaims(selected, { m001: 'whatsapp', m002: 'screenshot' });
  expect(claims).toEqual([
    { participant: 'P1', amount: 120000, currency: 'INR', sources: ['m001', 'm002'], review: false },
  ]);
  expect(selected).toEqual(before);
  expect(JSON.stringify(claims)).not.toMatch(/Finch|Robin|paid|confirmed|status/);
});

test('merges normalized payment evidence across five different apps in input order', () => {
  const selected = chat(
    message('m3', 'I transferred INR 1200.00'),
    message('m2', 'I paid ₹1,200.'),
    message('m4', 'I’ve already sent Rs. 1,200'),
    message('m1', 'I just paid ₹ 1200!'),
    message('m5', 'I sent 1200 INR'),
  );
  expect(paymentClaims(selected, apps)).toEqual([
    {
      participant: 'P1',
      amount: 120000,
      currency: 'INR',
      sources: ['m3', 'm2', 'm4', 'm1', 'm5'],
      review: false,
    },
  ]);
});

test('uses distinct stable IDs even for identical display names and keeps unrelated amounts and currencies separate', () => {
  const selected = chat(
    { ...message('m1'), author: 'Finch' },
    { ...message('m2', 'I paid ₹1,200', 'P2'), author: 'Finch' },
    message('m3', 'I paid $1,200'),
    message('m4', 'I paid ₹1,200.01'),
    { ...message('m5'), author: 'Other handle' },
  );
  expect(paymentClaims(selected, apps)).toEqual([
    { participant: 'P1', amount: 120000, currency: 'INR', sources: ['m1', 'm5'], review: false },
    { participant: 'P2', amount: 120000, currency: 'INR', sources: ['m2'], review: false },
    { participant: 'P1', amount: 120000, currency: 'USD', sources: ['m3'], review: false },
    { participant: 'P1', amount: 120001, currency: 'INR', sources: ['m4'], review: false },
  ]);
});

test('requires human review for an unverified sender even when the display names match', () => {
  const selected = chat(...['m1', 'm2'].map((id) => ({ id, author: 'Same label', text: 'I paid ₹1200' })));
  expect(paymentClaims(selected, apps)).toMatchObject([
    { sources: ['m1'], review: true, reason: 'unclear_sender' },
    { sources: ['m2'], review: true, reason: 'unclear_sender' },
  ]);
});

test('never picks one of two equal same-app transfers to attach a screenshot to', () => {
  const selected = chat(message('m1'), message('m2'), message('m3'));
  expect(paymentClaims(selected, { ...apps, m3: 'whatsapp' })).toMatchObject([
    { sources: ['m1'], review: true, reason: 'same_source' },
    { sources: ['m2'], review: true, reason: 'same_source' },
    { sources: ['m3'], review: true, reason: 'same_source' },
  ]);
});

test('never infers provenance from IDs, row order or unknown platforms', () => {
  const selected = chat(message('whatsapp1'), message('screenshot1'));
  const incomplete: Array<Record<string, string> | undefined> = [
    undefined,
    { whatsapp1: 'whatsapp' },
    { whatsapp1: 'other', screenshot1: 'screenshot' },
  ];
  for (const map of incomplete)
    expect(paymentClaims(selected, map)).toMatchObject([
      { sources: ['whatsapp1'], review: true, reason: 'unknown_source' },
      { sources: ['screenshot1'], review: true, reason: 'unknown_source' },
    ]);
});

test('resolves a recipient by unique participant alias and keeps the name and purpose local', () => {
  const selected = chat(
    message('m1', 'I paid ₹1,200 to Finch for the room'),
    message('ref', 'Got it', 'Finch'),
    message('m2', 'I paid FINCH Rs. 1200 for the room'),
  );
  expect(paymentClaims(selected, apps)).toEqual([
    {
      participant: 'P1',
      recipient: 'P2',
      currency: 'INR',
      amount: 120000,
      sources: ['m1', 'm2'],
      review: false,
    },
  ]);
});

test.each([
  ['I paid ₹1200 to P2', 'I paid ₹1200 to P3', 'different_recipients'],
  ['I paid ₹1200 to P2', 'I paid ₹1200', 'different_recipients'],
  ['I paid ₹1200 to [name]', 'I paid ₹1200 to [name]', 'unclear_recipient'],
  ['I paid ₹1200 for dinner', 'I paid ₹1200 for the taxi', 'different_context'],
  ['I paid ₹1200 for dinner', 'I paid ₹1200', 'different_context'],
  ['I paid ₹1200', 'I paid ₹1200 and ₹600', 'unclear_context'],
])('does not combine “%s” and “%s”', (a, b, reason) => {
  const selected = chat(
    message('m1', a),
    message('m2', b),
    message('r1', 'OK', 'P2'),
    message('r2', 'OK', 'P3'),
  );
  expect(paymentClaims(selected, apps)).toMatchObject([
    { sources: ['m1'], review: true, reason },
    { sources: ['m2'], review: true, reason },
  ]);
});

test('does not infer a recipient from a shared display name or trust a missing parent', () => {
  const selected = chat(
    message('m1', 'I paid ₹1200 to Finch'),
    { ...message('m2', 'I paid ₹10'), replyTo: 'missing' },
    { ...message('r1', 'OK', 'P2'), author: 'Finch' },
    { ...message('r2', 'OK', 'P3'), author: 'Finch' },
  );
  expect(paymentClaims(selected)).toMatchObject([
    { review: true, reason: 'unclear_recipient', sources: ['m1'] },
    { review: true, reason: 'unclear_context', sources: ['m2'] },
  ]);
});

test('identical claims in different expense threads stay separate', () => {
  const selected = chat(
    message('q1', 'Dinner split', 'P2'),
    message('q2', 'Cab split', 'P2'),
    { ...message('m1'), replyTo: 'q1' },
    { ...message('m2'), replyTo: 'q2' },
  );
  expect(paymentClaims(selected, apps)).toMatchObject([
    { review: true, reason: 'different_context', sources: ['m1'] },
    { review: true, reason: 'different_context', sources: ['m2'] },
  ]);
});

test('parses positive minor units precisely, including Indian grouping and decimal amounts', () => {
  const selected = chat(
    message('m1', 'I paid ₹1,20,000.05'),
    message('m2', 'I paid 0.29 USD'),
    message('m3', 'I sent €1.1'),
    message('m4', 'I transferred GBP 1,250'),
  );
  expect(paymentClaims(selected).map((c) => [c.currency, c.amount])).toEqual([
    ['INR', 12000005],
    ['USD', 29],
    ['EUR', 110],
    ['GBP', 125000],
  ]);
});

test('rejects requests, proxy statements, future or negated payments and invalid or unsupported amounts', () => {
  const lines = [
    'Have you paid ₹1200?',
    'I paid ₹1200?',
    'I will pay ₹1,200',
    'I never paid ₹1200',
    'I paid ₹1200 but it failed',
    'I paid ₹1200 if needed',
    'We should pay ₹1200',
    'Forwarded: I paid ₹1200',
    'Finch paid ₹1200',
    '“I paid ₹1,200”',
    'Paid by Tuesday',
    'I paid 1200',
    'I paid ₹0',
    'I paid ₹-20',
    'I paid ₹1.0005',
    'I paid ₹1,20',
    'I paid ₹1,2OO',
    'I paid $1,00,000',
    'I paid ¥1200',
    'I paid INR 90071992547409.92',
  ];
  expect(paymentClaims(chat(...lines.map((text, i) => message('m' + i, text))))).toEqual([]);
});
