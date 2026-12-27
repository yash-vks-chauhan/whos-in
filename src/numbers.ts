// Finds private numbers in a message. Dates, times and amounts stay readable, because the plan
// needs them. When in doubt a long number is hidden.

// Digits of every script count as digits. Invisible marks could split a number or a name.
export const clean = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ue000-\ue009]/gu, '')
    .replace(/(?!\d)\p{Nd}/gu, (digit) => {
      let zero = digit.codePointAt(0)!;
      while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
      return String((digit.codePointAt(0)! - zero) % 10);
    });

// Digits that may stay readable are set aside until all other digits are hidden.
export const keep = (text: string) => text.replace(/\d/gu, (d) => String.fromCharCode(0xe000 + Number(d)));
export const restore = (text: string) => text.replace(/[\ue000-\ue009]/gu, (d) => String(d.charCodeAt(0) - 0xe000));

const dom = '(?:0?[1-9]|[12]\\d|3[01])';
const nth = `${dom}(?:st|nd|rd|th)?`;
const year = '20[1-3]\\d';
const monthName = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}*';
const month = `(?<!\\p{L})${monthName}`;
export const clock = '(?:[01]\\d|2[0-3])[0-5]\\d';
const span = '\\s*(?:[-–—]|to|till)\\s*';
const unit = '(?:inr|rs|usd|eur|gbp|aed|sgd|aud|cad|thb|npr|lkr)';
// "Rupees 1500", but in "500 rupees 4821" the word belongs to the number before it.
const sign = `(?:\\p{Sc}|(?<!\\p{L})(?:${unit}\\.?|(?<!\\d\\s?)(?:rupees?|rupaye)))`;
const amount = '(?:\\d{1,3}(?:,\\d{2,3})+|\\d{1,8})(?:\\.\\d{1,2})?';
// "98765 43210 rs" is a phone number, although one half of it looks like an amount. So is "98765x43210".
// "MH12AB1234" and "A4821" are codes.
const start =
  '(?<!\\d(?:[.,]|\\p{L}{1,3}|\\s?[x×]\\s?)?|(?<![\\p{L}\\d])\\p{L}|(?:\\d[\\s().*_~–/-]{0,3}){3})';
const end = '(?!\\d|[.,]\\d|(?:[\\s().*_~–/-]*\\d){3})';
export const rule = (source: string) => new RegExp(source, 'giu');

