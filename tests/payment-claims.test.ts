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

const claims = (text: string) =>
  paymentClaims(chat(message('m1', text), message('r1', 'OK', 'P2'), message('r2', 'OK', 'P3')));
const paid = { participant: 'P1', amount: 120000, currency: 'INR', sources: ['m1'], review: false };

test.each([
  'Paid ₹1200/-',
  'Paid Rs.1200/- only',
  'Paid 1200 rupees',
  'Paid₹1200',
  'Paid: ₹1200',
  '*Paid ₹1200* ✅',
  'Paid ₹1200 👍🏽',
  'Paid ₹1200, check',
  'Paid ₹1200. Please check',
  'Hey paid ₹1200',
  'Done, paid ₹1200',
  '₹1200 paid',
  '₹1200 sent',
  '₹1200 paid from my side',
  'Have paid ₹1200',
  'I’ve settled ₹1200',
  'I gave ₹1200',
  'Payment done ₹1200',
  'Payment of ₹1200 done',
  'GPay done ₹1200',
  'Sent ₹1200 via UPI',
  'Paid ₹1200 by gpay',
  'Paid ₹1200 in cash yesterday',
  'Paid ₹1200 just now',
  'Paid ₹1200 for cab & snacks',
  'Paid for the room (Friday) ₹1200',
  'Rs 1200 bhej diye',
  'maine ₹1200 de diye',
  '₹1200 upi kar diya hai',
  '₹1200 ka payment kar diya',
  'Mai ne ₹1200 de diye',
  '₹1200 bhej diye maine',
  '₹1200 bhej dia',
  'Maine ₹1200 bhejdiye',
  '₹1200 dediya',
  '₹1200 gpay kardiya',
  '₹1200 k payment done',
  '₹1200 paid by me',
  'Payment of ₹1200 done by me',
  'Paid by HDFC card ₹1200',
  'Paid by Amazon Pay ₹1200',
  'Paid ₹1200 for a yoga mat',
  'Paid ₹1200 for 2 nights',
  'payed ₹1200',
  'Paid rupees 1200',
])('“%s” is one clear payment', (text) => {
  expect(claims(text)).toEqual([paid]);
});

test.each([
  'I paid P2 ₹1200',
  'Paid P2 bhai ₹1200 for the room',
  'Paid ₹1200 to P2 on gpay',
  'I sent ₹1200 to @P2 yesterday',
  'Settled ₹1200 with P2',
  '₹1200 sent to P2',
  'Payment of ₹1200 to P2 done',
  'P2 ko ₹1200 bhej diye',
  '@P2 ko ₹1200 bhej diye',
  '₹1200 P2 ko de diye',
  'upi kar diya P2 ko ₹1200',
  'Main ne P2 ko ₹1200 bhej diye',
  'P2 ko ₹1200 de diya hai maine',
  'P2 ko ₹1200 send kar diye',
  'payed P2 ₹1200',
])('“%s” names the receiver', (text) => {
  expect(claims(text)).toEqual([{ ...paid, recipient: 'P2' }]);
});

test('reads amounts with k, thousand, lakh and crore', () => {
  const amounts = {
    'Paid ₹2k': 2_000,
    'Paid ₹1.5 k': 1_500,
    'Paid ₹2 thousand': 2_000,
    'Paid ₹15 hundred': 1_500,
    'Paid ₹1.2 lakh': 1_20_000,
    'Paid 2 lakh rupees': 2_00_000,
    'Paid Rs 1.5 lacs for the villa': 1_50_000,
    'Paid ₹1 crore': 1_00_00_000,
  };
  for (const [text, amount] of Object.entries(amounts))
    expect(claims(text)).toEqual([{ ...paid, amount: amount * 100 }]);
  // Smaller than one paisa, or a word that is not known: no amount.
  expect(claims('Paid ₹1.234567 k')).toEqual([]);
  expect(claims('Paid ₹2kg')).toEqual([]);
});

