import { expect, test } from 'vitest';
import { MAX_MESSAGES, MAX_TEXT, resolveIdentity, retrieveEvidence } from '../src/chat.js';
import { loadChat } from '../src/runtime.js';
import { parseSource } from '../src/client/imports/index.js';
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
  '25 Ocak 2026, 09:30 - Bob: ',
  stamp + ': ',
])('an unsupported header cannot silently merge speakers or echo their content (%#)', header => {
  const input = message('OK') + '\nsecond line\n' + header + privateMarker;
  expect(() => parseWhatsApp(input)).toThrow(
    /^Unsupported WhatsApp header on line 3\. Check the export format or provide JSON\.$/);
});

test('unrecognized file text and oversized fields never appear in diagnostics', () => {
  expect(() => parseWhatsApp('\n' + privateMarker)).toThrow(/^Unsupported WhatsApp header on line 2\.[^.]+\.$/);
  expect(parseWhatsApp(message('a'.repeat(1200))).messages).toHaveLength(1);
  for (const input of [
    message('a'.repeat(1200)) + '\n' + privateMarker,
    stamp + privateMarker.repeat(5) + ': hello',
  ]) {
    expect(() => parseWhatsApp(message('OK') + '\n' + input)).toThrow(
      /^Invalid WhatsApp author or message length on line 2\. A name can have 72 characters, a message 1,200\.$/);
  }
});

// One header for each kind of phone language. The names of the months are real, the chats are invented.
test.each([
  '14/01/27, 9:05\u202fpm - ', '1/14/27, 9:05 PM - ', '14.01.27, 21:05 - ', '14-01-2027 21:05 - ', '2027-01-14, 21:05 - ',
  '14/1/27, 9:05\u00a0p.\u00a0m. - ', '14/01/2027 à 21:05 - ', '14/01/27 21.05 - ', '14.1.2027 klo 21.05 - ', '14. 1. 2027 21:05 - ',
  'Jan 14, 2027, 9:05 PM - ', '14 Jan 2027, 9:05 pm - ', '14 janv. 2027 à 21:05 - ', '14 de jan. de 2027, 21:05 - ', '14. Januar 2027, 21:05 - ',
  '14 जन॰ 2027, 9:05 pm - ', '१४/०१/२७, ९:०५ pm - ', '১৪/০১/২৭, ৯:০৫ PM - ', '૧૪/૦૧/૨૭, ૯:૦૫ PM - ', '١٤\u200f/١\u200f/٢٠٢٧، ٩:٠٥ م - ',
  '2027-01-14 21 h 05 - ', '2027/1/14 21:05 - ', '2027. 1. 14. 오후 9:05 - ', '27. 1. 14. 오후 9:05 - ', '[14/01/27, 9:05:10\u202fPM] ', '[9:05 pm, 14/01/2027] ',
])('a header from a phone in another language is not part of the name: %s', header => {
  const chat = header + 'Asha: Who is in at 8 pm?\nVenue: Olive\n' + header + 'Ben: Me!';
  expect(parseWhatsApp(chat).messages).toEqual([
    {id:'m001', author:'Asha', text:'Who is in at 8 pm?\nVenue: Olive'},
    {id:'m002', author:'Ben', text:'Me!'},
  ]);
  const source = parseSource(chat);
  expect(source.platform).toBe('whatsapp');
  expect(source.records.map(r => [r.author, r.text, r.at?.slice(0, 16), r.check])).toEqual([
    ['Asha', 'Who is in at 8 pm?\nVenue: Olive', '2027-01-14T21:05', undefined],
    ['Ben', 'Me!', '2027-01-14T21:05', undefined],
  ]);
});

test('notices with a colon never become a person, with or without the hidden mark of an iPhone', () => {
  const notices = [
    'Priya changed the subject from "Goa" to "Goa trip: final"',
    'Priya changed the group name to “Friday: dinner”',
    'Priya created group "Goa: the return"',
    'Priya a changé le nom du groupe de «\u00a0Goa\u00a0» en «\u00a0Goa: final\u00a0»',
    'Missed voice call',
  ];
  const android = notices.map(n => stamp + n).concat(message('Who is in?')).join('\n');
  expect(parseWhatsApp(android).messages.map(m => [m.author, m.text])).toEqual([['Mira', 'Who is in?']]);
  const iphone = '[25/12/26, 9:30:00 AM] ';
  const underGroupName = [
    '\u200eMessages and calls are end-to-end encrypted.', '\u200eAsha created this group', '\u200eAsha added Ben',
    '\u200eAsha hat das Gruppenbild geändert', 'Asha created this group',
  ];
  const chat = parseWhatsApp([
    ...underGroupName.map(n => '\u200e' + iphone + 'Sunday Brunch: ' + n),
    iphone + 'Asha: Who is in?',
    iphone + 'Asha: \u200eLocation: https://maps.example/x',
    iphone + 'Asha: \u200ePOLL:\nPizza?\n\u200eOPTION: Yes (2 votes)',
    iphone + 'Ben: \u200eIMG-1.jpg (file attached)\nThis is the place',
    iphone + 'Ben: I created this group',
  ].join('\n'));
  expect(chat.messages.map(m => m.author + ': ' + m.text)).toEqual([
    'Asha: Who is in?', 'Asha: Location: https://maps.example/x', 'Asha: POLL:\nPizza?\nOPTION: Yes (2 votes)',
    'Ben: This is the place', 'Ben: I created this group',
  ]);
  // Some tools put the mark in front of every message.
  expect(parseWhatsApp(iphone + 'Asha: \u200eWho is in?\n' + iphone + 'Ben: \u200eMe').messages).toHaveLength(2);
});

