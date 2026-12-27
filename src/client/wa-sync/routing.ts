import type { Consent } from './account.js';
import type { SyncStore } from './store.js';

// Narrow read-only subset of whatsapp-web.js. Never call sendSeen, downloadMedia,
// getContact or getQuotedMessage. No message object crosses the storage boundary.
export type Wid = string | { _serialized?: string; $1?: string };
type MessageKey = { remote?: Wid; id?: string; fromMe?: boolean };
export type Envelope = {
  id: MessageKey;
  fromMe: boolean;
  from: string;
  to: string;
  broadcast?: boolean;
  isStatus?: boolean;
  isEphemeral?: boolean;
  hasMedia?: boolean;
  author?: string;
  type: string;
  timestamp: number;
  body: string;
  hasQuotedMsg?: boolean;
  protocolMessageKey?: MessageKey;
  latestEditSenderTimestampMs?: number;
  rawData?: object;
};
export type EventType = 'create' | 'edit' | 'delete' | 'history';
export const jid = (v?: Wid | null) => {
  if (typeof v === 'string') return v;
  if (v?._serialized != null && v.$1 != null && v.$1 !== v._serialized) return;
  return v?._serialized ?? v?.$1;
};
export const groupId = (v?: string): v is string =>
  typeof v === 'string' && /^\d{1,40}(?:-\d{1,40})?@g\.us$/.test(v);
export const personId = (v?: string): v is string =>
  typeof v === 'string' && /^\d{1,40}(?::\d+)?@(?:c\.us|lid)$/.test(v);
// An ID can also name the device: 1234:2@c.us.
const base = (id: string) => id.replace(/:\d+@/, '@');
/** Is this account among these people? Undefined when WhatsApp does not say it clearly. */
export function includesSelf(self: string, people: (Wid | undefined)[]) {
  const ids = people.map(jid);
  if (ids.some((id) => personId(id) && base(id) === base(self))) return true;
  // Newer IDs (LID) cannot be compared with a phone number.
  const clear = ids.every((id) => personId(id) && id.split('@')[1] === self.split('@')[1]);
  return clear && ids.length ? false : undefined;
}
const stanza = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v);

export function route(m: Envelope) {
  if (!m || typeof m.fromMe !== 'boolean' || m.id?.fromMe !== m.fromMe) return;
  const remote = jid(m.id.remote);
  if (!groupId(remote) || (m.fromMe ? m.to : m.from) !== remote || m.broadcast || m.isStatus) return;
  const opposite = m.fromMe ? m.from : m.to;
  if (opposite && opposite !== remote && !personId(opposite)) return;
  return remote;
}
/** A poll from a selected group. Only text is saved. */
export const isPoll = (m: Envelope, remote: string, since: number) =>
  route(m) === remote && stanza(m.id.id) && m.type === 'poll_creation' && m.timestamp >= since;

export function ingest(
  m: Envelope,
  event: EventType,
  access: { remote: string; group: string; since: number; self: string },
  store: SyncStore,
  consent: Consent,
  editedText?: string,
) {
  const { remote, group, since, self } = access;
  if (route(m) !== remote || !stanza(m.id.id)) return false;
  const idFor = (id: string) => consent.key(group, 'message', id);
  if (event === 'delete' || m.type === 'revoked') {
    const ref = m.protocolMessageKey;
    if (ref && (jid(ref.remote) !== remote || !stanza(ref.id))) return false;
    return store.remove(group, idFor(ref?.id ?? m.id.id));
  }

  if (
    m.type !== 'chat' ||
    m.isEphemeral ||
    m.hasMedia ||
    !Number.isSafeInteger(m.timestamp) ||
    m.timestamp <= 0 ||
    m.timestamp > 253402300799
  )
    return false;
  const id = idFor(m.id.id);
  if (m.timestamp < since && !(event === 'edit' && store.has(group, id))) return false;
  const sender = m.fromMe ? self : m.author;
  if (!personId(sender)) return false;
  const data = m.rawData as
    { isViewOnce?: boolean; quotedStanzaID?: string; quotedRemoteJid?: Wid } | undefined;
  if (data?.isViewOnce) return false;
  const text = event === 'edit' ? editedText : m.body;
  if (typeof text !== 'string' || !text.trim() || text.length > 65536 || text.includes('\0')) return false;
  const quoted = data?.quotedStanzaID;
  // Never dereference the embedded quote. A missing or cross-chat parent stays unresolved.
  const parent =
    stanza(quoted) && (!data?.quotedRemoteJid || jid(data.quotedRemoteJid) === remote)
      ? idFor(quoted)
      : m.hasQuotedMsg || quoted
        ? 'missing'
        : undefined;
  const at = m.latestEditSenderTimestampMs;
  const edited = Number.isSafeInteger(at) ? at : undefined;
  return store.put(
    group,
    { id, author: consent.key(group, 'sender', sender), timestamp: m.timestamp, text, parent, edited },
    event,
  );
}
