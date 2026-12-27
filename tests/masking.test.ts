import { describe, expect, test } from 'vitest';
import {
  parseSource,
  prepare,
  preview,
  showsContact,
  type Selection,
} from '../src/client/imports/index.js';
import { paymentClaims } from '../src/domain/payment-claims.js';

// All names, numbers and addresses here are invented.
const group = (members: string[], text: string) =>
  prepare([
    parseSource(
      JSON.stringify({
        id: 7,
        messages: [text, ...members.map(() => 'ok')].map((text, i) => ({
          id: i + 1,
          from: ['Zoya', ...members][i],
          from_id: 'user' + i,
          date: '2026-12-20T10:00:0' + i,
          text,
        })),
      }),
      { format: 'telegram' },
    ),
  ]);
/** One message from Zoya (P1) in a group with these members (P2, P3 and so on). */
function mask(text: string, members: string[] = ['Rahul Mehta'], selection: Selection = {}, redact: string[] = []) {
  const draft = group(members, text);
  draft.redact = redact;
  const result = preview(draft, selection);
  expect(result.blocked).toEqual([]);
  return result.chat!.messages[0]!.text;
}

describe('names', () => {
  test.each([
    ['I paid Rahul ₹1500', 'I paid P2 ₹1500'],
    ['I paid rahul mehta ₹1500', 'I paid P2 ₹1500'],
    ['I paid rahul 1500', 'I paid P2 1500'],
    ['@Rahul Mehta I sent ₹1500', '@P2 I sent ₹1500'],
    ['@~Rahul can you bring Rahul’s car?', '@P2 can you bring P2’s car?'],
    ['Ask rahul.mehta or RahulMehta', 'Ask P2 or P2'],
    ['Rahul ko 1500 bhej diye', 'P2 ko 1500 bhej diye'],
  ])('a writer keeps the alias when somebody mentions them: %s', (text, expected) => {
    expect(mask(text)).toBe(expected);
  });

  test('a person can be mentioned before their first message and under an older name', () => {
    const draft = group(['Neha Rao', 'Coral Birch'], 'Neha and Coral paid already');
    draft.participants[2]!.otherLabels = ['Lilac Stone'];
    draft.messages[1]!.text = 'Lilac did not pay';
    expect(preview(draft).chat!.messages.map((m) => m.text)).toEqual([
      'P2 and P3 paid already',
      'P3 did not pay',
      'ok',
    ]);
  });

  test.each([
    ['two people with this first name', ['Rahul Mehta', 'Rahul Verma'], 'I paid Rahul ₹1500', 'I paid [name] ₹1500'],
    ['another surname', ['Rahul Mehta'], 'I paid Rahul Verma ₹1500', 'I paid [name] Verma ₹1500'],
    ['only the surname', ['Rahul Mehta'], 'I paid Mehta ₹1500', 'I paid [name] ₹1500'],
    ['a relative', ['Rahul’s mom'], 'I paid Rahul ₹1500', 'I paid [name] ₹1500'],
    ['an account name', ['Rahul Mehta'], 'I paid rahul_99 ₹1500', 'I paid [name]_99 ₹1500'],
    ['a place', ['Hotel Palolem'], 'Hotel Palolem is at Palolem beach', 'Hotel [name] is at [name] beach'],
    ['a name with an ending', ['Rahul Mehta'], 'Rahuls share, Rahulbhai', '[name] share, [name]'],
  ])('%s is no proof of who is meant', (_, members, text, expected) => {
    expect(mask(text, members)).toBe(expected);
  });

  test('full names stay clear when a first name is shared, also with people outside the selection', () => {
    expect(mask('Rahul Verma paid, Rahul did not', ['Rahul Mehta', 'Rahul Verma'])).toBe('P3 paid, [name] did not');
    const draft = group(['Rahul Mehta', 'Rahul Verma'], 'I paid Rahul ₹1500');
    expect(preview(draft, { rows: ['r1', 'r2'] }).chat!.messages[0]!.text).toBe('I paid [name] ₹1500');
  });

  test('the plan is asked too: matched people keep the alias, a namesake makes the name unclear', () => {
    const rahul = { name: 'Rahul Kumar Mehta', sender: 'u2' };
    expect(mask('I paid Rahul Kumar Mehta ₹1500', ['Mehta R'], { planPeople: [rahul] })).toBe('I paid P2 ₹1500');
    expect(mask('I paid Rahul ₹1500', ['Mehta R'], { planPeople: [rahul] })).toBe('I paid P2 ₹1500');
    expect(mask('I paid Rahul ₹1500', ['Rahul Mehta'], { planPeople: [{ name: 'Rahul Verma' }] })).toBe(
      'I paid [name] ₹1500',
    );
  });

  test('a list of names or an answer that is only a name stays marked as names', () => {
    expect(mask('Rahul')).toBe('[name]');
    expect(mask('Rahul +1')).toBe('[name] +1');
    expect(mask('Coming:\n1. Rahul\n2. Neha', ['Rahul Mehta', 'Neha Rao'])).toBe('Coming:\n1. [name]\n2. [name]');
  });

  test('names of the plan are hidden too, and a mention is hidden completely', () => {
    const planPeople = [{ name: 'Priya Sharma' }, { name: 'Kabir' }];
    expect(mask('Priya and kabir are coming', [], { planPeople })).toBe('[name] and [name] are coming');
    expect(mask('@Priya Sharma please pay', [], { planPeople })).toBe('[name] please pay');
    expect(mask('@Priya Sharma please pay', [])).toBe('[handle] please pay');
    expect(mask('@asha_99 and @~Asha Rao are in', [])).toBe('[handle] and [handle] are in');
  });

  test('an answer behind a mention stays readable', () => {
    const members = ['Rahul Mehta', 'Neha Rao'];
    for (const [text, expected] of [
      ['@Rahul Mehta Unable to come', '@P2 Unable to come'],
      ['@Rahul Won’t be able to make it', '@P2 Won’t be able to make it'],
      ['@RAHUL AGREED', '@P2 AGREED'],
      ['@Kabir Unable to come', '[handle] Unable to come'],
      ['@Kabir Haven’t paid yet', '[handle] Haven’t paid yet'],
      ['@Kabir Khan please come', '[handle] please come'],
    ] as const)
      expect(mask(text, members)).toBe(expected);
  });

  test('a first name that is also an everyday word is hidden or asked about', () => {
    expect(mask('I paid Abhi ₹500, main abhi aata hu', ['Abhi Sharma'])).toBe('I paid P2 ₹500, main abhi aata hu');
    const visible = (text: string, name: string) => preview(group([name], text)).visibleNames;
    expect(visible('Abhi nahi, kal batata hu', 'Abhi Sharma')).toEqual(['Abhi']);
    expect(visible('April is not coming', 'April Jones')).toEqual(['April']);
    expect(visible('main abhi aata hu', 'Abhi Sharma') ?? []).toEqual([]);
  });

  test('chats that already use P1 and P2 as names keep them apart', () => {
    expect(mask('P9 paid P7 ₹500, not P3', ['P7', 'P9'])).toBe('P3 paid P2 ₹500, not [name]');
  });

  test('a typed P2 is a parking level, no person', () => {
    expect(mask('Rahul, the car is at P2. p1/P3 are full')).toBe('P2, the car is at P-2. p-1/P-3 are full');
    expect(mask('gate code P2')).toBe('gate code [number]');
    for (const text of ['P2P transfer', 'MP3 and HP2']) expect(mask(text)).toBe(text);
  });
});

