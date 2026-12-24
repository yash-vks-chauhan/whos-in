import { expect, test } from 'vitest';
import { MAX_MESSAGES, MAX_TEXT, resolveIdentity, retrieveEvidence } from '../src/chat.js';
import { loadChat } from '../src/runtime.js';
import { parseWhatsApp } from '../src/whatsapp.js';

const stamp = '25/12/26, 09:30 - ';
const message = (text: string) => stamp + 'Mira: ' + text;
const privateMarker = 'PRIVATE_TEST_MARKER';

test('Android exports preserve order, line breaks and aliases without inventing reply links', () => {
  const phone = '+1 202-555-0100';
  const chat = parseWhatsApp([
    '\ufeff31/12/26, 9:05\u202fpm - Messages and calls are end-to-end encrypted.',
    '31/12/26, 9:06 PM - Ali: Who needs a lift?',
    '',
    '  Meet at the back gate: 10 pm',
    '31/12/26, 9:04 PM - \u2068' + phone + '\u2069: Me!',
    '01/01/27, 00:01 - ' + phone + ': Actually, cancel my lift.',
    '',
  ].join('\r\n'));
  expect(chat.messages).toEqual([
    {id:'m001', author:'Ali', text:'Who needs a lift?\n\n  Meet at the back gate: 10 pm'},
    {id:'m002', author:phone, text:'Me!'},
    {id:'m003', author:phone, text:'Actually, cancel my lift.'},
  ]);
  const evidence = retrieveEvidence(chat, resolveIdentity(chat));
  expect(evidence.map(e => e.speaker)).toEqual(['P1','P2','P2']);
  expect(JSON.stringify(evidence)).not.toContain(phone);
});

test('iOS timestamps, direction marks, edited text and an empty first line are handled', () => {
  const chat = parseWhatsApp([
    '\u200e[12/31/2026, 2:01:59\u00a0p.m.] Riya: Who is joining?',
    '[31.12.2026, 14:04:00] José:\u00a0Maybe <This message was edited>',
    '[2026-12-31, 14:04:01] - \u200fZoë:',
    'Just me, no guest.\u200e (edited)',
  ].join('\r'));
  expect(chat.messages).toEqual([
    {id:'m001', author:'Riya', text:'Who is joining?'},
    {id:'m002', author:'José', text:'Maybe'},
    {id:'m003', author:'Zoë', text:'Just me, no guest.'},
  ]);
});

test('system notices, blanks, deletions and media do not claim IDs or leak into a caption', () => {
  const chat = parseWhatsApp([
    '',
    message('Earlier RSVP'),
    stamp + 'Messages and calls are end-to-end encrypted. More info: details',
    '[25/12/26, 09:31] Building: Messages to this group are end-to-end encrypted.',
    stamp + 'Tom added Sally',
    'New participants can now see this chat.',
    message('   '),
    message('This message was deleted.'),
    message('You deleted this message'),
    message('\u200e<Media omitted>'),
    message('image omitted <This message was edited>'),
    message('sticker omitted'),
    message(privateMarker + '.pdf (file attached)'),
    message('<attached: ' + privateMarker + '.jpg>'),
    'Taking the train instead!',
    message('The sign says "image omitted"'),
  ].join('\n'));
  expect(chat.messages.map(m => [m.id, m.text])).toEqual([
    ['m001','Earlier RSVP'], ['m002','Taking the train instead!'], ['m003','The sign says "image omitted"'],
  ]);
});

test.each(['', ' \r\n', stamp + 'Mira left', message('<Media omitted>')])(
  'empty and notice-only exports produce a useful error (%#)', text => {
    expect(() => parseWhatsApp(text)).toThrow('No WhatsApp messages found');
  });

test.each([
  '   25/12/26, 9:30 Bob: ',
  '25/12/26, 9:77 - Bob: ',
  '[25/12/26, 09:30 - Bob: ',
  '2026-12-25T09:30 Bob: ',
  '25 Dec 2026, 09:30 - Bob: ',
  stamp + ': ',
])('an unsupported header cannot silently merge speakers or echo their content (%#)', header => {
  const input = message('OK') + '\n' + header + privateMarker;
  expect(() => parseWhatsApp(input)).toThrow(/^Unsupported WhatsApp header\. Check the export format or provide JSON\.$/);
});

test('unrecognized file text and oversized fields never appear in diagnostics', () => {
  expect(() => parseWhatsApp(privateMarker)).toThrow(/^Unsupported WhatsApp header\.[^.]+\.$/);
  expect(parseWhatsApp(message('a'.repeat(1200))).messages).toHaveLength(1);
  for (const input of [
    message('a'.repeat(1200)) + '\n' + privateMarker,
    stamp + privateMarker.repeat(5) + ': hello',
  ]) {
    expect(() => parseWhatsApp(input)).toThrow(/^Invalid WhatsApp author or message length\. Check the export format\.$/);
  }
});

test('counts only retained messages and stops at the configured count and total text limits', () => {
  const repeat = (n: number, text: string) => Array(n).fill(message(text)).join('\n');
  const byCount = message('<Media omitted>') + '\n' + repeat(MAX_MESSAGES, 'x');
  expect(parseWhatsApp(byCount).messages.at(-1)?.id).toBe('m' + MAX_MESSAGES);
  const byText = repeat(MAX_TEXT / 100, 'a'.repeat(100));
  expect(parseWhatsApp(byText).messages).toHaveLength(MAX_TEXT / 100);
  for (const max of [byCount, byText]) {
    expect(() => parseWhatsApp(max + '\n' + message(privateMarker))).toThrow(
      'Select up to ' + MAX_MESSAGES + ' messages with up to ' + MAX_TEXT + ' text characters.');
  }
});

test('custom text exports require opt-in for a cloud model before opening the file', () => {
  const file = 'scenarios/long/apartments.txt';
  expect(() => loadChat(file, true)).toThrow('--allow-cloud');
  expect(() => loadChat(privateMarker + '.TXT', true)).toThrow('--allow-cloud');
  const local = loadChat(file);
  expect(local.messages.length).toBeGreaterThan(200);
  expect(loadChat(file, true, true)).toEqual(local);
});
