import { afterEach, expect, test, vi } from 'vitest';
import { exportChat, parseSource, prepare, preview } from '../src/client/imports/index.js';
import { parseWhatsApp } from '../src/whatsapp.js';
import { excerpt, readExport, why } from '../web/read-export.js';

afterEach(() => vi.useRealTimers());
// One short line per row: who, text, and why it needs a check.
const rows = (source: ReturnType<typeof parseSource>) =>
  source.records.map((r) => [r.author ?? '-', r.text, r.skip ?? r.check ?? 'ready'].join(' | '));

test.each([
  ['[9:41 AM, 24/12/2026]', '09:41:00'],
  ['[09:41:05\u202fp.m., 24.12.26] -', '21:41:05'],
  ['[12:02 am, 12/24/2026]', '00:02:00'],
  ['[12:03PM,24/12/26]', '12:03:00'],
  ['[21:41, 2026-12-24]', '21:41:00'],
  ['[21:41:01 24-12-2026]', '21:41:01'],
  ['21:41, 24/12/2026 -', '21:41:00'],
  ['[24/12/2026, 9:41 PM]', '21:41:00'],
  ['24/12/2026, 21:41 -', '21:41:00'],
])('copied WhatsApp timestamp %s keeps its sender and local time', (header, time) => {
  const source = parseSource(header + ' Dev: Dinner at 8:00?');
  expect(source.platform).toBe('whatsapp');
  expect(source.warnings).toContain('unzoned-times-as-utc');
  expect(source.records).toEqual([
    { author: 'Dev', text: 'Dinner at 8:00?', at: '2026-12-24T' + time + '.000Z' },
  ]);
});

test('mixed copied and exported rows preserve captions and privacy without guessing reply links', () => {
  const source = parseSource(
    [
      '\ufeff\u200e[9:41\u00a0AM, 24/12/2026] Rina: Who is joining for breakfast?',
      '',
      '  10:00 meet outside',
      '[9:42 AM, 24/12/2026] \u2068+1 202-555-0100\u2069: Count me in, Rina. (edited)',
      '[9:43 AM, 24/12/2026] Rina: <Media omitted>',
      'A caption',
      '[9:44 AM, 24/12/2026] Rina: This message was deleted',
      '24/12/2026, 09:45 - Rina: image omitted',
      '[24/12/26, 09:46:00] Rina: Nice!',
    ].join('\r\n'),
  );
  expect(source.warnings).toContain('no-reply-links');
  const draft = prepare([source]);
  expect(draft.messages.map((m) => m.status)).toEqual([
    'include',
    'include',
    'include',
    'exclude',
    'exclude',
    'include',
  ]);
  const chat = exportChat(draft, { approve: true, localOnly: true });
  expect(chat.messages.map((m) => m.author)).toEqual(['P1', 'P2', 'P1', 'P1']);
  expect(chat.messages[0]?.text).toBe('Who is joining for breakfast?\n\n  10:00 meet outside');
  expect(chat.messages[2]?.text).toBe('A caption');
  expect(JSON.stringify(chat)).not.toMatch(/Rina|0100|edited|replyTo|omitted|deleted|2026/);
});

test('ambiguous copied dates respect the selected month order', () => {
  const line = '[10:10, 04/05/26] Speaker: Hello';
  expect(parseSource(line).warnings).toContain('ambiguous-day-month-default-dmy');
  const explicit = parseSource(line, { format: 'whatsapp', dateOrder: 'mdy' });
  expect(explicit.records[0]?.at).toBe('2026-04-05T10:10:00.000Z');
  expect(explicit.warnings).not.toContain('ambiguous-day-month-default-dmy');
});

test.each([
  '[9:41 AM, 31/02/2026]',
  '[9:82 AM, 24/12/2026]',
  '[9:41 AM, 24/12/2026',
  '[9:41 AM, yesterday]',
  '[9:41]',
  '9:41 AM, 24/12/2026',
])('malformed header %s blocks the affected row without joining speakers', (header) => {
  const source = parseSource(
    [
      '[9:40 AM, 24/12/2026] Dev: Count me in',
      header + ' Someone: PRIVATE_TOKEN',
      '[9:42 AM, 24/12/2026] Lee: OK',
    ].join('\n'),
  );
  expect(source.records).toHaveLength(3);
  expect(source.records[0]?.text).toBe('Count me in');
  expect(source.records[2]?.text).toBe('OK');
  const draft = prepare([source]);
  expect(draft.messages[1]?.status).toBe('review');
  const result = preview(draft);
  expect(result.blocked).toEqual(['r2 needs review']);
  expect(result.chat).toBeNull();
  expect(JSON.stringify(result)).not.toContain('PRIVATE_TOKEN');
});

