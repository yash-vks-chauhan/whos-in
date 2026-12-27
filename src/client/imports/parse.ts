import { z } from 'zod';
import { historyMessage } from '../../chat.js';
import {
  dayOrName,
  answer,
  firstPerson,
  isDayName,
  isSaid,
  hasUnknownHeader,
  isExportedPoll,
  isForeignPoll,
  isHeading,
  isPlanLine,
  isStamped,
  messageText,
  nameKey,
  readText,
  senderEnd,
  splitChat,
  type Header,
} from '../../whatsapp.js';

export class ImportError extends Error {}
// The file has several chats. Offer their names and pass the number as `thread`.
export class ChatChoice extends ImportError {
  constructor(readonly chats: { thread: number; name: string; messages: number }[]) {
    super(`This Telegram file has ${chats.length} chats. Select one with --thread N (1 to ${chats.length}).`);
  }
}
export const platforms = ['whatsapp', 'telegram', 'instagram', 'messenger', 'paste', 'screenshot'] as const;
export type Platform = (typeof platforms)[number];
export const formats = ['auto', ...platforms] as const;
export type DateOrder = 'dmy' | 'mdy';
export interface ImportOptions {
  format?: (typeof formats)[number];
  dateOrder?: DateOrder;
  thread?: number;
  // The time zone of the phone, such as Asia/Kolkata, for times without one. The default is UTC.
  zone?: string;
  // Names of people that the caller knows. In typed text they are never taken for a note.
  people?: string[];
  // In pasted text, lines from other chats can follow a message.
  pasted?: boolean;
}
const ocrSchema = z
  .array(
    z.object({
      text: z.string(),
      confidence: z.number().min(0).max(1),
      cropped: z.boolean().optional(),
    }),
  )
  .min(1)
  .max(20_000);
export type OCRLine = z.infer<typeof ocrSchema>[number];
export type Source = {
  platform: Platform;
  records: RecordLine[];
  warnings: string[];
  // Sentences for the organizer. They contain no names and no text of the chat.
  notes?: string[];
  // How the numeric dates of a text were read.
  dateOrder?: DateOrder;
  namespace?: string;
};
type RecordLine = {
  author?: string;
  speakerId?: string;
  text: string;
  at?: string;
  nativeId?: string;
  parent?: string;
  skip?: string;
  check?: string;
  confidence?: number;
  cropped?: boolean;
};
const fail = (message: string): never => {
  throw new ImportError(message);
};

function splitSender(text: string) {
  const split = text.search(senderEnd);
  const author = text.slice(0, split).trim();
  // "Venue: ..." and "9:30: ..." do not name a person. Keep the whole line for a check.
  if (split <= 0 || split > 72 || isStamped(author) || isHeading(author)) return { text };
  return { author, text: text.slice(split + 1).trim() };
}
export function ocrSource(lines: OCRLine[]): Source {
  const result = ocrSchema.safeParse(lines);
  if (!result.success) return fail('No valid OCR lines to review.');
  return {
    platform: 'screenshot',
    warnings: ['verify-lines-and-senders', 'no-reply-links'],
    records: result.data.map(({ text, confidence, cropped }) => ({
      ...splitSender(text),
      confidence,
      cropped,
      check: cropped ? 'cropped' : confidence < 0.8 ? 'low-confidence' : 'verify-ocr',
    })),
  };
}

export const decodeText = (bytes: Uint8Array) =>
  readText(bytes) ??
  fail('This text file has an unknown encoding. Open it in a text editor and save it as UTF-8.');

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
// Turn the time on a clock in this zone into the exact moment.
function zoneReader(zone?: string) {
  if (!zone) return (shown: number) => shown;
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
  } catch {
    return fail('Unknown time zone. Use a name such as Asia/Kolkata.');
  }
  const offset = (at: number) => {
    const [, sign, h, m] = /GMT([+-])(\d+):(\d+)/u.exec(clock.format(at)) ?? [];
    return h ? (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m)) * MINUTE : 0;
  };
  // The offsets shortly before and after a day differ only when the clock changes.
  const days = new Map<number, [number, number]>();
  return (shown: number, previous = -Infinity) => {
    const day = Math.floor(shown / DAY) * DAY;
    if (!days.has(day)) days.set(day, [offset(day - DAY), offset(day + 2 * DAY)]);
    const [early, late] = days.get(day)!.map((change) => shown - change) as [number, number];
    if (early === late) return early;
    const possible = [early, late].filter((at) => at + offset(at) === shown);
    // In autumn an hour comes twice: keep the messages in order. In spring an hour is missing.
    return possible.find((at) => at >= previous) ?? possible[0] ?? early;
  };
}

