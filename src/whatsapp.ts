import { chatSchema, MAX_MESSAGES, MAX_TEXT, type Chat } from './chat.js';

// WhatsApp text exports show a question and vote totals, without the voters.
// Recognize the structured block only, never a discussion that mentions a poll.
export function isExportedPoll(text: string) {
  return /^POLL:[^\S\r\n]*\r?\n/iu.test(text) &&
    /^OPTION:[^\r\n]*\(\d+ votes?\)[^\S\r\n]*$/imu.test(text);
}

// Export order is authoritative. Neither format carries reliable reply IDs.
// Never link consecutive messages.
// Every phone language writes the header in its own way. These patterns run on
// a copy of the line with ordinary digits and spaces.
const monthName = String.raw`(?:[a-zà-ÿ]{3,12}|[ऀ-ॣ]{2,12})[.॰]?`;
// The separators are the same: "1. 15/01" is a number in a list and a date.
const date = [
  ...['/', '-', '\\.', '\\. '].map((sign) => String.raw`\d{1,4}${sign}\d{1,2}${sign}\d{1,4}\.?`),
  String.raw`\d{4}[년年] ?\d{1,2}[월月] ?\d{1,2}[일日]`,
  String.raw`\d{1,2}\.?[ /-](?:de )?${monthName}[ /-](?:de )?\d{2,4}`,
  String.raw`${monthName} \d{1,2},? \d{4}`,
].join('|');
// Copies from an Android phone leave the year out.
const shortDate = String.raw`\d{1,2}(?:[/-]|\. ?)\d{1,2}\.?`;
const time =
  String.raw`(?:(?:오전|오후|午前|午後|上午|下午) ?)?\d{1,2}(?:[:.]| ?h ?)\d{2}(?:(?:[:.]| min )\d{2}(?: s\b)?)?` +
  String.raw`(?: ?(?:[ap]\.? ?m\b\.?|[صم]))?`;
