import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const message = z.strictObject({
  id,
  author: z.string().trim().min(1).max(72),
  participantId: id.optional(),
  text: z.string().trim().min(1).max(1200),
  replyTo: id.optional(),
});

export const MAX_MESSAGES = 1000;
export const MAX_TEXT = 80000;

export const chatSchema = z.strictObject({
  messages: z.array(message).min(1).max(MAX_MESSAGES),
}).superRefine(({ messages }, ctx) => {
  const seen = new Set<string>();
  const all = new Set(messages.map(m => m.id));
  for (const [i, m] of messages.entries()) {
    if (seen.has(m.id)) ctx.addIssue({ code: 'custom', path: ['messages', i, 'id'], message: 'Duplicate ID' });
    // A missing parent is useful information. A cycle or forward reference is malformed.
    if (m.replyTo && all.has(m.replyTo) && !seen.has(m.replyTo))
      ctx.addIssue({ code: 'custom', path: ['messages', i, 'replyTo'], message: 'Expected earlier parent' });
    seen.add(m.id);
  }
  if (messages.reduce((n, m) => n + m.text.length, 0) > MAX_TEXT)
    ctx.addIssue({ code: 'custom', path: ['messages'], message: 'Select a shorter excerpt' });
});
export type Chat = z.infer<typeof chatSchema>;
export type Message = Chat['messages'][number];

// Private history can preserve an entire long WhatsApp announcement as ONE
// source. Interactive API requests and cloud imports still use chatSchema.
export const historyMessage = message.extend({text:z.string().trim().min(1).max(8192)});
export const historyChatSchema = chatSchema.safeExtend({
  messages:z.array(historyMessage).min(1).max(MAX_MESSAGES),
});

// Speaker identity comes from the input, never from a generated name.
export function resolveIdentity(chat: Chat) {
  const byKey = new Map<string, string>();
  const names = new Map<string, string>();
  const speakers = new Map<string, string>();
  const ambiguous = new Set<string>();
  const explicit = new Set(chat.messages.filter(m => m.participantId).map(m => m.author));
  for (const m of chat.messages) {
    const key = m.participantId ? 'id:' + m.participantId : 'name:' + m.author;
    const alias = byKey.get(key) ?? 'P' + (byKey.size + 1);
    byKey.set(key, alias);
    if (!names.has(alias)) names.set(alias, m.author);
    speakers.set(m.id, alias);
    if (!m.participantId && explicit.has(m.author)) ambiguous.add(m.id);
  }
  return { names, speakers, ambiguous };
}
export type Identity = ReturnType<typeof resolveIdentity>;

export function retrieveEvidence(chat: Chat, ids: Identity) {
  const byId = new Map(chat.messages.map(m => [m.id, m]));
  return chat.messages.map(m => {
    const parent = m.replyTo && byId.get(m.replyTo);
    return {
      id: m.id, speaker: ids.speakers.get(m.id), text: m.text,
      ...(parent ? { replyTo: { id: parent.id, text: parent.text } }
        : m.replyTo ? { missingParent: true } : {}),
    };
  });
}
