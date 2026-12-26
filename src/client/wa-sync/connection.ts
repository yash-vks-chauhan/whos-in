import type { Client } from 'whatsapp-web.js';
import type { Consent } from './account.js';
import { groupId, jid } from './routing.js';
import { GroupSync } from './sync.js';

export interface ConnectionHooks {
  qr: (value: string) => void;
  paired: () => void;
  ready: (sync: GroupSync) => void;
  notice: (message: string) => void;
  closed: (reason: 'offline' | 'logout' | 'fault') => void;
}

// One isolated browser per attempt. An old client cannot write after a disconnect.
// Keep only group metadata after discovery. Library Chat instances also carry lastMessage.
export function attach(client: Client, consent: Consent, hooks: ConnectionHooks) {
  let stopped = false;
  let generation = 0;
  let sync: GroupSync | undefined;
  let pending: Set<string> | undefined;
  const account = () => jid(client.info?.wid);
  function release() {
    generation++;
    pending = undefined;
    sync?.close();
    sync = undefined;
  }
  function stop(reason?: Parameters<ConnectionHooks['closed']>[0]) {
    if (stopped) return;
    stopped = true;
    release();
    if (reason === 'logout') {
      try {
        consent.reset();
      } catch {
        reason = 'fault';
      }
    }
    if (reason) hooks.closed(reason);
  }
  function safe(fn: () => unknown) {
    if (stopped) return;
    try {
      if (sync && !sync.valid()) return stop('logout');
      fn();
    } catch {
      stop('fault');
    }
  }
  async function discovery() {
    const token = ++generation;
    const self = account();
    const removed = (pending ??= new Set<string>());
    let chats;
    try {
      chats = await client.getChats();
    } catch {
      if (stopped || token !== generation) return;
      pending = undefined;
      throw Error('Group list unavailable.');
    }
    if (stopped || token !== generation) return;
    pending = undefined;
    if (!self || account() !== self) return stop('logout');
    const available = chats.filter((c) => c.isGroup === true && !removed.has(jid(c.id) ?? ''));
    if (sync) sync.refresh(available);
    else sync = new GroupSync(consent, { account, chat: (remote) => client.getChatById(remote) }, available);
    return sync;
  }
  async function resume(current: GroupSync) {
    const selected = current.groups().filter((g) => g.selected);
    for (const { code } of selected) {
      if (stopped || sync !== current || !current.valid()) return;
      if (!current.groups().some((g) => g.code === code && g.selected)) continue;
      try {
        const result = await current.history(code, 100, 'catchup');
        if (result?.full && current.valid())
          hooks.notice('Catch-up reached its 100-message limit. Earlier gaps are possible.');
      } catch {
        if (!stopped && sync === current)
          hooks.notice('One selected group could not catch up. Live sync remains active.');
      }
    }
  }
  client.on('qr', (value) =>
    safe(() => {
      release();
      // Newly scanned credentials never inherit the previous session's grants.
      consent.reset();
      hooks.qr(value);
    }),
  );
  client.on('authenticated', () => safe(hooks.paired));
  client.on('ready', () => {
    if (stopped) return;
    void discovery()
      .then((current) => {
        if (!current || stopped || current !== sync) return;
        hooks.ready(current);
        return resume(current);
      })
      .catch(() => stop('offline'));
  });
  client.on('message_create', (m) => safe(() => sync?.live(m, 'create')));
  client.on('message_edit', (m, text) =>
    safe(() => sync?.live(m, 'edit', typeof text === 'string' ? text : undefined)),
  );
  client.on('message_revoke_everyone', (m) => safe(() => sync?.live(m, 'delete')));
  client.on('message_revoke_me', (m) => safe(() => sync?.live(m, 'delete')));
  client.on('chat_removed', (chat) =>
    safe(() => {
      const remote = jid(chat.id);
      if (groupId(remote)) pending?.add(remote);
      sync?.removed(remote);
    }),
  );
  client.on('group_leave', (n) =>
    safe(() => {
      if (groupId(n.chatId)) pending?.add(n.chatId);
      sync?.leave(n.chatId, n.author, n.recipientIds, n.type);
    }),
  );
  client.on('auth_failure', () => stop('logout'));
  client.on('disconnected', (reason) => stop(String(reason) === 'LOGOUT' ? 'logout' : 'offline'));
  client.on('error', () => stop('offline'));
  return {
    stop: () => stop(),
    refresh: async () => {
      if (!sync?.valid()) throw Error('Offline.');
      return discovery();
    },
    offline: () => stop('offline'),
  };
}