describe('everyday words in saved names', () => {
  test.each([
    ['Ravi T', 'Who can’t make it? I can’t, don’t wait'],
    ['Ravi T', "Who can't make it? I can't, don't wait"],
    ['Sunil M', 'I’m not in before 8 p.m. or 9 a.m.'],
    // WhatsApp sync calls everybody P1, P2 and so on.
    ['P2', 'Dinner at 8 p.m. or 9 P.M.? P.S. bring cash'],
    ['Neha No 2', 'No, I cannot. No car.'],
    ['Rahul (Yes Bank)', 'Yes, I am in'],
    ['Out Of Town Ben', 'I am out, not in'],
    ['In-charge Mehul', 'Count me in'],
    ['Rahul New Number', 'New plan, what is the number of people?'],
    ['Rahul Cab', 'Cab to the airport on Friday?'],
    ['Joy Friday Badminton', 'Badminton on Friday or dinner?'],
    ['Hotel Palms Goa', 'The hotel is near the beach in Goa'],
    ['Will', 'Will you come? I will.'],
    ['May', 'Trip on 5 May, may be longer. In May?'],
    ['Me', 'Count me in'],
    ['Sunny', 'If it is sunny on Sunday we go'],
    ['Hope', 'Hope to see you, I hope so'],
    ['Don', 'Don’t wait for me'],
    ['Don', "Don't worry. Don't forget the tickets"],
    ['Don', "Ok Don't wait for me, I Don’t know yet"],
    ['Rose Hall', 'Roses for the halls'],
  ])('%s does not change: %s', (name, text) => {
    expect(mask(text, [name])).toBe(text);
  });

  test('the name inside such a label is still hidden', () => {
    expect(mask('Ravi and rahul can’t come', ['Ravi T', 'Rahul Cab'])).toBe('P2 and P3 can’t come');
    expect(mask('Goa taxi: ask Ramesh Rao', ['Goa Taxi Ramesh Rao'])).toBe('Goa taxi: ask P2');
  });

  test('a name that is also a word is hidden where it is written like a name', () => {
    expect(mask('Ask Will about it, with Rose', ['Will', 'Rose Thomas'])).toBe('Ask P2 about it, with P3');
    expect(mask('Rose Thomas will bring a rose', ['Rose Thomas'])).toBe('P2 will bring a rose');
    expect(mask('@Will are you in? @Sunday Brunch?', ['Will', 'Sunday Brunch'])).toBe('@P2 are you in? @P3?');
    expect(mask('@Will are you in?', [], { planPeople: [{ name: 'Will' }] })).toBe('[name] are you in?');
  });

  test('a short phrase of the organizer hides whole words only', () => {
    const hide = (text: string, ...redact: string[]) => {
      const draft = group([], text);
      draft.redact = redact;
      return preview(draft).chat!.messages[0]!.text;
    };
    expect(hide('Maybe May is in, may be not', 'May')).toBe('Maybe [redacted] is in, [redacted] be not');
    expect(hide('Mark goes to the market, marks too', 'mark')).toBe('[redacted] goes to the market, marks too');
    expect(hide('Meet at Blue Cottage, bluecottage.example', 'Blue Cottage')).toContain('Meet at [redacted]');
    expect(hide('Sarthaks car and SARTHAK', 'Sarthak')).toBe('[redacted]s car and [redacted]');
    expect(hide('Room 12, not 1234', '12')).toBe('Room [redacted], not [number]');
  });

  test('a name made of everyday words is hidden only where all of it is written', () => {
    expect(mask('Brunch on Sunday? Pay Sunday Brunch, not the sunday brunch', ['Sunday Brunch'])).toBe(
      'Brunch on Sunday? Pay P2, not the sunday brunch',
    );
  });

  test('everybody in the chat is hidden, also outside the selection, and ordinary words are listed', () => {
    const shown = (text: string, members: string[], planPeople: { name: string }[] = []) => {
      const { chat, visibleNames } = preview(group(members, text), { rows: ['r1'], planPeople });
      return [chat!.messages[0]!.text, ...visibleNames];
    };
    expect(shown('Priya and kabir are coming, paid kabir ₹1500', ['Priya Sharma', 'Kabir Rao'])).toEqual([
      '[name] and [name] are coming, paid [name] ₹1500',
    ]);
    expect(shown('Sunday with Kabir, or in May?', ['Kabir Rao'], [{ name: 'May' }])).toEqual([
      'Sunday with [name], or in May?',
      'May',
    ]);
    // The sender of a line that still needs a check may be a heading, not a person.
    const draft = group(['Palms Meetup', 'Kabir Rao'], 'Meet at Palms with Kabir?');
    for (const row of draft.messages) if (row.sender === 'u2') row.status = 'review';
    expect(preview(draft, { rows: ['r1'] })).toMatchObject({
      chat: { messages: [{ text: 'Meet at Palms with [name]?' }] },
      visibleNames: ['Palms'],
    });
    // In small letters these can be a flower or a prayer, so the organizer decides.
    expect(shown('pooja is in, rose maybe. pooja paid', ['Pooja Rao', 'Rose'])).toEqual([
      'pooja is in, rose maybe. pooja paid',
      'pooja',
      'rose',
    ]);
  });
});

