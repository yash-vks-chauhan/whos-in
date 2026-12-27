import { Consent } from './account.js';
import {
  groupId,
  includesSelf,
  ingest,
  isPoll,
  jid,
  personId,
  route,
  type Envelope,
  type EventType,
  type Wid,
} from './routing.js';
import { SyncStore } from './store.js';

export interface GroupMeta {
  id: Wid;
  isGroup: boolean;
  name: string;
  participants?: { id: Wid }[];
}
export interface Reader {
  readonly account: () => string | undefined;
  readonly chat: (
    remote: string,
  ) => Promise<GroupMeta & { fetchMessages(opts: { limit: number }): Promise<Envelope[]> }>;
}
interface Group {
  remote: string;
  name: string;
  key: string;
  code: string;
}
interface Grant {
  since: number;
  revision: number;
}
export const cleanText = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
/** Did this account leave the group? Undefined when WhatsApp does not say it clearly. */
export const selfLeft = (self: string, author: string, recipients: Wid[], type: string) =>
  includesSelf(self, recipients?.length ? recipients : type === 'leave' ? [author] : []);
const youLeft = 'You left the group or were removed.';

// No selection by display name, approximate matches, wildcards or phone numbers.
// Every asynchronous history read holds a revocable grant, checked again on completion.
export class GroupSync {
  private readonly owner: string;
  private readonly owns: () => boolean;
  private readonly self: string;
  private readonly store: SyncStore;
  private catalog = new Map<string, Group>();
  private active = new Map<string, Grant>();
  // Only for this session. Group names are never written to disk.
  private readonly names = new Map<string, string>();
  private closed = false;
  private pollSkipped = false;
  constructor(
    private readonly consent: Consent,
    private readonly reader: Reader,
    groups: GroupMeta[],
    private readonly now = Date.now,
    private readonly notice: (line: string) => void = () => {},
  ) {
    const self = reader.account();
    if (!personId(self)) throw Error('Missing linked account.');
    this.self = self;
    const { owner, dir, allowed, current } = consent.bind(self);
    this.owns = current;
    this.owner = owner;
    this.store = new SyncStore(dir);
    for (const [key, since] of allowed) this.active.set(key, { since, revision: 0 });
    try {
      this.refresh(groups);
    } catch (e) {
      this.close();
      throw e;
    }
  }
  valid() {
    return !this.closed && this.owns() && this.reader.account() === this.self;
  }
  private key(remote: string) {
    return this.consent.key(this.owner, 'group', remote);
  }
  private commit(next: Map<string, Grant>) {
    if (!this.valid()) throw Error('Session closed.');
    try {
      this.consent.replace(this.owner, new Map([...next].map(([k, v]) => [k, v.since])));
    } catch (error) {
      // A failed preference write must never leave a previous live grant enabled.
      if (this.active.size) this.notice('Could not store your selection. No group is being synced now.');
      this.active.clear();
      throw error;
    }
    this.active = next;
  }
  /** Syncing never stops without a line that says why. */
  private stopped(key: string, reason: string) {
    const code = key.slice(0, 12);
    const name = this.names.get(key);
    this.notice(
      `Stopped syncing ${name ? JSON.stringify(name) : 'a group'} (${code}). ${reason}` +
        (this.store.count(key) ? ` Type forget ${code} to erase its saved messages.` : ''),
    );
  }
  refresh(chats: GroupMeta[]) {
    if (!this.valid()) throw Error('Session closed.');
    const catalog = new Map<string, Group>();
    const blocked = new Set<string>();
    const left = new Set<string>();
    for (const c of chats) {
      if (c?.isGroup !== true) continue;
      const remote = jid(c.id);
      if (!groupId(remote)) continue;
      const key = this.key(remote);
      const code = key.slice(0, 12);
      if (catalog.has(code)) blocked.add(code);
      const name = cleanText(String(c.name || 'Untitled group')).slice(0, 120);
      catalog.set(code, { key, code, remote, name });
      this.names.set(key, name);
      // WhatsApp can keep the chat in the list after you left the group.
      const members = this.active.has(key) ? c.participants : undefined;
      if (members && includesSelf(this.self, members.map((p) => p.id)) === false) left.add(key);
    }
    for (const code of blocked) catalog.delete(code);
    const lost = [...this.active.keys()].filter(
      (key) => left.has(key) || catalog.get(key.slice(0, 12))?.key !== key,
    );
    if (lost.length) this.commit(new Map([...this.active].filter(([key]) => !lost.includes(key))));
    this.catalog = catalog;
    for (const key of lost) {
      const missing = blocked.has(key.slice(0, 12))
        ? 'Your group list shows it twice.'
        : 'It is missing from your group list. Select it again if it comes back.';
      this.stopped(key, left.has(key) ? youLeft : missing);
    }
  }
  groups() {
    if (!this.valid()) return [];
    return [...this.catalog.values()].map(({ code, name, key }) => ({
      code,
      name,
      selected: this.active.has(key),
      stored: this.store.count(key),
    }));
  }
  private gone() {
    if (!this.valid()) return [];
    return this.store.groups().filter((key) => this.catalog.get(key.slice(0, 12))?.key !== key);
  }
  /** Groups that are not in the list any more, but still have saved messages. */
  left() {
    return this.gone()
      .map((key) => ({
        code: key.slice(0, 12),
        name: this.names.get(key),
        stored: this.store.count(key),
        latest: this.store.latest(key),
      }))
      .filter((g) => g.stored);
  }
  private group(code: string) {
    const group = this.catalog.get(code);
    if (!this.valid() || !group) throw Error('Unknown group code.');
    return group;
  }
  private selected(code: string) {
    const group = this.group(code);
    const grant = this.active.get(group.key);
    if (!grant) throw Error('Group not selected.');
    return { group, grant };
  }
  select(code: string) {
    const { key } = this.group(code);
    if (this.active.has(key)) return;
    // WA timestamps have second precision. Skip the partial second at opt-in.
    this.commit(new Map(this.active).set(key, { since: Math.ceil(this.now() / 1000), revision: 0 }));
  }
  pause(code: string) {
    const { key } = this.group(code);
    const next = new Map(this.active);
    next.delete(key);
    this.commit(next);
  }
  pauseAll() {
    this.commit(new Map());
  }
  forget(code: string) {
    const [key, another] = this.catalog.has(code)
      ? [this.group(code).key]
      : this.gone().filter((key) => key.slice(0, 12) === code);
    if (!key || another) throw Error('Unknown group code.');
    if (this.active.has(key)) this.pause(code);
    this.store.purge(key);
  }
  removed(remote?: string, reason = 'The chat was deleted in WhatsApp.') {
    if (!this.valid() || !groupId(remote)) return;
    const key = this.key(remote);
    const code = key.slice(0, 12);
    if (this.catalog.get(code)?.remote !== remote) return;
    const active = this.active.has(key);
    this.pause(code);
    this.catalog.delete(code);
    if (active) this.stopped(key, reason);
  }
  /** Returns true when it is not clear who left. Load the group list again then. */
  leave(remote: string, author: string, recipients: Wid[], type: string) {
    if (!groupId(remote) || !this.valid() || !this.active.has(this.key(remote))) return false;
    const left = selfLeft(this.self, author, recipients, type);
    if (left) this.removed(remote, youLeft);
    return left === undefined;
  }
  private take(
    m: Envelope,
    event: EventType,
    { remote, key }: Pick<Group, 'remote' | 'key'>,
    grant: Grant,
    since: number,
    newText?: string,
  ) {
    const received = event === 'create' || event === 'history';
    if (received && !this.pollSkipped && isPoll(m, remote, since)) {
      this.pollSkipped = true;
      this.notice(
        `Skipped a poll in ${JSON.stringify(this.names.get(key))}. Polls and votes are not saved, ` +
          'so replies to a poll miss their question.',
      );
    }
    const access = { remote, group: key, self: this.self, since };
    const changed = ingest(m, event, access, this.store, this.consent, newText);
    if (changed) grant.revision++;
    return changed;
  }
  live(m: Envelope, event: Exclude<EventType, 'history'>, newText?: string) {
    if (!this.valid() || !this.active.size) return false;
    const remote = route(m);
    if (!remote) return false;
    const key = this.key(remote);
    const grant = this.active.get(key);
    return !!grant && this.take(m, event, { remote, key }, grant, grant.since, newText);
  }
  async history(code: string, limit: number, mode: 'explicit' | 'catchup') {
    const { group, grant } = this.selected(code);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw Error('Choose 1 to 500 messages.');
    const current = () => this.valid() && this.active.get(group.key) === grant;
    const chat = await this.reader.chat(group.remote);
    if (!current() || chat?.isGroup !== true || jid(chat.id) !== group.remote) return;
    const messages = await chat.fetchMessages({ limit });
    if (!current()) return;
    let changed = 0;
    for (const m of messages.slice(-limit)) {
      if (!current()) return;
      if (this.take(m, 'history', group, grant, mode === 'explicit' ? 0 : grant.since)) changed++;
    }
    return { changed, full: messages.length >= limit };
  }
  snapshot(code: string) {
    const { group, grant } = this.selected(code);
    const revision = grant.revision;
    const draft = this.store.draft(group.key);
    if (!draft) throw Error('Group has no saved messages.');
    return {
      draft,
      current: () => this.valid() && this.active.get(group.key) === grant && grant.revision === revision,
    };
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.active.clear();
    this.catalog.clear();
    this.names.clear();
    this.store.close();
  }
}
