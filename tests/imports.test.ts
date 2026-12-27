import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { chatSchema } from '../src/chat.js';
import { parseWhatsApp } from '../src/whatsapp.js';
import {
  ChatChoice,
  checkDraft,
  prepare,
  parseSource,
  readImport,
  prepareOCR,
  preview,
  exportChat,
} from '../src/client/imports/index.js';
import { readExport } from '../web/read-export.js';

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

const unix = (iso: string) => String(Date.parse(iso) / 1000);
const texts = (d: ReturnType<typeof prepare>) => d.messages.map((m) => m.text);
const times = (content: string, options: Parameters<typeof parseSource>[1]) =>
  parseSource(content, options).records.map((r) => r.at);

test('times without a zone are read in the zone of the phone and sort with Telegram and Messenger', async () => {
  const chat = '[14/01/2027, 09:00] Asha: Who wants dinner?\n[14/01/2027, 13:00] Asha: Last call';
  const cancel = { ...invite, text: 'Cancel me', date: '2027-01-14T10:00:00' };
  const exact = { ...cancel, date_unixtime: unix('2027-01-14T04:30:00Z') };
  const messenger = JSON.stringify({
    messages: [{ sender_name: 'Ben', timestamp_ms: Date.parse('2027-01-14T04:00:00Z'), content: 'Me!' }],
  });
  const read = (zone?: string, message: object = exact) =>
    prepare([
      parseSource(chat, { zone }),
      parseSource(JSON.stringify({ messages: [message] }), { zone }),
      parseSource(messenger, { zone }),
    ]);
  for (const message of [exact, cancel]) {
    const d = read('Asia/Kolkata', message);
    expect(texts(d)).toEqual(['Who wants dinner?', 'Me!', 'Cancel me', 'Last call']);
    expect(d.messages[0]!.at).toBe('2027-01-14T03:30:00.000Z');
    expect(d.sources.flatMap((s) => [...s.warnings, ...(s.notes ?? [])]).join(' ')).not.toMatch(/utc/iu);
  }
  const web = await readExport([new File([chat], 'chat.txt')], '', { format: 'auto', zone: 'Asia/Kolkata' });
  expect(web.messages[0]!.at).toBe('2027-01-14T03:30:00.000Z');
  // Without a zone the times stay UTC as before, and a note says that the order can be wrong.
  const d = read();
  expect(d.messages.find((m) => m.text === 'Last call')!.at).toBe('2027-01-14T13:00:00.000Z');
  expect(d.sources[0]!.warnings).toContain('unzoned-times-as-utc');
  expect(preview(d).warnings.join(' ')).toContain('have no time zone and were read as UTC');
  expect(preview(prepare([parseSource(chat)])).warnings.join(' ')).not.toContain('have no time zone');
  expect(() => read('India')).toThrow('Unknown time zone. Use a name such as Asia/Kolkata.');
});

test('a changed clock keeps the messages in order', () => {
  const chat = (day: string, clock: string[]) => clock.map((t) => `[${day}, ${t}] Asha: hello`).join('\n');
  // In autumn the hour from 2:00 to 3:00 comes twice.
  expect(times(chat('31/10/2027', ['01:59', '02:50', '02:10', '03:00']), { zone: 'Europe/Berlin' })).toEqual([
    '2027-10-30T23:59:00.000Z',
    '2027-10-31T00:50:00.000Z',
    '2027-10-31T01:10:00.000Z',
    '2027-10-31T02:00:00.000Z',
  ]);
  expect(times(chat('28/03/2027', ['01:59', '03:00']), { zone: 'Europe/Berlin' })).toEqual([
    '2027-03-28T00:59:00.000Z',
    '2027-03-28T01:00:00.000Z',
  ]);
  expect(times(chat('14/03/2027', ['01:30', '03:30']), { zone: 'America/New_York' })).toEqual([
    '2027-03-14T06:30:00.000Z',
    '2027-03-14T07:30:00.000Z',
  ]);
  expect(times(chat('14/07/2027', ['09:00']), { zone: 'Asia/Kathmandu' })).toEqual([
    '2027-07-14T03:15:00.000Z',
  ]);
});

const dated = (...lines: string[]) =>
  lines.map((line, i) => `${line}, 09:00 - Asha: message ${i}`).join('\n');
const days = (content: string, dateOrder?: 'dmy' | 'mdy') =>
  times(content, { dateOrder }).map((at) => at!.slice(0, 10));