test.each([
  ['UPI kar diya 1200', 'unclear_context'],
  ['paise bhej diye 1200', 'unclear_context'],
  ['P2 ko 1200 de diye', 'unclear_context'],
  ['Maine 1200 bhej diye', 'unclear_context'],
  ['1200 kal P2 ko bhej diye', 'unclear_context'],
  ['1200 cash me de diye', 'unclear_context'],
  ['1200 cab ke liye de diye', 'unclear_context'],
  ['cab ke 1200 de diye', 'unclear_context'],
  ['Room 204 ke 1200 de diye', 'unclear_context'],
  ['1200 advance bhej diya', 'unclear_context'],
  ['sent 1200 on gpay', 'unclear_context'],
  ['hum ne ₹1200 de diye', 'unclear_context'],
  ['P2 ko ₹1200 kar diye', 'unclear_context'],
  ['Repaid P2 ₹1200', 'unclear_context'],
  ['I reimbursed P2 ₹1200', 'unclear_context'],
  ['Paid. ₹1200', 'unclear_context'],
  ['₹1200, paid', 'unclear_context'],
  ['P2, paid ₹1200', 'unclear_context'],
  ['@P2 paid ₹1200', 'unclear_context'],
  ['@P2 I sent ₹1200', 'unclear_context'],
  ['We paid ₹1200', 'unclear_context'],
  ['₹1200 has been paid', 'unclear_context'],
  ['Hotel ₹1200 paid', 'unclear_context'],
  ['Advance paid ₹1200', 'unclear_context'],
  ['I think I paid ₹1200', 'unclear_context'],
  ['Paid ₹1200 for me and P3', 'unclear_context'],
  ['Paid ₹1200 each to P2', 'unclear_context'],
  ['Paid ₹1200 x 3 to P2', 'unclear_context'],
  ['Paid ₹1200*3 to P2', 'unclear_context'],
  ['Paid ₹1200 (half) to P2', 'unclear_context'],
  ['Room ₹4500 paid ₹1200', 'unclear_context'],
  ['Room is booked. Paid ₹1200 to P2', 'unclear_context'],
  ['Paid ₹1200 to P2\nSorry not yet', 'unclear_context'],
  ['Paid ₹1200 to P2, returned it', 'unclear_context'],
  ['I paid you ₹1200', 'unclear_recipient'],
  ['I paid [name] ₹1200', 'unclear_recipient'],
  ['I paid the hotel ₹1200', 'unclear_recipient'],
  ['I paid ₹1200 to P2 and P3', 'unclear_recipient'],
  ['I paid ₹1200 to P2 by mistake', 'unclear_recipient'],
  ['Paid ₹1200 to P2 screenshot sent', 'unclear_recipient'],
  ['1200 bhej diye check kar', 'unclear_context'],
  // A sum, and papers next to a payment.
  ['Paid P2 ₹1,200 (400 + 400 + 400)', 'unclear_context'],
  ['Sent ₹1200 to P2 (tickets)', 'unclear_recipient'],
  ['Sent ₹1200 to the ticket guy', 'unclear_recipient'],
  ['Sent ₹1200 to P2 receipt below', 'unclear_recipient'],
  ['₹1200 gpay kar diya screenshot bhej diya', 'unclear_context'],
  ['Payment done ₹1200 screenshot sent', 'unclear_context'],
  ['₹1200 ka hissa bhej diya', 'unclear_context'],
  // Places and words that only begin like “jayega”.
  ['Maine ₹1200 bhej diye Jaipur trip ke liye', 'unclear_context'],
  ['₹1200 diye Jaisalmer camp ke', 'unclear_context'],
  ['P2 ko ₹1200 bhej diye jaise bola tha', 'unclear_context'],
  ['₹1200 de diye Jaipur wale hotel ko', 'unclear_recipient'],
  // Without a sign.
  ['1200 ka gpay kar diya', 'unclear_context'],
  ['P2 ko 1200 ka gpay kar diya', 'unclear_context'],
  ['1200 tumhare account me bhej diye', 'unclear_context'],
  ['1200 cab driver ko de diye', 'unclear_context'],
  ['1200 goa trip ke liye bhej diye', 'unclear_context'],
  ['1200 train ticket ke bhej diye', 'unclear_context'],
  ['1200 booking advance bhej diya', 'unclear_context'],
  ['1200 finally bhej diye', 'unclear_context'],
  ['1200 each bhej diye', 'unclear_context'],
  ['1200 baki the wo bhej diye', 'unclear_context'],
  ['1200 toh bhejdiye', 'unclear_context'],
  ['1200 per head bhej diye', 'unclear_context'],
  ['1200 security de diya', 'unclear_context'],
  ['1200 entry fee de di', 'unclear_context'],
  ['1200 qr scan karke bhej diye', 'unclear_context'],
  // The words behind “for” change the payment.
  ['Paid ₹1200 to P2 for tickets but he returned it', 'unclear_context'],
  ['Sent ₹1200 to P2 for tickets by mistake', 'unclear_context'],
  ['Sent P2 ₹1200 for cab + 200 for snacks', 'unclear_context'],
  ['Paid ₹1200 for cab and 200 for snacks', 'unclear_context'],
  ['Paid ₹1200 to P2 for your share', 'unclear_context'],
  ['Paid ₹1200 to P2 for me and my wife', 'unclear_context'],
  ['Paid ₹1200 to P2 for everyone', 'unclear_context'],
  ['Paid ₹1200 to P2 for 2 people', 'unclear_context'],
  ['I paid ₹1200 for the same room last year', 'unclear_context'],
  // Something else follows the payment.
  ["Paid ₹1200 but can't come", 'unclear_context'],
  ['Paid ₹1200 refundable deposit for the villa', 'unclear_context'],
  ["Paid ₹1200 don't forget to add me", 'unclear_context'],
  ['Paid ₹1200 to P2 as he said', 'unclear_context'],
  ['Paid ₹1200 baaki nahi hai', 'unclear_context'],
  ['Sent ₹1200 screenshot attached', 'unclear_context'],
  ['Sent P2 ₹1200 screenshot below', 'unclear_context'],
  ['Sent ₹1200 on your QR', 'unclear_context'],
  ['Sent ₹1200 my ticket share', 'unclear_context'],
  // An agreed price, a question, a size, or somebody else.
  ['Done ₹1200', 'unclear_context'],
  ['₹1200 done for the villa', 'unclear_context'],
  ['P2 ko ₹1200 bheje', 'unclear_context'],
  ['Paid ₹1200 L', 'unclear_context'],
  ['Bro sent ₹1200 to P2', 'unclear_context'],
  ['Cab ₹1200 paid by me', 'unclear_context'],
  // Other words for a payment.
  ['jo baaki the ₹1200 bhej diye', 'unclear_context'],
  ['₹1200 ka contribution bhej diya', 'unclear_context'],
  ['₹1200 jama kar diye', 'unclear_context'],
  ['P2 ko ₹1200 wapas kar diye', 'unclear_context'],
])('“%s” is listed for review', (text, reason) => {
  expect(claims(text)).toEqual([{ ...paid, review: true, reason }]);
});

