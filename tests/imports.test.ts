import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { chatSchema } from '../src/chat.js';
import { parseWhatsApp } from '../src/whatsapp.js';
import {
  prepare,
  parseSource,
  readImport,
  prepareOCR,
  preview,
  exportChat,
} from '../src/client/imports/index.js';

const approve = { approve: true };
const telegram = (messages: unknown[], id = 42) =>
  parseSource(JSON.stringify({ id, messages }), { format: 'telegram' });
const invite = {
  id: 17,
  from: 'Ayla',
  from_id: 'user91',
  text: ['Dinner ', { type: 'bold', text: 'on Friday?' }],
  date: '2027-02-01T19:30:00',
};

test.each([true, false])(
  'a missing sender ID cannot create a third namesake (unidentified reply first: %s)',
  (first) => {
    const known = [
      { id: 31, from: 'Sam', from_id: 's1', text: 'One for me' },
      { id: 32, from: 'Sam', from_id: 's2', text: 'I can make it' },
    ];
    const unknown = { id: 33, from: 'ＳＡＭ', text: 'Cancel my seat' };
    const d = prepare([telegram(first ? [unknown, ...known] : [...known, unknown])]);
    const row = d.messages.find((r) => r.text === unknown.text)!;
    expect(row).toMatchObject({ sender: null, status: 'review', reason: 'ambiguous-sender' });
    expect(d.participants).toHaveLength(2);
    expect(preview(d).chat).toBeNull();
    row.status = 'include';
    expect(preview(d).chat).toBeNull();
    row.sender = d.participants[0]!.id;
    const result = preview(d);
    expect(result.blocked).toEqual([]);
    expect(new Set(result.chat!.messages.map((m) => m.author)).size).toBe(2);
  },
);

test('an unstable label stays separate until review even with a single known matching ID', () => {
  const d = prepare([
    telegram([
      { id: 1, from: 'JosÉ', from_id: 'sender01', text: 'I can help' },
      { id: 2, from: 'Jose\u0301', text: 'Take my name off' },
      { id: 3, from: 'Zin', text: 'I can join' },
    ]),
  ]);
  expect(d.messages[1]).toMatchObject({ sender: null, status: 'review' });
  expect(d.messages[2]).toMatchObject({ status: 'include' });
  expect(d.participants).toHaveLength(2);
});

test('a known sender who changes their name stays one speaker and both labels are masked', () => {
  const d = prepare([
    telegram([
      { id: 1, from: 'Coral Birch', from_id: 'stable-key', text: 'Who wants a shuttle?' },
      { id: 2, from: 'Lilac Stone', from_id: 'stable-key', text: 'Lilac will join too.' },
      { id: 3, from: 'Jo', from_id: 'another-key', text: 'Coral and Stone are on the list' },
    ]),
  ]);
  expect(d.participants).toHaveLength(2);
  expect(d.messages[0]!.sender).toBe(d.messages[1]!.sender);
  const result = preview(d);
  expect(result.blocked).toEqual([]);
  expect(JSON.stringify(result.chat)).not.toMatch(/coral|lilac|stone|stable-key/iu);
});

test('same label in a different source does not block a label-only file', () => {
  const d = prepare([
    telegram([{ id: 1, from: 'Rae', from_id: 'known', text: 'My reply' }]),
    telegram([{ id: 2, from: 'Rae', text: 'Another reply' }], 442),
  ]);
  expect(d.messages.every((m) => m.sender && m.status === 'include')).toBe(true);
  expect(d.participants).toHaveLength(2);
});
const answer = {
  id: 22,
  from: 'Ben',
  from_id: 'user52',
  text: 'Me!',
  date: '2027-02-03T19:30:00',
  reply_to_message_id: 17,
};