test('a malformed copied block alone requires review and explicit pasted dialogue stays separate', () => {
  const source = parseSource('[11:12, yesterday] Lee: yes');
  expect(source.platform).toBe('whatsapp');
  expect(source.records[0]?.check).toBe('unsupported-line');
  expect(
    parseSource('Lee: Arrival details\n  [11:12] Door opens', { format: 'paste' }).records[0]?.text,
  ).toBe('Arrival details\n[11:12] Door opens');
});

test('messages copied on an Android phone without a year keep their senders, and the year is a warning', () => {
  vi.useFakeTimers({ now: Date.parse('2027-01-20T10:00:00Z'), toFake: ['Date'] });
  const source = parseSource(
    [
      '[31/12, 11:58 pm] Asha: Who is in for dinner at 8 pm?',
      '[31/12, 11:59 pm] Rahul: I am in',
      '[01/01, 0:01 am] Rahul: Sorry, I cannot come',
      '[14.01., 21:05] Ben: Me!',
    ].join('\n'),
  );
  expect(source.platform).toBe('whatsapp');
  expect(source.records.map((r) => [r.author, r.at])).toEqual([
    ['Asha', '2026-12-31T23:58:00.000Z'],
    ['Rahul', '2026-12-31T23:59:00.000Z'],
    ['Rahul', '2027-01-01T00:01:00.000Z'],
    ['Ben', '2027-01-14T21:05:00.000Z'],
  ]);
  expect(source.warnings).toContain('missing-year');
  expect(source.notes).toEqual([
    'Some dates have no year. 31/12 was read as 31 December 2026. Check the year.',
  ]);
  const draft = prepare([source]);
  expect(draft.participants.map((p) => p.label)).toEqual(['Asha', 'Rahul', 'Ben']);
  expect(draft.sources[0]?.notes).toEqual(source.notes);
  expect(preview(draft).chat?.messages[0]?.text).toBe('Who is in for dinner at 8 pm?');
});

test('a date without a year takes the year of the other messages, not of the current date', () => {
  const dated = parseSource(
    '[21/06/2024, 21:05] Asha: Beach?\n[22/06, 09:05] Ben: Me!\n[29/02, 09:05] Ben: Old one',
  );
  expect(dated.records.map((r) => r.at?.slice(0, 10))).toEqual(['2024-06-21', '2024-06-22', '2024-02-29']);
  const unclear = parseSource('[05/01, 9:05 pm] Asha: Beach?', { dateOrder: undefined });
  expect(unclear.warnings).toContain('ambiguous-day-month-default-dmy');
  expect(unclear.notes?.[0]).toBe(
    'The date order is not clear. 05/01 was read as 5 January. ' +
      'If this is wrong, choose the other date order and import again.',
  );
});

test('messages copied from Telegram Desktop take the text below the name', () => {
  const copy = [
    'Asha Rao, [14.01.2027 9:05]',
    'Who is in for dinner at 8 pm?',
    'Venue: Olive',
    '',
    'Ben, [14.01.2027 9:06]',
    '[In reply to Asha Rao]',
    'Me!',
    '',
    'Cara, [14.01.2027 9:07]',
    '[Forwarded from News]',
    'Big sale',
    'Dev, [14.01.2027 9:08]',
    '[ Photo ]',
    '',
    'Eve, [14 Jan 2027 at 9:09:30 AM]:',
    'Me too',
  ].join('\n');
  for (const format of ['auto', 'telegram'] as const) {
    const source = parseSource(copy, { format });
    expect(source.platform).toBe('telegram');
    expect(rows(source)).toEqual([
      'Asha Rao | Who is in for dinner at 8 pm?\nVenue: Olive | ready',
      'Ben | Me! | ready',
      'Cara | [Forwarded from News]\nBig sale | forwarded-text',
      '- | Dev, [14.01.2027 9:08]\n[ Photo ]\n | media-only',
      'Eve | Me too | ready',
    ]);
    expect(source.records[4]?.at).toBe('2027-01-14T09:09:30.000Z');
  }
  expect(() => parseSource('Asha: hello', { format: 'telegram' })).toThrow('Invalid export JSON');
});