describe('dates, times and amounts', () => {
  test.each([
    'I paid ₹12000.50',
    'I paid ₹1200000 or ₹1,20,000.50',
    '£1200, GBP 1200 or 1200€',
    'USD 12000.00',
    '1200 INR, 1200 rs, 1200rs, 1200/-',
    'Rs.1200/- only',
    'Rooms ₹12000-15000, or 10000 - 15000 rs',
    'Meet 10.00-11.00',
    'Shows at 10.00, 13.30 and 17.00',
    'Train at 1830, back by 0900',
    'from 1000 to 1100',
    'Dinner @8pm or dinner@7.30',
    'Trip on 2026-12-25',
    '2026-12-25 to 2026-12-28 10:30',
    '25 Dec 2026 or 25/12/2026 or 25.12.2026',
    'Dec 25th, 2026 at 10.30',
    'Goa in 2026',
    'Total 4500 for all',
    'around 4500 per head, total 120000',
    'Paid. UPI kar diya 1200',
    '1200 bhej diye',
    'Count me in +1, 24 or 25, 2N3D, 3BHK, 45mins',
    'Tickets 2x1500, 1500 x 3 or 4x750. Box 10x10x10',
    'Goa is 1500km away, 1200kms or 1200 km by car',
    '1500ml bottles, a 5000mAh power bank and a 1500W heater',
    'Watch in 1080p, 10000steps a day',
    '1500rupay, 1500wala room, 1500max',
    'Dress code 1980s, or all white 1920s',
    'Trip 25Dec26 to 1Jan27, 31stDec26',
    '2N3D4P in a 2BHK3BHK, 7AM8AM or 10hrs30mins',
    'My flight AI2134, or flight no. 6E-2134',
    'MEET AT 10 AM 1500 EACH',
    'Pickup 0530, dep 0630 arr 0830, drop 2130',
    'Cab 1500 room 4500',
    'Rupees 1500',
    '1500 kal bhej diye, 4500 cash me de diye',
    // Sums, and texts in capital letters.
    'Paid ₹2,000 (500 + 500 + 500 + 500)',
    'Paid ₹600 (200 + 200 + 200) to the hotel',
    '1,500 + 2,250.50 + 300 + 450 is the total',
    'PICK UP 25 DEC 0530 HRS',
    '23 DEC OR 24 DEC 1500 PER HEAD',
    '2 BHK OR 3 BHK 4500 PER NIGHT',
    '20 OR 25 PAX 1500 EACH, 3 CAR OR 1 VAN 4500 TOTAL',
    'PARTY 7TO9PM',
    'Pay on this QR code\n500 per head',
    'Birthday 14 Feb 2027 at Olive, dress code 2026',
  ])('stay readable: %s', (text) => {
    expect(mask(text)).toBe(text);
    expect(showsContact(text)).toBe(false);
  });

  test('an alias next to a sum keeps its number', () => {
    expect(mask('Rahul 300 + 300 + 300 bhej diye')).toBe('P2 300 + 300 + 300 bhej diye');
    expect(mask('Paid Rahul ₹2,000 (500 + 500 + 500 + 500)')).toBe('Paid P2 ₹2,000 (500 + 500 + 500 + 500)');
  });

  test('a time in capitals is no number plate', () => {
    expect(mask('MEET AT 10 AM 1204')).toBe('MEET AT 10 AM [number]');
  });

  test('digits of every script are read as digits', () => {
    expect(mask('शाम ७ बजे, ₹१२००')).toBe('शाम 7 बजे, ₹1200');
    expect(mask('Call ९८७६५४३२१० or ٩٨٧٦٥٤٣٢١٠')).toBe('Call [number] or [number]');
  });
});

