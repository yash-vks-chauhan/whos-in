import { expect, test } from 'vitest';
import { addPerson, goa } from '../src/domain/plan.js';
import { exportChat, parseSource, prepare, type Source } from '../src/client/imports/index.js';
import { matchImport } from '../src/client/imports/match.js';
import { buildRequest } from '../src/client/imports/request.js';

const telegram = () =>
  parseSource(
    JSON.stringify({
      id: 19,
      messages: [
        { id: 1, from: 'Neha', from_id: 'user1', text: 'Who is staying Friday?' },
        { id: 2, from: 'Aman', from_id: 'user2', text: 'Me!', reply_to_message_id: 1 },
        { id: 3, from: 'Aman', from_id: 'user3', text: 'Only Saturday' },
        { id: 4, from: 'Aman', from_id: 'user2', text: 'Friday still works for me' },
      ],
    }),
    { format: 'telegram' },
  );

const instagram = () =>
  parseSource(
    JSON.stringify({
      messages: [{ sender_name: '@new_trip_handle', content: 'I can no longer stay Friday' }],
    }),
    { format: 'instagram' },
  );

test('two Amans and an unknown Instagram account stay separate until the organizer identifies them', () => {
  const plan = goa('trip');
  addPerson(plan, { id: 'aman2', name: 'AMAN' });
  const draft = prepare([telegram(), instagram()]);
  draft.aliasesReviewed = true;
  const before = structuredClone({ draft, plan });
  const result = matchImport(draft, plan);
  expect(result.people).toEqual({});
  expect(result.review).toMatchObject([
    { alias: 'P1', sender: 'u1', candidates: ['neha'], reason: 'approval_required' },
    { alias: 'P2', sender: 'u2', candidates: ['aman', 'aman2'], reason: 'shared_name' },
    { alias: 'P3', sender: 'u3', candidates: ['aman', 'aman2'], reason: 'shared_name' },
    { alias: 'P4', sender: 'u4', candidates: [], reason: 'unlinked', platform: 'instagram' },
  ]);
  const partial = matchImport(draft, plan, { approved: { u2: 'aman', u3: 'aman2' } });
  expect(partial.people).toEqual({ P2: 'aman', P3: 'aman2' });
  expect(partial.review.map((r) => r.sender)).toEqual(['u1', 'u4']);
  const completed = matchImport(draft, plan, {
    saved: JSON.parse(JSON.stringify(partial.mapping)),
    approved: { u1: 'neha', u4: 'priya' },
  });
  expect(completed.people).toEqual({ P1: 'neha', P2: 'aman', P3: 'aman2', P4: 'priya' });
  expect(completed.review).toEqual([]);
  expect({ draft, plan }).toEqual(before);
  expect(JSON.stringify(completed.mapping)).not.toMatch(/@new_trip_handle|Friday|Telegram|Instagram/);
  expect(JSON.stringify(exportChat(draft, { approve: true }))).not.toMatch(/new_trip_handle|aman2|neha|trip/);
});

test('approval follows the reviewed sender when a new selection renumbers P1 and includes reply parents', () => {
  const draft = prepare([telegram()]);
  const plan = goa('trip');
  const { mapping, review } = matchImport(draft, plan, { approved: { u2: 'aman' } });
  // A single matching name in the plan is ambiguous when two imported people share it.
  expect(review.find((r) => r.sender === 'u3')?.reason).toBe('shared_name');
  const selected = matchImport(draft, plan, { rows: ['r4'], saved: mapping });
  expect(selected.people).toEqual({ P1: 'aman' });
  expect(selected.references.m001?.[0]?.row).toBe('r4');
  const context = matchImport(draft, plan, { rows: ['r2'], saved: mapping });
  expect(context.people).toEqual({ P2: 'aman' });
  expect(context.references).toEqual({
    m001: [{ row: 'r1', source: 's1', platform: 'telegram', sender: 'u1' }],
    m002: [{ row: 'r2', source: 's1', platform: 'telegram', sender: 'u2' }],
  });
  expect(matchImport(draft, plan, { rows: ['r3'], saved: mapping }).people).toEqual({});
});