test.each([
  'Paid ₹1200 with P2',
  'I paid P2’s ₹1200',
  'Paid P2 ₹1200 for P3’s share',
  'Paid ₹1200 to P2 for P3',
  'Paid ₹1200 to P2 for my brother',
  'Paid ₹1200 to P2 for both of us',
])('“%s” may count for somebody else, so it needs a check', (text) => {
  expect(claims(text)).toMatchObject([{ amount: 120000, review: true, reason: 'unclear_context' }]);
});

test.each(['Settled ₹1200 with P2', 'Sent ₹1200 to P2’s gpay', 'Paid P2 ₹1200 for my share', 'Paid ₹1200 to P2 for my room'])(
  '“%s” stays clear',
  (text) => {
    expect(claims(text)).toEqual([{ ...paid, recipient: 'P2' }]);
  },
);

test('two payments in one message are both listed for review', () => {
  expect(claims('Paid ₹500 to P2\nPaid ₹300 to P3')).toMatchObject([
    { amount: 50000, review: true },
    { amount: 30000, review: true },
  ]);
});

test('requests, questions, plans, negations and payments of others are never listed', () => {
  const lines = [
    'please pay ₹1200', 'Please get ₹1200 paid today', '₹1200 bhej do', '₹1200 bhej diya karo',
    'Pay ₹1200 to P2',
    'did you pay ₹1200?', 'Have you paid ₹1200', 'Is ₹1200 paid', '₹1200 bhej diye kya', 'Kisne ₹1200 diye',
    'who paid ₹1200',
    '₹1200 to be paid', '₹1200 will be sent', '₹1200 needs to be paid by Friday', 'I would have paid ₹1200',
    '₹1200 pending',
    '₹1200 kal bhej diya jayega', 'I need ₹1200 paid', 'We settled on ₹1200',
    'agar ₹1200 bhej diye to batao', 'If you paid ₹1200, tell me',
    "I haven't paid ₹1200", 'I havent paid ₹1200', '₹1200 not paid yet', 'Not paid. ₹1200',
    '₹1200 nahi bheje', 'Unpaid ₹1200',
    '[name] paid ₹1200', 'P2 has paid ₹1200', 'P2 and P3 paid ₹1200', 'P2 ne ₹1200 bhej diye',
    'everyone paid ₹1200', '₹1200 paid by P2',
    'P2 paid me ₹1200', 'mujhe ₹1200 diye', 'I was paid ₹1200', 'sent me ₹1200', 'Got ₹1200 from P2',
    'Total ₹1200', 'price ₹1200 kar diya', 'total ₹1200 ho gaya', 'Booking done ₹1200',
    'I sent the bill ₹1200', 'Paid. ₹1200 more is needed',
    'Paid A$1200', 'sent 1200', 'Paid [number]', 'He said I paid ₹1200', '¤ paid', 'upi ¤ done',
  ];
  for (const text of lines) expect(claims(text), text).toEqual([]);
});

