import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Consent, lockProfile } from '../src/client/wa-sync/account.js';
import { type Envelope } from '../src/client/wa-sync/routing.js';
import { GroupSync, type GroupMeta, type Reader } from '../src/client/wa-sync/sync.js';
import { exportChat } from '../src/client/imports/index.js';

const a = '123-456@g.us',
  b = '789@g.us',
  me = '1234@c.us',
  other = '9876@lid';
const group = (id: string, name = 'Trip'): GroupMeta => ({ isGroup: true, id: { _serialized: id }, name });
const catalog = [group(a), group(b)];
const message = (id = 'x', remote = a, overrides: Partial<Envelope> = {}): Envelope => ({
  id: { fromMe: false, remote, id },
  fromMe: false,
  from: remote,
  to: me,
  author: other,
  type: 'chat',
  body: 'Sample text',
  timestamp: 1001,
  ...overrides,
});
const outgoing = (id: string, remote: string) =>
  message(id, remote, {
    id: { fromMe: true, remote: { $1: remote }, id },
    fromMe: true,
    from: me,
    to: remote,
    author: undefined,
  });

// Throw immediately on any attempted inspection of a forbidden payload, even if
// no message eventually reaches disk. Leave only routing metadata available.
const tripwire = (
  m: Envelope,
  fields = ['body', 'author', 'rawData', 'timestamp', 'type', 'protocolMessageKey'],
) => {
  for (const field of fields)
    Object.defineProperty(m, field, {
      get() {
        throw Error('Private payload read');
      },
    });
  return m;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let dir: string;
let account: string | undefined;
let now: number;
let consent: Consent;
let reader: Reader;
let sync: GroupSync;
let first: string;
let second: string;
const notice = vi.fn<(line: string) => void>();

function restart(chats = catalog) {
  sync?.close();
  consent = new Consent(dir);
  sync = new GroupSync(consent, reader, chats, () => now, notice);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wa-grants-'));
  account = me;
  now = 1_000_123;
  notice.mockClear();
  reader = {
    account: () => account,
    chat: vi.fn<Reader['chat']>().mockRejectedValue(Error('Unexpected history read')),
  };
  restart();
  [first, second] = sync.groups().map((g) => g.code) as [string, string];
});
afterEach(() => {
  sync.close();
  rmSync(dir, { recursive: true, force: true });
});

test('default-off selection uses exact opaque codes, never display names, aliases or wildcards', async () => {
  expect(sync.groups().map((g) => g.selected)).toEqual([false, false]);
  expect(first).not.toBe(second);
  for (const key of ['Trip', a, '*', 'all', first.slice(1), '', first + ' '])
    expect(() => sync.select(key)).toThrow();
  expect(sync.live(tripwire(message()), 'create')).toBe(false);
  await expect(sync.history(first, 10, 'explicit')).rejects.toThrow();
  sync.select(first);
  expect(sync.live(message(), 'create')).toBe(true);
  expect(sync.live(tripwire(message('x', b)), 'create')).toBe(false);
  await expect(sync.history(second, 10, 'catchup')).rejects.toThrow();
  expect(reader.chat).not.toHaveBeenCalled();
  expect(sync.groups().map((g) => g.stored)).toEqual([1, 0]);
  expect(() => sync.snapshot(second)).toThrow();
});

test('10,000 messages in identically named groups stay isolated through selection changes and restart', () => {
  const targets = Array.from({ length: 100 }, (_, i) => String(100000 + i) + '@g.us');
  const chats = targets.map((id) => group(id));
  restart(chats);
  const codes = sync.groups().map((g) => g.code);
  expect(new Set(codes).size).toBe(100);
  sync.select(codes[0]!);
  sync.select(codes[99]!);
  for (let round = 1; round <= 100; round++) {
    now += 1000;
    if (round === 51) {
      sync.pause(codes[0]!);
      sync.select(codes[12]!);
    }
    if (round === 76) restart(chats);
    const timestamp = Math.ceil(now / 1000);
    const id = 'shared-' + round;
    for (const [i, remote] of targets.entries()) {
      const allowed = i === 99 || i === (round <= 50 ? 0 : 12);
      const item = message(id, remote, { timestamp });
      if (!allowed) tripwire(item);
      expect(sync.live(item, 'create')).toBe(allowed);
      if (allowed) expect(sync.live(item, 'create')).toBe(false);
    }
    expect(sync.live(tripwire(message(id, other, { timestamp })), 'create')).toBe(false);
  }
  expect(sync.groups().map((g) => g.stored)).toEqual(
    targets.map((_, i) => (i === 0 || i === 12 ? 50 : i === 99 ? 100 : 0)),
  );
  expect(reader.chat).not.toHaveBeenCalled();
});

