import { expect, test } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { appendWhatsApp } from '../src/client/imports/whatsapp.js';
import { exportChat, parseSource, prepare, preview } from '../src/client/imports/index.js';
import { privateCase } from '../bench/private.js';

const poll = '[9:41 AM, 24/12/2026] Lily: Who needs the cab?';
const yes = '[9:42 AM, 24/12/2026] Bob: Yes for the cab';
const correction = '[9:49 AM, 24/12/2026] Bob: Cancel my cab seat';
const maybe = '[9:50 AM, 24/12/2026] Kim: Maybe the cab';

test('two overlapping selections and a retry match the full 317-message fictional group', () => {
  const text = readFileSync('scenarios/long/apartments.txt', 'utf8');
  const rows = text.trim().split(/\r?\n/u);
  const first = appendWhatsApp(undefined, rows.slice(0, 190).join('\n'));
  const newer = rows.slice(150).join('\n');
  const next = appendWhatsApp(first.draft, newer);
  expect(next).toMatchObject({ added: 127, overlap: 40 });
  const retry = appendWhatsApp(next.draft, newer);
  expect(retry.added).toBe(0);
  const complete = prepare([parseSource(text, { format: 'whatsapp', dateOrder: 'dmy' })]);
  const flags = { approve: true, localOnly: true };
  expect(exportChat(retry.draft, flags)).toEqual(exportChat(complete, flags));
});

test('overlapping selections append only new rows and yield one reviewed Phase 11 conversation', () => {
  const first = appendWhatsApp(undefined, poll + '\n' + yes);
  const before = structuredClone(first.draft);
  const second = appendWhatsApp(first.draft, [yes, correction, maybe].join('\n'));
  expect(first.draft).toEqual(before);
  expect(second).toMatchObject({ added: 2, overlap: 1 });
  const retry = appendWhatsApp(second.draft, [correction, maybe].join('\n'));
  expect(retry).toMatchObject({ added: 0, overlap: 2 });
  expect(retry.draft.participants).toHaveLength(3);
  const chat = exportChat(retry.draft, { approve: true, localOnly: true });
  expect(chat.messages.map((m) => m.participantId)).toEqual(['P1', 'P2', 'P2', 'P3']);
  expect(chat.messages.every((m) => !m.replyTo)).toBe(true);
  expect(JSON.stringify(chat)).not.toMatch(/Bob|Lily|Kim/);
  privateCase(chat, {
    counts: { m001: 0 },
    people: ['m001 m003 cancelled', 'm001 m004 tentative'],
    review: [],
  });
});

test('out-of-order updates preserve stable row references, manual exclusions, corrections and redactions', () => {
  const { draft } = appendWhatsApp(undefined, [yes, correction, maybe].join('\n'));
  draft.messages[1]!.replyTo = 'r1';
  draft.messages[2]!.status = 'exclude';
  draft.redact.push('cab');
  const next = appendWhatsApp(draft, poll + '\n' + maybe);
  expect(next.draft.messages.map((m) => m.id)).toEqual(['r4', 'r1', 'r2', 'r3']);
  const chat = exportChat(next.draft, { approve: true });
  expect(chat.messages).toHaveLength(3);
  expect(chat.messages[2]?.replyTo).toBe('m002');
  expect(JSON.stringify(chat)).not.toContain('cab');
});

test('changed wording in a previously seen minute is held for review and cannot silently overwrite an RSVP', () => {
  const { draft } = appendWhatsApp(undefined, poll + '\n' + yes);
  const changed = appendWhatsApp(draft, yes.replace('Yes', 'No'));
  expect(changed.draft.messages[2]).toMatchObject({ status: 'review', reason: 'possible-edit-or-repeat' });
  expect(preview(changed.draft).chat).toBeNull();
  expect(changed.draft.messages[1]?.text).toBe('Yes for the cab');
  expect(appendWhatsApp(changed.draft, yes.replace('Yes', 'No')).added).toBe(0);
});

