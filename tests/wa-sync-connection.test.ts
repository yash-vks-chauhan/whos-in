import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Client, Chat, ContactId, Message, MessageTypes } from 'whatsapp-web.js';
import { Consent } from '../src/client/wa-sync/account.js';
import { attach, type ConnectionHooks } from '../src/client/wa-sync/connection.js';
import type { GroupSync } from '../src/client/wa-sync/sync.js';

const self = '101@c.us';
const friend = '202@c.us';
const first = '123-456@g.us';
const other = '789@g.us';
const now = Math.ceil(Date.now() / 1000) + 60;
const wid = (id: string): ContactId => ({
  user: id.split('@')[0]!,
  server: id.split('@')[1]!,
  _serialized: id,
});
function chat(remote: string, name = 'Weekend'): Pick<Chat, 'id' | 'isGroup' | 'name' | 'lastMessage'> {
  return {
    id: wid(remote),
    name,
    isGroup: remote.endsWith('@g.us'),
    get lastMessage(): Message {
      throw Error('Do not read chat previews');
    },
  };
}
function message(id: string, remote = first, fromMe = false, body = 'Selected message') {
  return {
    id: { remote, id, fromMe, _serialized: String(fromMe) + '_' + remote + '_' + id },
    fromMe,
    from: fromMe ? self : remote,
    to: fromMe ? remote : self,
    author: fromMe ? undefined : friend,
    type: 'chat' as MessageTypes.TEXT,
    body,
    timestamp: now,
    broadcast: false,
    isStatus: false,
  } satisfies Partial<Message>;
}
function blocked(remote: string) {
  const msg = message('ignored', remote);
  const read = vi.fn(() => {
    throw Error('Do not read this message');
  });
  for (const field of ['body', 'author', 'rawData']) Object.defineProperty(msg, field, { get: read });
  return { msg, read };
}
function pending<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
class FakeClient extends EventEmitter {
  info = { wid: wid(self) };
  getChats = vi.fn(async () => [chat(first), chat(friend, 'Private'), chat(other)]);
  fetchMessages = vi.fn(async (_opts: { limit: number }): Promise<Partial<Message>[]> => []);
  getChatById = vi.fn(async (remote: string) =>
    Object.assign(chat(remote), { fetchMessages: this.fetchMessages }),
  );
}

let dir: string;
const handles: ReturnType<typeof attach>[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'whos-in-connection-'));
});
afterEach(() => {
  for (const handle of handles.splice(0)) handle.stop();
  rmSync(dir, { recursive: true, force: true });
});

function connect() {
  const client = new FakeClient();
  const hooks = {
    ready: vi.fn<(sync: GroupSync) => void>(),
    notice: vi.fn(),
    closed: vi.fn(),
    paired: vi.fn(),
    qr: vi.fn(),
  } satisfies ConnectionHooks;
  const link = attach(client as unknown as Client, new Consent(dir), hooks);
  handles.push(link);
  const ready = async () => {
    client.emit('ready');
    await settle();
    const current = hooks.ready.mock.calls.at(-1)?.[0];
    if (!current) throw Error('No ready notification');
    return current;
  };
  return { client, link, hooks, ready };
}
async function previousGrant() {
  const { client, ready, link } = connect();
  const sync = await ready();
  const code = sync.groups()[0]!.code;
  sync.select(code);
  client.emit('message_create', message('prior'));
  link.stop();
  return code;
}