test('overlapping screenshot rows stay attached to the right exported message without extra votes', () => {
  const capture = (texts: string[]): Source => ({
    platform: 'screenshot',
    warnings: [],
    records: texts.map((text) => ({ text, confidence: 0.92, check: 'ocr' })),
  });
  const draft = prepare([
    telegram(),
    capture(['Me!', 'Only Saturday']),
    capture(['Only Saturday', 'See you']),
  ]);
  // An organizer has checked the OCR and overlap. One cropped duplicate has no sender.
  Object.assign(draft.messages[4]!, { status: 'exclude', sender: 'u2', duplicateOf: 'r2' });
  Object.assign(draft.messages[5]!, { status: 'exclude', sender: 'u3', duplicateOf: 'r3' });
  Object.assign(draft.messages[6]!, { status: 'exclude', duplicateOf: 'r3' });
  Object.assign(draft.messages[7]!, { status: 'include', sender: 'u2' });
  draft.aliasesReviewed = true;
  const result = matchImport(draft, goa('trip'), { approved: { u2: 'aman' } });
  const chat = exportChat(draft, { approve: true });
  expect(Object.keys(result.references)).toEqual(chat.messages.map((m) => m.id));
  expect(chat.messages).toHaveLength(5);
  expect(result.references.m003).toEqual([
    { row: 'r3', source: 's1', platform: 'telegram', sender: 'u3' },
    { row: 'r6', source: 's2', platform: 'screenshot', sender: 'u3' },
    { row: 'r7', source: 's3', platform: 'screenshot', sender: null },
  ]);
  expect(result.references.m005).toEqual([{ row: 'r8', source: 's3', platform: 'screenshot', sender: 'u2' }]);
  expect(JSON.stringify(chat)).not.toMatch(/screenshot|telegram|u2|r7/);
});

test('saved approvals cannot cross plans, modified drafts, unknown participants or invalid sender IDs', () => {
  const plan = goa('trip');
  const draft = prepare([instagram()]);
  const { mapping } = matchImport(draft, plan, { approved: { u1: 'priya' } });
  expect(matchImport(draft, plan, { saved: mapping }).people).toEqual({ P1: 'priya' });
  expect(() => matchImport(draft, goa('elsewhere'), { saved: mapping })).toThrow('different plan');
  const changed = structuredClone(draft);
  changed.messages[0]!.text = 'Another export with the same sender label';
  expect(() => matchImport(changed, plan, { saved: mapping })).toThrow('different plan');
  const invalid: Record<string, string>[] = [{ u9: 'aman' }, { u1: 'absent' }];
  for (const approved of invalid) expect(() => matchImport(draft, plan, { approved })).toThrow('Unknown');
  expect(() => matchImport(draft, plan, { approved: { P1: 'priya' } })).toThrow('identity mapping');
  expect(() => matchImport(draft, plan, { saved: { ...mapping, approved: null } })).toThrow(
    'identity mapping',
  );
  delete plan.participants.priya;
  expect(() => matchImport(draft, plan, { saved: mapping })).toThrow('Unknown');
});

test('aliases require review and inconsistent approvals cannot silently merge two people', () => {
  const draft = prepare([telegram(), instagram()]);
  const plan = goa('trip');
  expect(() => matchImport(draft, plan)).toThrow('preview blockers');
  draft.aliasesReviewed = true;
  expect(() => matchImport(draft, plan, { approved: { u2: 'aman', u4: 'aman' } })).toThrow('aliasOf');
  draft.participants[3]!.aliasOf = 'u2';
  expect(() => matchImport(draft, plan, { approved: { u2: 'aman', u4: 'priya' } })).toThrow('Conflicting');
  const linked = matchImport(draft, plan, { approved: { u4: 'aman' } });
  expect(linked.people).toEqual({ P2: 'aman' });
  expect(linked.mapping.approved).toEqual({ u2: 'aman' });
  expect(matchImport(draft, plan, { saved: linked.mapping, rows: ['r5'] }).people).toEqual({ P1: 'aman' });
});

test('an approved request hides everybody in the plan and keeps the alias of matched senders', () => {
  const plan = goa('trip');
  plan.participants.rahul!.name = 'Rahul Verma';
  const draft = prepare([
    parseSource('Aman K: I paid Rahul ₹1500\nR V: Priya and @Neha owe me', { format: 'paste' }),
  ]);
  const texts = (approved: Record<string, string>) =>
    buildRequest(draft, plan, { batch: 'b1', approve: true, approved }).request!.chat.messages.map((m) => m.text);
  expect(texts({ u2: 'rahul' })).toEqual(['I paid P2 ₹1500', '[name] and [name] owe me']);
  expect(texts({})).toEqual(['I paid [name] ₹1500', '[name] and [name] owe me']);
  // Rahul is matched to a sender who is not part of this selection.
  const alone = buildRequest(draft, plan, { batch: 'b1', approve: true, rows: ['r1'], approved: { u2: 'rahul' } });
  expect(alone.request!.chat.messages[0]!.text).toBe('I paid [name] ₹1500');
});