describe('private numbers and addresses stay hidden', () => {
  test.each([
    '+91 98765 43210',
    '+919876543210',
    '098765-43210',
    '98765.43210',
    '98765/43210',
    '98765~43210',
    '98765_43210',
    '98765,43210',
    '98765\n43210',
    '98765\u200b43210',
    '9876*543*210',
    '987 654 3210',
    '9 8 7 6 5 4 3 2 1 0',
    '(022) 2345 6789',
    '06.12.34.56.78',
    '06.12 34 56 78',
    '+1 (202) 555-0100',
    '4111 1111 1111 1111',
    '4111-1111-1111-1111',
    '1234 5678 9012',
    '2026 1234 5678 9012',
    '50100123456789',
    '482913',
    '400050',
  ])('%s', (value) => {
    for (const before of ['', 'Call ', 'at ', 'by ', 'paid ', 'Paid to ', 'total ', '₹', 'Rs ', 'INR ', '5:30 ', '25/12/2026 '])
      // An amount of six digits after a currency sign is an amount.
      if (!/^\d{6}$/.test(value) || !/[₹sR] ?$/.test(before)) {
        const text = mask(before + value + ' ok').replace('5:30', '').replace('25/12/2026', '');
        expect(text).toContain('[number]');
        expect(text).not.toMatch(/\d/);
      }
    for (const after of [' rs', '/-', ' INR', '₹', ' each', ' paid', ' hrs'])
      if (!/^\d{6}$/.test(value)) expect(mask('ok ' + value + after)).not.toMatch(/\d/);
  });

  test.each([
    ['OTP 1234', 'OTP [number]'],
    ['OTP is 123 456', 'OTP is [number]'],
    ['OTP: 12-34-56', 'OTP: [number]'],
    ['482 913', '[number]'],
    ['123 456 is your OTP', '[number] is your OTP'],
    ['your PIN is 2026', 'your PIN is [number]'],
    ['PIN to 1122', 'PIN to [number]'],
    ['cvv 123', 'cvv [number]'],
    ['gate code 123', 'gate code [number]'],
    ['gate code A4821', 'gate code [number]'],
    ['card ending 4242', 'card ending [number]'],
    ['wifi password sunshine9', 'wifi password [number]'],
    ['PNR X7K9QL', 'PNR [number]'],
    ['PNR ABC123', 'PNR [number]'],
    ['booking ref HMABCD1234', 'booking ref [number]'],
    ['PAN ABCDE1234F', 'PAN [number]'],
    ['DL01AB1234 is the cab', '[number] is the cab'],
    ['DL 01 AB 1234 is the cab', '[number] is the cab'],
    ['IFSC HDFC0001234', 'IFSC [number]'],
    ['born 14/02/1998', 'born [number]'],
    ['Aarav DOB 14 Feb 2012', 'Aarav DOB [number]'],
    ['Kids DOB\nAarav 14/02/2012\nMyra 3 Mar 2016', 'Kids DOB\nAarav [number]\nMyra [number]'],
    ['Wifi password is Welcome@1', 'Wifi password is [number]'],
    ['The code for the gate is 2026', 'The code for the gate is [number]'],
    ['Door code will be 2026', 'Door code will be [number]'],
    ['Room 204 + 9876 543 210', 'Room 204 + [number]'],
    ['gpay 98765 43210@ybl', 'gpay [contact]'],
    ['₹1500 9876543210@ybl', '₹1500 [contact]'],
    ['DOB 14-02-2012', 'DOB [number]'],
    ['gate code A-482', 'gate code [number]'],
    ['Locker A4821 for all', 'Locker [number] for all'],
    ['room 1204, flat 1204B', 'room [number], flat [number]'],
    ['booking 6E2134', 'booking [number]'],
    ['card ending 4821 RuPay', 'card ending [number] RuPay'],
    // A phone number with a dash looks like a price range.
    ['98765x43210', '[number]'],
    ['GPay 98765-43210', 'GPay [number]'],
    ['paid Rahul 98765-43210', 'paid P2 [number]'],
    ['paid to 70123-98765 Rs 500', 'paid to [number] Rs 500'],
    // The sign belongs to the amount behind it.
    ['IFSC SBIN0001234\nRs 500', 'IFSC [number]\nRs 500'],
    ['passport Z1234567 Rs 500 fee', 'passport [number] Rs 500 fee'],
    ['Cab MH 12 AB 1234 Rs 2500', 'Cab [number] Rs 2500'],
    ['Cab MH 12 AB 1234 for 6 people', 'Cab [number] for 6 people'],
  ])('%s', (text, expected) => {
    expect(mask(text)).toBe(expected);
  });

  test('a private number next to a date and an amount', () => {
    expect(mask('₹4500 on 25 Dec 2026 at 10.30, call 98765 43210, code 4821')).toBe(
      '₹4500 on 25 Dec 2026 at 10.30, call [number], code [number]',
    );
  });

  test.each([
    'asha.rao+trip@example.com',
    'asha.rao@okhdfcbank',
    '9876543210@ybl',
    'asha @ okaxis',
    'asha at gmail dot com',
    'asha(at)gmail.com',
    // Phones add a space behind the dot.
    'asha.rao @ gmail. com',
    'asha99 at gmail. com',
  ])('%s', (value) => {
    expect(mask('Write to ' + value + ' please')).toBe('Write to [contact] please');
  });

  test.each([
    'https://example.com/join/abc?x=1',
    'www.example.in',
    'chat.whatsapp.com/AbCdEf12345',
    'maps.app.goo.gl/XyZ12',
    'wa.me/919876543210',
    'bit.ly/asha-party',
    'asha.in/invite',
    'example.com',
    't.me/abc',
    'youtu.be/dQw4',
    'insider.in/goa',
    'paypal.me/asha',
    // Their names or endings are words too.
    'paytm.me/abc',
    'telegram.me/asharao',
    'phon.pe/abc',
    'zoom.us/my/asha',
    'we.tl/t-abc',
    'uber.app.link/XyZ12',
    'tng.my/asharao',
    'vipps.no/asharao',
    'bit.do/goatrip',
    'olive.cafe/menu',
    'asharao.wedding/rsvp',
    'ftp://files.example/list',
  ])('%s', (value) => {
    expect(mask('See ' + value + ' please')).toBe('See [link] please');
  });

  test('words around a dot, a slash or an @ are no addresses', () => {
    for (const text of ['Friday works.Saturday/Sunday no', '8 p.m./9 p.m.', 'veg/non-veg and/or both', 'dinner @ Olive'])
      expect(mask(text)).toBe(text);
  });

  test.each([
    'Count me in.sat/sun any day',
    'Not coming.exam/work',
    'Let me know.yes/no',
    'yes.no/maybe',
    'We are in.me/my wife',
    'I can’t.me/my wife will',
    'Room booked.ac/non ac?',
    'Dinner at 8.veg/nonveg?',
    'Free after 8 p.m.sat/sun',
    'Goa trip.jan/feb?',
    'What do you prefer.am/pm',
    'Dinner@8.sat/sun?',
    'Badminton at Phoenix. Net is broken, who is in?',
    'Dinner @ Olive. Net total 4500',
    'Great.Net cost 500',
    'Will skip.fever/cold',
    'Cannot attend.exam/viva',
    'Attending.me/wife',
    'Main aaunga.me/wife',
    'Nahi aa paunga.exam/viva',
    'Not available.me/wife travelling',
    'I am sick.fever/cold',
  ])('an answer in front of a full stop without a space is kept: %s', (text) => {
    expect(mask(text)).toBe(text);
    expect(showsContact(text)).toBe(false);
  });

  test('a link behind such a sentence is hidden, and a site is no mailbox', () => {
    expect(mask('yes.no/insider.in/goa')).toBe('yes.no/[link]');
    expect(mask('Book your tickets at bookmyshow.com/goa')).toBe('Book your tickets at [link]');
    expect(mask('He is at gmail dot com, asha at gmail dot com')).toBe('He is at [link], [contact]');
    expect(mask('Write to asha at home dot net')).toBe('Write to [contact]');
  });

  test('the check before the upload accepts dates and amounts, but no phone number or email', () => {
    for (const text of ['2026-12-25 10:00', '₹12000-15000', '10:00 11:30 12:00', '24, 25, 26 or 27 Dec 2026'])
      expect(showsContact(mask(text))).toBe(false);
    for (const text of ['Call 98765 43210', '+91 98765-43210', 'Mail asha@example.com', '₹98765 43210'])
      expect(showsContact(text)).toBe(true);
    for (const text of ['GPay 98765-43210', 'flight AI 98765 43210', '2 x 98765 43210', 'cab 98765 43210 km'])
      expect(showsContact(text)).toBe(true);
    // Ten digits in a row, and an alias in front of a date.
    for (const text of ['₹1,500 - 250 + 2027', 'Rahul/15-01-27 43210ka'])
      expect(showsContact(mask(text))).toBe(false);
  });
});