test('pairing and discovery are read-only and the connection only observes selected group events', async () => {
  const { client, ready, link, hooks } = connect();
  await expect(link.refresh()).rejects.toThrow('Offline');
  const outside = blocked(other);
  const dm = blocked(friend);
  client.emit('message_create', outside.msg);
  client.emit('qr', 'synthetic-pairing-secret');
  client.emit('authenticated');
  const sync = await ready();
  expect(hooks.qr).toHaveBeenCalledWith('synthetic-pairing-secret');
  expect(hooks.paired).toHaveBeenCalledOnce();
  expect(sync.groups()).toHaveLength(2);
  expect(sync.groups().every((g) => !g.selected && !g.stored)).toBe(true);
  expect(client.getChatById).not.toHaveBeenCalled();
  const code = sync.groups()[0]!.code;
  sync.select(code);
  for (const { msg, read } of [outside, dm]) {
    for (const event of ['message_create', 'message_edit', 'message_revoke_me', 'message_revoke_everyone'])
      client.emit(event, msg);
    expect(read).not.toHaveBeenCalled();
  }
  const incoming = message('incoming');
  client.emit('message_create', incoming);
  client.emit('message', incoming);
  client.emit('message_create', message('outgoing', first, true, 'Own message'));
  expect(sync.snapshot(code).draft.messages.map((m) => m.text)).toEqual(['Selected message', 'Own message']);
  client.emit('message_edit', incoming, 'Updated', 'Selected message');
  expect(sync.snapshot(code).draft.messages[0]!.text).toBe('Updated');
  client.emit(
    'message_revoke_everyone',
    { ...message('event'), type: 'revoked', protocolMessageKey: incoming.id },
    undefined,
  );
  expect(sync.snapshot(code).draft.messages.map((m) => m.text)).toEqual(['Own message']);
  client.emit('message_revoke_me', message('outgoing', first, true));
  client.emit('message_create', incoming);
  expect(sync.groups().map((g) => g.stored)).toEqual([0, 0]);
  expect(hooks.closed).not.toHaveBeenCalled();
  expect(hooks.notice).not.toHaveBeenCalled();
});

test('reconnect requests a bounded catch-up only for selected groups and filters every result', async () => {
  const code = await previousGrant();
  const { client, hooks, ready } = connect();
  const dm = blocked(friend),
    outside = blocked(other);
  const history = Array.from({ length: 100 }, (_, i) => message('fresh' + i));
  history[0] = { ...message('old'), timestamp: 100 };
  history[1] = dm.msg;
  history[2] = outside.msg;
  client.fetchMessages.mockResolvedValue(history);
  const sync = await ready();
  expect(client.getChatById.mock.calls).toEqual([[first]]);
  expect(client.fetchMessages.mock.calls).toEqual([[{ limit: 100 }]]);
  expect(hooks.notice).toHaveBeenCalledWith(expect.stringContaining('100'));
  expect(sync.groups()[0]).toMatchObject({ selected: true, stored: 98, code });
  expect(sync.groups()[1]).toMatchObject({ selected: false, stored: 0 });
  expect(dm.read).not.toHaveBeenCalled();
  expect(outside.read).not.toHaveBeenCalled();
});

test('a failed catch-up reports a sanitized notice and keeps live syncing', async () => {
  const code = await previousGrant();
  const { client, hooks, ready } = connect();
  client.fetchMessages.mockRejectedValueOnce(Error('PRIVATE-CHAT'));
  const sync = await ready();
  expect(hooks.notice).toHaveBeenCalledOnce();
  expect(JSON.stringify(hooks.notice.mock.calls)).not.toContain('PRIVATE-CHAT');
  client.emit('message_create', message('live'));
  expect(sync.snapshot(code).draft.messages).toHaveLength(2);
});

test('QR rotation immediately cancels old history work and clears grants even on the same account', async () => {
  await previousGrant();
  const { client, ready, hooks } = connect();
  const fetch = pending<Partial<Message>[]>();
  client.fetchMessages.mockReturnValueOnce(fetch.promise);
  const old = await ready();
  expect(client.fetchMessages).toHaveBeenCalledOnce();
  client.emit('qr', 'fresh-code');
  expect(old.valid()).toBe(false);
  const current = await ready();
  const late = blocked(first);
  fetch.resolve([late.msg]);
  await settle();
  expect(late.read).not.toHaveBeenCalled();
  expect(current.groups()[0]).toMatchObject({ selected: false, stored: 1 });
  expect(client.fetchMessages).toHaveBeenCalledOnce();
  expect(hooks.closed).not.toHaveBeenCalled();
});