// 2026-12-25, 25/12/2026, 25 Dec 2026, Dec 25, 2026, 10.00-11.00
const calendar = [
  rule(`(?<!\\d[./-]?)(?:${year}([./-])${dom}\\1${dom}|${dom}([./-])${dom}\\2(?:20)?[1-3]\\d)(?![./-]?\\d)`),
  rule(`(?:(?<!\\d)${nth}[\\s.,-]*)?${month}[\\s.,'’-]*(?:${nth}[\\s.,-]+)?${year}(?!\\d)`),
  // "06.12 34 56 78" is a phone number.
  rule(`(?<!\\d[.:]?|(?:\\d\\d[\\s-]){2})(?:[01]?\\d|2[0-4])[.:][0-5]\\d(?![.:]?\\d|(?:[\\s-]\\d\\d){3})`),
  // 25Dec26, 1980s
  rule(`(?<![\\p{L}\\d])${nth}${monthName}['’]?[1-3]\\d(?![\\p{L}\\d])`),
  rule(`(?<![\\p{L}\\d])(?:19|20)\\d0['’]?s(?![\\p{L}\\d])`),
];
// 2x1500, 1500 x 3, 10x10x10. Only one of the numbers is long, "98765x43210" is a phone number.
const by = '\\s?[x×]\\s?';
const few = '[1-9]\\d?';
const many = '[1-9]\\d{0,4}';
// 1500km, 10000 steps, 5000mAh, 1500wala, 1080p. A single letter is small, because "1204G" can be a flat.
const long = `${start}(?<!\\p{L}-?)[1-9]\\d{3,4}`;
// "500 + 500 + 250" is a sum.
const part = '(?:\\d{1,3}(?:,\\d{2,3})+|\\d{1,4})(?:\\.\\d{1,2})?';
const measures = [
  rule(`(?<![\\d.,+]|\\d[ -]+)${part}(?:\\s*\\+\\s*${part})+(?![\\d.,]*\\d|[ -]+\\d{3})`),
  // "PARTY 7TO9PM"
  rule('(?<![\\p{L}\\d])\\d{1,2}(?:[:.]\\d{2})?(?:[ap]m)?to\\d{1,2}(?:[:.]\\d{2})?[ap]m(?![\\p{L}\\d])'),
  rule(
    `${start}(?<!\\p{L}-?)(?:(?:${few}${by})+${many}(?:${by}${few})*|${many}(?:${by}${few})+)` +
      `(?=\\p{L}*(?![\\p{L}\\d]))(?!${by}\\d)${end}`,
  ),
  rule(`${long}(?=\\s?(?:kms?|miles?|met(?:er|re)s?|ml|lit(?:er|re)s?|kgs?|steps?|k?cal)(?![\\p{L}\\d]))`),
  rule(
    `${long}(?=(?:mah|k?wh|watts?|volts?|[kmgt]b|mbps|cc|rpm|px|[cm]m|(?:sq ?)?ft|gms?|people|log|pax|wal[aei]|k[aei]|` +
      'rupay|max)(?![\\p{L}\\d]))',
  ),
  new RegExp(`${long}(?=[glmpvwW](?![\\p{L}\\d]))`, 'gu'),
  // "Flight AI2134". Without the word it may be a booking code.
  rule(
    '(?<!\\p{L})flights?(?:\\s+(?:no|number|is)\\.?)*[\\s:#-]*(?:[a-z]{2}|[a-z]\\d|\\d[a-z])[\\s-]?' +
      `\\d{2,4}(?!\\p{L})${end}`,
  ),
];
// ₹12000.50, GBP 1200, 1200 rs, 1200/-, ₹1000-1500. "SBIN0001234" and "Z1234567" are no amounts.
const money = [
  rule(`${sign}\\s*${amount}(?:${span}${sign}?\\s*${amount})?${end}`),
  rule(
    `${start}(?!0\\d|(?<=\\p{L})\\d{6})${amount}(?:${span}${amount})?` +
      `\\s*(?:\\p{Sc}|\\/-|(?:${unit}|rupees?|rupaye|dollars?|euros?|pounds?)(?![\\p{L}\\d]))`,
  ),
];
// Bare numbers next to a time or money word: "Train at 1830", "Total 4500 for all", "1200 bhej diye".
// A longer one must be round, because access codes often have six digits.
const round = '(?!0)(?:\\d{4,5}|\\d{4,6}00)(?:\\.\\d{1,2})?';
const plain = `${round}(?:${span}${round})?`;
const price = '[1-9]\\d{1,2}[05]0';
const hours = `${clock}(?:${span}${clock})?`;
// Names are hidden before numbers, so "paid Rahul 1500" is "paid P1 1500" here.
const receiver = '(?:(?:to\\s+)?(?:P[\ue000-\ue009]+|\\[name\\])[\\s:,-]+)?';
// "Pickup 0530", "dep. 0630 arr. 0830"
const travel =
  'pick ?-?up|drop(?: ?-?off)?|dep(?:arts?|arture)?|arr(?:ives?|ival)?|leav(?:e|es|ing)|reach(?:es|ing)?|starts?|' +
  'meet|boarding|land(?:s|ing)|check ?-?(?:in|out)|et[ad]|train|flight';