test.each(['relay', 'apartments'])('whole %s export keeps every retained message, in exact order', (name) => {
  const path = 'scenarios/long/' + name + '.txt';
  const d = prepare([readImport(path)]);
  const kept = d.messages.filter((m) => m.status === 'include');
  const actual = kept.map((m) => ({
    author: d.participants.find((p) => p.id === m.sender)?.label,
    text: m.text,
  }));
  expect(actual).toEqual(
    parseWhatsApp(readFileSync(path, 'utf8')).messages.map(({ author, text }) => ({ author, text })),
  );
  expect(d.sources[0]?.warnings).toContain('no-reply-links');
  expect(preview(d).blocked).toContain('Selected messages and parents exceed 180 rows');
  expect(exportChat(d, { ...approve, localOnly: true }).messages).toHaveLength(kept.length);
});

test('mixed WhatsApp timestamps, hidden marks, midnight, media and malformed lines stay accountable', () => {
  const source = parseSource(
    [
      '\ufeff[03/04/2027, 12:03:10\u202fam] Flynn: Join us?',
      'second line',
      '03/04/2027, 12:10 PM - Marta: <Media omitted>',
      '03/04/2027, 12:11 PM - Marta: Still in! <This message was edited>',
      '03/04/2027, 27:04 - Another: typo in the header',
      '03/04/2027, 13:34 - Sam changed the group photo',
    ].join('\r\n'),
    { dateOrder: 'mdy' },
  );
  const d = prepare([source]);
  expect(d.messages).toHaveLength(5);
  expect(d.messages[0]).toMatchObject({ at: '2027-03-04T00:03:10.000Z', text: 'Join us?\nsecond line' });
  expect(d.messages[1]?.status).toBe('exclude');
  expect(d.messages[2]).toMatchObject({ at: '2027-03-04T12:11:00.000Z', text: 'Still in!' });
  expect(d.messages[3]?.status).toBe('review');
  expect(d.messages[4]?.status).toBe('exclude');
  expect(preview(d).blocked).toEqual(['r4 needs review']);
  const selected = exportChat(d, { ...approve, rows: ['r1', 'r3'] });
  expect(selected.messages.every((m) => !m.replyTo)).toBe(true);
});

test('date and ID selection include the full chain of earlier Telegram parents across the cutoff', () => {
  const d = prepare([
    telegram([
      invite,
      answer,
      { ...answer, id: 23, reply_to_message_id: 22, text: 'Me too', date: '2027-02-04T02:30:00' },
    ]),
  ]);
  const selected = preview(d, { from: '2027-02-04', to: '2027-02-04' });
  expect(selected.selected).toBe(1);
  expect(selected.context.sort()).toEqual(['r1', 'r2']);
  expect(selected.chat?.messages.map((m) => [m.id, m.text, m.replyTo])).toEqual([
    ['m001', 'Dinner on Friday?', undefined],
    ['m002', 'Me!', 'm001'],
    ['m003', 'Me too', 'm002'],
  ]);
  expect(exportChat(d, { ...approve, rows: ['r3'] })).toEqual(selected.chat);
  expect(() => preview(d, { from: '2027-02-29' })).toThrow('YYYY-MM-DD');
  expect(() => preview(d, { rows: ['r517'] })).toThrow('Unknown row');
});

test('a missing or explicitly excluded parent remains visibly unresolved', () => {
  for (const d of [prepare([telegram([answer])]), prepare([telegram([invite, answer])])]) {
    if (d.messages.length > 1) d.messages[0]!.status = 'exclude';
    const review = preview(d);
    expect(review.warnings.join(' ')).toContain('missing parent');
    expect(review.chat?.messages).toEqual([
      { id: 'm001', author: 'P1', participantId: 'P1', text: 'Me!', replyTo: 'missing' },
    ]);
  }
});

test('multiple Telegram conversations require a choice and different threads cannot resolve the same numeric IDs', () => {
  const blob = JSON.stringify({
    chats: {
      list: [
        { id: 42, messages: [invite] },
        { id: 7, messages: [answer] },
      ],
    },
  });
  expect(() => parseSource(blob)).toThrow('--thread');
  const d = prepare([parseSource(blob, { thread: 1 }), parseSource(blob, { thread: 2 })]);
  expect(d.messages[1]?.replyTo).toBe('missing');
  expect(preview(d).blocked.join(' ')).toContain('aliases');
  d.aliasesReviewed = true;
  expect(exportChat(d, approve).messages[1]?.replyTo).toBe('missing');
});