// A review cannot store a year such as 57000. Such a row has no usable time.
function isoMoment(at: number) {
  const date = new Date(at);
  const year = date.getUTCFullYear();
  return year > 0 && year < 10_000 ? date.toISOString() : undefined;
}

// Order by time. A row without a time stays behind the row before it in its source.
export function orderByTime<T extends { at?: string | null }>(
  rows: T[],
  sourceOf: (row: T) => string = () => '',
) {
  const clock = new Map<string, number>();
  for (const row of rows)
    if (row.at && !clock.has(sourceOf(row))) clock.set(sourceOf(row), Date.parse(row.at));
  let latest = 0;
  return rows
    .map((row) => {
      const time = row.at ? Date.parse(row.at) : (clock.get(sourceOf(row)) ?? latest);
      clock.set(sourceOf(row), time);
      latest = Math.max(latest, time);
      return { row, time };
    })
    .sort((a, b) => a.time - b.time)
    .map(({ row }) => row);
}

const otherOrder: Record<DateOrder, DateOrder> = { dmy: 'mdy', mdy: 'dmy' };
export const orderName = { dmy: 'day / month / year', mdy: 'month / day / year' };
function dayOf(header: Header, order: DateOrder, year = header.year ?? 2024) {
  const { day, month } = header[order];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.valueOf() : undefined;
}
function isAmbiguous(header: Header) {
  const [a, b] = [dayOf(header, 'dmy'), dayOf(header, 'mdy')];
  return a !== undefined && b !== undefined && a !== b;
}
const inWords = (at: number, year = true) =>
  new Date(at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  });

// One file has one date order. A date such as 12/28/26 decides it for all lines.
function readOrder(
  headers: Header[],
  chosen: DateOrder | undefined,
  notes: string[],
): { order: DateOrder; unclear?: boolean; warning?: string } {
  const only = (order: DateOrder) =>
    headers.filter((h) => dayOf(h, order) !== undefined && dayOf(h, otherOrder[order]) === undefined);
  const proof = { dmy: only('dmy'), mdy: only('mdy') };
  const main = proof.mdy.length > proof.dmy.length ? 'mdy' : 'dmy';
  const [most, few] = [proof[main], proof[otherOrder[main]]];
  // A few contrary dates can be typed lines. They are marked for a check.
  if (most.length > few.length * 10) {
    if (chosen && chosen !== main)
      notes.push(
        `The chosen date order is ${orderName[chosen]}, but ${most[0]!.date} can only be ${orderName[main]}. ` +
          'All dates were read that way.',
      );
    return { order: main };
  }
  if (most.length) {
    notes.push(
      `This chat has dates in two orders, such as ${most[0]!.date} and ${few[0]!.date}. Check the dates.`,
    );
    return { order: chosen ?? main, unclear: !chosen };
  }
  const example = headers.find(isAmbiguous);
  if (!example) return { order: chosen ?? 'dmy' };
  // An export is in time order. With the wrong date order its days run backwards.
  const isBackwards = (order: DateOrder) => {
    const days = headers.flatMap((h) => (h.author && dayOf(h, order)) || []);
    return days.some((day, i) => i > 0 && day < days[i - 1]!);
  };
  const other = otherOrder[chosen ?? 'dmy'];
  const better = !isBackwards(other) && isBackwards(chosen ?? 'dmy');
  if (chosen) {
    if (better)
      notes.push(
        `The messages are in time order only if the dates are ${orderName[other]}. Check the date order.`,
      );
    return { order: chosen };
  }
  const order = better ? other : 'dmy';
  notes.push(
    `The date order is not clear. ${example.date} was read as ${inWords(dayOf(example, order)!, Boolean(example.year))}. ` +
      'If this is wrong, choose the other date order and import again.',
  );
  return { order, warning: 'ambiguous-day-month-default-' + order };
}

// Messages copied on an Android phone have no year. Take the year that brings
// them next to the other messages, or the last one that is not in the future.
function guessDay(header: Header, order: DateOrder, near?: number) {
  const latest = Date.now() + DAY;
  const year = new Date(near ?? latest).getUTCFullYear();
  const days = Array.from({ length: 9 }, (_, i) => dayOf(header, order, year - 4 + i) ?? []).flat();
  if (near === undefined) return days.filter((day) => day <= latest).at(-1);
  return days.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0];
}