const clocks = [
  rule(
    `(?<!\\p{L})(?:at|by|from|till|until|before|after|around|since|time|slot|@|(?:${travel})(?: is)?)` +
      `[\\s:.–-]*${hours}(?!\\p{L})${end}`,
  ),
  rule(`${start}(?<!\\p{L})${hours}\\s*(?:hrs?|hours?|h|[ap]\\.?m|onwards|sharp)(?!\\p{L})`),
];
const spoken = [
  // "Cab 1500 room 4500": a price is mostly round. "Cab 4821" can be a number plate and "room 1204" a door.
  rule(
    '(?<!\\p{L})(?:cabs?|taxi|auto|bus|rooms?|hotel|villa|food|breakfast|lunch|dinner|snacks|drinks|tickets?|' +
      `entry|petrol|toll|parking|booking)(?: is)?[\\s:=–-]*${price}${end}`,
  ),
  rule(`${start}${price}\\s*(?:max|rupay)(?!\\p{L})`),
  // "1500 kal Rahul ko bhej diye", but not "flat 1200 ka address bhej diya"
  rule(
    `${start}${price}(?= (?!k[aei] )(?:[^\\s\\d]+ ){1,4}` +
      '(?:(?:(?:bhej|de|daal|dal|kar) )?diy[ae]|bhej[ae]|kiy[ae])(?!\\p{L}))',
  ),
  rule(
    '(?<!\\p{L})(?:total|costs?|price|rate|fare|rent|budget|amount|bill|balance|advance|deposit|shares?|fees?|' +
      'charges?|pay(?:ed|ing)?|(?:re)?paid|reimbursed|sen[dt]|gave|give|settled|transfer(?:red)?|owes?|spent|' +
      `worth|upi|gpay(?:ed)?|paytm|phonepe|each|bhej\\p{L}*|diy[ae])[\\s:=-]*${receiver}` +
      `(?:(?:is|was|of|only|about|around|approx|done|kar|diya|hai)[\\s.]+){0,3}${plain}${end}`,
  ),
  rule(
    `${start}${plain}\\s*(?:each|per|pp|total|only|advance|for (?:all|every|both|two|three|four|\\d{1,2}(?!\\d))|` +
      '\\/ ?(?:head|person|pax|pp|day|night)|paid|sent|transferred|(?:(?:bhej|de|kar|daal) ?)?diy[ae]|bhej[ae]?|' +
      'upi|gpay)(?!\\p{L})',
  ),
];
// One-time codes, short access codes and dates of birth, however they are written.
const access = '(?:otp|m?pin|passcode|pass ?word|pwd|cvv|cvc)';
const secret = rule(
  `(?<!\\p{L}|dress |qr )((?:${access}|code|pnr|d\\.?o\\.?b\\.?|birth ?date|born(?: on| in)?)(?!\\p{L})` +
    '(?:[\\s:=#.-]|(?:is|will be|no|number|ka|hai)(?!\\p{L}))*)' +
    // sunshine9, 48 29 13, A-482
    '((?=\\p{L}{0,20}\\d|\\p{L}{1,3}-\\d)[\\p{L}\\d]+(?:[\\s./-]\\d+)*)',
);
// "DOB 14 Feb 2012", and "Kids DOB" with a date in each line below it. "Birthday 14 Feb 2027" is an event.
const hasBirth = /(?<!\p{L})(?:d\.?o\.?b\.?|date of birth|birth ?date|born)(?!\p{L})/iu;
const born = rule(
  `(?<!\\d[./-]?)(?:${nth}[\\s./-]+${dom}[\\s./-]+|${nth}[\\s./,'’-]*${monthName}[\\s./,'’-]*|` +
    `${monthName}[\\s.,'’-]*${nth}[\\s./,'’-]+)(?:19\\d\\d|20[01]\\d|202[0-5]|['’]?\\d\\d)(?![./-]?\\d)`,
);
// "Wifi password is Welcome@1"
const password = rule(
  '(?<!\\p{L})((?:pass ?word|passcode|pwd|pw|wi-?fi pass)(?!\\p{L})(?:[\\s:=-]|(?:is|hai|ka)(?!\\p{L}))*)' +
    '(?=\\S*\\d)\\S*[@#$%&*!]\\S*',
);
// "123 456 is your OTP"
const secretFirst = rule(`${start}\\d(?:[ -]?\\d){2,}(?= is (?:the|my|your) (?:${access}|code)(?!\\p{L}))`);
const hasAccess = new RegExp(`(?<!\\p{L})${access}(?!\\p{L})`, 'iu');
const hasLock = /(?<!\p{L}|dress |qr )(?:code|lock(?:er)?|key ?box|ending)(?!\p{L})/iu;

// A price range goes up: "₹98765-43210" is a phone number. So are ten digits without a sign in front, unless
// both ends are round: "10000-15000 each", but not "GPay 70123-98765".
const ends = new RegExp(`(\\d[\\d,.]*)(?:${span}${sign}?\\s*(\\d[\\d,.]*))?`, 'iu');
const signed = new RegExp('^' + sign, 'iu');
function isPrice(text: string, after: string) {
  const [, from = '', to = ''] = (ends.exec(text) ?? []).map((amount = '') => amount.replaceAll(',', ''));
  const round = [from, to].every((amount) => !amount || /(?:[05]0|99)$/u.test(amount));
  if (signed.test(text)) return !to || Number(to) > Number(from);
  // In "MH 12 AB 1234 Rs 2500" the sign belongs to the amount behind it.
  if (!round && /(?:\p{Sc}|\p{L})\.?$/u.test(text) && /^\.?\s*[\ue000-\ue009]{3}/u.test(after)) return false;
  return !to || (Number(to) > Number(from) && (round || (from + to).length < 10));
}

/** Set aside the digits of dates, times and amounts. */
function setAside(text: string) {
  const amounts = (patterns: RegExp[]) => {
    for (const pattern of patterns)
      text = text.replace(pattern, (all: string, from: number, whole: string) =>
        isPrice(all, whole.slice(from + all.length)) ? keep(all) : all,
      );
  };
  for (const pattern of [...calendar, ...measures]) text = text.replace(pattern, keep);
  amounts(money);
  if (hasAccess.test(text)) return text;
  for (const pattern of clocks) text = text.replace(pattern, keep);
  amounts(spoken);
  return text;
}