test('only matching native records deduplicate automatically and the retained parent receives its replies', () => {
  const d = prepare([telegram([invite]), telegram([invite, answer, { ...answer, text: 'Different edit' }])]);
  expect(d.messages[1]).toMatchObject({ duplicateOf: 'r1', status: 'exclude' });
  expect(d.messages[3]).toMatchObject({ reason: 'conflicting-id', status: 'review' });
  d.aliasesReviewed = true;
  d.messages[3]!.status = 'exclude';
  expect(exportChat(d, approve).messages[1]?.replyTo).toBe('m001');
  expect(preview(d).excluded).toBe(2);
});

test.each(['messenger', 'instagram'] as const)(
  'normalizes newest-first %s, keeps genuine links, repairs encoding and reports missing media',
  (format) => {
    const blob = JSON.stringify({
      thread_path: 'example',
      messages: [
        {
          sender_name: 'Uma',
          timestamp_ms: 10030,
          content: 'Count me in',
          replied_to_message: { message_id: 'native_12' },
        },
        { sender_name: 'Lena', timestamp_ms: 10029, photos: [{}] },
        { sender_name: 'RenÃ©', timestamp_ms: 10015, content: 'CafÃ© at six?', message_id: 'native_12' },
        { sender_name: 'Uma', timestamp_ms: 10002, is_unsent: true, content: 'Revoked' },
      ],
    });
    const d = prepare([parseSource(blob, { format })]);
    expect(d.participants.map((p) => p.label)).toContain('René');
    expect(d.messages.map((m) => m.status)).toEqual(['exclude', 'include', 'exclude', 'include']);
    const chat = exportChat(d, approve);
    expect(chat.messages.map((m) => m.text)).toEqual(['Café at six?', 'Count me in']);
    expect(chat.messages[1]?.replyTo).toBe('m001');
    expect(JSON.stringify(chat)).not.toMatch(/René|native_12|timestamp|Revoked/);
  },
);

test('pasted chats distinguish manual dialogue from cropped lines and preserve multi-line text', () => {
  const d = prepare([parseSource('Rui: Bus at noon?\n  Bring lunch\nmissing sender\nJean: I am in.')]);
  expect(d.messages[0]?.text).toBe('Bus at noon?\nBring lunch');
  expect(d.messages[1]).toMatchObject({ status: 'review', sender: null });
  expect(() => exportChat(d, approve)).toThrow('blockers');
  d.messages[1]!.status = 'exclude';
  expect(exportChat(d, approve).messages).toHaveLength(2);
  expect(preview(d, { from: '2027-01-01' }).blocked.join(' ')).toContain('date');
});

test('even confident OCR requires review, a cropped author must be corrected, and later reply links cannot form cycles', () => {
  const d = prepareOCR([
    { text: 'Rui: Bus at 7?', confidence: 1 },
    { text: 'M3!', confidence: 0.44, cropped: true },
    { text: 'Clock', confidence: 0.17 },
  ]);
  expect(d.messages.map((m) => m.reason)).toEqual(['verify-ocr', 'cropped', 'low-confidence']);
  expect(preview(d).blocked).toHaveLength(3);
  d.messages[0]!.status = 'include';
  Object.assign(d.messages[1]!, { text: 'Me!', replyTo: 'r1', status: 'include' });
  d.messages[2]!.status = 'exclude';
  expect(() => exportChat(d, approve)).toThrow('blockers');
  d.participants.push({ id: 'u2', source: 's1', label: 'Kai', aliasOf: null });
  d.messages[1]!.sender = 'u2';
  expect(exportChat(d, approve).messages[1]).toEqual({
    id: 'm002',
    author: 'P2',
    participantId: 'P2',
    text: 'Me!',
    replyTo: 'm001',
  });
  d.messages[0]!.replyTo = 'r2';
  expect(() => exportChat(d, approve)).toThrow('blockers');
});