test('one date that can only be month first decides the order for the whole file', () => {
  const american = dated('12/05/26', '12/12/26', '12/28/26', '01/05/27');
  const expected = ['2026-12-05', '2026-12-12', '2026-12-28', '2027-01-05'];
  for (const choice of [undefined, 'dmy', 'mdy'] as const) expect(days(american, choice)).toEqual(expected);
  expect(parseSource(american).warnings.join(' ')).not.toContain('ambiguous');
  expect(parseSource(american).notes).toBeUndefined();
  expect(parseSource(american, { dateOrder: 'dmy' }).notes).toEqual([
    'The chosen date order is day / month / year, but 12/28/26 can only be month / day / year. ' +
      'All dates were read that way.',
  ]);
  const european = dated('28/12/26', '05/01/27');
  expect(days(european, 'mdy')).toEqual(['2026-12-28', '2027-01-05']);
  expect(parseSource(european).warnings.join(' ')).not.toContain('ambiguous');
});

test('an unclear date order keeps the choice of the user, or asks with an example', () => {
  const unclear = dated('01/11/2026', '02/11/2026');
  expect(days(unclear)).toEqual(['2026-11-01', '2026-11-02']);
  expect(days(unclear, 'mdy')).toEqual(['2026-01-11', '2026-02-11']);
  expect(parseSource(unclear, { dateOrder: 'mdy' }).notes).toBeUndefined();
  const d = prepare([parseSource(unclear)]);
  expect(d.sources[0]!.warnings).toContain('ambiguous-day-month-default-dmy');
  expect(preview(d).warnings).toContain(
    'The date order is not clear. 01/11/2026 was read as 1 November 2026. ' +
      'If this is wrong, choose the other date order and import again.',
  );
  // An export is in time order. Day first would run backwards here.
  const ordered = dated('01/12/27', '02/01/27');
  expect(days(ordered)).toEqual(['2027-01-12', '2027-02-01']);
  expect(parseSource(ordered).warnings).toContain('ambiguous-day-month-default-mdy');
  expect(days(ordered, 'dmy')).toEqual(['2027-12-01', '2027-01-02']);
  expect(parseSource(ordered, { dateOrder: 'dmy' }).notes?.[0]).toContain('Check the date order.');
});

test('a single contrary date is checked and does not change all other dates', () => {
  const usual = Array.from({ length: 12 }, (_, i) => 13 + i + '/12/26');
  const source = parseSource(dated(...usual, '12/28/26'));
  expect(source.records.slice(0, 12).map((r) => r.at?.slice(8, 10))).toEqual(
    usual.map((day) => day.slice(0, 2)),
  );
  expect(source.records.map((r) => r.check).filter(Boolean)).toEqual(['unclear-date']);
  // Without a clear majority every unclear date needs a check.
  const mixed = parseSource(dated('13/12/26', '12/14/26', '05/12/26'));
  expect(mixed.records.map((r) => r.check)).toEqual([undefined, 'unclear-date', 'unclear-date']);
  expect(mixed.notes).toEqual([
    'This chat has dates in two orders, such as 13/12/26 and 12/14/26. Check the dates.',
  ]);
  // Two against one is no clear majority.
  const two = parseSource(dated('13/12/26', '14/12/26', '12/15/26', '05/12/26'));
  expect(two.records.at(-1)!.check).toBe('unclear-date');
  expect(two.notes?.[0]).toContain('dates in two orders');
});

test('a Telegram poll shows its question, and reactions and places are counted', () => {
  const source = telegram([
    {
      ...invite,
      text: '',
      poll: {
        question: 'Dinner on Friday?',
        answers: [
          { text: 'Yes', voters: 2 },
          { text: 'No', voters: 1 },
        ],
      },
    },
    { ...answer, reactions: [{ type: 'emoji', count: 3, emoji: 'ok' }] },
    { ...answer, id: 23, text: '', location_information: { latitude: 1, longitude: 2 } },
  ]);
  expect(source.records[0]).toMatchObject({
    author: 'Ayla',
    text: 'POLL:\nDinner on Friday?\nOPTION: Yes (2 votes)\nOPTION: No (1 vote)',
  });
  expect(source.warnings).toContain('aggregate-poll-no-voters');
  expect(source.records[2]?.skip).toBe('media-only');
  expect(preview(prepare([source])).warnings).toContain(
    'Left out: reactions (3), locations and contact cards (1). If one of them was an answer, ask that person.',
  );
});

test('a Telegram reply into another chat never points to a message of this chat', () => {
  const away = { ...answer, id: 23, text: 'No', reply_to_peer_id: 'channel777' };
  const here = { ...answer, id: 24, text: 'Yes', reply_to_peer_id: 'channel42' };
  const d = prepare([telegram([invite, answer, away, here])]);
  expect(d.messages.map((m) => m.replyTo)).toEqual([null, 'r1', 'missing', 'r1']);
});