describe('words the organizer adds', () => {
  test.each(['{', '}', '{Blue Cottage}', 'a{2}', ':-}', '(', ')', '[', '*', '+', '?', '|', '^', '$', '\\d', '.', '/', 'C++'])(
    '%s is hidden as it is written',
    (phrase) => {
      expect(mask(`Meet x${phrase}y now`, [], {}, [phrase])).toBe('Meet x[redacted]y now');
      expect(mask('Meet 1 now', [], {}, [phrase])).toBe('Meet 1 now');
    },
  );

  test('the longest phrase wins and capitals do not matter', () => {
    expect(mask('At BLUE cottage, not blue', [], {}, ['blue', 'Blue Cottage'])).toBe('At [redacted], not [redacted]');
  });
});

describe('payments between two writers', () => {
  const claims = (text: string, members = ['Rahul Mehta', 'Neha Rao'], selection: Selection = {}) =>
    paymentClaims(preview(group(members, text), selection).chat!, {}).map(({ sources, ...claim }) => claim);
  const paid = { participant: 'P1', amount: 150000, currency: 'INR' };

  test('a clear receiver is known', () => {
    expect(claims('I paid Rahul ₹1500')).toEqual([{ ...paid, recipient: 'P2', review: false }]);
    expect(claims('I sent Neha Rao ₹1500')).toEqual([{ ...paid, recipient: 'P3', review: false }]);
  });

  test('an amount without a sign is found behind the mask too', () => {
    for (const text of ['main ne 1500 bhej diye', '1500 Rahul ko bhej diye', 'Rahul ko 1500 transfer kar diye'])
      expect(claims(text), text).toEqual([{ ...paid, review: true, reason: 'unclear_context' }]);
    expect(claims('Paid Rupees 1500 to Rahul')).toEqual([{ ...paid, recipient: 'P2', review: false }]);
    expect(claims('Sent ₹1500 to P2')).toEqual([{ ...paid, review: true, reason: 'unclear_recipient' }]);
  });

  test('an unclear receiver is left to the organizer', () => {
    const open = [{ ...paid, review: true, reason: 'unclear_recipient' }];
    expect(claims('I paid you ₹1500')).toEqual(open);
    expect(claims('I paid Rahul Verma ₹1500')).toEqual(open);
    expect(claims('I paid Rahul ₹1500', ['Rahul Mehta', 'Rahul Verma'])).toEqual(open);
    expect(claims('I paid Rahul ₹1500', undefined, { planPeople: [{ name: 'Rahul Verma' }] })).toEqual(open);
  });
});

test('long messages with many repeats do not block the preview', () => {
  const units = ['a', '1', 'a@', 'a.', '₹a.', '10.0', '1,', '- ', 'rahul ', '@Rahul Mehta ', 'at 1830 ', 'x.y/', '(at'];
  for (const unit of [...units, 'in.sat/', '1x', '25Dec', 'flight ', 'MH 12 ', '1500 a ', 'P2 '])
    expect(preview(group(['Rahul Mehta'], unit.repeat(1200).slice(0, 1200).trim())).imported).toBe(2);
});
