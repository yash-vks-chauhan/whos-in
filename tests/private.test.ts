import { expect, test } from 'vitest';
import { gradePrivate, privateCase } from '../bench/private.js';
import type { Provider } from '../src/contracts.js';

const chat = {
  messages: [
    { id: 'm001', author: 'P1', participantId: 'P1', text: 'Private mountain dinner, who is in?' },
    { id: 'm002', author: 'P2', participantId: 'P2', text: 'I will attend the dinner' },
    { id: 'm003', author: 'P3', participantId: 'P3', text: 'Possibly joining for dinner' },
  ],
};
const truth = { counts: { m001: 1 }, people: ['m001 m002 confirmed', 'm001 m003 tentative'], review: [] };

function fixture(swap = false): Provider {
  return {
    name: 'ollama',
    model: 'fixture',
    async complete(req) {
      if (JSON.stringify(req).includes('m001 m002 confirmed')) throw Error('Reference leaked to provider');
      const usage = { input: 8, output: 5 };
      if (!req.history.length)
        return {
          model: 'fixture',
          usage,
          text: '',
          calls: [{ name: 'retrieve_evidence', args: {}, id: 'lookup' }],
        };
      const text = JSON.stringify({
        activities: [{ id: 'm001', label: 'Private mountain dinner' }],
        updates: ['m002', 'm003'].map((id, i) => ({
          id,
          activityId: 'm001',
          guests: 0,
          status: i === Number(swap) ? 'confirmed' : 'tentative',
        })),
      });
      return { model: 'fixture', usage, text, calls: [] };
    },
  };
}

test('compares expected decisions independently and saves no chat or model-generated labels', async () => {
  const r = await gradePrivate(privateCase(chat, truth), fixture());
  expect(r).toMatchObject({ status: 'pass', score: { exact: true }, traced: true, trace: { mode: 'local' } });
  expect(JSON.stringify(r)).not.toMatch(/mountain|dinner|Possibly joining/);
});
test('a switched confirmation fails despite equal headcounts', async () => {
  const r = await gradePrivate(privateCase(chat, truth), fixture(true));
  expect(r).toMatchObject({
    status: 'review',
    score: { exact: false, counts: true, lostSeats: 1, extraSeats: 1 },
  });
  expect(r.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent')?.checks).toMatchObject({
    exact: 0,
    lost_seats: 1,
    extra_seats: 1,
  });
});
test('invalid labels, raw identities and cloud providers are rejected', async () => {
  expect(() => privateCase(chat, { ...truth, counts: { m001: 2 } })).toThrow();
  expect(() => privateCase(chat, { ...truth, people: ['m001 m004 confirmed'] })).toThrow();
  expect(() => privateCase(chat, { ...truth, review: ['m001 invalid'] })).toThrow();
  expect(() =>
    privateCase({ messages: chat.messages.map((m) => ({ ...m, author: 'Maya' })) }, truth),
  ).toThrow();
  await expect(gradePrivate(privateCase(chat, truth), { ...fixture(), name: 'anthropic' })).rejects.toThrow(
    'local',
  );
});
test('provider errors retain a failed local trace without an error body', async () => {
  const r = await gradePrivate(privateCase(chat, truth), {
    ...fixture(),
    async complete() {
      throw Error('SENSITIVE-DATA');
    },
  });
  expect(r.status).toBe('agent_failed');
  expect(r.trace.spans.some((s) => s.status === 'error')).toBe(true);
  expect(JSON.stringify(r)).not.toContain('SENSITIVE-DATA');
});

test('a later invitation cannot validate an earlier response and can be recorded for review', () => {
  const reference = { counts: { m003: 0 }, people: [], review: ['m002 invalid_reference'] };
  expect(privateCase(chat, reference).expected).toEqual(reference);
});