test.each(['LOGOUT', 'offline', 'auth_failure', 'error', 'stop'])(
  'cleanup ignores late events after %s and only logout clears consent',
  async (reason) => {
    await previousGrant();
    const { client, link, hooks, ready } = connect();
    const sync = await ready();
    if (reason === 'stop') link.stop();
    else if (reason === 'auth_failure' || reason === 'error') client.emit(reason, 'PRIVATE-ERROR');
    else client.emit('disconnected', reason);
    const unexpected = blocked(first);
    client.emit('message_create', unexpected.msg);
    client.emit('qr', 'stale');
    client.emit('authenticated');
    client.emit('ready');
    client.emit('disconnected', 'LOGOUT');
    client.emit('error', Error('PRIVATE-ERROR'));
    await settle();
    expect(unexpected.read).not.toHaveBeenCalled();
    expect(sync.valid()).toBe(false);
    const logout = reason === 'LOGOUT' || reason === 'auth_failure';
    expect(hooks.closed.mock.calls).toEqual(reason === 'stop' ? [] : [[logout ? 'logout' : 'offline']]);
    expect(hooks.qr).not.toHaveBeenCalled();
    expect(hooks.paired).not.toHaveBeenCalled();
    expect(hooks.ready).toHaveBeenCalledOnce();
    expect((await connect().ready()).groups()[0]).toMatchObject({ selected: !logout, stored: 1 });
  },
);

test('an account change during discovery fails closed before initialization or history', async () => {
  await previousGrant();
  const { client, hooks } = connect();
  const wait = pending<ReturnType<typeof chat>[]>();
  client.getChats.mockReturnValueOnce(wait.promise);
  client.emit('ready');
  client.info.wid = wid(friend);
  wait.resolve([chat(first)]);
  await settle();
  expect(hooks.ready).not.toHaveBeenCalled();
  expect(client.getChatById).not.toHaveBeenCalled();
  expect(hooks.closed.mock.calls).toEqual([['logout']]);
  expect((await connect().ready()).groups()[0]?.selected).toBe(false);
});

test('account changes after ready close the link before observing the first new message', async () => {
  await previousGrant();
  const { client, hooks, ready } = connect();
  const previous = await ready();
  const blockedMsg = blocked(first);
  client.info.wid = wid(friend);
  client.emit('message_create', blockedMsg.msg);
  expect(previous.valid()).toBe(false);
  expect(blockedMsg.read).not.toHaveBeenCalled();
  expect(hooks.closed.mock.calls).toEqual([['logout']]);
});

test('refresh drops removed selections, does not grant a reused title, and handles self removal', async () => {
  await previousGrant();
  const { client, link, ready } = connect();
  const sync = await ready();
  client.getChats.mockResolvedValueOnce([chat(other), chat('989@g.us')]);
  await link.refresh();
  expect(sync.groups().every((g) => !g.selected)).toBe(true);
  await link.refresh();
  const code = sync.groups()[0]!.code;
  expect(sync.groups()[0]?.selected).toBe(false);
  sync.select(code);
  client.emit('group_leave', { chatId: first, type: 'remove', author: friend, recipientIds: [self] });
  expect(sync.groups().map((g) => g.code)).not.toContain(code);
  await link.refresh();
  expect(sync.groups()[0]?.selected).toBe(false);
  sync.select(code);
  client.emit('chat_removed', chat(first));
  expect(sync.groups().map((g) => g.code)).not.toContain(code);
});

// WhatsApp uses newer IDs in some groups. They do not say if the account that left is the own one.
const someone = { chatId: first, type: 'leave', author: '303@lid', recipientIds: ['303@lid'] };
test('another member leaves: the group list is loaded again and syncing goes on', async () => {
  const code = await previousGrant();
  const { client, hooks, ready } = connect();
  const sync = await ready();
  client.emit('group_leave', someone);
  client.emit('message_create', message('meanwhile'));
  await settle();
  client.emit('message_create', message('after'));
  expect(client.getChats).toHaveBeenCalledTimes(2);
  expect(sync.groups()[0]).toMatchObject({ code, selected: true, stored: 3 });
  // Not needed for groups that are not selected, or when it is clear who left.
  client.emit('group_leave', { ...someone, chatId: other });
  client.emit('group_leave', { ...someone, author: friend, recipientIds: [friend] });
  await settle();
  expect(client.getChats).toHaveBeenCalledTimes(2);
  expect(sync.groups()[0]).toMatchObject({ code, selected: true, stored: 3 });
  expect(hooks.notice).not.toHaveBeenCalled();
});