// "Bowling time", "Dinner plan" and "Movie tickets" say what a note is about.
const noteWord =
  /^.+ (?:time|timings?|date|place|venue|location|address|tickets?|fees?|cost|price|rate|charges|entry|menu|plan|budget|slot|teams?|list|rules|link|details?|info)$/u;
// "Cara: called me, she is in" and "Dev: no" as the last lines. "Music: Dev" belongs to a plan.
function typedAnswers(lines: string[], writer: string) {
  let first = lines.length;
  while (first > 1) {
    const { author, text } = splitSender(lines[first - 1]!.trimStart());
    if (!author || nameKey(author) === writer || !(isSaid(text) || /(?<!\p{L})(?:she|he|they|called|told|says?|is (?:in|out))(?!\p{L})/iu.test(text))) break;
    first--;
  }
  return first < lines.length ? first : -1;
}
// "Lunch today? rahul? cara?" speaks to people.
const called = /(?<=^|[.?!,;？]\s*)[\p{L}\p{M}]+\s*(?=[?？])/gu;
// A typed name needs a check if another message has it in small letters. "Bowling: 6 pm" can be a
// note. So can the name of a day or a month: "May: Goa". Whoever answers, says "I" or "me", writes
// twice, is tagged or asks before anybody used the word is a person.
function checkNames(rows: RecordLine[], people: string[]) {
  const known = new Set(people.flatMap((name) => [nameKey(name), nameKey(name).split(' ')[0]!]));
  const trim = /^[^\p{L}\p{M}]+|[^\p{L}\p{M}\d]+$/gu;
  const names = rows.map(({ author = '' }) => nameKey(author).replace(trim, ''));
  const count = new Map<string, number>();
  for (const name of names) count.set(name, (count.get(name) ?? 0) + 1);
  // "Bowling: ₹300 per game" gives details, "Bowling: me, Ben, Cara" is a list.
  const isNote = (text: string) =>
    /^\W*(?:₹|rs\b|\d)|(?<!\p{L})(?:fees?|cost|price|rent|fare|per (?:head|person|game))(?!\p{L})/iu.test(text) ||
    /^me\s*,\s*[\p{L}\p{M}]+\s*(?:,|and\b|&)/iu.test(text);
  const speakers = new Set(names.filter((_, n) => !isNote(rows[n]!.text)));
  // "P3" is no word. A script without capital letters does not show the difference.
  const single = [...names.entries()].filter(
    ([i, name]) =>
      /^\D*\p{Ll}\D*$/u.test(name) &&
      !/^(?:i|me|you)$/u.test(name) &&
      (count.get(name) === 1 || !speakers.has(name)) &&
      !known.has(name) &&
      !rows[i]!.check &&
      (!speakers.has(name) || !firstPerson.test(rows[i]!.text)),
  );
  const texts = rows.map(({ text }) => text.replace(called, ''));
  // Thousands of lines with ever new names are no conversation.
  if (single.length * rows.length > 500_000 || single.length * texts.join('').length > 300_000_000) return;
  for (const [i, name] of single) {
    // "Bowling (Fri)" and "Bowling time" are about bowling.
    const topic = name.replace(/\s*\(.*$/u, '').replace(noteWord, (all) => all.slice(0, all.lastIndexOf(' ')));
    const whole = (text: string) =>
      `(?<![\\p{L}\\p{M}@])${text.replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&')}(?![\\p{L}\\p{M}])`;
    // "Rahul: yes" is an answer, also after "me and rahul". "Pool: yes" after "a villa with a pool" is none.
    // "Bowling: 8 people max" gives a number, "Mon Das: 2 seats" is a person.
    const answers = answer.test(rows[i]!.text) && (name.includes(' ') || !/^\d/u.test(rows[i]!.text));
    const word = new RegExp((answers ? '(?<![\\p{L}\\p{M}])(?:an?|the|our|any|some|this|that) ' : '') + whole(topic), 'u');
    // In "ben: starter" all names are written small, so small letters show nothing.
    const uses = /\p{Lu}/u.test(rows[i]!.author!)
      ? texts.flatMap((text, n) => (names[n] !== name && text.includes(topic) && word.test(text) ? n : []))
      : [];
    const asks = /[?？]/u.test(rows[i]!.text) && uses.every((n) => n > i);
    if (noteWord.test(name) || (!asks && (uses.length || (!answers && dayOrName(name))))) rows[i]!.check = 'verify-paste';
  }
}
function plainRows(lines: string[], people: string[] = []) {
  const rows: RecordLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trimStart();
    if (!line) continue;
    let entry = splitSender(line);
    // "Jun: yes" and "Thu: count me in" are answers of people. "Meet: yes" can be one.
    const [, word = '', said = ''] = entry.author ? [] : (/^(\p{L}+): *(.+)$/u.exec(line) ?? []);
    const answers = isSaid(said);
    if (answers) entry = { author: word, text: said };
    while (lines[i + 1] && /^\s/u.test(lines[i + 1]!)) entry.text += '\n' + lines[++i]!.trim();
    // "Fri: 3 people" counts, "Venue: ?" asks.
    const unclear = !entry.author || !entry.text || (answers && (!isDayName(word) || /^\d|[?？]/u.test(said)));
    rows.push({ ...entry, check: unclear ? 'verify-paste' : undefined });
  }
  checkNames(rows, people);
  return rows;
}