test('plain lines and copied messages in one paste keep their own senders', () => {
  const paste = [
    'Asha: Who is in for dinner?',
    'Ben: Me!',
    '[9:41 AM, 24/12/2026] Rahul: Count me in',
    'Priya: same',
    'and one friend',
  ].join('\n');
  expect(rows(parseSource(paste))).toEqual([
    'Asha | Who is in for dinner? | ready',
    'Ben | Me! | ready',
    'Rahul | Count me in | ready',
    'Priya | same | verify-paste',
    '- | and one friend | verify-paste',
  ]);
  // One odd line does not spoil the others.
  expect(rows(parseSource('Asha: Trip?\n10:30 24/12/26 train\nBen: Me too'))).toEqual([
    'Asha | Trip? | ready',
    '- | 10:30 24/12/26 train | verify-paste',
    'Ben | Me too | ready',
  ]);
});

test('a copied message with a line that names another sender of the chat needs a check', async () => {
  const copied = '[9:40 AM, 24/12/2026] Priya: Dinner?\n[9:41 AM, 24/12/2026] Rahul: Count me in\n';
  expect(rows(parseSource(copied + 'Priya: same'))).toEqual([
    'Priya | Dinner? | ready',
    'Rahul | Count me in\nPriya: same | another-name-inside',
  ]);
  // Every copied message has a header. Any other name, or the own one, is part of the message.
  for (const line of ['Neha: 5 pm', 'Music: Neha', 'Rahul: 2 seats', '- Priya: chips', 'Venue: Olive\nCheck in at 5: bring ID'])
    expect(rows(parseSource(copied + line))[1]).toBe('Rahul | Count me in\n' + line + ' | ready');
  // An exported file has no typed lines between its messages. A pasted text can have them.
  const exported = '24/12/2026, 09:40 - Priya: Dinner?\n24/12/2026, 09:41 - Rahul: Final list\nPriya: 2';
  expect(rows(parseSource(exported))[1]).toBe('Rahul | Final list\nPriya: 2 | ready');
  const pasted = await readExport([], exported, { format: 'auto' });
  expect(pasted.messages.map((m) => m.reason)).toEqual([undefined, 'another-name-inside']);
});

test('answers that were typed below the last copied message need a check', () => {
  const copied = '[9:05 pm, 14/01/2027] Asha: Who is in?\n[9:06 pm, 14/01/2027] Ben: Me!\n';
  for (const typed of ['Karan: me too\nDev: I am in\nEsha: main bhi', 'Cara: called me, she is in\nDev: no', 'Esha: count me in', 'see you\nEsha: yes'])
    expect(rows(parseSource(copied + typed))[1]).toBe('Ben | Me!\n' + typed + ' | another-name-inside');
  // A header follows every other message, so nothing can be typed below it.
  expect(rows(parseSource('[9:04 pm, 14/01/2027] Dev: List\nEsha: yes\n' + copied))[0]).toBe(
    'Dev | List\nEsha: yes | ready',
  );
});

const chatStart = ['Asha: Lonavala on Saturday, who is in?', 'Ben: Me!', 'Cara: +1', 'Dev: cannot come'];
test.each([
  '14/01/27, 9:40pm - ',
  '14/01/27 9:40 pm - ',
  '14/01/2027, 9:40 pm - ',
  '14/01/27, 21:40 - ',
  '14.01.27, 21:40 - ',
  '14 Jan 2027, 9:40 pm - ',
  '14/01/27,  9:40 pm - ',
  '2027-01-14, 21:40 - ',
])('a message from a second phone stays a message of its writer: %s', async (header) => {
  const chat = [...chatStart.map((line, i) => `14/01/27, 9:0${5 + i} pm - ${line}`), header + 'Esha Kulkarni: count me in'];
  const last = 'Esha Kulkarni | count me in | ready';
  expect(rows(parseSource(chat.join('\n'))).at(-1)).toBe(last);
  const pasted = await readExport([], chat.join('\n'), { format: 'auto', dateOrder: 'dmy' });
  expect(pasted.messages.map((m) => m.status)).toEqual(chat.map(() => 'include'));
  expect(parseWhatsApp(chat.join('\n')).messages.at(-1)).toMatchObject({ author: 'Esha Kulkarni', text: 'count me in' });
});