test('a number is no money when something else was sent or given', () => {
  const lines = [
    'Maine 120 photos bhej diye', 'Goa ke 150 photos bhej diye', '200 photos daal diye group me',
    '150 photos P2 ko bhej diye', 'P2 ko 150 photos bhej diye', '250 invitation bhej diye',
    'Flat 402 ka address bhej diya', 'Room 204 ki chabi de di', 'Room 204 de diya', 'Bus 101 ka ticket bhej diya',
    'Seat 112 de di mujhe', 'Table 105 de diya unhone', '500 ml paani de diya', 'Dono ko 500 ka discount de diya',
    'Match me 150 run bana diye', '200 logo ko khana de diya', '100 plates de diye caterer ne',
    'bhim app 100 baar try kiya',
  ];
  for (const text of lines) expect(claims(text), text).toEqual([]);
});

test('Hindi plans, payments by others, prices and papers are never listed', () => {
  const lines = [
    '₹1200 diye jayenge', '₹1200 bhej diye jaayenge', '₹1200 bhej diya jaye', '₹1200 bhej diya hoga',
    'P2 ko ₹1200 de diya hota', '₹1200 bhej diya kar', '₹1200 bheje to batao', '1200 diye jayenge',
    'sabne ₹1200 diye', 'tune ₹1200 bheje', 'jisne ₹1200 diye wo batao', 'jo ₹1200 de diye wo aa jao',
    '₹1200 bhej diye P2 ne', 'P3 ko ₹1200 bhej diye usne', '₹1200 bhej diye mujhe', 'P2 ne 1200 bhej diye',
    'Bhai ne ₹1200 diye', '₹1200 diye ja sakte hai',
    'Paid parking ₹150', 'Paid entry ₹500 per head', 'Paid tickets ₹500 each', 'P2 wants ₹1200 sent',
    '₹1200 ka bill bhej diya', '₹1200 wala ticket bhej diya', 'Bill sent ₹1200', '₹500 ka discount diya',
    'P2 repaid ₹1200', 'P2 reimbursed me ₹1200', 'I was reimbursed ₹1200',
    // Only confirmed or checked, not paid.
    '₹1200 confirm kar diya', 'P2 ko confirm kar diya hai ₹1200', 'Maine ₹1200 check kar diya',
    'Maine hotel confirm kar diya ₹1200',
    'No payment of ₹1200 done to P2', 'No money sent to P2 ₹1200', 'So no ₹1200 paid to P2',
    // Told to others.
    'Just transfer ₹1200 to P2 and done', 'Pay ₹1200 to P2 and done', 'gpay ₹1200 to P2 and done',
    // Diya is a name, and diye are lamps.
    'Diya ₹1200 to P2', 'Diya to P2 ₹1200', 'Diye ₹1200 for the party',
    'Paid by P2 ₹1200', 'I sent the ₹1200 ticket', 'Sent ₹1200 bill',
    // Somebody else paid, or the writer got the money.
    '₹1200 bhej diye P2 ne kal raat', '₹1200 de diye P3 ne cab ke liye', 'Bhej diye P2 ne ₹1200',
    'P2 ₹1200 de chuka hai', 'Sab log ₹1200 de chuke hai', 'Tum ₹1200 bhej chuke ho',
    '₹1200 bheje ja rahe hai', 'Got ₹1200 reimbursed', '₹1200 cash handed to me by P2',
  ];
  for (const text of lines) expect(claims(text), text).toEqual([]);
  // The same words can also belong to a payment.
  for (const text of [
    'I paid parking ₹150',
    'Just paid parking ₹150',
    'Sent ₹150 for the bill',
    '₹150 ka bill de diya',
    '₹150 for dinner bill sent',
    'Main ₹150 de chuka hu',
  ])
    expect(claims(text), text).toMatchObject([{ amount: 15000 }]);
});

