import type { Chat, Message } from './chat.js';

// Preserve export order. Day/month order and time zones are ambiguous, and
// exports don't carry reliable reply IDs. Never link consecutive messages.
const header = /^\[?\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?(?:\]\s*(?:-\s+)?|\s+-\s+)(.*)$/iu;
const media = /^(?:<media omitted>|(?:image|sticker|video|audio|gif|document) omitted|this message was deleted|you deleted this message)\.?$/iu;

export function parseWhatsApp(content: string): Chat {
  const messages: Message[] = [];
  let pending: { author:string; text:string } | undefined;
  let sawHeader = false;
  const finish = () => {
    const text = pending?.text.trim();
    if (pending && text && !media.test(text)) {
      messages.push({ id: 'm' + String(messages.length + 1).padStart(3, '0'), author: pending.author, text });
    }
    pending = undefined;
  };
  for (const raw of content.split(/\r\n?|\n/u)) {
    const line = raw.replace(/[\u200e\u200f\ufeff]/gu, '');
    const match = header.exec(line);
    if (!match) {
      // Refuse an unfamiliar date format instead of merging many speakers.
      if ((!sawHeader && line.trim()) || /^\[?\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+\d{1,2}:/u.test(line))
        throw new Error('Unsupported WhatsApp header. Check the export format or provide JSON.');
      if (pending) pending.text += '\n' + line;
      continue;
    }
    finish();
    sawHeader = true;
    const body = match[1]!;
    const divider = body.indexOf(': ');
    if (divider <= 0) continue; // timestamped system notice
    pending = { author: body.slice(0, divider).trim(), text: body.slice(divider+2) };
  }
  finish();
  if (!messages.length) throw new Error('No WhatsApp messages found. Use a text export without media.');
  return { messages };
}