test('lines that were pasted from another chat never carry the question away silently', () => {
  const block = (...lines: string[]) => [
    '[9:05 pm, 14/01/2027] Asha: See what they wrote',
    ...lines,
    'So who else is in?',
    '[9:06 pm, 14/01/2027] Ben: Me!',
    '[9:07 pm, 14/01/2027] Dev: +1',
  ];
  const checks = (lines: string[]) =>
    parseSource(lines.join('\n')).records.filter((r) => /So who else/u.test(r.text)).map((r) => r.check);
  // Older lines in the form of a phone copy or of this chat, and later ones.
  expect(checks(block('[12/01, 8:00 pm] Rahul: I am in', '[12/01, 8:01 pm] Cara: me too'))).toEqual(['time-out-of-order']);
  expect(checks(block('[8:00 pm, 12/01/2027] Rahul: I am in', '[8:01 pm, 12/01/2027] Cara: me too'))).toEqual([
    'time-out-of-order',
  ]);
  const file = [
    '14.01.27, 19:06 - Asha: Rahul wrote in the Goa group',
    '[14/01, 10:50 pm] Rahul: I am in for Goa',
    'So who else is in?',
    ...['Ben: Me!', 'Cara: +1', 'Dev: no', 'Esha: yes'].map((line, i) => `14.01.27, 19:0${7 + i > 9 ? 9 : 7 + i} - ${line}`),
  ];
  expect(checks(file)).toEqual(['time-out-of-order']);
});

test('a plan with whole dates stays in its message, also in typed text', () => {
  const plan = ['15/01/2027 09:30 - Baga: beach', '15/01/2027 18:00 - Panjim: casino', '16/01/2027 07:00 - Baga: breakfast'];
  const inside = ['Goa plan', ...plan, 'Who is in?'].join('\n');
  for (const head of ['[9:05 pm, 14/01/2027] ', '[14/01, 9:05 pm] ', '14/01/2027, 21:05 - '])
    expect(
      rows(parseSource([head + 'Asha: ' + inside, head.replace(':05', ':06') + 'Ben: Me!'].join('\n'))),
    ).toEqual([`Asha | ${inside} | ready`, 'Ben | Me! | ready']);
  const typed = rows(parseSource(['Asha: Goa plan, who is in?', ...plan, 'Ben: Me!', 'Cara: +1'].join('\n')));
  expect(typed.filter((row) => row.endsWith('ready'))).toEqual([
    'Asha | Goa plan, who is in? | ready',
    'Ben | Me! | ready',
    'Cara | +1 | ready',
  ]);
});

test('a header with a word that the app does not know is kept apart for a check', () => {
  const chat = [
    '[2027/1/14 下午5:05:10] Asha: Dinner on Saturday, who is in?',
    '[2027/1/14 晚上9:05:10] Ben Lin: Me!',
    '[2027/1/14 晚上9:06:33] Cara Chen: sorry, no',
    '[2027/1/15 上午9:05:10] Asha: Great',
  ];
  expect(parseSource(chat.join('\n')).records.map((r) => r.check ?? 'ready')).toEqual([
    'ready',
    'unsupported-line',
    'unsupported-line',
    'ready',
  ]);
  const damaged = ['14/01/27, 9:05 pm - Asha: Who is in?', '14/01/27, 906 pm - Tara Joshi: count me in'];
  expect(parseSource(damaged.join('\n')).records[1]).toMatchObject({ check: 'unsupported-line' });
});

test('a header with something in front of it does not join the message above', () => {
  const chat = (line: string) => `14/01/27, 9:05 pm - Asha: Who is in?\n14/01/27, 9:06 pm - Ben: Me!\n${line}`;
  for (const front of ['> ', '• ', '3. ', '*', 'Thu, ', '- ']) {
    const line = front + '14/01/27, 9:07 pm - Ben: 2 seats';
    expect(rows(parseSource(chat(line))).slice(1), line).toEqual([
      'Ben | Me! | ready',
      `- | ${line.trim()} | unsupported-line`,
    ]);
  }
  expect(rows(parseSource(chat('[Thu 14/01/27, 9:07:30 PM] Asha: Great')))[1]).toBe('Ben | Me! | ready');
  // The same line with a place is part of a plan.
  const plan = '1. 15/01/2027, 09:30 - Baga: beach\n• 15/01/2027, 18:00 - Panjim: casino';
  expect(rows(parseSource(chat(plan))).at(-1)).toBe(`Ben | Me!\n${plan} | ready`);
});