test('payments on different days or by different means are not merged', () => {
  for (const [a, b] of [
    ['Paid ₹1200 by card', 'Paid ₹1200 in cash'],
    ['Paid ₹1200 today', 'Paid ₹1200 yesterday'],
  ])
    expect(paymentClaims(chat(message('m1', a), message('m2', b)), apps)).toMatchObject([
      { sources: ['m1'], review: true, reason: 'different_context' },
      { sources: ['m2'], review: true, reason: 'different_context' },
    ]);
  expect(
    paymentClaims(chat(message('m1', 'Paid ₹1200 by gpay'), message('m2', 'I sent ₹1,200 via GPay')), apps),
  ).toEqual([{ ...paid, sources: ['m1', 'm2'] }]);
});

test('an English amount without a sign counts in the currency of all bills, and needs a check', () => {
  const read = (text: string, bills?: string) =>
    paymentClaims(chat(message('m1', text), message('r1', 'OK', 'P2')), {}, bills);
  for (const text of ['I paid 1500 to P2', 'paid P2 1500', 'I paid 1500', '1500 sent to P2', 'Gave P2 1500 for petrol'])
    expect(read(text, 'USD'), text).toMatchObject([{ amount: 150000, currency: 'USD', review: true }]);
  // Bills in two currencies, or in one that the extractor does not know, give no currency.
  for (const bills of [undefined, 'THB']) expect(read('I paid 1500 to P2', bills)).toEqual([]);
  for (const text of [
    'I sent 150 photos to P2',
    'I sent the list at 1830',
    'I paid attention until 1500',
    'Paid 100 people for the show',
    'P2 paid 1500',
    'I will pay 1500 to P2',
    'Did you pay 1500?',
    'I have not paid 1500 yet',
    'I gave 110 percent',
    'Payment done for NYE 2026',
    'Payment done till March 2027',
    'Payment done see you at 1930',
    'Payment done pickup 0530',
    // Another currency.
    'I paid P2 AED 1500 for the taxi',
    'Paid SGD 1500 to P2',
    'P2 ko AED 1500 bhej diye',
    'Sent P2 1500 baht',
  ])
    expect(read(text, 'INR'), text).toEqual([]);
});
