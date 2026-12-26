import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { isExportedPoll, parseWhatsAppRecord } from '../../whatsapp.js';

export class ImportError extends Error {}
export const platforms = ['whatsapp', 'telegram', 'instagram', 'messenger', 'paste', 'screenshot'] as const;
export type Platform = (typeof platforms)[number];
export const formats = ['auto', ...platforms] as const;
export interface ImportOptions {
  format?: (typeof formats)[number];
  dateOrder?: 'dmy' | 'mdy';
  thread?: number;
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
export type Source = { platform: Platform; records: RecordLine[]; warnings: string[]; namespace?: string };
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

export function readLocal(file: string, max = 20 * 1024 * 1024): string {
  try {
    if (file !== '-') {
      const stat = statSync(file);
      if (!stat.isFile() || stat.size > max) throw Error();
    }
    const buffer = readFileSync(file === '-' ? 0 : file);
    if (buffer.byteLength > max) throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return fail('Cannot read the local UTF-8 file. Check the path, permissions and size limit.');
  }
}

export function readImport(file: string, options: ImportOptions = {}): Source {
  const ext = extname(file).toLowerCase();
  const image =
    options.format === 'screenshot' ||
    ((!options.format || options.format === 'auto') &&
      ['.png', '.jpg', '.jpeg', '.heic', '.heif'].includes(ext));
  if (!image) return parseSource(readLocal(file), options);
  if (process.platform !== 'darwin')
    return fail('Local screenshot recognition requires macOS. Paste a transcription instead.');
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw Error();
    const script = fileURLToPath(new URL('vision.swift', import.meta.url));
    const recognize = (fast: boolean) =>
      execFileSync('/usr/bin/swift', [script, resolve(file), ...(fast ? ['--fast'] : [])], {
        encoding: 'utf8',
        timeout: fast ? 20_000 : 90_000,
        killSignal: 'SIGKILL',
        maxBuffer: 5_000_000,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: '/usr/bin:/bin', HOME: homedir(), TMPDIR: tmpdir() },
      });
    // A cold Vision model may miss the deadline. Retry only that case,
    // locally, with reduced language support and the same review rules.
    let transcript: string;
    try {
      transcript = recognize(false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ETIMEDOUT') throw error;
      const source = ocrSource(JSON.parse(recognize(true)));
      source.warnings.push('fast-ocr-after-timeout');
      return source;
    }
    return ocrSource(JSON.parse(transcript));
  } catch {
    return fail(
      'Could not read screenshot locally. Check Swift, the image format and resolution, or paste a transcription.',
    );
  }
}

function splitSender(text: string) {
  const split = text.search(/:(?:\s|$)/u);
  if (split <= 0 || split > 72) return { text };
  return { author: text.slice(0, split).trim(), text: text.slice(split + 1).trim() };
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

const stamp =
  /^\[?(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?(?:\]\s*(?:-\s+)?|\s+-\s+)(.*)$/iu;
const dateLike = /^\[?\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/u;
// Web and desktop copies can put the time before the date. Normalize only
// the header and leave the sender and body to the existing WhatsApp parser.
const timeFirst =
  /^(\[?)(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)(?:,\s*|\s+)(\d{1,4}[./-]\d{1,2}[./-]\d{1,4})(?=\]|\s+-\s+)/iu;
// Even an incomplete copied header must not attach a second speaker's words
// to the first. Leave ordinary times in a multiline itinerary alone.
const copiedBoundary =
  /^(?:\[\s*\d{1,2}[:.]|\d{1,2}:\d{1,2}(?::\d{1,2})?(?:\s*[ap]\.?m\.?)?(?:,\s*|\s+)\d{1,4}[./-])/iu;

// A timetable such as "9.30-10.00: Check-in" also resembles a date.
// Only relax the header boundary for adjacent, matching schedule entries.
// Keep broken message headers and possible sender delimiters in review.
const timeSlot =
  /^(?:[01]?\d|2[0-3])(?:[.:][0-5]\d)?\s*[-–—]\s*(?:[01]?\d|2[0-3])[.:][0-5]\d:\s+[^:\[\]\n]+$/u;
const datedBullet = /^(?:0?[1-9]|[12]\d|3[01])([./])(?:0?[1-9]|1[0-2])\1(?:\d{2}|\d{4})[,-]\s+[^:\[\]\n]+$/u;
function scheduleLine(lines: string[], index: number) {
  const line = lines[index]!.trimStart();
  const pattern = timeSlot.test(line) ? timeSlot : datedBullet.test(line) ? datedBullet : undefined;
  return pattern && [index - 1, index + 1].some((i) => pattern.test(lines[i]?.trimStart() ?? ''));
}

function dateTime(m: RegExpExecArray, order?: ImportOptions['dateOrder']) {
  const yearFirst = m[1]!.length === 4;
  const a = Number(m[1]),
    b = Number(m[2]),
    c = Number(m[3]);
  const mdy = b > 12 || (a <= 12 && order === 'mdy');
  const day = yearFirst ? c : mdy ? b : a;
  const month = yearFirst ? b : mdy ? a : b;
  const year = yearFirst ? a : c < 100 ? 2000 + c : c;
  const h = Number(m[4]),
    min = Number(m[5]),
    sec = Number(m[6] ?? 0);
  const hour = m[7] ? (h % 12) + (m[7].toLowerCase() === 'p' ? 12 : 0) : h;
  const d = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
  if (
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    h > (m[7] ? 12 : 23) ||
    (m[7] && h < 1) ||
    min > 59 ||
    sec > 59
  )
    return undefined;
  return d.toISOString();
}

function textSource(text: string, options: ImportOptions): Source {
  const lines = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, '').split(/\r\n?|\n/u);
  const whatsapp =
    options.format === 'whatsapp' ||
    (options.format !== 'paste' &&
      lines.some((raw) => {
        const line = raw.trimStart();
        return stamp.test(line) || copiedBoundary.test(line);
      }));
  const warnings = new Set(['no-reply-links']);
  const records: RecordLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trimStart();
    if (!line) continue;
    if (!whatsapp) {
      const entry = splitSender(line);
      while (lines[i + 1] && /^\s/u.test(lines[i + 1]!)) entry.text += '\n' + lines[++i]!.trim();
      records.push({ ...entry, check: !entry.author || !entry.text ? 'verify-paste' : undefined });
      continue;
    }
    const header = line.replace(timeFirst, '$1$3, $2');
    const match = stamp.exec(header);
    if (!match) {
      records.push({ text: line, check: 'unsupported-line' });
      continue;
    }
    let raw = header;
    while (i + 1 < lines.length) {
      const next = lines[i + 1]!.trimStart();
      if ((dateLike.test(next) || copiedBoundary.test(next)) && !scheduleLine(lines, i + 1)) break;
      raw += '\n' + lines[++i]!;
    }
    const at = dateTime(match, options.dateOrder);
    warnings.add('unzoned-times-as-utc');
    if (!options.dateOrder && Number(match[1]) <= 12 && Number(match[2]) <= 12)
      warnings.add('ambiguous-day-month-default-dmy');
    try {
      const { author, text: body } = parseWhatsAppRecord(raw);
      if (body.length > 1200) warnings.add('long-post-use-local-history');
      if (isExportedPoll(body)) warnings.add('aggregate-poll-no-voters');
      records.push({ author, text: body, at, check: at ? undefined : 'invalid-date' });
    } catch (error) {
      const skipped = error instanceof Error && error.message.startsWith('No WhatsApp messages');
      records.push({
        at,
        text: line + raw.slice(header.length),
        ...(skipped ? { skip: 'system-media-or-deleted' } : { check: 'unsupported-line' }),
      });
    }
  }
  return { platform: whatsapp ? 'whatsapp' : 'paste', records, warnings: [...warnings] };
}

type Fields = Record<string, unknown>;
function fields(o: unknown): Fields {
  return o && typeof o === 'object' && !Array.isArray(o) ? (o as Fields) : {};
}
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
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(text, 'latin1'));
  } catch {
    return text;
  }
}
function isoTime(row: Fields) {
  const iso = str(row.date);
  const tick =
    row.timestamp_ms != null
      ? Number(row.timestamp_ms)
      : row.date_unixtime != null
        ? Number(row.date_unixtime) * 1000
        : Date.parse(iso + (/T\d\d:\d\d(?::\d\d)?$/u.test(iso) ? 'Z' : ''));
  if (Number.isFinite(new Date(tick).valueOf())) return new Date(tick).toISOString();
  return undefined;
}