test('a message in a Telegram topic is no reply to the notice that opened the topic', () => {
  const opened = (id: number) => ({
    id,
    type: 'service',
    action: 'topic_created',
    actor: 'Ayla',
    date: invite.date,
  });
  const d = prepare([
    telegram([
      opened(5),
      { ...invite, reply_to_message_id: 5 },
      { ...answer, reply_to_message_id: 5 },
      { ...answer, id: 23 },
    ]),
  ]);
  expect(d.messages.map((m) => m.replyTo)).toEqual([null, null, null, 'r2']);
  expect(preview(d).warnings.join(' ')).not.toContain('missing parent');
  expect(d.sources[0]!.notes).toBeUndefined();
  expect(telegram([opened(5), opened(6), invite]).notes).toEqual([
    'This group has 2 topics. Their messages stand in one list. Check short answers.',
  ]);
});

test('a Telegram file with several chats gives their names for the choice', () => {
  const file = JSON.stringify({
    chats: {
      list: [
        { name: 'Goa trip', type: 'private_group', id: 1, messages: [invite, answer] },
        { type: 'saved_messages', id: 2, messages: [invite] },
        { id: 3, messages: [] },
      ],
    },
  });
  const chats = [
    { thread: 1, name: 'Goa trip', messages: 2 },
    { thread: 2, name: 'Saved Messages', messages: 1 },
    { thread: 3, name: 'Chat 3', messages: 0 },
  ];
  for (const thread of [undefined, 4]) {
    let error: unknown;
    try {
      parseSource(file, { thread });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ChatChoice);
    expect(error).toMatchObject({
      chats,
      message: 'This Telegram file has 3 chats. Select one with --thread N (1 to 3).',
    });
  }
  expect(parseSource(file, { thread: 1 }).records).toHaveLength(2);
});

test('newer Messenger files with other field names are read like the old ones', () => {
  const file = JSON.stringify({
    participants: ['Uma', 'Lena'],
    threadName: 'Dinner',
    messages: [
      {
        senderName: 'Lena',
        text: 'Me!',
        timestamp: 1799901000000,
        isUnsent: false,
        media: [],
        reactions: [],
        type: 'text',
      },
      {
        senderName: 'Uma',
        text: 'Dinner at 8?',
        timestamp: 1799900000000,
        isUnsent: false,
        media: [],
        reactions: [],
        type: 'text',
      },
      {
        senderName: 'Uma',
        text: '',
        timestamp: 1799902000000,
        isUnsent: false,
        media: [{ uri: './a.jpg' }],
        reactions: [],
        type: 'media',
      },
      {
        senderName: 'Uma',
        text: 'Wrong chat',
        timestamp: 1799903000000,
        isUnsent: true,
        media: [],
        reactions: [],
        type: 'text',
      },
    ],
  });
  for (const format of ['auto', 'messenger', 'instagram'] as const) {
    const d = prepare([parseSource(file, { format })]);
    expect(d.participants.map((p) => p.label)).toEqual(['Uma', 'Lena']);
    expect(d.messages.map((m) => [m.text, m.status])).toEqual([
      ['Dinner at 8?', 'include'],
      ['Me!', 'include'],
      ['', 'exclude'],
      ['', 'exclude'],
    ]);
    expect(d.messages[0]!.at).toBe(new Date(1799900000000).toISOString());
  }
});

test.each(['messenger', 'instagram'] as const)(
  'notices, likes, calls and attachments in %s files are left out',
  (format) => {
    const row = (sender_name: string, content: string, more = {}) => ({
      sender_name,
      timestamp_ms: 1,
      content,
      ...more,
    });
    const notices = [
      row('Asha Rao', 'Asha created the group.'),
      row('Asha Rao', 'Asha named the group Dinner: Friday?.'),
      row('Asha Rao', 'Asha Rao added Ben to the group.'),
      row('Dev', 'Dev left the group.'),
      row('Ben', 'Liked a message'),
      row('Ben', 'Reacted \u00e2\u009d\u00a4 to your message '),
      row('Cara', 'Cara sent an attachment.', { share: { link: 'https://x.example' } }),
      row('Cara', 'Cara hat ein Foto gesendet.', { photos: [{ uri: 'a.jpg' }] }),
      row('Eve', 'You missed a call from Eve.', { call_duration: 0 }),
      row('Eve', 'Eve started a video chat.'),
    ];
    const typed = [
      row('Asha Rao', 'Who is in for dinner?'),
      row('Ben', 'Asha sent me a photo. I am in'),
      row('Cara', 'I liked a message from Dev'),
      row('Cara', 'Cara and I will come.', { photos: [{ uri: 'b.jpg' }] }),
    ];
    const source = parseSource(JSON.stringify({ messages: [...notices, ...typed] }), { format });
    expect(source.records.map((r) => r.skip)).toEqual([
      ...notices.map(() => 'service-or-unsent'),
      ...typed.map(() => undefined),
    ]);
    expect(source.notes?.[0]).toContain('reactions (2)');
  },
);