test('every way to lose a selected group is announced', async () => {
  const code = await previousGrant();
  const { client, hooks, link, ready } = connect();
  const sync = await ready();
  const lines = () => hooks.notice.mock.calls.splice(0).flat();
  const rest = `Type forget ${code} to erase its saved messages.`;
  client.getChats.mockRejectedValueOnce(Error('PRIVATE-CHAT'));
  client.emit('group_leave', someone);
  await settle();
  expect(lines()).toEqual(['Someone left a selected group. Could not check the group list. Type refresh.']);
  expect(sync.groups()[0]?.selected).toBe(true);

  client.getChats.mockResolvedValueOnce([chat(other)]);
  client.emit('group_leave', someone);
  await settle();
  const missing = 'It is missing from your group list. Select it again if it comes back. ';
  expect(lines()).toEqual([`Stopped syncing "Weekend" (${code}). ` + missing + rest]);
  await link.refresh();
  sync.select(code);
  client.emit('group_leave', { ...someone, recipientIds: [self] });
  expect(lines()).toEqual([`Stopped syncing "Weekend" (${code}). You left the group or were removed. ` + rest]);
  await link.refresh();
  sync.select(code);
  client.emit('chat_removed', chat(first));
  expect(lines()).toEqual([`Stopped syncing "Weekend" (${code}). The chat was deleted in WhatsApp. ` + rest]);
  await link.refresh();
  sync.select(code);
  client.emit('qr', 'fresh-code');
  await ready();
  expect(lines()).toEqual(['This browser was linked again. Select your groups again.']);
});

test('somebody who leaves while the list is loading does not end the sync', async () => {
  const code = await previousGrant();
  const { client, hooks } = connect();
  const wait = pending<ReturnType<typeof chat>[]>();
  client.getChats.mockReturnValueOnce(wait.promise);
  client.emit('ready');
  client.emit('group_leave', { ...someone, author: friend, recipientIds: [friend] });
  client.emit('group_leave', someone);
  wait.resolve([chat(first)]);
  await settle();
  // The first list may be older than the unclear event.
  expect(client.getChats).toHaveBeenCalledTimes(2);
  const sync = hooks.ready.mock.calls.at(-1)![0];
  expect(sync.groups().map((g) => g.selected)).toEqual([true, false]);
  expect(sync.groups()[0]?.code).toBe(code);
  expect(hooks.notice).not.toHaveBeenCalled();
});

test.each(['resolve', 'reject'])('a stale discovery cannot %s over a newer QR pairing', async (action) => {
  const { client, hooks, ready } = connect();
  const old = pending<ReturnType<typeof chat>[]>();
  client.getChats.mockReturnValueOnce(old.promise);
  client.emit('ready');
  client.emit('qr', 'next');
  const active = await ready();
  if (action === 'resolve') old.resolve([chat(other)]);
  else old.reject(Error('STALE-DISCOVERY'));
  await settle();
  expect(hooks.ready).toHaveBeenCalledOnce();
  expect(hooks.closed).not.toHaveBeenCalled();
  expect(active.valid()).toBe(true);
});

test.each(['group_leave', 'chat_removed'])(
  'an in-flight discovery cannot resume a removed group on %s',
  async (event) => {
    await previousGrant();
    const { client, hooks } = connect();
    const wait = pending<ReturnType<typeof chat>[]>();
    client.getChats.mockReturnValueOnce(wait.promise);
    client.emit('ready');
    client.emit(
      event,
      event === 'group_leave'
        ? { chatId: first, type: 'remove', author: friend, recipientIds: [self] }
        : chat(first),
    );
    wait.resolve([chat(first)]);
    await settle();
    expect(client.getChatById).not.toHaveBeenCalled();
    expect(client.fetchMessages).not.toHaveBeenCalled();
    expect(
      hooks.ready.mock.calls
        .at(-1)?.[0]
        .groups()
        .some((g) => g.selected),
    ).toBeFalsy();
  },
);
test('an overlapping second discovery retains removals seen during the first', async () => {
  await previousGrant();
  const { client, ready } = connect();
  const old = pending<ReturnType<typeof chat>[]>();
  client.getChats.mockReturnValueOnce(old.promise);
  client.emit('ready');
  client.emit('chat_removed', chat(first));
  const active = await ready();
  old.resolve([chat(first)]);
  await settle();
  expect(active.groups().some((g) => g.selected)).toBe(false);
  expect(client.getChatById).not.toHaveBeenCalled();
});
