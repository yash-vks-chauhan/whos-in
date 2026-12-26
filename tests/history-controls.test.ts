import { expect, test } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkControls, scoreControl, controlNames } from '../bench/history-controls.js';
import { prepare } from '../src/client/imports/index.js';
import { stageHistory } from '../src/client/history/input.js';
import type { Provider } from '../src/contracts.js';

const person = (
  invitation: number,
  last: number,
  speaker: string,
  status: 'confirmed' | 'cancelled' | 'tentative' = 'confirmed',
  guests = 0,
) => ({
  speaker,
  status,
  pendingGuests: guests,
  evidence: ['r' + invitation, 'r' + last],
});
const invitation = (id: number, ...people: ReturnType<typeof person>[]) => ({
  id: 'r' + id,
  confirmedSpeakers: people.filter((p) => p.status === 'confirmed').length,
  pendingGuests: people.reduce((n, p) => n + p.pendingGuests, 0),
  people,
});

test('matching seat totals cannot conceal a swapped answer, a lost cancellation or the wrong guest count', () => {
  const result = {
    activities: [invitation(16, person(16, 18, 'u2')), invitation(17, person(17, 19, 'u3'))],
    questions: [],
  };
  expect(scoreControl('linked', 15, result).exact).toBe(true);
  expect(scoreControl('swapped', 15, result)).toMatchObject({
    exact: false,
    missed: [
      [2, 3, 'confirmed', 0],
      [1, 4, 'confirmed', 0],
    ],
  });
  const revision = {
    activities: [
      invitation(16, person(16, 19, 'u2', 'cancelled')),
      invitation(17, person(17, 19, 'u2'), person(17, 20, 'u3', 'confirmed', 1)),
    ],
    questions: [{ row: 'r20', speaker: 'u3', reason: 'guest_name' }],
  };
  expect(scoreControl('revision', 15, revision).exact).toBe(true);
  revision.activities[0]!.people = [];
  revision.activities[1]!.people[1]!.pendingGuests = 2;
  expect(scoreControl('revision', 15, revision)).toMatchObject({
    exact: false,
    missed: [
      [1, 4, 'cancelled', 0],
      [2, 5, 'confirmed', 1],
    ],
    extra: [[2, 5, 'confirmed', 2]],
  });
});

test('background decisions are never scored, while cross-thread errors and missing requests are detected', () => {
  const activities = [invitation(1, person(1, 10, 'u6')), invitation(16), invitation(17)];
  const questions = [
    { row: 'r15', speaker: 'u7', reason: 'background' },
    { row: 'r18', speaker: 'u2', reason: 'missing_link' },
    { row: 'r19', speaker: 'u3', reason: 'missing_link' },
  ];
  const score = () => scoreControl('unthreaded', 15, { activities, questions });
  expect(score()).toMatchObject({ exact: true, reviews: [3, 4] });
  questions.pop();
  expect(score()).toMatchObject({ exact: false, reviewsMatch: false });
  activities[0]!.people.push(person(1, 18, 'u2'));
  expect(score()).toMatchObject({ exact: false, crossed: 1, extra: [] });
  expect(JSON.stringify(score())).not.toMatch(/u7|background|r15/);
  expect(() => scoreControl('constructor', 15, { activities, questions })).toThrow('Unknown control');
});

function sample() {
  const draft = prepare([
    {
      platform: 'whatsapp',
      warnings: [],
      records: Array.from({ length: 78 }, (_, i) => ({
        author: 'SecretSender',
        text: 'PrivateBackground ' + i + ' https://example.invalid/' + i,
        nativeId: 'src' + i,
      })),
    },
  ]);
  const group = 'sample';
  return { draft, group, approval: stageHistory(draft, group).review };
}
function fake() {
  const seen: string[] = [];
  const model: Provider = {
    name: 'ollama',
    model: 'control-test',
    async complete(req) {
      const usage = { input: 40, output: 8 };
      if (!req.history.length)
        return {
          model: 'control-test',
          usage,
          calls: [{ id: 'read', name: 'retrieve_evidence', args: {} }],
          text: '',
        };
      seen.push(req.history[0]!.outputs[0]!);
      return { model: 'control-test', usage, text: '{"activities":[],"updates":[]}', calls: [] };
    },
  };
  return { model, seen };
}
test('only the approved excerpt reaches local inference and only the fictional outcomes appear in results', async () => {
  const source = sample(),
    before = structuredClone(source),
    { model, seen } = fake();
  const result = await checkControls(model, source);
  expect(source).toEqual(before);
  expect(result.background).toBe(48);
  expect(result.checks.map((c) => c.name)).toEqual(controlNames);
  expect(result.exact).toBe(0);
  expect(seen.some((t) => t.includes('PrivateBackground'))).toBe(true);
  expect(seen.join('')).not.toMatch(/SecretSender|example\.invalid/);
  expect(JSON.stringify(result)).not.toMatch(
    /PrivateBackground|SecretSender|example\.invalid|sample|Saturday hike/,
  );
  const ids = result.checks.flatMap((r) => r.traces);
  expect(ids.length).toBeGreaterThanOrEqual(controlNames.length);
  expect(new Set(ids).size).toBe(ids.length);
});
test('no cloud, stale approval, revoked input or accidental private fallback', async () => {
  const source = sample(),
    { model, seen } = fake();
  await expect(checkControls({ ...model, name: 'anthropic' }, source)).rejects.toThrow('local model');
  await expect(checkControls(model, { ...source, approval: 'wrong' })).rejects.toThrow('review changed');
  await expect(checkControls(model, { ...source, current: () => false })).rejects.toThrow('expired');
  expect(seen).toHaveLength(0);
  const result = await checkControls(model);
  expect(result.background).toBe(0);
  expect(seen.join('')).not.toContain('PrivateBackground');
});
test('CLI rejects mixed consent modes and files readable by others without printing the input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-probe-'));
  try {
    const source = sample(),
      file = join(dir, 'input.json');
    writeFileSync(file, JSON.stringify(source.draft));
    chmodSync(file, 0o644);
    const run = (args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'scripts/history-controls.ts', ...args], {
        encoding: 'utf8',
      });
    for (const args of [
      [file, '--synthetic'],
      [file, '--approve', source.approval, '--group', source.group],
      [file],
    ]) {
      const res = run(args);
      expect(res.status).toBe(1);
      expect(res.stdout).toBe('');
      expect(res.stderr).not.toMatch(/SecretSender|PrivateBackground/);
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}, 30_000);