test.each([
  ['English', 'null', 'Missed voice call', 'Missed group video call', 'Waiting for this message', 'live location shared',
    'Contact card omitted', 'Bill.pdf • 2 pages document omitted', 'This message was deleted by admin Ben'],
  ['Spanish', '<Multimedia omitido>', 'imagen omitida', 'Eliminaste este mensaje.', 'Se eliminó este mensaje.', 'Llamada perdida',
    'IMG-1.jpg (archivo adjunto)', 'ENCUESTA:\n¿Cena?\nOPCIÓN: Sí (3 votos)'],
  ['Portuguese', '<Mídia oculta>', 'imagem ocultada', 'Mensagem apagada', 'Você apagou esta mensagem', 'Chamada de voz perdida',
    'IMG-1.jpg (arquivo anexado)', 'ENQUETE:\nJantar?\nOPÇÃO: Sim (3 votos)'],
  ['French', '<Médias omis>', 'image absente', 'Ce message a été supprimé', 'Appel vocal manqué',
    'IMG-1.jpg (fichier joint)', 'SONDAGE :\nDîner ?\nOPTION : Oui (3 votes)'],
  ['German', '<Medien ausgeschlossen>', 'Bild weggelassen', 'Diese Nachricht wurde gelöscht.', 'Du hast diese Nachricht gelöscht.',
    'Verpasster Sprachanruf', 'IMG-1.jpg (Datei angehängt)', 'UMFRAGE:\nEssen?\nOPTION: Ja (3 Stimmen)'],
  ['Italian', '<Media omessi>', 'immagine omessa', 'Questo messaggio è stato eliminato', 'Chiamata vocale persa',
    'IMG-1.jpg (file allegato)', 'SONDAGGIO:\nCena?\nOPZIONE: Sì (3 voti)'],
  ['Hindi', '<मीडिया छोड़ा गया>', '<मीडिया के बिना>', 'यह मैसेज मिटा दिया गया', 'आपने यह मैसेज मिटाया', 'मिस्ड वॉइस कॉल'],
  ['Indonesian', '<Media tidak disertakan>', 'Pesan ini telah dihapus', 'Anda menghapus pesan ini', 'Panggilan suara tak terjawab',
    'IMG-1.jpg (file terlampir)'],
])('removed media, deleted messages, calls and polls are left out: %s', (_language, ...lines) => {
  const chat = [...lines, 'The sign says "null"', 'I deleted this message', 'Video call at 9?'].map(message).join('\n');
  expect(parseWhatsApp(chat).messages.map(m => m.text)).toEqual([
    'The sign says "null"', 'I deleted this message', 'Video call at 9?',
  ]);
});

test('a long message with many signs of a notice does not slow down the reader', () => {
  const hostile = [
    '• '.repeat(30_000), 'a ('.repeat(20_000), '<' + 'edit'.repeat(15_000), 'ENCUESTA:' + '\n'.repeat(60_000) + 'x',
    'ENCUESTA:\n'.repeat(6_000), 'x changed the subject from ' + '" to "'.repeat(10_000) + 'x', '14/01/27 '.repeat(7_000) + ': x',
  ];
  const start = process.cpuUsage();
  const source = parseSource(hostile.concat('Me!').map(message).join('\n'));
  const { user, system } = process.cpuUsage(start);
  expect(source.records.at(-1)).toMatchObject({author:'Mira', text:'Me!'});
  expect(user + system).toBeLessThan(5_000_000);
});

test('a dated line without a sender stays in the message, and the message after it is not lost', () => {
  const plan = [
    'Goa plan', '26/12/2026 10:00 Bus leaves', '27/12/2026, 7.30 pm Dinner', '28/12/2026 - beach day', '29/12/26: fly back',
    '30/12/2026 10:00 am - Bus leaves', '30/12/26, 10:30 - 11:30 Breakfast', '[9.30 am] breakfast', 'Who is in?',
  ].join('\n');
  expect(parseWhatsApp(message(plan) + '\n' + stamp + 'Bob: Me!').messages.map(m => m.text)).toEqual([plan, 'Me!']);
});