test.each([
  '22/01, 7:00 pm - Sangeet: Royal Palms\n23/01, 10:00 am - Haldi: at home',
  '16/01 7:30 pm - MI vs CSK: screening at Toit',
  '15/01 06:30 BOM - GOI: 6E 2134',
  '15.01. 9:30 Uhr - Hamburg: Treffen',
  '1. 6.15 am - Asha: Andheri\n2. 6.30 am - Ben: Bandra',
  '1. 15/01 Asha: samosa\n2. 16/01 Ben: cake',
  '1. 15/01 9:30 am - Baga: beach\n2. 16/01 6:00 pm - Asha: hosts',
  '1. 15.01. 9:30 - Hamburg: Treffen',
  '2 rooms 4500 Ben: advance\n4 tickets 1200 Asha: ferry',
  'Sat 16/01/2027, 10:30 - Asha: speech',
  '15/01/2027, 10:00 - 11:00 Registration: hall A',
  '12/01/2027 14:30 - Swiggy: ₹450\n13/01/2027 13:05 - Swiggy: ₹620',
])('the lines of a list or a programme stay in their message: %s', (lines) => {
  const text = 'Plan\n' + lines + '\nWho is in?';
  for (const head of ['14/01/27, 9:05 pm - ', '14/01/2027, 21:05 - ', '[14/01/27, 9:05:10 PM] ', '[9:05 pm, 14/01/2027] ']) {
    const at = (minute: string) => head.replace(':05', ':' + minute);
    const chat = [at('04') + 'Ben: Hi', head + 'Asha: ' + text, at('06') + 'Ben: Me!', at('07') + 'Cara: +1'].join('\n');
    expect(rows(parseSource(chat)), head).toEqual([
      'Ben | Hi | ready',
      `Asha | ${text} | ready`,
      'Ben | Me! | ready',
      'Cara | +1 | ready',
    ]);
    expect(parseWhatsApp(chat).messages[1]!.text).toBe(text);
  }
});

test('lines above the first message need a check and do not change the messages', () => {
  const chat = [
    '14/01/27, 9:05 pm - Asha: Goa plan\nBaga: beach day\nPanjim: casino\nWho is in?',
    '14/01/27, 9:06 pm - Ben: Me!',
    '14/01/27, 9:07 pm - Cara: +1',
  ];
  const ready = ['Asha | Goa plan\nBaga: beach day\nPanjim: casino\nWho is in? | ready', 'Ben | Me! | ready', 'Cara | +1 | ready'];
  expect(rows(parseSource(['Goa gang: our chat', ...chat].join('\n')))).toEqual([
    'Goa gang | our chat | verify-paste',
    ...ready,
  ]);
  // The file was cut in the middle of a message.
  expect(rows(parseSource(['Baga: beach day', 'Who is in?', ...chat.slice(1)].join('\n')))).toEqual([
    'Baga | beach day | verify-paste',
    '- | Who is in? | verify-paste',
    ...ready.slice(1),
  ]);
});

test('a line of a plan does not decide how the dates of the chat are read', () => {
  const plan = '15/01/2027 09:30 - Baga: beach';
  const chat = `1/5/27, 9:05 PM - Ben: When?\n1/8/27, 9:07 PM - Asha: Plan\n${plan}\nWho is in?\n1/9/27, 9:08 PM - Ben: Me!`;
  const days = (text: string, dateOrder?: 'mdy') =>
    parseSource(text, { dateOrder }).records.map((r) => r.at?.slice(5, 10) + ' ' + (r.check ?? 'ready'));
  expect(days(chat, 'mdy')).toEqual(['01-05 ready', '01-08 ready', '01-09 ready']);
  expect(days(chat.replace('1/5/', '1/13/').replace('1/8/', '1/14/').replace('1/9/', '1/14/'))).toEqual([
    '01-13 ready',
    '01-14 ready',
    '01-14 ready',
  ]);
});