test('matching repeated messages count occurrences, and the same words on another day stay distinct', () => {
  const pair = yes + '\n' + yes;
  const { draft } = appendWhatsApp(undefined, pair);
  expect(draft.messages).toHaveLength(2);
  expect(appendWhatsApp(draft, pair).added).toBe(0);
  expect(appendWhatsApp(draft, pair + '\n' + yes)).toMatchObject({ added: 1, overlap: 2 });
  expect(appendWhatsApp(draft, yes.replace('24/12', '25/12')).added).toBe(1);
});

test('an export with seconds and a copy without seconds are the same messages', () => {
  const file = [
    '[24/12/2026, 9:41:07] Lily: Who needs the cab?',
    '[24/12/2026, 9:42:10] Bob: Me',
    '[24/12/2026, 9:42:40] Bob: and one for Kim',
  ].join('\n');
  const copy = file.replace(/(9:4\d):\d\d/gu, '$1');
  for (const [first, second] of [
    [file, copy],
    [copy, file],
  ] as const) {
    const { draft } = appendWhatsApp(undefined, first);
    expect(appendWhatsApp(draft, second)).toMatchObject({ added: 0, overlap: 3 });
  }
  // Two exports have seconds. The same words 20 seconds later are a new message to check.
  const { draft } = appendWhatsApp(undefined, file);
  const later = appendWhatsApp(draft, '[24/12/2026, 9:42:30] Bob: Me');
  expect(later).toMatchObject({ added: 1, overlap: 0 });
  expect(later.draft.messages[2]).toMatchObject({ status: 'review', reason: 'possible-edit-or-repeat' });
});

test('a later copy corrects a date order that was only a guess', () => {
  const first = appendWhatsApp(undefined, '[05/06/26, 9:41 AM] Lily: Cab?');
  expect(first).toMatchObject({
    dateOrder: 'dmy',
    notes: [expect.stringContaining('05/06/26 was read as 5 June 2026')],
  });
  const next = appendWhatsApp(first.draft, '[05/28/26, 9:41 AM] Bob: Me');
  expect(next.dateOrder).toBe('mdy');
  expect(next.draft.messages.map((m) => m.at?.slice(0, 10))).toEqual(['2026-05-28', '2026-06-05']);
  expect(next.notes).toContain(
    'Earlier copies of this group were read as day / month / year. Check their dates.',
  );
  expect(next.draft.sources[0]!.notes).toEqual(expect.arrayContaining(next.notes));
  const last = appendWhatsApp(next.draft, '[07/08/26, 9:41 AM] Bob: Bye');
  expect(last.draft.messages.at(-1)!.at).toContain('2026-07-08');
});

test('many copies without a year never make the saved review invalid', () => {
  let { draft } = appendWhatsApp(undefined, poll);
  for (let i = 0; i < 60; i++)
    draft = appendWhatsApp(draft, `[${13 + (i % 15)}/${1 + (i % 12)}, 9:41 am] Bob: Day ${i}`).draft;
  expect(draft.messages).toHaveLength(61);
  expect(draft.sources[0]!.notes!.length).toBeLessThanOrEqual(50);
});

test('an unreadable row stays behind the row before it when more copies are added', () => {
  const { draft } = appendWhatsApp(undefined, [poll, '[9:45, today] Kim: private', correction].join('\n'));
  const next = appendWhatsApp(draft, [yes, maybe].join('\n'));
  expect(next.draft.messages.map((m) => m.text.slice(0, 5))).toEqual([
    'Who n',
    '[9:45',
    'Yes f',
    'Cance',
    'Maybe',
  ]);
});

test('sticky date order, ambiguous people, invalid sources and unstructured clipboard contents', () => {
  const sample = poll.replace('24/12', '05/06');
  const { draft } = appendWhatsApp(undefined, sample, 'mdy');
  expect(draft.messages[0]!.at).toContain('2026-05-06');
  expect(appendWhatsApp(draft, sample).overlap).toBe(1);
  expect(() => appendWhatsApp(draft, sample, 'dmy')).toThrow('same date order');
  expect(() => appendWhatsApp(undefined, 'unrelated private clipboard content')).toThrow('sender');
  expect(() => appendWhatsApp({ oops: 1 }, sample)).toThrow();
  draft.participants.push({ ...draft.participants[0]!, id: 'u2' });
  expect(() => appendWhatsApp(draft, sample)).toThrow('several people');
});

