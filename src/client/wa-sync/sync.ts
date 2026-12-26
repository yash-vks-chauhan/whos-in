import { Consent } from './account.js';
import { groupId, ingest, jid, personId, route, type Envelope, type EventType, type Wid } from './routing.js';
import { SyncStore } from './store.js';

export interface GroupMeta {
  id: Wid;
  isGroup: boolean;
  name: string;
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

// No selection by display name, approximate matches, wildcards or phone numbers.
// Every asynchronous history read holds a revocable grant, checked again on completion.
export class GroupSync {
  private readonly owner: string;
  private readonly owns: () => boolean;
  private readonly self: string;
  private readonly store: SyncStore;
  private catalog = new Map<string, Group>();
  private active = new Map<string, Grant>();
  private closed = false;
  constructor(
    private readonly consent: Consent,
    private readonly reader: Reader,
    groups: GroupMeta[],
    private readonly now = Date.now,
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
      this.active.clear();
      throw error;
    }
    this.active = next;
  }
  refresh(chats: GroupMeta[]) {
    if (!this.valid()) throw Error('Session closed.');
    const catalog = new Map<string, Group>();
    const blocked = new Set<string>();
    for (const c of chats) {
      if (c?.isGroup !== true) continue;
      const remote = jid(c.id);
      if (!groupId(remote)) continue;
      const key = this.key(remote);
      const code = key.slice(0, 12);
      if (catalog.has(code)) blocked.add(code);
      catalog.set(code, {
        key,
        code,
        remote,
        name: cleanText(String(c.name || 'Untitled group')).slice(0, 120),
      });
    }
    for (const code of blocked) catalog.delete(code);
    const next = new Map([...this.active].filter(([key]) => catalog.get(key.slice(0, 12))?.key === key));
    if (next.size !== this.active.size) this.commit(next);
    this.catalog = catalog;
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
    const { key } = this.group(code);
    this.pause(code);
    this.store.purge(key);
  }
  removed(remote?: string) {
    if (!this.valid() || !groupId(remote)) return;
    const code = this.key(remote).slice(0, 12);
    if (this.catalog.get(code)?.remote !== remote) return;
    this.pause(code);
    this.catalog.delete(code);
  }
  leave(remote: string, author: string, recipients: Wid[], type: string) {
    if (!groupId(remote) || !this.valid() || !this.active.has(this.key(remote))) return;
    const affected = recipients?.length ? recipients.map(jid) : type === 'leave' ? [author] : [];
    // When WhatsApp changes identifier schemes (phone to LID), fail closed.
    const base = (id: string) => id.replace(/:\d+@/, '@');
    if (
      !affected.length ||
      affected.some(
        (id) => !personId(id) || base(id) === base(this.self) || id.split('@')[1] !== this.self.split('@')[1],
      )
    )
      this.removed(remote);
  }
  live(m: Envelope, event: Exclude<EventType, 'history'>, newText?: string) {
    if (!this.valid() || !this.active.size) return false;
    const remote = route(m);
    if (!remote) return false;
    const group = this.key(remote);
    const grant = this.active.get(group);
    if (!grant) return false;
    const changed = ingest(
      m,
      event,
      { remote, group, self: this.self, since: grant.since },
      this.store,
      this.consent,
      newText,
    );
    if (changed) grant.revision++;
    return changed;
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
      if (
        ingest(
          m,
          'history',
          {
            group: group.key,
            remote: group.remote,
            self: this.self,
            since: mode === 'explicit' ? 0 : grant.since,
          },
          this.store,
          this.consent,
        )
      ) {
        changed++;
        grant.revision++;
      }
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
    this.store.close();
  }
}