const gap = String.raw`(?:[,،] *| +)(?:(?:at|à|às|a las|alle|om|kl\.?|klo|um|pukul) +)?`;
const pattern = (source: string) => new RegExp(source, 'iu');
// KakaoTalk style headers of Korean phones end with a comma.
const header = pattern(
  String.raw`^(?:\[ ?(${date}|${shortDate})${gap}(${time}) ?\] *(?:- +)?` +
    String.raw`|(${date})${gap}(${time})(?: +[-–] +|, (?=[^:]{1,72} : )))`,
);
// Web and desktop copies can put the time before the date.
const timeFirst = pattern(String.raw`^(\[? ?)(${time})(?:[,،] *| +)(${date})(?= ?\]| +[-–] )`);
// "22/01, 7:00 pm - Sangeet: Royal Palms" is a line of a plan. A header without a year has brackets.
const planLine = pattern(String.raw`^${shortDate}${gap}${time} +[-–] `);
export const isPlanLine = (line: string) => planLine.test(ordinary(line)) && !header.test(ordinary(line));
// Telegram Desktop copies "Asha, [14.01.2027 9:05]" and the text below it.
const telegramCopy = pattern(String.raw`^(.{1,72}?), \[ ?(${date})${gap}(${time}) ?\]:? *$`);
// "9.30-10.00: Kai: talk" names a speaker, too.
const startsDated = pattern(
  String.raw`^(?:\[? ?(?:${date})|\[ ?\d{1,2}[:./-]\d|${shortDate},? +\d{1,2}[:.]\d|` +
    String.raw`(?:${time})(?:, *| +)\d{1,4}[./-]|${time} ?[-–] ?${time}: )`,
);
// Everything in front of a name. A phone number is a name, too.
const leadingDate = pattern(String.raw`^(?:${date}|${time}|T(?=\d)|[ap]\.? ?m\b|[^\p{L}\p{M}+])+`);
// The date and the time of a header. Without a year only a bracket tells it from a line of a plan.
const stamp = pattern(
  String.raw`^\[? ?((?:${date})${gap}${time}|${time}(?:, *| +)(?:${date}))|^\[ ?(${shortDate}${gap}${time})`,
);
// "[9:41] Asha: Hi" and "[9:41, today] Asha: Hi" in copied text
const clockOnly = /^\[ ?\d{1,2}[:.]\d\d(?![\d.])/u;
export const senderEnd = /:(?:\s|$)/u;

export const firstPerson =
  /^(?:i|i['’]\p{L}+|we|we['’]\p{L}+|me|mai|mein|hum|main?(?! (?:course|road|gate|street|hall|stage|entrance|market)(?!\p{L}))|count me)(?!\p{L})/iu;
export const answer =
  /^(?:yes|yep|yeah|ja|ha+n?|sorry|pakka|zaroor|chalega|aa(?:unga|ungi|yenge| raha| rahi| rahe)|(?:coming|joining)(?! (?:up|soon|sun|mon|tue|wed|thu|fri|sat|week|month|fee|link|date|time|amount))|not coming|nahi|can['’]?t|cannot|will (?:come|join|be there)|wont|won['’]t|count me|i['’]?m in|still (?:in|coming|out)|\+ ?\d|\d+ (?:seats?|people|log|of us))(?!\p{L})|^(?:in|out|no|nope|ok|okay|sure|maybe|nahi|done|too|same|thanks?)\P{L}*$|^\P{L}*\p{Extended_Pictographic}\P{L}*$/iu;
/** An answer or a question. "beach" and "₹300 per game" are lines of a plan. */
export const isSaid = (text: string) => answer.test(text) || firstPerson.test(text) || /[?？]/u.test(text);

const hidden = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;
// Every script has its ten digits in a row. The code of the first one ends with 0 or 6.
const anyDigit = /^\p{Nd}/u;
const ordinary = (line: string) =>
  line
    .replace(/(?=[\u0600-\uffff])\p{Nd}/gu, (d) => {
      const code = d.charCodeAt(0);
      return String((code & 15) - (anyDigit.test(String.fromCharCode(code & ~15)) ? 0 : 6));
    })
    .replace(/\s/gu, ' ');

// Text that WhatsApp writes itself, in English, Spanish, Portuguese, French,
// German, Italian, Indonesian and Hindi.
const phrases = (...list: string[]) => pattern(`^(?:${list.join('|')})[.।]?$`.normalize('NFC'));
const omitted =
  '(?:omitted|omitid[oa]|ocult(?:ad)?[oa]|não revelado|omis(?:es?)?|absente?|retiré|manquante?|' +
  'ausgeschlossen|weggelassen|ausgelassen|omess[oaie]|non inclus[oa]|esclus[oa]|tidak disertakan|के बिना|' +
  'छोड़[ाीे] (?:दिया )?ग(?:या|ई|ए))';
const media = phrases(
  `<[^<>:]{2,40} ${omitted}>`,
  String.raw`<attached: [^>]+>|<[^<>:]{2,20} ?: [^<>]+\.\w{2,5}>`,
  String.raw`.+ \((?:file attached|archivo adjunto|(?:arquivo|ficheiro) anexado|fichier joint|` +
    String.raw`datei angehängt|file allegato|file terlampir|फ़ाइल [^()]+)\)`,
  '(?:.+ • .+ )?(?:image|imagen|imagem|immagine|bild|gambar|photo|foto|vid[eé]o|vídeo|video note|' +
    'nota de v[ií]deo|[aá]udio|sticker|stiker|figurinha|gif|document|documento|dokument|dokumen|media|' +
    'contact card|tarjeta de contacto|cartão d[eo] contac?to|fiche contact|kontaktkarte|scheda contatto|' +
    `kartu kontak) ${omitted}`,
);
const removed = phrases(
  'null|waiting for this message(?:. this may take a while)?|live location shared',
  'this message was deleted(?: by admin .+)?|you deleted this message(?: as admin)?',
  'eliminaste este mensaje|se eliminó este mensaje|este mensaje fue eliminado(?: por .+)?|mensaje eliminado',
  '(?:você )?(?:apagou|eliminou) (?:esta )?mensagem',
  '(?:esta )?mensagem (?:foi )?(?:apagada|eliminada)(?: por .+)?',
  '(?:ce )?message (?:a été )?supprimé(?: par .+)?|vous avez supprimé ce message',
  '(?:diese )?nachricht (?:wurde )?(?:von .+ )?gelöscht|du hast diese nachricht gelöscht',
  '(?:questo )?messaggio (?:è stato )?eliminato(?: da .+)?|hai eliminato questo messaggio',
  'pesan (?:ini )?(?:telah )?dihapus(?: oleh .+)?|anda (?:telah )?menghapus pesan ini',
  '(?:आपने )?(?:यह|इस) (?:मैसेज|संदेश)(?: को)? ' +
    '(?:(?:मिटा|हटा|डिलीट कर) दिया(?: गया)?|मिटाया|हटाया|डिलीट किया)(?: है)?',
  'missed (?:group )?(?:voice|video) call|(?:voice|video) call, no answer',
  '(?:llamada|videollamada)(?: de voz)?(?: grupal)? perdida',
  '(?:chamada|ligação|videochamada)(?: de (?:voz|vídeo))?(?: em grupo)? perdida',
  'appel(?: vocal| vidéo)?(?: de groupe)? manqué',
  'verpasster (?:gruppen)?(?:sprach|video)?anruf|(?:sprach|video)anruf verpasst',
  '(?:chiamata(?: vocale)?|videochiamata)(?: di gruppo)? persa',
  'panggilan (?:suara|video)(?: grup)? (?:tak|tidak) terjawab',
  '(?:मिस्ड|छूटी हुई) (?:वॉइस|वीडियो) कॉल',
);
const quoted = '[“"„«].*[”"“»]';
const notice = phrases(
  `(?!i )(?:[^:]{1,80} )?(?:created (?:this group|group ${quoted})|joined using this group['’]s invite link|` +
    `changed (?:the (?:subject|group name)(?: from ${quoted})? to ${quoted}|the group description|` +
    `this group['’]s icon))`,
);
const noticeStart =
  /\s(?:created (?:this )?group|changed the (?:subject|group name|group description)|added|removed)\s/iu;
// The name of a group stands in quotes and can contain the first colon.
const openQuote = /\s["“”„«][^"“”„»]*$/u;
const encryptedNotice = /^messages (?:and calls|to this (?:chat|group)) are end-to-end encrypted\b/iu;
const nearby = String.raw`[\p{L}\p{M} .’']{0,60}`;
const edited = pattern(String.raw`(?:<${nearby}(?:edit|modifi|bearbeit|एडिट|संपादित)${nearby}>|\(edited\))$`);
// The question and totals of a poll in one of the other languages.
const foreignPoll = pattern(
  '^(?:encuesta|enquete|sondagem|sondage|umfrage|sondaggio|jajak pendapat|polling|पोल|मतदान) ?:' +
    String.raw`[^\S\n]*\n(?:[^]*\n)?\S+ ?: .*\(\d+ [\p{L}\p{M}]+\)[^\S\n]*(?:\n|$)`,
);
// These lines are short. In a long text the search could take very long.
const isOwn = (text: string, ...patterns: RegExp[]) =>
  text.length < 400 && patterns.some((p) => p.test(text.normalize('NFC')));

// Words before a colon that announce something, such as "Venue: ..." or
// "Check in at 5: ...". Any other words can be the name of a person.
const topic = pattern(
  String.raw`^(?:who|what|when|where|why|how|please|things|bring|let['’]?s)\b|^[pn]\. ?[sb]\.?$|` +
    String.raw`\b(?:at|by|from|till|until|before|after) \d|` +
    String.raw`\b(?:notes?|plans?|details|schedule|itinerary|agenda|venue|costs?|price|budget|menu|address|` +
    String.raw`location|deadline|reminder|list|links?|rsvp)\b`,
);
const topicWords = new Set(
  (
    'nb ps fyi tip tips important update edit program programme info summary day date dates time times timing ' +
    'timings place map maps url website http https meeting meet point up pick pickup drop off departure ' +
    'arrival return start end last check checkin checkout in out food drinks breakfast lunch dinner snacks ' +
    'fee fees fare rent total amount payment upi per head person contact phone mobile number no email carry ' +
    'dress code theme rules hotel stay room rooms flight train bus cab taxi car cars route stop stops seat ' +
    'seats am pm morning afternoon evening night today tonight tomorrow weekend option options step steps ' +
    'round match team group table name names google yes maybe not going coming confirmed pending final the of ' +
    'for to on and next event trip re fwd from subject cc sent attendees participants members people players ' +
    'volunteers count headcount chat kab kahan jagah samay this by till until every mid early late or tarikh'
  ).split(' '),
);
const weekday = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
const month =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|' +
  'oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const calendar = pattern(`^(?:${weekday}|${month})$`);
// These months are also first names, and a name can start with a weekday. The text behind the colon
// has to decide: "June: yes" and "June: Goa", "Sun Li: yes" and "Sun Goa: beach".
const nameMonth = /^(?:jan|april|may|june)$/iu;
const startsWithDay = pattern(String.raw`^${weekday}\b`);
export const isDayName = (name: string) => calendar.test(name);
export const dayOrName = (name: string) => nameMonth.test(name) || startsWithDay.test(name);
export function isHeading(name: string) {
  const words = ordinary(name).toLowerCase().match(/[\p{L}\p{M}\d]+/gu) ?? [];
  const isTopic = (word: string) => topicWords.has(word) || calendar.test(word);
  // People call the writers of a chat "Person 1" or "Person A" to hide their names.
  if (words.length === 2 && words[0] === 'person' && /^(?:\d+|[a-z])$/u.test(words[1]!)) return false;
  return (
    words.length > 5 ||
    topic.test(name) ||
    /^\d{1,5}$/u.test(words.join('')) ||
    (words.some((w) => isTopic(w) && !nameMonth.test(w)) &&
      words.every((w) => isTopic(w) || /\d|^[a-z]$/u.test(w)))
  );
}
// "15 Jan", "Fri 15-17 January", "Jan 15", "15th" and "8 pm", but not "3rd Year Kunal"
const spokenDay =
  String.raw`(?:${weekday}\W+)?(?:(?:\d{1,2}(?:st|nd|rd|th)?\W+){1,4}${month}\b|${month}\W+\d|` +
  String.raw`\d{1,2}(?:(?:st|nd|rd|th)\W*$| ?[ap]\.?m\b))`;
// A name does not start with a date and does not contain a time.
const stamped = pattern(
  String.raw`^\W?(?:${date}|${shortDate})(?![\d-])|^\W*${spokenDay}|(?<!\d)\d{1,2}[:.]\d{2}(?!\d)`,
);
export const isStamped = (name: string) => stamped.test(ordinary(name));
// In front of the name stand a date and a time in a form that the app does not know.
const unknownHeader = pattern(
  String.raw`\b(?:${date}|${shortDate})[^\d].*?\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}[:.]\d{2}\b.*?\b(?:${date}|${shortDate})(?!\d)`,
);
export const hasUnknownHeader = (name: string) => name.length < 150 && unknownHeader.test(ordinary(name));

let months: string[][] | undefined;
function monthNumber(name: string) {
  months ??= ['en', 'es', 'pt', 'fr', 'de', 'it', 'id', 'hi'].map((language) => {
    const long = new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' });
    return Array.from({ length: 12 }, (_, i) => long.format(Date.UTC(2027, i)).normalize('NFC').toLowerCase());
  });
  const start = name.normalize('NFC').toLowerCase();
  return months.map((list) => list.findIndex((long) => long.startsWith(start)) + 1).find(Boolean);
}

type Day = { day: number; month: number };
export type Header = {
  date: string;
  // The two ways to read the date. Equal when the line shows what is the month.
  dmy: Day;
  mdy: Day;
  year?: number;
  // Missing for an impossible time such as 25:61.
  time?: [number, number, number];
  // Missing for a notice. Empty if the name cannot be read.
  author?: string;
  text: string;
  // WhatsApp wrote this text itself.
  marked: boolean;
  // Copied in the app, so typed lines can follow. An export has no such lines.
  copied: boolean;
  telegram: boolean;
  // The form of the header. "14/01/27, 9:05 pm - " is "d/d/d, d:d a - ".
  style: string;
};

const formOf = (text: string) =>
  text
    .replace(/[\p{L}\p{M}]+\.?/gu, 'a')
    .replace(/\d{3,}/gu, 'y')
    .replace(/\d+/gu, 'd');
function stampOf(line: string) {
  const [, long, short] = stamp.exec(ordinary(line)) ?? [];
  return formOf(long ?? short ?? '');
}
export const nameKey = (name: string) => ordinary(name).trim().toLowerCase();

function readDate(date: string, clock: string): Pick<Header, 'dmy' | 'mdy' | 'year'> | undefined {
  const [a, b, c] = date.match(/\d+/gu)!.map(Number) as [number, number, number?];
  const full = (year?: number) => (year !== undefined && year < 100 ? 2000 + year : year);
  const either = (day: number, month: number, year?: number) => {
    const known = { day, month };
    return { dmy: known, mdy: known, year: full(year) };
  };
  // Korean, Japanese and Chinese phones write 2027. 1. 14., 27. 1. 14. or 1. 14.
  const asian = /^[오午上下]/u.test(clock);
  // Hong Kong writes 14/1/2027 下午9:05.
  if (c !== undefined && (/^\d{4}/u.test(date) || (asian && c < 32))) return either(c, b, a);
  if (asian && c === undefined) return either(b, a);
  const name = date.match(/[\p{L}\p{M}]{2,}/gu)?.find((word) => !/^de$/iu.test(word));
  if (!name) return { dmy: { day: a, month: b }, mdy: { day: b, month: a }, year: full(c) };
  const month = monthNumber(name);
  return month ? either(a, month, b) : undefined;
}
function readTime(clock: string): Header['time'] {
  const [h, m, s = 0] = clock.match(/\d+/gu)!.map(Number) as [number, number, number?];
  const pm = /[pم]|오후|午後|下午/iu.test(clock);
  const half = pm || /[aص]|오전|午前|上午/iu.test(clock);
  if (h > (half ? 12 : 23) || m > 59 || s > 59) return undefined;
  return [half ? (h % 12) + (pm ? 12 : 0) : h, m, s];
}
function readHeader(line: string, raw: string): Header | undefined {
  const plain = ordinary(line);
  const text = plain.replace(timeFirst, '$1$3, $2');
  const above = telegramCopy.exec(text);
  const match = above ?? header.exec(text);
  if (!match) return undefined;
  const when = above?.[2] ?? match[1] ?? match[3]!;
  const clock = above?.[3] ?? match[2] ?? match[4]!;
  const days = readDate(when, clock);
  // "[9.30, 11.00] ..." is not a day and a time.
  if (!days || (days.year === undefined && days.dmy.month > 12 && days.mdy.month > 12)) return undefined;
  const rest = text.length - match[0].length;
  const body = rest ? line.slice(-rest) : '';
  const end = body.search(senderEnd);
  const name = body.slice(0, end);
  const own = end < 0 || encryptedNotice.test(body) || noticeStart.test(name + ' ') || openQuote.test(name);
  return {
    ...days,
    date: when,
    time: readTime(clock),
    author: above ? above[1]!.trim() : own ? undefined : header.test(ordinary(name) + ' ') ? '' : name.trim(),
    text: own ? body : body.slice(end + 1).trim(),
    // iPhones put a hidden mark in front of it.
    marked: raw.replace(hidden, (c) => (c === '\u200e' ? c : '')).includes(name + ': \u200e'),
    copied: Boolean(above) || (text.startsWith('[') && (text !== plain || clock.match(/\d+/gu)!.length < 3)),
    telegram: Boolean(above),
    style: formOf(match[0].replace(above?.[1] ?? '', '')),
  };
}

// Nobody types "2026-12-25T09:30", seconds, or a whole header with a month that the app does not know.
function isMachineMade(start: string) {
  const whole = header.exec(start.replace(timeFirst, '$1$3, $2'));
  return /\dT\d|:\d\d:\d\d/u.test(start) || /[\p{L}\p{M}]{2}/u.test(whole?.[1] ?? whole?.[3] ?? '');
}
// A date or a time stands in front of the name, and maybe a word that the app does not know, as in
// "14/01/27, 9:05 Uhr - Asha: Hi". "15/01/2027 9:30 with Asha: lunch" is a line of a plan.
const endsHeader =
  /(?:\d|(?<!\p{L})[ap]\.? ?m|\d[:.]\d+ ?[\p{L}\p{M}.]{1,12} *[-–—\])])[^\p{L}\p{M}\d+]*$/u;
// A date, a time and the end of a header with a word in between that the app does not know:
// "[2027/1/14 晚上9:05:10] Ben: Me!" and "14/01/27, 906 pm - Tara: in". The date has the form of the other headers.
const unreadHeader = pattern(
  String.raw`^(?:\[ ?(${date}|${shortDate})|(${date}))[ ,،]{1,3}(?!${time}(?: ?\]| +[-–] ))` +
    String.raw`[^\d:\]]{0,8}\d{1,2}[:.]?\d{2}(?:[:.]\d{2})?[^\]:]{0,8}(?:\]| [-–] )[^:]{1,72}:`,
);
// "1. 10.30 am - Asha: welcome speech" is an item of a list. Only "14. 1. 2027" is a date.
const listNumber = /^\(?\d{1,2}[.)] +(?!\d{1,2}\. )/u;
// Something stands in front of a header: "> 14/01/27, 9:05 pm - Asha: Hi", "3. [9:05 pm, 14/01/2027] Asha: Hi"
// and "[Thu 14/01/27, 9:05 pm] Asha: Hi".
const inFront = /^(?:\d{1,2}[.)] +|[^\p{L}\p{M}\d]{1,4}|\p{L}{2,9}[.,]? +){1,3}?(?=\[?\d)/u;
// What the readable headers of a chat show.
type Known = {
  writers: Set<string>;
  stamps: Set<string>;
  // The forms of the headers and of their dates.
  styles: Set<string>;
  dates: Set<string>;
  copied: boolean;
  none: boolean;
};
// The damaged header of another person's message must not join the message before
// it. It has the date and the time as in the other headers of the chat, or a date and
// the name of somebody who writes in it. Any other dated line belongs to the message,
// such as "15 Jan 2027 Goa: reach by 11".
function isDamaged(line: string, chat: () => Known, isInPlace: (header: Header) => boolean) {
  const text = ordinary(line);
  const behind = text.replace(inFront, '');
  const inner = behind === text ? undefined : (readHeader(behind, behind) ?? readHeader('[' + behind, behind));
  if (inner?.author && chat().writers.has(nameKey(inner.author)) && isInPlace(inner))
    if (inner.style.startsWith('[') || chat().styles.has(inner.style)) return true;
  if (!startsDated.test(text) || listNumber.test(text)) return false;
  const start = leadingDate.exec(text)?.[0] ?? '';
  // "2 rooms 4500 Ben: advance" has no month.
  const [, word] = /^\[? ?\d{1,2}\.?[ /-](?:de )?([\p{L}\p{M}]{3,12})/u.exec(text) ?? [];
  if (word && !monthNumber(word) && !header.test(text)) return false;
  const rest = text.slice(start.length);
  const name = rest.slice(0, Math.max(0, rest.search(senderEnd)));
  const { writers, stamps, dates, copied, none } = chat();
  const head = nameKey(start + name);
  if ([...writers].some((w) => head.endsWith(w) && endsHeader.test(head.slice(0, -w.length)))) return true;
  if (!/\p{L}|^\+\d/u.test(name) || isHeading(name)) return false;
  const [, short, whole] = unreadHeader.exec(text) ?? [];
  if (dates.has(formOf(short ?? whole ?? ''))) return true;
  // Without a readable header any of these lines can be one.
  return none || stamps.has(stampOf(start)) || isMachineMade(start) || (copied && clockOnly.test(start));
}

// Headers of the chat have the form of the first one, or a bracket, which nobody types. Copied text and a
// second phone can add other forms: see `fits` below.
function usualStyles(named: Header[]) {
  return new Set(named.filter((h) => h.style === named[0]!.style || /^\W/u.test(h.style)).map((h) => h.style));
}

type Block = { line: number; lines: string[]; header?: Header };
// Split a chat at its headers. A block without a header starts with a damaged one.
export function splitChat(content: string) {
  const raw = content.split(/\r\n?|\n/u);
  const lines = raw.map((line) => line.replace(hidden, ''));
  const headers = lines.map((line, i) => readHeader(line.trimStart(), raw[i]!));
  const named = headers.flatMap((h) => (h?.author ? h : []));
  // In some copies every message has the mark. Then it says nothing.
  if (named.every((h) => h.marked)) for (const h of named) h.marked = false;
  const usual = usualStyles(named);
  // The message in the usual form before and after each line.
  const next: (Header | undefined)[] = [];
  const last: (Header | undefined)[] = [];
  const isUsual = (i: number) => headers[i]?.author && usual.has(headers[i]!.style);
  for (let i = 1; i < lines.length; i++) last[i] = isUsual(i - 1) ? headers[i - 1] : last[i - 1];
  for (let i = lines.length - 1; i-- > 0; ) next[i] = isUsual(i + 1) ? headers[i + 1] : next[i + 1];
  // One phone always writes its dates in the same way, so 1/14/27 shows how to read 1/8/27.
  const monthFirst = new Set(headers.flatMap((h) => (h && h.dmy.month > 12 ? h.style : [])));
  const minutes = ({ dmy, mdy, time, style }: Header, year: number) => {
    const { day, month } = monthFirst.has(style) ? mdy : dmy;
    return (((year * 12 + month) * 31 + day) * 24 + (time?.[0] ?? 0)) * 60 + (time?.[1] ?? 0);
  };
  const isInOrder = (a?: Header, b?: Header) => {
    if (!a?.time || !b?.time) return true;
    const [first = 0, second = 0] = [a.year ?? b.year, b.year ?? a.year];
    return minutes(a, first) <= minutes(b, second);
  };
  // "14/01/27, 9:40pm - Esha: in" from a second phone fits between its neighbours. The time of a plan
  // such as "15/01/2027 9:30 - Baga: beach" runs ahead of the next message, and a list of expenses is older.
  const fits = (i: number) => {
    const header = headers[i]!;
    if (isHeading(header.author!) || isStamped(header.author!)) return false;
    return isInOrder(last[i], header) && isInOrder(header, next[i]);
  };
  // "15/01/2027, 10:00 - 11:00 Registration: hall A" names no person.
  const isMessage = headers.map(
    (h, i) => !!h?.author && !/^\d{1,2}[:.]\d\d(?!\d)/u.test(h.author) && (usual.has(h.style) || fits(i)),
  );
  // The clock of a second phone can be ahead. An answer or a question shows that lines in its form are messages.
  for (let i = 0, end = 0; i < headers.length; i = Math.max(end, i + 1)) {
    const form = headers[i]?.author && !isMessage[i] ? headers[i]!.style : undefined;
    for (end = i; form && headers[end]?.author && headers[end]!.style === form; end++);
    if (headers.slice(i, end).some((h) => isSaid(h!.text)))
      for (let n = i; n < end; n++) isMessage[n] ||= !isHeading(headers[n]!.author!) && !isStamped(headers[n]!.author!);
  }
  const styles = new Set(headers.flatMap((h, i) => (isMessage[i] ? h!.style : [])));
  // "25/12/2027 10:00 - Bus leaves" is no notice if the headers of all messages look different.
  // "25/12/2027 10:00 - 11:00 Breakfast" is never one.
  const isPlan = ({ author, style, text }: Header) =>
    styles.size > 0 &&
    author !== '' &&
    (!styles.has(style) || (author === undefined && /^\d{1,2}[:.]\d\d/u.test(text)));
  // An iPhone marks its notices and puts the name of the group in front. The group is no writer.
  const authors = new Set(headers.flatMap((h, i) => (isMessage[i] && !h!.marked ? h!.author! : [])));
  // A name also counts without a sign in front, such as the "~" of an unknown contact.
  const writers = new Set(
    [...authors].flatMap((name) => [name, name.replace(/^[^\p{L}\p{M}+]+(?=.)/u, '')]).map(nameKey),
  );
  // Few chats have dated lines inside their messages.
  let known: Known | undefined;
  const chat = () =>
    (known ??= {
      writers,
      stamps: new Set(
        lines.flatMap((line, i) =>
          headers[i]?.author && styles.has(headers[i].style) ? stampOf(line.trimStart()) || [] : [],
        ),
      ),
      styles,
      dates: new Set(headers.flatMap((h) => (h?.author && styles.has(h.style) ? formOf(h.date) : []))),
      copied: named.some((h) => h.copied && !h.telegram),
      none: !named.length,
    });
  const before: string[] = [];
  const blocks: Block[] = [];
  for (const [i, line] of lines.entries()) {
    const header = headers[i];
    const starts = header
      ? !isPlan(header) && (!header.author || isMessage[i] || writers.has(nameKey(header.author)))
      : isDamaged(line.trimStart(), chat, (h) => isInOrder(last[i], h) && isInOrder(h, next[i]));
    if (starts)
      blocks.push({ line: i + 1, lines: [line], header });
    else (blocks.at(-1)?.lines ?? before).push(line);
  }
  return { before, blocks, writers };
}

// The text of a message, or nothing for a notice, removed media, a deleted
// message, a call and a poll in another language.
export function messageText({ header, lines }: Block) {
  if (!header?.author) return '';
  const tidy = (text: string) => text.trim().replace(edited, '').trimEnd();
  const below = lines.slice(1).join('\n');
  if (header.marked && !below.trim() && !/^\S+ ?:\s|https?:/u.test(header.text)) return '';
  // Attachment headers can have a real caption on the next line.
  const text = tidy((isOwn(tidy(header.text), media) ? '' : header.text) + '\n' + below);
  return isOwn(text, removed, notice, encryptedNotice) || foreignPoll.test(text.normalize('NFC')) ? '' : text;
}
export const isForeignPoll = (block: Block) =>
  foreignPoll.test([block.header?.text, ...block.lines.slice(1)].join('\n').trim());

export function parseWhatsApp(content: string): Chat {
  const { before, blocks } = splitChat(content);
  const unsupported = (line: number): never => {
    throw new Error('Unsupported WhatsApp header on line ' + line + '. Check the export format or provide JSON.');
  };
  const stray = before.findIndex((line) => line.trim());
  if (stray >= 0) unsupported(stray + 1);
  const messages: Chat['messages'] = [];
  let total = 0;
  for (const block of blocks) {
    if (!block.header?.time || block.header.author === '') unsupported(block.line);
    const text = messageText(block);
    if (!text) continue;
    total += text.length;
    if (messages.length >= MAX_MESSAGES || total > MAX_TEXT)
      throw new Error('Select up to ' + MAX_MESSAGES + ' messages with up to ' + MAX_TEXT + ' text characters.');
    const id = 'm' + String(messages.length + 1).padStart(3, '0');
    const parsed = chatSchema.shape.messages.element.safeParse({ id, author: block.header!.author, text });
    if (!parsed.success)
      throw new Error(
        'Invalid WhatsApp author or message length on line ' + block.line + '. A name can have 72 characters, a message 1,200.',
      );
    messages.push(parsed.data);
  }
  if (!messages.length) throw new Error('No WhatsApp messages found. Use a text export without media.');
  return { messages };
}

/** The text of a file, or nothing if its encoding is unknown. Older Windows
 * editors save UTF-16. Only such a text has many zero bytes. */
export function readText(bytes: Uint8Array) {
  const mark = bytes[0]! * 256 + bytes[1]!;
  const start = bytes.subarray(0, 1000);
  const wide = start.filter((byte) => byte === 0).length > start.length / 20;
  const little = mark === 0xfffe || (mark !== 0xfeff && wide && start.indexOf(0) % 2 === 1);
  const encoding = little ? 'utf-16le' : mark === 0xfeff || wide ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