test('a partial malformed selection cannot be exported without review', () => {
  const { draft } = appendWhatsApp(undefined, poll + '\n[9:33, today] Someone: private');
  expect(draft.messages[1]?.status).toBe('review');
  expect(preview(draft).chat).toBeNull();
});

test('command isolates groups and refuses an unknown selection, path traversal, symlinks or an active writer', () => {
  const root = mkdtempSync(join(tmpdir(), 'whos-in-wa-'));
  try {
    const script = resolve('scripts/whatsapp.ts');
    const loader = import.meta.resolve('tsx');
    const run = (group: string, input: string) =>
      spawnSync(process.execPath, ['--import', loader, script, group, '--stdin'], {
        cwd: root,
        input,
        encoding: 'utf8',
        env: { PATH: process.env.PATH },
      });
    const dir = join(root, 'local/phase11/whatsapp');
    const file = join(dir, 'first/review.json');
    const a = run('first', poll + '\n' + yes);
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).not.toMatch(/Lily|Bob|cab/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const old = readFileSync(file);
    expect(JSON.parse(run('first', yes).stdout).added).toBe(0);
    expect(JSON.parse(run('second', maybe).stdout).records).toBe(1);
    expect(run('first', 'PRIVATE-TEXT').stderr).not.toContain('PRIVATE-TEXT');
    expect(run('../escape', yes).status).toBe(1);
    symlinkSync(join(dir, 'first'), join(dir, 'other'));
    expect(run('other', correction).status).toBe(1);
    writeFileSync(join(dir, 'first/.pending'), 'busy');
    expect(run('first', correction).status).toBe(1);
    expect(readFileSync(file)).toEqual(old);
    expect(readFileSync(join(dir, 'first/.pending'), 'utf8')).toBe('busy');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test.runIf(process.platform === 'darwin')(
  'Mac launcher imports exactly one explicit clipboard selection via a synthetic clipboard',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'whos-in-wa-launch-'));
    try {
      const file = join(root, 'Import WhatsApp.command');
      const fake = join(root, 'synthetic.cjs');
      const loader = import.meta.resolve('tsx');
      const start = readFileSync('Import WhatsApp.command', 'utf8').replace(
        '--import tsx scripts/whatsapp.ts',
        '--require "' + fake + '" --import "' + loader + '" "' + resolve('scripts/whatsapp.ts') + '"',
      );
      expect(start).toContain('--require "' + fake + '"');
      writeFileSync(file, start, { mode: 0o700 });
      // Stub the child-process API in a disposable process before the importer loads.
      // The real pasteboard must never be touched by the test.
      writeFileSync(
        fake,
        [
          'const cp=require("node:child_process");',
          'const fs=require("node:fs");',
          'cp.execFileSync=(path,args)=>{',
          ' if(path!=="/usr/bin/pbpaste" || args.join(" ")!=="-Prefer txt") throw Error();',
          ' fs.appendFileSync("calls","x"); return Buffer.from(' + JSON.stringify(poll + '\n' + yes) + ');',
          '};',
          'require("node:module").syncBuiltinESMExports();',
        ].join('\n'),
      );
      const run = (input: string) =>
        spawnSync('/bin/zsh', ['-f', file], {
          input,
          encoding: 'utf8',
          cwd: root,
          env: { PATH: process.env.PATH },
        });
      expect(run('\n').status).toBe(0);
      expect(existsSync(join(root, 'calls'))).toBe(false);
      const result = run('trip1\n');
      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(join(root, 'calls'), 'utf8')).toBe('x');
      expect(result.stdout).not.toMatch(/Bob|Lily|cab/);
      const data = readFileSync(join(root, 'local/phase11/whatsapp/trip1/review.json'), 'utf8');
      expect(JSON.parse(data).messages).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  10000,
);