// 2N3D4P, 7AM8AM, 10hrs30mins, 2BHK3BHK: every number is short and has its unit.
const spans = /^(?:\d{1,2}(?:[ap]m|hrs?|mins?|days?|nights?|[hmdnp]|pax|bhk|st|nd|rd|th))+$/iu;
// "X7K9QL", "ABCDE1234F" and "DL01AB1234", but not "45mins", "2N3D" or "goa2026".
function isCode(word: string) {
  if (!/\d/u.test(word) || !/\p{L}/u.test(word) || spans.test(word)) return false;
  if (/^(?:\p{L}+20[1-3]\d|20[1-3]\d\p{L}+)$/u.test(word)) return false;
  const digits = word.match(/\d/gu)!.length;
  const parts = word.match(/\d+|\D+/gu)!.length;
  return digits > 3 || parts > 4 || (parts > 2 && /^[A-Z\d]{6,8}$/u.test(word));
}

// The letters in the middle of a plate, and no month, unit or small word: "UP 25 DEC 0530", "OR 25 PAX 1500".
const letters =
  '(?!(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|PAX|PPL|BHK|DAY|CAR|CAB|BUS|VAN|AM|PM|HRS?|MIN|KMS?|KGS?|RS|INR|' +
  'TO|OR|AND|PER|AT|BY|FOR)\\b)[A-Z]{1,3}';
// Indian number plates start with the state: "MH 12 AB 1234 for 6 people". "GA 25 DEC 2026" is a date and "MEET UP
// 10 AM 1500 EACH" a time and a price.
const plate = new RegExp(
  '\\b(?:A[NPRS]|B[HR]|C[GH]|D[DLN]|G[AJ]|H[PR]|J[HK]|K[AL]|L[AD]|M[HLNPZ]|NL|O[DR]|P[BY]|RJ|SK|T[GNRS]|U[AKP]|WB)' +
    `[ -]?\\d{1,2}[ -]?${letters}[ -]?\\d{4}\\b`,
  'gu',
);

// Other number plates. "AT 10 AM 1204" is none.
const otherPlate = new RegExp(`\\b(?!(?:AT|BY|TO|ON|IN|IS) )[A-Z]{2}[ -]?\\d{1,2}[ -]?${letters}[ -]?\\d{4}\\b`, 'gu');

export function hideNumbers(text: string) {
  const birth = hasBirth.test(text);
  // "Password sunshine9" is hidden, "code 5pm" is not.
  text = text
    .replace(plate, '[number]')
    .replace(born, (date) => (birth ? '[number]' : date))
    .replace(password, '$1[number]')
    .replace(secretFirst, '[number]')
    .replace(secret, (all: string, word: string, value: string) =>
      /^\d/u.test(value) && value.match(/\d/gu)!.length < 3 ? all : word + '[number]',
    );
  // "The code for the gate is 2026"
  const years = !hasAccess.test(text) && !hasLock.test(text);
  return setAside(text)
    .replace(otherPlate, '[number]')
    .replace(/[\p{L}\d]{5,}/gu, (word) => (isCode(word) ? '[number]' : word))
    .replace(/(?:\+?\d[\s().*_~–-]*){6,}\d/gu, '[number]')
    .replace(/^\s*\d{3}[\s-]\d{3}\s*$/u, '[number]')
    .replace(/\b\d{4,6}\b/gu, (value) => (years && /^20[1-3]\d$/u.test(value) ? value : '[number]'));
}

// "@8pm", "dinner@7.30" and "dinner@8.sat/sun" are times, not accounts.
export const at =
  '@(?!\\d{1,2}(?:[.:]\\d\\d)?\\s?(?:[ap]\\.?m|baje|(?!\\.(?:com|net|org|co)(?!\\p{L}))\\W|$))';
const visible = new RegExp(`[\\w.-]+${at}[\\w.-]+\\.\\w+|(?:\\d[ ()+-]*){10}`, 'iu');

// "P2" is the alias of a person, not a digit of a number.
const alias = /(?<![\p{L}\d])P\d{1,4}(?![\p{L}\d])/gu;
const aside = (text: string) => setAside(text.replace(alias, keep));
/** An email address or a phone number is still readable. Dates, times and amounts are fine. */
export function showsContact(text: string) {
  return visible.test(aside(clean(text)));
}
/** Hides what showsContact still finds. It never cuts an amount or an alias. */
export const hideChains = (text: string) =>
  restore(aside(text).replace(/[\d.,]*(?:\d[ ()+-]*){9}\d[\d.,]*/gu, '[number]'));