test('blocked incoming and outgoing groups, DMs, statuses, broadcasts and channels never expose content', () => {
  sync.select(first);
  for (const target of [
    b,
    other,
    me,
    'status@broadcast',
    '555@newsletter',
    '555@broadcast',
    '555@g.us.example',
    '@g.us',
    'ABC@g.us',
    '123-456-789@g.us',
    'a',
    '',
    a + '\n',
  ]) {
    for (const packet of [message('msg', target), outgoing('msg', target)]) {
      const blocked = tripwire(packet);
      for (const kind of ['create', 'edit', 'delete'] as const)
        expect(sync.live(blocked, kind, 'unselected')).toBe(false);
    }
  }
  expect(sync.groups().map((g) => g.stored)).toEqual([0, 0]);
});

test('contradictory routes fail closed before any body access', () => {
  sync.select(first);
  const malformed = [
    message('x', a, { broadcast: true }),
    message('x', a, { isStatus: true }),
    message('x', a, { id: { remote: b, fromMe: false, id: 'x' } }),
    message('x', a, { id: { remote: a, fromMe: true, id: 'x' } }),
    message('x', a, { id: { remote: a, id: 'x' } }),
    message('x', a, { id: { remote: { _serialized: a, $1: b }, id: 'x', fromMe: false } }),
    message('x', a, { id: { remote: a, id: '..', fromMe: false } }),
    message('x', a, { id: { remote: a, id: '', fromMe: false } }),
    message('x', a, { from: b }),
    message('x', a, { to: b }),
    { ...outgoing('x', a), to: b },
    { ...outgoing('x', a), from: b },
    { ...outgoing('x', a), id: { fromMe: true, remote: b, id: 'x' } },
  ];
  for (const packet of malformed) expect(sync.live(tripwire(packet), 'create')).toBe(false);
  for (const invalid of [undefined, null, {}, true, 0, { fromMe: false, id: null }])
    expect(sync.live(invalid as unknown as Envelope, 'create')).toBe(false);
});

test('outgoing messages route by destination and distinguish the linked person from another speaker', () => {
  sync.select(first);
  expect(sync.live(outgoing('mine', a), 'create')).toBe(true);
  expect(
    sync.live(
      message('reply', a, { id: { remote: { _serialized: a }, fromMe: false, id: 'reply' } }),
      'create',
    ),
  ).toBe(true);
  expect(sync.live(outgoing('mine', a), 'create')).toBe(false);
  const { draft } = sync.snapshot(first);
  expect(draft.messages.map((m) => m.sender)).toEqual(['u1', 'u2']);
  for (const privateId of [a, b, me, other]) expect(JSON.stringify(draft)).not.toContain(privateId);
});

test('unsupported, view-once, ephemeral and malformed messages never reach the review', () => {
  sync.select(first);
  const unsupported: Partial<Envelope>[] = [
    { type: 'image' },
    { type: 'notification_template' },
    { type: 'audio' },
    { hasMedia: true },
    { isEphemeral: true },
    { timestamp: Infinity },
    { timestamp: 0 },
    { timestamp: 1234.5 },
    { author: undefined },
    { author: b },
    { rawData: { isViewOnce: true } },
  ];
  for (const patch of unsupported)
    expect(sync.live(tripwire(message('x', a, patch), ['body']), 'create')).toBe(false);
  for (const body of ['', '  ', 'hello\u0000world', 'a'.repeat(65_537)])
    expect(sync.live(message('x', a, { body }), 'create')).toBe(false);
  expect(() => sync.snapshot(first)).toThrow();
});

