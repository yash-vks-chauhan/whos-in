import { chatSchema, historyMessage, MAX_MESSAGES, MAX_TEXT, type Chat, type Message } from './chat.js';

// Export order is authoritative. Dates can be ambiguous and neither format
// carries reliable reply IDs. Never link consecutive messages.
const header = /^(\[?)\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*[ap]\.?m\.?)?(?:(\])\s*(?:-\s+)?|\s+-\s+)(.*)$/iu;
const looksDated = /^\[?(?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|[a-z]+ \d{1,2},? \d{4}|\d{1,2} [a-z]+ \d{4})[T,\s]+\d{1,2}[:.]/iu;
const media = /^(?:<media omitted>|(?:image|sticker|video|audio|gif|document|media) omitted|<attached: [^>]+>|.+ \(file attached\))\.?$/iu;
const deleted = /^(?:this message was deleted|you deleted this message)\.?$/iu;
const edited = /(?:<this message was edited>|\(edited\))$/iu;
const encryptedNotice = /^messages (?:and calls|to this (?:chat|group)) are end-to-end encrypted\b/iu;
const unsupported = 'Unsupported WhatsApp header. Check the export format or provide JSON.';

// WhatsApp text exports show a question and vote totals, without the voters.
// Recognize the structured block only, never a discussion that mentions a poll.
export function isExportedPoll(text: string) {
  return /^POLL:[^\S\r\n]*\r?\n/iu.test(text) &&
    /^OPTION:[^\r\n]*\(\d+ votes?\)[^\S\r\n]*$/imu.test(text);
}

export function parseWhatsApp(content: string): Chat {
  return readRecords(content,false);
}

export function parseWhatsAppRecord(content:string): Message {
  const {messages}=readRecords(content,true);
  if (messages.length!==1) throw Error(unsupported);
  return messages[0]!;
}

function readRecords(content:string, privateRecord:boolean):Chat {
  const messages: Message[] = [];
  let pending: { author: string; text: string } | undefined;
  let sawHeader = false;
  let total = 0;

  const finish = () => {
    if (!pending) return;
    const { author, text } = pending;
    pending = undefined;
    const clean = text.trim().replace(edited, '').trimEnd();
    if (!clean || deleted.test(clean) || encryptedNotice.test(clean)) return;
    total += clean.length;
    if (messages.length >= MAX_MESSAGES || total > MAX_TEXT)
      throw new Error('Select up to ' + MAX_MESSAGES + ' messages with up to ' + MAX_TEXT + ' text characters.');
    const id = 'm' + String(messages.length + 1).padStart(3, '0');
    const schema = privateRecord ? historyMessage : chatSchema.shape.messages.element;
    const parsed = schema.safeParse({ id, author, text: clean });
    if (!parsed.success) throw new Error('Invalid WhatsApp author or message length. Check the export format.');
    messages.push(parsed.data);
  };

  for (const raw of content.split(/\r\n?|\n/u)) {
    const line = raw.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, '');
    const start = line.trimStart();
    const match = header.exec(start);
    if (!match) {
      // A malformed timestamp could otherwise put another speaker's words
      // into the previous message, including their phone number.
      if ((!sawHeader && start) || looksDated.test(start)) throw new Error(unsupported);
      if (pending) pending.text += '\n' + line;
      continue;
    }
    if (Boolean(match[1]) !== Boolean(match[2])) throw new Error(unsupported);
    finish();
    sawHeader = true;
    const body = match[3]!;
    const divider = body.search(/:(?:\s|$)/u);
    if (divider < 0 || encryptedNotice.test(body)) continue; // timestamped system notice
    const author = body.slice(0, divider).trim();
    if (!author) throw new Error(unsupported);
    const text = body.slice(divider + 1).trim();
    // Attachment headers can have a real caption on the next line.
    pending = { author, text: media.test(text.replace(edited, '').trimEnd()) ? '' : text };
  }
  finish();
  if (!messages.length) throw new Error('No WhatsApp messages found. Use a text export without media.');
  return { messages };
}