test('same names across files stay separate until human reconciliation, even with shared text', () => {
  const d = prepare([parseSource('Alex: Picnic?'), parseSource('Alex: I am coming')]);
  expect(() => exportChat(d, approve)).toThrow('blockers');
  d.aliasesReviewed = true;
  expect(exportChat(d, approve).messages.map((m) => m.author)).toEqual(['P1', 'P2']);
  d.participants[1]!.aliasOf = 'u1';
  expect(exportChat(d, approve).messages.map((m) => m.author)).toEqual(['P1', 'P1']);
  d.participants[0]!.aliasOf = 'u2';
  expect(() => preview(d)).toThrow('alias');
});

test('cross-platform text matches require explicit duplicate handling and chat data never contains source mappings', () => {
  const row = { sender_name: 'Sample Name', timestamp_ms: 50000, content: 'I am in' };
  const d = prepare(
    ['instagram', 'messenger'].map((format) =>
      parseSource(JSON.stringify({ messages: [row] }), { format: format as 'instagram' | 'messenger' }),
    ),
  );
  d.aliasesReviewed = true;
  expect(d.messages[1]?.reason).toBe('possible-duplicate');
  expect(() => exportChat(d, approve)).toThrow('blockers');
  Object.assign(d.messages[1]!, { status: 'exclude', duplicateOf: 'r1' });
  const chat = exportChat(d, approve);
  expect(chatSchema.parse(chat)).toEqual(chat);
  expect(JSON.stringify(chat)).toBe(
    '{"messages":[{"id":"m001","author":"P1","participantId":"P1","text":"I am in"}]}',
  );
});

test('redacts contact data, participant labels and manually flagged names while keeping RSVP counts', () => {
  const d = prepare([
    parseSource(
      'Aria Frost: Mira, call +1 (202) 555-0100 or user@example.test. Meet at Blue Cottage. https://example.test/a @person\nMira: Count me in +1, Aria. Code 123456',
    ),
  ]);
  d.redact.push('Blue Cottage');
  expect(() => exportChat(d)).toThrow('approve');
  const output = JSON.stringify(exportChat(d, approve));
  expect(output).not.toMatch(/Aria|Frost|Mira|202|555|0100|example|Cottage|person|123456/);
  expect(output).toContain('Count me in +1');
  expect(d.messages[0]?.text).toContain('Blue Cottage');
});

test('large excerpts respect local chat limits, inclusive parent count, and no silent truncation', () => {
  const d = prepare([
    telegram([invite, ...Array.from({ length: 180 }, (_, i) => ({ ...answer, id: 22 + i }))]),
  ]);
  const rows = d.messages.slice(1).map((m) => m.id);
  expect(preview(d, { rows }).context).toEqual(['r1']);
  expect(() => exportChat(d, { ...approve, rows })).toThrow('blockers');
  expect(exportChat(d, { ...approve, rows, localOnly: true }).messages).toHaveLength(181);
  d.messages[0]!.text = 'x'.repeat(1201);
  expect(preview(d, { localOnly: true }).blocked.join(' ')).toContain('1,200');
});

test('a repeated file is recorded once while two short replies inside the original are preserved', () => {
  const input = parseSource('Ayla: Meetup?\nBen: Yes\nBen: Yes');
  const draft = prepare([input, input]);
  expect(draft.messages.slice(-3).map((m) => m.duplicateOf)).toEqual(['r1', 'r2', 'r3']);
  expect(exportChat(draft, approve).messages.map((m) => m.text)).toEqual(['Meetup?', 'Yes', 'Yes']);
});

test('invalid mixed entities and forwarded messages require review rather than silent omissions', () => {
  const d = prepare([
    telegram([
      { ...invite, text: ['Meet at ', { bad: 'lookup' }] },
      { ...answer, forwarded_from: 'Someone' },
    ]),
  ]);
  expect(d.messages.map((m) => m.status)).toEqual(['review', 'review']);
  expect(preview(d).chat).toBeNull();
});

test('explicit amounts survive redaction while possible access codes are masked', () => {
  const result = exportChat(prepare([parseSource('Ayla: Cost ₹2400 or INR 2400, PIN 1234')]), approve);
  expect(result.messages[0]?.text).toBe('Cost ₹2400 or INR 2400, PIN [number]');
});