test('the limit of 20,000 messages is named, with advice that helps', () => {
  const many = parseSource(Array.from({ length: 10_001 }, (_, i) => 'Asha: ' + i).join('\n'));
  const limit =
    'This selection has 20,002 messages. The limit is 20,000. Delete the oldest messages from the text file, ' +
    'or export a shorter period from Telegram, Instagram or Messenger.';
  const other = { ...many, platform: 'telegram' as const };
  expect(() => prepare([many, other])).toThrow(limit);
  const d = prepare([many]);
  expect(() => checkDraft({ ...d, messages: [...d.messages, ...d.messages] })).toThrow(limit);
});

test('a text file in UTF-16 opens, and an unknown encoding gets a clear message', async () => {
  const text = '[14/01/2027, 21:05] Zoë: Café?\r\n[14/01/2027, 21:06] Ben: Me!';
  const wide = (order: 'LE' | 'BE', mark: string) => {
    const bytes = Buffer.from(mark + text, 'utf16le');
    return order === 'LE' ? bytes : bytes.swap16();
  };
  const read = (bytes: Uint8Array) =>
    readExport([new File([new Uint8Array(bytes)], 'chat.txt')], '', { format: 'auto' });
  for (const bytes of [
    Buffer.from(text),
    wide('LE', '\ufeff'),
    wide('BE', '\ufeff'),
    wide('LE', ''),
    wide('BE', ''),
  ]) {
    const d = await read(bytes);
    expect(texts(d)).toEqual(['Café?', 'Me!']);
    expect(d.participants.map((p) => p.label)).toEqual(['Zoë', 'Ben']);
  }
  expect(texts(await read(Buffer.from(text.replace('Me!', 'Me\0!'))))).toEqual(['Café?', 'Me\0!']);
  await expect(read(Buffer.from(text, 'latin1'))).rejects.toThrow(
    'This text file has an unknown encoding. Open it in a text editor and save it as UTF-8.',
  );
});

test('the same message with and without seconds is a possible duplicate', () => {
  const file =
    '[24/12/2026, 9:41:07] Asha: Cab?\n[24/12/2026, 9:42:10] Ben: Me\n[24/12/2026, 9:42:40] Ben: and one for Cara';
  const copy =
    '[9:42, 24/12/2026] Ben: Me\n[9:42, 24/12/2026] Ben: and one for Cara\n[9:43, 24/12/2026] Ben: Me';
  for (const sources of [
    [file, copy],
    [copy, file],
  ]) {
    const d = prepare(sources.map((text) => parseSource(text)));
    const second = d.messages.filter((m) => m.source === 's2');
    const repeated = second.filter((m) => m.reason === 'possible-duplicate').map((m) => m.text);
    expect(repeated).toEqual(['Me', 'and one for Cara']);
    expect(preview(d).chat).toBeNull();
  }
  // Two equal answers in one file are two messages.
  expect(
    prepare([parseSource('[9:42, 24/12/2026] Ben: Me\n[9:42, 24/12/2026] Ben: Me')]).messages[1]!.status,
  ).toBe('include');
});