// A text file does not show where a message ends. A line that was typed or pasted
// inside a message can look like a message from another person. Its time often runs
// backwards: mark such lines, or the few lines that are far ahead of all others.
type Timed = { row: RecordLine; header: Header; at: number };
function checkOrder(rows: Timed[], notes: string[], copied: boolean) {
  const few = 3;
  const many = 10;
  const most = 50;
  const styles = new Map<string, number>();
  for (const { header } of rows) styles.set(header.style, (styles.get(header.style) ?? 0) + 1);
  const usual = Math.max(...styles.values());
  const odd: RecordLine[] = [];
  const mark = (list: Timed[]) => {
    for (const { row, header } of list)
      if (!row.check && (!row.skip || header.author === undefined)) odd.push(row);
  };
  // A plan has later times, but in copied text nobody types a whole header in the form of the chat.
  const markPlan = (list: Timed[]) =>
    mark(list.filter(({ header }) => !copied || !header.copied || styles.get(header.style) !== usual));
  // In text copied in two goes, the later part of the chat can stand first. Then two or more messages in
  // the same form are older than everything before them, and the chat does not go on behind them. One older
  // message, or lines with another form of header, can also be pasted from another chat.
  let [oldest, newest, last] = [Infinity, -Infinity, -Infinity];
  const isOldest = rows.map(({ at }) => {
    const older = at < oldest;
    oldest = Math.min(oldest, at);
    return older;
  });
  const before = rows.map(({ at }) => {
    const highest = newest;
    newest = Math.max(newest, at);
    return highest;
  });
  const goesOn: boolean[] = [];
  for (let n = rows.length; n-- > 0; ) {
    last = Math.max(last, rows[n]!.at);
    goesOn[n] = last > before[n]!;
  }
  const startsPart = (n: number, end: number) =>
    copied &&
    isOldest[n] &&
    !goesOn[n] &&
    rows[n]!.header.style === rows[0]!.header.style &&
    rows.slice(n + 1, end).some(({ at }) => at >= rows[n]!.at);
  let above: Timed[] = [];
  for (let i = 0; i < rows.length;) {
    let kept = above.length;
    while (kept && above[kept - 1]!.at - rows[i]!.at > MINUTE) kept--;
    if (kept === above.length) {
      above.push(rows[i++]!);
      continue;
    }
    const top = above.at(-1)!;
    let end = i;
    while (end < rows.length && end - i <= many && top.at - rows[end]!.at > MINUTE) end++;
    if (startsPart(i, end)) {
      above = [rows[i++]!];
      continue;
    }
    for (let n = i + 1; n < end; n++) if (startsPart(n, end)) end = n;
    const behind = end - i;
    // The first message of a chat cannot be a line inside another message.
    const ahead = kept ? above.length - kept : Infinity;
    // A pasted conversation can be longer. After it the chat goes on in time order.
    const pasted = behind <= few || (behind <= many && end < rows.length && ahead > few);
    if (pasted && styles.get(top.header.style) === usual) {
      mark(rows.slice(i, end));
      // The chat ends here, so it is not clear which of the lines are typed.
      if (end === rows.length && ahead <= few) markPlan(above.slice(kept));
      i = end;
    } else if (ahead <= few) {
      markPlan(above.splice(kept));
    } else {
      // Two parts of a chat stand in the wrong order.
      mark([rows[i]!]);
      above = [rows[i++]!];
    }
  }
  if (odd.length <= most)
    for (const row of odd) Object.assign(row, { skip: undefined, check: 'time-out-of-order' });
  else
    notes.push(
      `The times of ${odd.length.toLocaleString('en-US')} messages run backwards. ` +
        'All messages were sorted by time. Check their order.',
    );
}

