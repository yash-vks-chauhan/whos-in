import { expect, test, vi } from 'vitest';
import type { Provider } from '../src/contracts.js';
import { LocalModelLimit } from '../src/providers.js';
import { prepare } from '../src/client/imports/index.js';
import { analyzeDraft, previewDraft } from '../src/client/wa-sync/analysis.js';

function example() {
  const draft = prepare([
    {
      platform: 'whatsapp',
      warnings: [],
      records: [
        {
          nativeId: 'original-a',
          author: 'Anya',
          text: 'Anya asks who is joining Secret Location. Call 9876543210.',
        },
        { nativeId: 'original-b', author: 'Mira', text: 'PRIVATE-UNRELATED' },
        { nativeId: 'original-c', author: 'Mira', text: 'Count me in +1', parent: 'original-a' },
        { nativeId: 'original-d', author: 'Mira', text: 'PRIVATE-EXCLUDED', skip: 'deleted' },
      ],
    },
  ]);
  draft.redact = ['Secret Location'];
  return draft;
}

function fake() {
  const calls: string[] = [];
  const provider: Provider = {
    name: 'ollama',
    model: 'test-local',
    async complete(request) {
      calls.push(JSON.stringify(request));
      const base = { model: 'TEST-UNTRUSTED-MODEL', usage: { input: 9, output: 3 } };
      if (!request.history.length)
        return { ...base, text: '', calls: [{ name: 'retrieve_evidence', id: 'x', args: {} }] };
      const text = JSON.stringify({
        activities: [{ id: 'm001', label: 'UNTRUSTED-LABEL \u001b[31m' }],
        updates: [{ id: 'm002', activityId: 'm001', status: 'confirmed', guests: 1 }],
      });
      return { ...base, text, calls: [] };
    },
  };
  return { provider, calls };
}

test('approved local analysis includes quoted context, masks sensitive text and returns only structured evidence', async () => {
  const draft = example();
  const original = structuredClone(draft);
  const { provider, calls } = fake();
  const review = previewDraft(draft, 1);
  expect(review.context).toEqual(['r1']);
  expect(review.chat?.messages).toMatchObject([
    { id: 'm001', author: 'P1' },
    { id: 'm002', author: 'P2', replyTo: 'm001' },
  ]);
  vi.stubEnv('SENTRY_DSN', 'https://fixture@host.invalid/1');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request')));
  try {
    const result = await analyzeDraft(draft, 1, provider);
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      messages: 2,
      context: 1,
      activities: [
        {
          id: 'm001',
          count: 2,
          people: [{ participant: 'P2', status: 'confirmed', guests: 1, evidence: ['m001', 'm002'] }],
        },
      ],
      questions: [{ participant: 'P2', messageId: 'm002', reason: 'guest_name' }],
      usage: { input: 18, output: 6, cached: 0 },
      trace: { mode: 'local', spans: 6, verified: true },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /Anya|Mira|Secret|asks who|Count me in|UNTRUSTED|original-|9876543210|joining|PRIVATE|Guest name/i,
    );
    expect(calls).toHaveLength(2);
    expect(calls.join('')).not.toMatch(/Anya|Mira|Secret Location|9876543210|PRIVATE|original-/);
    expect(calls[1]).toContain('[redacted]');
    expect(calls[1]).toContain('[number]');
    expect(draft).toEqual(original);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

test('a chat that is too long for the local model says so', async () => {
  const provider: Provider = {
    ...fake().provider,
    complete: async () => {
      throw new LocalModelLimit('context');
    },
  };
  await expect(analyzeDraft(example(), 1, provider)).rejects.toThrow('This chat is too long for the local model.');
});

test('invalid input, unresolved reviewed parents and cloud providers fail before model access', async () => {
  const { provider, calls } = fake();
  const draft = example();
  for (const limit of [0, -1, 1.5, 181, NaN])
    await expect(analyzeDraft(draft, limit, provider)).rejects.toThrow('1 to 180');
  for (const name of ['anthropic', 'openai'] as const)
    await expect(analyzeDraft(draft, 1, { ...provider, name })).rejects.toThrow('local Ollama');
  draft.sources[0]!.platform = 'telegram';
  await expect(analyzeDraft(draft, 1, provider)).rejects.toThrow('single WhatsApp group');
  draft.sources[0]!.platform = 'whatsapp';
  draft.messages[0]!.status = 'review';
  expect(previewDraft(draft, 1).chat).toBeNull();
  await expect(analyzeDraft(draft, 1, provider)).rejects.toThrow('blockers');
  for (const m of draft.messages) m.status = 'exclude';
  await expect(analyzeDraft(draft, 1, provider)).rejects.toThrow('No eligible messages');
  expect(calls).toHaveLength(0);
});

test('even nested quotes cannot drag more than 180 rows into an approved local window', async () => {
  const { provider, calls } = fake();
  const draft = prepare([
    {
      platform: 'whatsapp',
      warnings: [],
      records: Array.from({ length: 181 }, (_, i) => ({
        author: 'Anya',
        nativeId: 'n' + i,
        text: 'Message ' + i,
        ...(i ? { parent: 'n' + (i - 1) } : {}),
      })),
    },
  ]);
  expect(() => previewDraft(draft, 1)).toThrow('Quoted context');
  await expect(analyzeDraft(draft, 1, provider)).rejects.toThrow('Quoted context');
  expect(calls).toHaveLength(0);
});

test('provider failures are sanitized, concurrent runs cannot overlap and the next run can succeed', async () => {
  const { provider } = fake();
  const draft = example();
  let cancel!: () => void;
  const paused = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error('PRIVATE-FAILURE'));
  });
  const active = analyzeDraft(draft, 1, { ...provider, complete: () => paused });
  await expect(analyzeDraft(draft, 1, provider)).rejects.toThrow('already running');
  cancel();
  await expect(active).rejects.toThrow(/^Local analysis failed\. Check Ollama and the selected messages\.$/);
  await expect(analyzeDraft(draft, 1, provider)).resolves.toMatchObject({ trace: { verified: true } });
});