test.each([
  '15/01 9:30 Baga: beach', '15/01, 9:30 am Baga: beach', '9:30 am 15/01 Baga: beach', '15 Jan 2027 Goa: reach by 11', '15 Jan 2027 (Fri): reach Goa',
  'Jan 15, 2027 Goa: reach by 11', '15/01/2027 Goa: reach by 11', '15/01/2027 - Goa: reach by 11', '15/01/27 (Fri): reach Goa', '15.01.2027 Goa: reach',
  '2027-01-15 Goa: reach', '15/01/2027 9:30 Baga: beach', '[15/01] Goa: reach', '19:00-20:30: Dinner at Olive',
  '15/01/2027 10:00 am - Bus: leaves from Pune', '15/01/2027 9:30 with Ben: lunch',
])('a plan line with a date and a colon stays in the message of its writer: %s', line => {
  const plan = 'Goa plan\n' + line + '\nWho is in?';
  for (const [ask, reply] of [
    ['14/01/27, 9:05 pm - Asha: ', '14/01/27, 9:06 pm - Ben: '], ['[14/01/27, 9:05:10 PM] Asha: ', '[14/01/27, 9:06:10 PM] Ben: '],
    ['[9:05 pm, 14/01/2027] Asha: ', '[9:06 pm, 14/01/2027] Ben: '], ['[14/01, 9:05 pm] Asha: ', '[14/01, 9:06 pm] Ben: '],
  ]) {
    const chat = ask + plan + '\n' + reply + 'Me!';
    expect(parseWhatsApp(chat).messages.map(m => [m.author, m.text])).toEqual([['Asha', plan], ['Ben', 'Me!']]);
    expect(parseSource(chat).records.map(r => [r.author, r.text, r.check])).toEqual([['Asha', plan, undefined], ['Ben', 'Me!', undefined]]);
  }
});

test('a line in another form of header is part of a plan in an export, and a message in copied text', () => {
  const at = (time: string, text: string) => '14/01/27, ' + time + ' pm - ' + text;
  const places = ['Baga', 'Panjim', 'Palolem', 'Ferry', 'Old Goa'].map((place, i) => `1${5 + i}/01/2027 9:30 - ${place}: visit`);
  const plan = ['Goa plan', ...places, 'Who is in?'].join('\n');
  const replies = [at('9:06', 'Ben: Me!'), at('9:07', 'Cara: Me too')];
  const authors = (lines: string[]) => parseWhatsApp(lines.join('\n')).messages.map(m => m.author);
  const chat = [at('9:05', 'Asha: ' + plan), ...replies].join('\n');
  expect(parseWhatsApp(chat).messages.map(m => m.text)).toEqual([plan, 'Me!', 'Me too']);
  // A name that comes back is a person, for example after two exports in one file.
  const dev = '14/01/2027 21:08 - Dev: Count me in';
  expect(authors([at('9:05', 'Asha: Who is in?'), ...replies, dev, dev])).toEqual(['Asha', 'Ben', 'Cara', 'Dev', 'Dev']);
  const copied = ['Asha: Who is in?', 'Ben: Me!', 'Cara: Me too'].map((text, i) => `[9:0${i} pm, 14/01/2027] ${text}`);
  expect(authors([...copied, dev])).toEqual(['Asha', 'Ben', 'Cara', 'Dev']);
});

// The name of the group stands in front of the notices of an iPhone. It is no writer.
test('a plan line with the name of the group stays in the message', () => {
  const chat = (text: string) => '[14/01/27, 9:00:00 PM] Goa: \u200eAsha added you\n[14/01/27, 9:05:10 PM] Asha: ' + text;
  const plan = 'Plan\n15/01/2027 Goa: reach by 11\nWho is in?';
  expect(parseWhatsApp(chat(plan)).messages.map(m => m.text)).toEqual([plan]);
});

test.each([
  '14/01/27, 9:06 pm ', '14/01/27, 9:6 pm - ', '14/01/27, 906 pm - ', '14/01/27 - ', '14/01, 9:06 pm - ', '[14/01/27, 9:06 pm - ',
  '14/01/27, 9:06 pm] ', '14/01/27, 9:06 pm — ', '14/01/27, 9:06 Uhr - ', '2027-01-14T21:06 ', '14 Ocak 2027, 9:06 pm - ', '[9:06 pm] ',
])('the damaged header of somebody who writes in the chat never joins the message before it: %s', damaged => {
  for (const name of ['Ben', '~ Ben Rao', '+91 98765 43210']) {
    const at = (time: string, who: string) => '14/01/27, ' + time + ' pm - ' + who + ': ';
    const chat = [at('9:05', 'Asha') + 'Who is in?', damaged + name + ': Me!', at('9:07', name) + 'Great'].join('\n');
    expect(() => parseWhatsApp(chat)).toThrow('on line 2.');
    expect(parseSource(chat).records.map(r => [r.text, r.check])).toEqual([
      ['Who is in?', undefined], [damaged + name + ': Me!', 'unsupported-line'], ['Great', undefined],
    ]);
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