test('partial second before opt-in, pause window and pre-consent edits are excluded even across restarts', () => {
  sync.select(first);
  expect(sync.live(tripwire(message('old', a, { timestamp: 1000 }), ['body', 'rawData']), 'create')).toBe(
    false,
  );
  expect(sync.live(message('old', a, { timestamp: 1000 }), 'edit', 'changed')).toBe(false);
  expect(sync.live(message('ok'), 'create')).toBe(true);
  now = 1_002_100;
  sync.pause(first);
  expect(sync.live(tripwire(message()), 'create')).toBe(false);
  now = 1_004_500;
  sync.select(first);
  now = 1_009_000;
  restart();
  expect(sync.groups()[0]).toMatchObject({ code: first, selected: true, stored: 1 });
  expect(sync.live(message('paused', a, { timestamp: 1004 }), 'create')).toBe(false);
  expect(sync.live(message('new', a, { timestamp: 1005 }), 'create')).toBe(true);
  const config = join(dir, 'selection.json');
  const json = readFileSync(config, 'utf8');
  expect(json).not.toMatch(/@g\.us|@c\.us|Trip|Sample text/);
  if (process.platform !== 'win32') {
    expect(statSync(config).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  }
});

test('only same-group quotes resolve and embedded payloads are never read', () => {
  sync.select(first);
  const meta = (remote: string) => ({
    quotedStanzaID: 'inv',
    quotedRemoteJid: remote,
    get quotedMsg() {
      throw Error('Quote body accessed');
    },
  });
  for (const [id, remote] of [
    ['reply', a],
    ['other', b],
  ] as const) {
    expect(sync.live(message(id, a, { hasQuotedMsg: true, rawData: meta(remote) }), 'create')).toBe(true);
  }
  sync.live(message('absent', a, { hasQuotedMsg: true }), 'create');
  sync.live(message('inv'), 'create');
  const chat = exportChat(sync.snapshot(first).draft, { approve: true });
  expect(chat.messages.map((m) => m.replyTo)).toEqual([undefined, 'm001', 'missing', 'missing']);
  sync.live(message('inv'), 'delete');
  expect(sync.snapshot(first).draft.messages.every((m) => m.replyTo === 'missing')).toBe(true);
});

test('duplicate message IDs stay isolated across groups, edits and revocation cannot cross group boundaries', () => {
  sync.select(first);
  sync.select(second);
  for (const remote of [a, b]) expect(sync.live(message('x', remote), 'create')).toBe(true);
  expect(sync.live(tripwire(message(), ['body']), 'edit', 'Cancelled')).toBe(true);
  expect(sync.snapshot(first).draft.messages[0]!.text).toBe('Cancelled');
  expect(sync.snapshot(second).draft.messages[0]!.text).toBe('Sample text');
  const revoked = (remote: string) =>
    message('event', a, { type: 'revoked', protocolMessageKey: { id: 'x', remote } });
  expect(sync.live(revoked(b), 'delete')).toBe(false);
  expect(sync.live(tripwire(revoked(a), ['body', 'author', 'rawData']), 'delete')).toBe(true);
  restart();
  expect(sync.live(message(), 'edit', 'old edit')).toBe(false);
  expect(sync.live(message(), 'create')).toBe(false);
  expect(sync.groups().map((g) => g.stored)).toEqual([0, 1]);
  sync.forget(second);
  expect(sync.groups()[1]).toMatchObject({ selected: false, stored: 0 });
});

test('every snapshot is revoked by local edits and grant replacement, unrelated events do not invalidate it', () => {
  sync.select(first);
  sync.select(second);
  sync.live(message(), 'create');
  const initial = sync.snapshot(first);
  sync.live(message('b', b), 'create');
  expect(initial.current()).toBe(true);
  sync.live(message(), 'edit', 'Updated');
  expect(initial.current()).toBe(false);
  const edited = sync.snapshot(first);
  sync.pause(first);
  sync.select(first);
  expect(edited.current()).toBe(false);
  const fresh = sync.snapshot(first);
  sync.pauseAll();
  expect(fresh.current()).toBe(false);
  restart();
  expect(sync.groups().every((g) => !g.selected)).toBe(true);
});

test('history verifies membership, remote ID and integer limits before requesting a single payload', async () => {
  sync.select(first);
  for (const limit of [-1, 0, 1.1, 501, NaN, Infinity])
    await expect(sync.history(first, limit, 'explicit')).rejects.toThrow();
  expect(reader.chat).not.toHaveBeenCalled();
  const fetchMessages = vi.fn().mockRejectedValue(Error('Attempted wrong history'));
  for (const meta of [group(b), { ...group(a), isGroup: false }]) {
    vi.mocked(reader.chat).mockResolvedValue({ ...meta, fetchMessages });
    await sync.history(first, 10, 'explicit');
  }
  expect(fetchMessages).not.toHaveBeenCalled();
});

test('catch-up filters mixed responses, explicit history admits older messages without replacing edits or tombstones', async () => {
  sync.select(first);
  const past = message('past', a, { timestamp: 42, body: 'Earlier plan' });
  const nowMsg = message('new');
  const unseen = tripwire(message('other', b));
  const fetchMessages = vi.fn(async () => [past, unseen, nowMsg]);
  vi.mocked(reader.chat).mockResolvedValue({ ...group(a), fetchMessages });
  expect(await sync.history(first, 3, 'catchup')).toMatchObject({ changed: 1, full: true });
  expect(reader.chat).toHaveBeenCalledWith(a);
  expect(fetchMessages).toHaveBeenCalledWith({ limit: 3 });
  sync.live(nowMsg, 'edit', 'Later update');
  expect(await sync.history(first, 20, 'explicit')).toMatchObject({ changed: 1, full: false });
  expect(sync.snapshot(first).draft.messages.map((m) => m.text)).toEqual(['Earlier plan', 'Later update']);
  expect(sync.live(past, 'edit', 'Earlier edit')).toBe(true);
  sync.live(past, 'delete');
  expect((await sync.history(first, 20, 'explicit'))?.changed).toBe(0);
  expect(sync.snapshot(first).draft.messages.map((m) => m.text)).toEqual(['Later update']);
});

test('a pause while resolving a chat prevents the fetch even after reselecting it', async () => {
  const pending = deferred<Awaited<ReturnType<Reader['chat']>>>();
  vi.mocked(reader.chat).mockReturnValue(pending.promise);
  sync.select(first);
  const run = sync.history(first, 20, 'explicit');
  sync.pause(first);
  sync.select(first);
  const fetchMessages = vi.fn(async () => [tripwire(message())]);
  pending.resolve({ ...group(a), fetchMessages });
  await run;
  expect(fetchMessages).not.toHaveBeenCalled();
});

test.each(['reselect', 'pauseAll', 'forget', 'removed', 'catalog', 'account', 'reset', 'rebind', 'close'])(
  'history in flight is discarded after %s',
  async (action) => {
    const started = deferred<boolean>();
    const waiting = deferred<Envelope[]>();
    vi.mocked(reader.chat).mockResolvedValue({
      ...group(a),
      fetchMessages: () => {
        started.resolve(true);
        return waiting.promise;
      },
    });
    sync.select(first);
    const run = sync.history(first, 10, 'explicit');
    await started.promise;
    if (action === 'reselect') {
      sync.pause(first);
      sync.select(first);
    }
    if (action === 'pauseAll') sync.pauseAll();
    if (action === 'forget') sync.forget(first);
    if (action === 'removed') sync.removed(a);
    if (action === 'catalog') sync.refresh([group(b)]);
    if (action === 'account') account = other;
    if (action === 'reset') consent.reset();
    if (action === 'rebind') consent.bind(other);
    if (action === 'close') sync.close();
    waiting.resolve([tripwire(message())]);
    await run;
    account = me;
    restart();
    expect(sync.groups()[0]?.stored).toBe(0);
  },
);

test('account changes revoke existing access, approvals are never inherited by a newly linked account', () => {
  sync.select(first);
  sync.live(message(), 'create');
  const snap = sync.snapshot(first);
  account = other;
  expect(sync.valid()).toBe(false);
  expect(sync.groups()).toEqual([]);
  expect(sync.live(tripwire(message()), 'create')).toBe(false);
  expect(() => sync.select(first)).toThrow();
  expect(snap.current()).toBe(false);
  restart();
  const newCode = sync.groups()[0]!.code;
  expect(newCode).not.toBe(first);
  expect(sync.groups()[0]).toMatchObject({ selected: false, stored: 0 });
  expect(() => sync.select(first)).toThrow();
  sync.select(newCode);
  sync.live(message('x', a, { author: me, to: other, body: 'second account' }), 'create');
  account = me;
  restart();
  expect(sync.groups()[0]).toMatchObject({ selected: false, stored: 1 });
  sync.select(first);
  expect(sync.snapshot(first).draft.messages[0]?.text).toBe('Sample text');
});

test.each(['reset', 'bind'])(
  'Consent.%s invalidates the previous session even before the reader reports disconnect',
  (action) => {
    sync.select(first);
    sync.live(message(), 'create');
    const snap = sync.snapshot(first);
    if (action === 'reset') consent.reset();
    else consent.bind(other);
    expect(sync.live(tripwire(message()), 'create')).toBe(false);
    expect(snap.current()).toBe(false);
    expect(sync.groups()).toEqual([]);
    expect(() => sync.select(second)).toThrow();
  },
);

test('private, malformed and duplicate catalog entries cannot be selected, and permissions never match by name', () => {
  sync.select(first);
  sync.refresh([
    group(a),
    group(a),
    group(b),
    { ...group(me), isGroup: false },
    group('status@broadcast'),
    group('*'),
  ]);
  expect(sync.groups().map((g) => g.code)).toEqual([second]);
  expect(sync.live(tripwire(message()), 'create')).toBe(false);
  sync.refresh([group(a, 'Trip\n\u001b[31m\u202e'), group(b)]);
  expect(sync.groups()[0]?.name).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  expect(sync.groups()[0]?.selected).toBe(false);
  restart();
  expect(sync.groups()[0]?.selected).toBe(false);
});

test.each([me, '1234:2@c.us'])(
  'leave of the own account %s disables the group before more content can arrive',
  (id) => {
    sync.select(first);
    sync.leave(a, me, ['9999@c.us'], 'remove');
    expect(sync.groups()[0]?.selected).toBe(true);
    sync.leave(a, me, [{ _serialized: id }], 'remove');
    expect(sync.live(tripwire(message()), 'create')).toBe(false);
    restart();
    expect(sync.groups()[0]?.selected).toBe(false);
  },
);

test.each([[[other]], [['malformed']], [['9999@c.us', other]], [[]]])(
  'an ambiguous leave of %j asks for the group list, which decides if the group goes on',
  (recipients) => {
    sync.select(first);
    expect(sync.leave(a, me, recipients, 'remove')).toBe(true);
    // Clear, or not selected
    expect(sync.leave(a, me, ['9999@c.us'], 'remove')).toBe(false);
    expect(sync.leave(b, me, recipients, 'remove')).toBe(false);
    sync.refresh(catalog);
    expect(sync.live(message(), 'create')).toBe(true);
    expect(notice).not.toHaveBeenCalled();
    sync.refresh([group(b)]);
    expect(sync.live(tripwire(message('later')), 'create')).toBe(false);
    expect(notice).toHaveBeenCalledOnce();
  },
);

test('every stop without a command prints one line that says why', () => {
  const stop = (how: () => unknown) => {
    sync.refresh(catalog);
    sync.select(first);
    notice.mockClear();
    how();
    expect(sync.live(tripwire(message()), 'create')).toBe(false);
    expect(notice).toHaveBeenCalledOnce();
    return notice.mock.calls[0]![0];
  };
  const start = `Stopped syncing "Trip" (${first}). `;
  expect(stop(() => sync.leave(a, me, [other, me], 'remove'))).toBe(
    start + 'You left the group or were removed.',
  );
  expect(stop(() => sync.removed(a))).toBe(start + 'The chat was deleted in WhatsApp.');
  expect(stop(() => sync.refresh([group(b)]))).toBe(
    start + 'It is missing from your group list. Select it again if it comes back.',
  );
  expect(stop(() => sync.refresh([group(a), group(a)]))).toBe(start + 'Your group list shows it twice.');
  // The chat of a group can stay in the list after you left it.
  expect(stop(() => sync.refresh([{ ...group(a), participants: [{ id: '5678@c.us' }] }]))).toBe(
    start + 'You left the group or were removed.',
  );

  sync.refresh(catalog);
  sync.select(first);
  sync.live(message(), 'create');
  notice.mockClear();
  // Unclear lists of members, commands and groups that are not selected print nothing.
  for (const participants of [[], [{ id: other }], [{ id: '5678@c.us' }, { id: '1234:7@c.us' }]])
    sync.refresh([{ ...group(a), participants }, group(b)]);
  sync.removed(b);
  sync.pause(first);
  sync.select(first);
  expect(notice).not.toHaveBeenCalled();
  restart([group(b)]);
  expect(notice.mock.calls).toEqual([
    [
      `Stopped syncing a group (${first}). It is missing from your group list. ` +
        `Select it again if it comes back. Type forget ${first} to erase its saved messages.`,
    ],
  ]);
});

test('a failed write of the selection stops all groups and says so', () => {
  sync.select(first);
  vi.spyOn(consent, 'replace').mockImplementationOnce(() => {
    throw Error('Disk full');
  });
  expect(() => sync.select(second)).toThrow();
  expect(sync.groups().some((g) => g.selected)).toBe(false);
  expect(notice.mock.calls).toEqual([['Could not store your selection. No group is being synced now.']]);
});

test('a group that is gone from the list can still be erased, also after a restart', () => {
  for (const [code, remote] of [
    [first, a],
    [second, b],
  ] as const) {
    sync.select(code);
    sync.live(message('x', remote), 'create');
  }
  expect(sync.left()).toEqual([]);
  sync.leave(a, me, [me], 'leave');
  expect(sync.left()).toEqual([{ code: first, name: 'Trip', stored: 1, latest: 1001 }]);
  restart([group(b)]);
  expect(sync.left()).toEqual([{ code: first, name: undefined, stored: 1, latest: 1001 }]);
  for (const code of ['', '0'.repeat(12), first.slice(1), a]) expect(() => sync.forget(code)).toThrow();
  sync.forget(first);
  expect(sync.left()).toEqual([]);
  expect(() => sync.forget(first)).toThrow();
  restart();
  expect(sync.groups().map((g) => g.stored)).toEqual([0, 1]);
});

test('a skipped poll is mentioned once, and only for a selected group', async () => {
  const poll = (id: string, remote = a, timestamp = 1001) =>
    message(id, remote, { type: 'poll_creation', timestamp });
  sync.select(first);
  sync.live(tripwire(poll('p1', b)), 'create');
  sync.live(poll('p2', a, 900), 'create');
  sync.live(poll('p3'), 'delete');
  expect(notice).not.toHaveBeenCalled();
  expect(sync.live(poll('p4'), 'create')).toBe(false);
  sync.live(poll('p5'), 'create');
  const line =
    'Skipped a poll in "Trip". Polls and votes are not saved, so replies to a poll miss their question.';
  expect(notice.mock.calls).toEqual([[line]]);
  restart();
  const fetchMessages = async () => [tripwire(poll('p1', b)), poll('p2', a, 900), message('x')];
  vi.mocked(reader.chat).mockResolvedValue({ ...group(a), fetchMessages });
  await sync.history(first, 10, 'catchup');
  expect(notice).toHaveBeenCalledOnce();
  await sync.history(first, 10, 'explicit');
  await sync.history(first, 10, 'explicit');
  expect(notice.mock.calls).toEqual([[line], [line]]);
});

test('history brings an edit that was missed while paused, but no older text than a live edit', async () => {
  const history = async (body: string, latestEditSenderTimestampMs?: number) => {
    const fetchMessages = async () => [message('x', a, { body, latestEditSenderTimestampMs })];
    vi.mocked(reader.chat).mockResolvedValue({ ...group(a), fetchMessages });
    const result = await sync.history(first, 10, 'explicit');
    return [result?.changed, ...sync.snapshot(first).draft.messages.map((m) => m.text)];
  };
  sync.select(first);
  sync.live(message('x', a, { body: 'I am in' }), 'create');
  sync.pause(first);
  expect(sync.live(message(), 'edit', 'I cannot come')).toBe(false);
  sync.select(first);
  const old = sync.snapshot(first);
  expect(await history('I am in')).toEqual([0, 'I am in']);
  expect(old.current()).toBe(true);
  expect(await history('I cannot come')).toEqual([1, 'I cannot come']);
  expect(old.current()).toBe(false);
  sync.live(message('x', a, { latestEditSenderTimestampMs: 5000 }), 'edit', 'Maybe');
  expect(await history('I am in')).toEqual([0, 'Maybe']);
  expect(await history('I cannot come', 4000)).toEqual([0, 'Maybe']);
  restart();
  expect(await history('I cannot come', 4000)).toEqual([0, 'Maybe']);
  expect(await history('I am in after all', 6000)).toEqual([1, 'I am in after all']);
  sync.live(message(), 'delete');
  sync.live(message('y'), 'create');
  expect(await history('I am back', 7000)).toEqual([0, 'Sample text']);
});

test('private consent cannot be loaded through a symlink or from a corrupt or group-readable file', () => {
  sync.close();
  const file = join(dir, 'selection.json');
  if (process.platform !== 'win32') {
    chmodSync(file, 0o640);
    expect(() => new Consent(dir)).toThrow();
    chmodSync(file, 0o600);
  }
  writeFileSync(file, '{}');
  expect(() => new Consent(dir)).toThrow();
  if (process.platform !== 'win32') {
    const another = join(dir, 'another');
    writeFileSync(another, '{}', { mode: 0o600 });
    rmSync(file);
    symlinkSync(another, file);
    expect(() => new Consent(dir)).toThrow();
  }
});

test('profile exclusivity prevents another worker using the same session and releases on shutdown', () => {
  const release = lockProfile(dir);
  try {
    expect(() => lockProfile(dir)).toThrow();
  } finally {
    release();
  }
  const next = lockProfile(dir);
  next();
});