const writtenMessage = historyMessage.pick({ author: true, text: true });
function textSource(content: string, options: ImportOptions): Source {
  const { before, blocks, writers } = splitChat(content);
  const lines = [...before, ...blocks.flatMap((b) => b.lines)];
  const headers = blocks.flatMap((b) => b.header ?? []);
  const senders = headers.filter((h) => h.author !== undefined);
  // "Asha: Goa plan", "15/01/2027 9:30 - Baga: beach" and "Ben: Me!" are typed lines with a plan in between.
  const isTyped = (line: string) => !!splitSender(line.trimStart()).author;
  // Below the title of an exported chat people ask and answer, and some messages follow each other quickly.
  const minute = ({ dmy, time: [h, m] = [0, 0, 0] }: Header) => ((dmy.month * 31 + dmy.day) * 24 + h) * 60 + m;
  const isChat = senders.some(
    (h, i) => isSaid(h.text) || (i > 0 && Math.abs(minute(h) - minute(senders[i - 1]!)) < 5),
  );
  if (
    options.format !== 'whatsapp' &&
    senders.length &&
    senders.every((h) => /^\w/u.test(h.style)) &&
    before.some(isTyped) &&
    !isChat
  )
    return { platform: 'paste', warnings: ['no-reply-links'], records: plainRows(lines, options.people) };
  if (!senders.length) {
    const names = lines.map((line) => line.slice(0, Math.max(0, line.search(senderEnd)))).filter(Boolean);
    // A header has a sign in front of the name, or a second colon behind it: "14/01/27, 9:05:10 PM: Asha: Hi".
    // "15/01 9:30 Baga: beach" is a line of a plan.
    const oldForm = /^[^:]*\d:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?: +[^:\d][^:]{0,60}: /iu;
    const unknown =
      names.filter((name) => hasUnknownHeader(name) && /\]| [-–—] /u.test(name) && !isPlanLine(name + ':')).length ||
      lines.filter((line) => oldForm.test(line) && hasUnknownHeader(line.slice(0, 40))).length;
    if (unknown > 1 && unknown > names.filter((name) => !isStamped(name) && !isHeading(name)).length)
      return fail(
        'The app cannot read the dates in this chat. Start each message like this: [14/01/2027, 21:05] Asha: Hello',
      );
    const plain = !blocks.length || lines.some((line) => splitSender(line.trimStart()).author);
    if (plain && options.format !== 'whatsapp')
      return { platform: 'paste', warnings: ['no-reply-links'], records: plainRows(lines, options.people) };
  }

  const warnings = new Set(['no-reply-links']);
  const notes: string[] = [];
  if (headers.length && !options.zone) warnings.add('unzoned-times-as-utc');
  const form = senders.find((h) => h.author)?.style;
  // "15/01/2027 9:30 - Baga: beach" does not decide how the dates of the chat are read.
  const ofChat = headers.filter((h) => h.style === form || /^\W/u.test(h.style));
  const { order, warning, unclear } = readOrder(ofChat.length ? ofChat : headers, options.dateOrder, notes);
  if (warning) warnings.add(warning);
  const records: RecordLine[] =
    options.format === 'whatsapp'
      ? before.flatMap((line) => (line.trim() ? { text: line.trimStart(), check: 'unsupported-line' } : []))
      : plainRows(before, options.people);
  // Lines such as "Asha: ..." stand between the copied messages. "Goa gang: our chat" is only a title.
  const mixed = records.some((row) => row.author && (isSaid(row.text) || !headers.length));
  if (headers.length) for (const row of records) if (!isSaid(row.text)) row.check ??= 'verify-paste';
  const timed: Timed[] = [];
  const count = new Map<string, number>();
  for (const { author } of senders) count.set(nameKey(author!), (count.get(nameKey(author!)) ?? 0) + 1);
  const toMoment = zoneReader(options.zone);
  const usual = new Set(senders.flatMap((h) => (h.author && h.style === form ? nameKey(h.author) : [])));
  const end = blocks.reduce((last, b) => (b.header?.author && b.header.style === form ? b.line : last), 0);
  let day = headers.flatMap((h) => (h.year === undefined ? [] : (dayOf(h, order) ?? [])))[0];
  let previous: number | undefined;
  for (const { header, ...block } of blocks) {
    if (!header) {
      records.push({ text: block.lines.join('\n').trim(), check: 'unsupported-line' });
      continue;
    }
    // In copied text the next line can be the answer of another person. If every message has a header,
    // only the name of another writer of this chat says so. Any other name is part of the message.
    const poll = isForeignPoll({ ...block, header });
    const loose = !poll && (mixed || options.pasted || header.copied);
    const self = nameKey(header.author ?? '');
    const next = block.lines.findIndex((line, i) => {
      const name = loose && i > 0 && /^\S/u.test(line) && nameKey(splitSender(line).author ?? '');
      return name && (mixed || (name !== self && writers.has(name)));
    });
    // A header follows every copied message except the last one. Answers that came later can be typed below it.
    const below = loose && !mixed && next < 0 && block.line === blocks.at(-1)!.line && typedAnswers(block.lines, self) > 0;
    const own = { ...block, header, lines: mixed && next > 0 ? block.lines.slice(0, next) : block.lines };
    const raw = own.lines.join('\n').trimStart();
    // "15/01/2027 9:30 - Baga: beach" is a message from another app or a line of a plan. Nobody types
    // a header with a bracket.
    const odd =
      header.style !== form &&
      /^\w/u.test(header.style) &&
      (count.get(self) === 1 || (block.line > end && !usual.has(self))) &&
      !isSaid(header.text);

    const fits = dayOf(header, order) !== undefined;
    const reading = fits ? order : otherOrder[order];
    const date = header.year === undefined ? guessDay(header, reading, day) : dayOf(header, reading);
    let at: string | undefined;
    if (date !== undefined && header.time) {
      const [h, m, s] = header.time;
      previous = toMoment(date + ((h * 60 + m) * 60 + s) * 1000, previous);
      at = isoMoment(previous);
      day = date;
    }
    if (date !== undefined && header.year === undefined && !warnings.has('missing-year')) {
      warnings.add('missing-year');
      notes.push(`Some dates have no year. ${header.date} was read as ${inWords(date)}. Check the year.`);
    }

    let text = messageText(own);
    let skip = 'system-media-or-deleted';
    // Telegram Desktop writes lines in brackets above the text.
    const forwarded = header.telegram && text.startsWith('[Forwarded from ');
    if (header.telegram) {
      text = text.replace(/^\[In reply to .+\](?:\n|$)/u, '').replace(/^\[ .+ \](?:\n|$)/u, '');
      if (!text) skip = 'media-only';
    }
    const check = !at
      ? 'invalid-date'
      : !fits || (unclear && isAmbiguous(header))
        ? 'unclear-date'
        : (next > 0 && !mixed) || below
          ? 'another-name-inside'
          : forwarded
            ? 'forwarded-text'
            : odd
              ? 'verify-paste'
              : undefined;
    const message = writtenMessage.safeParse({ author: header.author, text });
    // A notice has one line only. With more lines, the header is in a form that the app does not know.
    const unread = !header.author && (header.author === '' || own.lines.slice(1).join('').trim());
    const row: RecordLine = message.success
      ? { ...message.data, at, check }
      : text || unread
        ? { at, text: raw, check: 'unsupported-line' }
        : next > 0 && !mixed
          ? { at, text: raw, check }
          : { at, text: raw, skip };
    if (message.success && text.length > 1200) warnings.add('long-post-use-local-history');
    if (poll || isExportedPoll(text)) warnings.add('aggregate-poll-no-voters');
    records.push(row);
    // An export starts with notices. The one about the start of the group can be older than the first.
    if (at && (header.author || timed.length)) timed.push({ row, header, at: Date.parse(at) });
    if (mixed && next > 0)
      records.push(
        ...plainRows(block.lines.slice(next)).map((entry) => ({ ...entry, check: 'verify-paste' })),
      );
  }
  checkOrder(timed, notes, options.pasted || headers.every((h) => h.copied));
  const chosen = options.format === 'auto' ? undefined : options.format;
  return {
    platform: chosen ?? (senders.length && senders.every((h) => h.telegram) ? 'telegram' : 'whatsapp'),
    records,
    warnings: [...warnings],
    ...(notes.length ? { notes } : {}),
    ...(headers.length ? { dateOrder: order } : {}),
  };
}