test('an answer from a second phone never joins the message above', () => {
  const chat = (...lines: string[]) =>
    ['14/01/27, 21:05 - Asha: Who is in?', '14/01/27, 21:06 - Ben: Me!', ...lines, '14/01/27, 21:10 - Cara: +1'].join('\n');
  const names = (text: string) => parseSource(text).records.map((r) => `${r.author} ${r.check ?? 'ready'}`);
  // Month first, and a clock that is ahead.
  expect(names(chat('1/14/27, 9:07 PM - Hari: count me in', '1/14/27, 9:08 PM - Irfan: sorry, no'))).toEqual([
    'Asha ready',
    'Ben ready',
    'Hari unclear-date',
    'Irfan unclear-date',
    'Cara ready',
  ]);
  expect(names(chat('14/01/2027 21:15 - Hari: count me in'))[2]).toBe('Hari time-out-of-order');
});

test('in the last message every place of a plan needs a check, also one that stands twice', () => {
  const plan = '15/01/2027 9.30 am - Baga: beach\n15/01/2027 6.00 pm - Panjim: casino\n16/01/2027 9.30 am - Baga: walk\nWho is in?';
  expect(parseSource('[9:06 pm, 14/01/2027] Asha: Goa plan\n' + plan).records.map((r) => r.check)).toEqual([
    undefined,
    'verify-paste',
    'verify-paste',
    'verify-paste',
  ]);
});

test('counts and notes in typed text are no people', () => {
  const checks = (text: string) => parseSource(text).records.map((r) => `${r.author ?? '-'} ${r.check ?? 'ready'}`);
  expect(checks('Asha: Count so far:\nFri: 3 people\nSat: 5 people\nBen: add me for Sat')).toEqual([
    'Asha ready',
    'Fri verify-paste',
    'Sat verify-paste',
    'Ben ready',
  ]);
  expect(checks('Asha: bowling on Friday?\nBowling: 8 people max\nBowling: joining fee ₹200\nBen: Me!')).toEqual([
    'Asha ready',
    'Bowling verify-paste',
    'Bowling verify-paste',
    'Ben ready',
  ]);
  // Dated lines in typed text are no reason to refuse it. "Meet" is a name in India.
  expect(checks('Asha: Save the dates!\n22/01, 7:00 pm - Sangeet: Palms\n23/01, 10:00 am - Haldi: home\nMeet: yes')).toEqual([
    'Asha ready',
    '- verify-paste',
    '- verify-paste',
    'Meet verify-paste',
  ]);
});

test('phones in Hong Kong and Arabic copies are read', () => {
  const chat = (a: string, b: string) => rows(parseSource(`${a}Asha: Who is in?\n${b}Ben: 970`));
  for (const [a, b] of [
    ['14/1/2027 下午9:05 - ', '14/1/2027 下午9:06 - '],
    ['[٩:٠٥ م، ١٤/١/٢٠٢٧] ', '[٩:٠٦ م، ١٤/١/٢٠٢٧] '],
  ] as const)
    expect(chat(a, b)).toEqual(['Asha | Who is in? | ready', 'Ben | 970 | ready']);
});

test('many typed names with long texts do not block the import', () => {
  const name = (i: number) => 'N' + i.toString(26).replace(/\d/gu, (n) => 'qrstuvwxyz'[Number(n)]!);
  const typed = Array.from({ length: 700 }, (_, i) => `${name(i + 700)}: ${'word and more '.repeat(300)}`);
  expect(parseSource(typed.join('\n')).records).toHaveLength(700);
});

test('the lines of a plan inside a copied message need no check', () => {
  const plan =
    'Goa plan\n15 Jan: reach by 11\n16th: beach day\nJan 17: rest\nMon 18 Jan: fly\nBeach: 10 am\nWho is in?';
  const copies = [
    `[9:05 pm, 14/01/2027] Asha: ${plan}\n[9:06 pm, 14/01/2027] Ben: Me!`,
    `[14/01, 9:05 pm] Asha: ${plan}\n[14/01, 9:06 pm] Ben: Me!`,
    `Asha, [14.01.2027 9:05]\n${plan}\n\nBen, [14.01.2027 9:06]\nMe!`,
  ];
  for (const copy of copies)
    expect(rows(parseSource(copy))).toEqual([`Asha | ${plan} | ready`, 'Ben | Me! | ready']);
});

