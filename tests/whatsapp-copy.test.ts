import { expect, test } from 'vitest';
import { exportChat, parseSource, prepare, preview } from '../src/client/imports/index.js';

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