type Fields = Record<string, unknown>;
function fields(o: unknown): Fields {
  return o && typeof o === 'object' && !Array.isArray(o) ? (o as Fields) : {};
}
const list = (value: unknown) => (Array.isArray(value) ? value.map(fields) : []);
function str(value: unknown) {
  return typeof value === 'string' ? value : '';
}
function id(value: unknown) {
  return str(value) || (Number.isSafeInteger(value) ? String(value) : undefined);
}
function metaText(value: unknown) {
  const text = str(value);
  // Some Meta exports store UTF-8 bytes as Latin-1 code points.
  if (!/[^\x00-\x7F]/u.test(text) || /[^\x00-\xFF]/u.test(text)) return text;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (ch) => ch.charCodeAt(0)));
  } catch {
    return text;
  }
}
// Messenger and Instagram write notices, likes and calls as normal messages.
const metaLine =
  /^(?:liked a message|reacted .+ to your message|(?:the )?(?:(?:video|audio) )?(?:chat|call) ended)\.?$/iu;
const metaAction =
  /^(?:created the group|named the group .+|(?:changed|set) the (?:group|chat|theme|nickname|emoji|quick reaction)\b.*|(?:set|cleared) (?:his|her|their|your) (?:own )?nickname.*|(?:added|removed) .+ (?:to|from) the group|left the group|joined the (?:group|call|(?:video )?chat)|sent an? (?:attachment|photo|video|voice message|sticker|gif|link|(?:live )?location)|started an? (?:(?:audio|video) )?(?:call|chat)|(?:missed an? (?:(?:audio|video) )?(?:call|chat) from|called) .+|(?:unsent|pinned) a message)\.$/iu;