function jsonSource(data: unknown, options: ImportOptions): Source {
  let root = fields(data);
  const chats = fields(root.chats).list;
  const warnings = new Set<string>();
  if (Array.isArray(chats)) {
    if (chats.length > 1 && !options.thread)
      return fail('Multiple Telegram chats. Select one with --thread N (starting at 1).');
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
    else if (rows.some((r) => 'sender_name' in r || 'timestamp_ms' in r)) {
      format = 'messenger';
      warnings.add('meta-format-inferred');
    } else return fail('Cannot identify this JSON export. Specify telegram, instagram or messenger.');
  }
  if (format !== 'telegram' && format !== 'instagram' && format !== 'messenger')
    return fail('Invalid JSON platform.');
  const telegram = format === 'telegram';
  const namespace = id(telegram ? root.id : root.thread_path);
  const records = rows.map((r): RecordLine => {
    const nativeId = id(r.message_id ?? r.mid ?? r.id);
    const parent = id(
      r.reply_to_message_id ?? fields(r.replied_to_message).message_id ?? fields(r.reply_to).message_id,
    );
    const at = isoTime(r);
    if (telegram && !r.date_unixtime && /T\d\d:\d\d(?::\d\d)?$/u.test(str(r.date)))
      warnings.add('unzoned-times-as-utc');
    if (r.type === 'service' || r.is_unsent === true)
      return { nativeId, at, text: '', skip: 'service-or-unsent' };
    const author = telegram ? str(r.from) : metaText(r.sender_name);
    const raw = r.text ?? r.text_entities;
    const text = telegram
      ? Array.isArray(raw)
        ? raw.map((p) => str(p) || str(fields(p).text)).join('')
        : str(raw)
      : metaText(r.content);
    const attachments = Boolean(
      r.photo || r.file || r.photos || r.videos || r.audio_files || r.sticker || r.share || r.files,
    );
    const row = { author, text, at, nativeId, parent, speakerId: telegram ? id(r.from_id) : undefined };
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
  if (!records.some((r) => r.parent)) warnings.add('no-reply-links');
  if (records.some((r) => !r.at)) warnings.add('undated-preserve-file-order');
  else records.sort((a, b) => a.at!.localeCompare(b.at!));
  return { platform: format, namespace, warnings: [...warnings], records };
}

export function parseSource(content: string, options: ImportOptions = {}): Source {
  const text = content.replace(/^\ufeff/u, '');
  if (options.format === 'screenshot') return fail('Use a local image path or OCR lines for screenshots.');
  if (
    options.format === 'whatsapp' ||
    options.format === 'paste' ||
    ((!options.format || options.format === 'auto') && !text.trimStart().startsWith('{'))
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