test('a row without a time keeps its place, and all other rows stay in time order', () => {
  const whatsapp = [
    '[15/01/2027, 09:00] Asha: Dinner?',
    '[15/01/2027, 15:00] Ben: count me in again',
    '[15:01, today] Cara: lost',
  ].join('\n');
  const instagram = JSON.stringify({
    messages: [
      { sender_name: 'Ben', timestamp_ms: Date.parse('2027-01-15T10:00:00Z'), content: 'Sorry, cancel me' },
    ],
  });
  const d = prepare([parseSource(whatsapp), parseSource(instagram)]);
  expect(texts(d)).toEqual(['Dinner?', 'Sorry, cancel me', 'count me in again', '[15:01, today] Cara: lost']);
  expect(d.sources.map((s) => s.warnings.includes('undated-preserve-file-order'))).toEqual([true, false]);
  expect(preview(d).warnings).toContain(
    'Some rows have no time. They stay behind the row before them. Check their place.',
  );
  // One absurd time does not spoil the other rows.
  const absurd = telegram([invite, { ...answer, date_unixtime: '9'.repeat(12) }]);
  expect(prepare([absurd]).messages.map((m) => [m.text, m.at])).toEqual([
    ['Dinner on Friday?', '2027-02-01T19:30:00.000Z'],
    ['Me!', null],
  ]);
  // Meta files start with the newest message.
  const newestFirst = {
    messages: [3, 2, 0, 1].map((n) => ({
      sender_name: 'Uma',
      content: 'text ' + n,
      ...(n ? { timestamp_ms: n } : {}),
    })),
  };
  expect(texts(prepare([parseSource(JSON.stringify(newestFirst), { format: 'messenger' })]))).toEqual([
    'text 1',
    'text 0',
    'text 2',
    'text 3',
  ]);
  // A dated line inside a message is no row of its own.
  const plan = parseSource(
    '[15/01/2027, 09:00] Asha: Plan\n16/01/2027 - table is booked\n[15/01/2027, 09:05] Ben: Me',
  );
  expect(plan.records.map((r) => r.text)).toEqual(['Plan\n16/01/2027 - table is booked', 'Me']);
});

test('a line whose time runs backwards needs a check, because it can be a quoted message', () => {
  const line = (time: string, text: string) => `14/01/27, ${time} - ${text}`;
  const chat = [
    line('09:00', 'Asha: Who is in?'),
    line('09:10', 'Ben: This is what he wrote:'),
    line('08:15', 'Rahul: I am in'),
    line('09:12', 'Asha: Thanks'),
  ];
  const checks = (lines: string[]) => parseSource(lines.join('\n')).records.map((r) => r.check);
  expect(checks(chat)).toEqual([undefined, undefined, 'time-out-of-order', undefined]);
  expect(prepare([parseSource(chat.join('\n'))]).messages.find((m) => m.text === 'I am in')).toMatchObject({
    status: 'review',
    reason: 'time-out-of-order',
  });
  // A pasted conversation of several lines, after which the chat goes on.
  const day = Array.from({ length: 6 }, (_, i) => line('10:0' + i, 'Asha: today ' + i));
  const pasted = Array.from({ length: 5 }, (_, i) => line('08:1' + i, 'Rahul: quoted ' + i));
  expect(checks([...day, ...pasted, line('10:07', 'Ben: See above')])).toEqual([
    ...day.map(() => undefined),
    ...pasted.map(() => 'time-out-of-order'),
    undefined,
  ]);
  // Lines from a plan that are far ahead of all other messages.
  const plan = line('23:30', 'Bus: platform 4');
  expect(checks([day[0]!, plan, ...day.slice(1)])).toEqual([
    undefined,
    'time-out-of-order',
    ...day.slice(1).map(() => undefined),
  ]);
  // Two small groups at the end: both are uncertain.
  expect(checks([day[0]!, plan, day[1]!, day[2]!]).filter(Boolean)).toHaveLength(3);
  // The notices at the start of an export are no messages, and the group can be older than its first notice.
  const start = [
    line('21:41', 'Messages and calls are end-to-end encrypted.'),
    '12/11/25, 20:00 - Asha created group "Goa"',
    line('21:41', 'Asha added you'),
    line('21:45', 'Ben: Hi'),
  ];
  expect(parseSource(start.join('\n')).records.map((r) => r.skip ?? r.check)).toEqual([
    ...Array(3).fill('system-media-or-deleted'),
    undefined,
  ]);
  // So many cannot be quoted lines. A check for each one would not help.
  const newestFirst = Array.from({ length: 60 }, (_, i) =>
    line(`${22 - Math.floor(i / 10)}:${59 - (i % 10) * 5}`, 'Asha: ' + i),
  );
  const sorted = prepare([parseSource(newestFirst.join('\n'))]);
  expect(sorted.messages.every((m) => m.status === 'include')).toBe(true);
  expect(sorted.messages[0]!.text).toBe('59');
  expect(sorted.sources[0]!.notes).toEqual([
    'The times of 59 messages run backwards. All messages were sorted by time. Check their order.',
  ]);
  // Messages of the same minute can have a small difference.
  expect(checks([chat[0]!, line('08:59', 'Ben: Me')])).toEqual([undefined, undefined]);
  // Two parts of a chat in the wrong order: one check, not one for every row.
  const later = Array.from({ length: 8 }, (_, i) => line('12:0' + i, 'Asha: later ' + i));
  const earlier = Array.from({ length: 8 }, (_, i) => line('10:0' + i, 'Ben: earlier ' + i));
  expect(checks([...later, ...earlier]).filter(Boolean)).toEqual(['time-out-of-order']);
});