test('dated lines without a colon after the name are shown for a check, not left out', () => {
  const copy = '[24/12 21:05] Asha Rao\nWho is in?\n[24/12 21:06] Ben\nMe';
  expect(parseSource(copy).records.map((r) => [r.text, r.check])).toEqual([
    ['[24/12 21:05] Asha Rao\nWho is in?', 'unsupported-line'],
    ['[24/12 21:06] Ben\nMe', 'unsupported-line'],
  ]);
});

test('a name that stands once in another form of header needs a check in copied text', () => {
  const at = (time: string, text: string) => `[${time} pm, 14/01/2027] ${text}`;
  const copy = [at('9:05', 'Ben: Hi'), at('9:06', 'Asha: Plan'), '15/01/2027 9:30 - Baga: beach', 'Who is in?'];
  expect(rows(parseSource(copy.join('\n')))).toEqual([
    'Ben | Hi | ready',
    'Asha | Plan | ready',
    'Baga | beach\nWho is in? | verify-paste',
  ]);
  const other = ['14/01/2027 21:07 - Dev: Me!', '14/01/2027 21:08 - Dev: +1', '14/01/2027 21:09 - Ben: ok'];
  expect(rows(parseSource([...copy.slice(0, 2), ...other].join('\n'))).slice(2)).toEqual([
    'Dev | Me! | ready',
    'Dev | +1 | ready',
    'Ben | ok | ready',
  ]);
});

test('notes in a paste never become a person', () => {
  const notes = [
    'Check in at 5: bring ID',
    'Note: bring cash',
    'Venue: Olive',
    'PS: cab at 7',
    'Total cost: 900',
    '9:30: bus',
    '2: Ben',
    'Re: dinner',
    'Yes: Ben, Cara',
    '15 Jan: reach by 11',
    '16th: beach day',
    'Jan 17: rest',
    'Fri 15-17 Jan: all days',
    '15th Jan Goa: reach',
    'Sat & Sun: party',
    'March: Pune',
    '8 am: bus',
  ];
  const source = parseSource(
    ['Asha: Dinner?', ...notes, '+91 98765 43210: In', 'P2: Me', 'Will: yes', 'Person 1: no'].join('\n'),
  );
  expect(rows(source)).toEqual([
    'Asha | Dinner? | ready',
    ...notes.map((line) => `- | ${line} | verify-paste`),
    '+91 98765 43210 | In | ready',
    'P2 | Me | ready',
    'Will | yes | ready',
    'Person 1 | no | ready',
  ]);
});

test('a typed name that can be an ordinary word needs a check, an answer shows a person', () => {
  const asks = (text: string) =>
    parseSource(text).records.flatMap((r) => (r.check === 'verify-paste' ? (r.author ?? '-') : []));
  const invite = 'Asha: Who is in for bowling on Friday?\n';
  const draft = prepare([parseSource(invite + 'Bowling: 6 pm at Phoenix\nBen: Me!')]);
  expect(draft.messages.map((m) => m.status)).toEqual(['include', 'review', 'include']);
  const ready = draft.messages.filter((m) => m.status === 'include').map((m) => m.id);
  expect(excerpt(draft, ready, '', {}).chat?.messages[0]?.text).toBe('Who is in for bowling on Friday?');
  expect(asks('Bowling: Friday 6 pm\n' + invite + 'Ben: Me!')).toEqual(['Bowling']);
  expect(asks(invite + 'Escape Room: 8 pm\nBen: the escape room for me')).toEqual(['Escape Room']);
  expect(asks('Asha: bowling or a movie?\nMovie: who is in?\nBen: Me!')).toEqual(['Movie']);
  expect(asks('Asha: A villa with a pool, who is in?\nPool: yes\nBen: Me!')).toEqual(['Pool']);
  // The same for months and weekdays.
  expect(asks('Asha: Which trip?\nMay: Goa\nSun Baga: beach\nBen: Me!')).toEqual(['May', 'Sun Baga']);
  // What a note is about, a list, and two notes about one thing.
  for (const note of ['Bowling time: 6 pm', 'Bowling tickets: ₹250 each', 'Bowling (Fri): 6 pm', 'Bowling: me, Ben, Cara'])
    expect(asks(invite + note + '\nBen: Me!'), note).toEqual([note.slice(0, note.indexOf(':'))]);
  expect(asks(invite + 'Bowling: 6 pm\nBowling: ₹300 per game\nBen: Me!')).toEqual(['Bowling', 'Bowling']);
  // Short answers show a person, also with a name that could be a day, a class or a floor.
  for (const answers of [
    'Asha: lunch today? rahul? cara?\nRahul: yes\nCara: in',
    'Asha: Who is in?\nApril: +1\nMay: 👍\nSat Pal: coming\nJun: yes\nThu: count me in\nMon Das: 2 seats',
    'Asha: Who is in?\n3rd Year Kunal: yes\n10th B Priya: count me in\n4th Block Ravi: +1',
    'asha: who brings what?\nben: starter\ncara: dessert, is dev coming?\ndev: arre yes i am coming',
  ])
    expect(asks(answers), answers).toEqual([]);
  // People are mentioned in small letters, too.
  const people = [
    'Asha: Who will come? may I bring rahul?',
    'Will: Me!',
    'Rahul: I am in',
    'May: count me in',
    'Sun Li: no',
    'June: yes',
    'Ben: thanks asha and cara',
    'Cara: 2 seats',
    'Cara: at 8 pm',
  ];
  expect(asks(people.join('\n'))).toEqual([]);
});