// "Cara sent a photo." in other languages. Such a line comes with the attachment.
const metaSent = /gesendet|envoyé|envió|enviou|inviato|mengirim|भेजा/iu;
function isMetaNotice(author: string, text: string, attachments: boolean) {
  const subject = [author, author.split(' ')[0]!, 'You'].find((name) => name && text.startsWith(name + ' '));
  if (!subject) return metaLine.test(text);
  const action = text.slice(subject.length + 1);
  return metaAction.test(action) || (attachments && metaSent.test(action));
}
function telegramPoll(poll: Fields) {
  const options = list(poll.answers).map(({ text, voters }) => {
    const votes = Number(voters) || 0;
    return 'OPTION: ' + str(text) + ' (' + votes + (votes === 1 ? ' vote)' : ' votes)');
  });
  return ['POLL:', str(poll.question), ...options].join('\n');
}

function jsonSource(data: unknown, options: ImportOptions): Source {
  let root = fields(data);
  const chats = fields(root.chats).list;
  const warnings = new Set<string>();
  if (Array.isArray(chats)) {
    if (chats.length > 1 && !(options.thread && options.thread <= chats.length))
      throw new ChatChoice(
        list(chats).map((chat, i) => ({
          thread: i + 1,
          name: str(chat.name) || (chat.type === 'saved_messages' ? 'Saved Messages' : 'Chat ' + (i + 1)),
          messages: list(chat.messages).length,
        })),
      );
    root = fields(chats[(options.thread ?? 1) - 1]);
    warnings.add('one-telegram-thread-selected');
  }
  if (!Array.isArray(root.messages)) return fail('Expected an exported conversation with a messages array.');
  const rows = root.messages.map(fields);
  let format = options.format;
  if (!format || format === 'auto') {
    if (
      Array.isArray(chats) ||
      rows.some((r) => 'from_id' in r || 'date_unixtime' in r || 'text_entities' in r || 'from' in r)
    )
      format = 'telegram';
    else if (rows.some((r) => 'sender_name' in r || 'timestamp_ms' in r || 'senderName' in r)) {
      format = 'messenger';
      warnings.add('meta-format-inferred');
    } else return fail('Cannot identify this JSON export. Specify telegram, instagram or messenger.');
  }
  if (format !== 'telegram' && format !== 'instagram' && format !== 'messenger')
    return fail('Invalid JSON platform.');
  const telegram = format === 'telegram';
  const namespace = id(telegram ? root.id : root.thread_path);
  // In a group with topics, every message is a reply to the notice that opened the topic.
  const topics = new Set(rows.filter((r) => r.action === 'topic_created').map((r) => id(r.id)));
  let reactions = 0;
  let cards = 0;
  let previous: number | undefined;
  const toMoment = zoneReader(options.zone);
  const isoTime = (r: Fields) => {
    const iso = str(r.date);
    const unzoned = r.timestamp_ms == null && r.date_unixtime == null && /T\d\d:\d\d(?::\d\d)?$/u.test(iso);
    const tick = Number(
      r.timestamp_ms ?? r.timestamp ?? (r.date_unixtime != null ? Number(r.date_unixtime) * 1000 : NaN),
    );
    const time = Number.isNaN(tick) ? Date.parse(iso + (unzoned ? 'Z' : '')) : tick;
    if (!isoMoment(time)) return undefined;
    if (unzoned && telegram && !options.zone) warnings.add('unzoned-times-as-utc');
    previous = unzoned ? toMoment(time, previous) : time;
    return isoMoment(previous);
  };
  const records = rows.map((r): RecordLine => {
    const nativeId = id(r.message_id ?? r.mid ?? r.id);
    const link = id(
      r.reply_to_message_id ?? fields(r.replied_to_message).message_id ?? fields(r.reply_to).message_id,
    );
    // The number of a message in another chat can also exist here. Do not link them.
    const peer = id(r.reply_to_peer_id);
    const elsewhere = link && peer && peer.replace(/^\D+/u, '') !== namespace;
    const parent = elsewhere ? peer + ':' + link : topics.has(link) ? undefined : link;
    const at = isoTime(r);
    for (const { count } of list(r.reactions)) reactions += Number(count) || 1;
    if (r.type === 'service' || r.is_unsent === true || r.isUnsent === true)
      return { nativeId, at, text: '', skip: 'service-or-unsent' };
    const author = telegram ? str(r.from) : metaText(r.sender_name ?? r.senderName);
    const raw = r.text ?? r.text_entities;
    const text = telegram
      ? r.poll
        ? telegramPoll(fields(r.poll))
        : Array.isArray(raw)
          ? raw.map((p) => str(p) || str(fields(p).text)).join('')
          : str(raw)
      : metaText(r.content ?? r.text);
    if (r.poll) warnings.add('aggregate-poll-no-voters');
    const attachments =
      ['photo', 'file', 'photos', 'videos', 'audio_files', 'sticker', 'share', 'files'].some((k) => r[k]) ||
      list(r.media).length > 0;
    const row = { author, text, at, nativeId, parent, speakerId: telegram ? id(r.from_id) : undefined };
    if (!telegram && ('call_duration' in r || isMetaNotice(author, text.trim(), attachments))) {
      if (/^(?:liked|reacted) /iu.test(text)) reactions++;
      return { ...row, skip: 'service-or-unsent' };
    }
    if (!text.trim() && (r.location_information || r.contact_information)) {
      cards++;
      return { ...row, skip: 'media-only' };
    }
    if (!text.trim() && attachments) return { ...row, skip: 'media-only' };
    if (
      !text.trim() ||
      !author ||
      (Array.isArray(raw) && raw.some((p) => typeof p !== 'string' && typeof fields(p).text !== 'string'))
    )
      return { ...row, check: 'verify-content-or-sender' };
    if (r.forwarded_from || r.forwarded_from_id) return { ...row, check: 'forwarded-text' };
    return row;
  });
  const notes: string[] = [];
  const left = [reactions && `reactions (${reactions})`, cards && `locations and contact cards (${cards})`];
  if (reactions || cards)
    notes.push(
      `Left out: ${left.filter(Boolean).join(', ')}. If one of them was an answer, ask that person.`,
    );
  if (topics.size > 1)
    notes.push(
      `This group has ${topics.size} topics. Their messages stand in one list. Check short answers.`,
    );
  if (!records.some((r) => r.parent)) warnings.add('no-reply-links');
  if (records.some((r) => !r.at)) {
    warnings.add('undated-preserve-file-order');
    // Meta files start with the newest message.
    const times = records.flatMap((r) => r.at ?? []);
    if (times.length && times[0]! > times.at(-1)!) records.reverse();
  }
  return {
    platform: format,
    namespace,
    warnings: [...warnings],
    records: orderByTime(records),
    ...(notes.length ? { notes } : {}),
  };
}

export function parseSource(content: string, options: ImportOptions = {}): Source {
  const text = content.replace(/^\ufeff/u, '');
  if (options.format === 'screenshot') return fail('Use a local image path or OCR lines for screenshots.');
  const json = text.trimStart().startsWith('{');
  if (
    options.format === 'whatsapp' ||
    options.format === 'paste' ||
    ((!options.format || options.format === 'auto') && !json) ||
    (options.format === 'telegram' && !json && splitChat(text).blocks.some((b) => b.header?.telegram))
  )
    return textSource(text, options);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail('Invalid export JSON. Choose a supported file or specify --format paste.');
  }
  return jsonSource(value, options);
}