test('a chat with dates in an unknown form is refused instead of read as many people', () => {
  const unknown = (h: string) => `14 Ocak 2027 ${h} - Asha: Who is in?\n14 Ocak 2027 ${h} - Ben: Me!`;
  for (const format of ['auto', 'paste', 'whatsapp'] as const)
    expect(() => parseSource(unknown('21:05'), { format })).toThrow(
      'The app cannot read the dates in this chat. Start each message like this: [14/01/2027, 21:05] Asha: Hello',
    );
  for (const title of ['Chat: Goa trip', 'Goa gang: our chat', 'Beach: 10 am\nWho is in?'])
    expect(() => parseSource(title + '\n' + unknown('21:05')), title).toThrow('The app cannot read the dates');
  // A timetable in a readable paste is no reason to refuse it.
  const plans = [
    '9:30 bus: gate 4\n11:00 hike: trail',
    '15/01 9:30 Baga: beach\n16/01 9:30 Panjim: walk\n17/01 9:30 Goa: fly',
  ];
  for (const plan of plans)
    expect(rows(parseSource('Asha: Plan?\n' + plan + '\nBen: Me')).map((r) => r.split(' ')[0])).toEqual([
      'Asha',
      ...plan.split('\n').map(() => '-'),
      'Ben',
    ]);
  const chosen = parseSource('[14/01/2027, 21:05] Asha: Who is in?', { format: 'paste' });
  expect(chosen).toMatchObject({ platform: 'paste', records: [{ author: 'Asha', text: 'Who is in?' }] });
});

test('text copied in two goes, first the later part, stays ready', () => {
  const at = (time: string, text: string) => `[${time} pm, 14/01/2027] ${text}`;
  const later = [at('9:50', 'Asha: Booked'), at('9:51', 'Ben: Thanks')];
  const question = at('9:05', 'Asha: Who is in?');
  const quoted = at('8:10', 'Rahul: I am in');
  const checks = (lines: string[]) =>
    parseSource(lines.join('\n')).records.map((r) => (r.check === 'time-out-of-order' ? 'check' : 'ready'));
  expect(checks([...later, question, at('9:06', 'Ben: Me!')])).toEqual(Array(4).fill('ready'));
  // Three parts, also with one more copy of a message.
  const middle = [at('9:20', 'Cara: What time?'), at('9:21', 'Asha: 8 pm'), at('9:50', 'Asha: Booked')];
  expect(checks([...later, ...middle, question, at('9:06', 'Ben: Me!')])).toEqual(Array(7).fill('ready'));
  // One older message can be a quoted line, also inside the earlier part.
  expect(checks([...later, question])).toEqual(['ready', 'ready', 'check']);
  expect(checks([...later, question, quoted, at('9:06', 'Ben: Me!')])).toEqual([
    'ready',
    'ready',
    'ready',
    'check',
    'ready',
  ]);
  // An exported file is in order, so older lines come from inside a message.
  const file = ['21:50 - Asha: Booked', '21:05 - Asha: Who is in?', '21:06 - Ben: Me!'];
  expect(checks(file.map((line) => '14/01/27, ' + line))).toEqual(['ready', 'check', 'check']);
  expect(why('time-out-of-order')).toBe(
    'The time does not fit. This may be a line of the message above, or the messages were copied in another order',
  );
});
