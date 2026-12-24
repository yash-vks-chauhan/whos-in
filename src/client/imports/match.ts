import { createHash } from 'node:crypto';
import { z } from 'zod';
import { id, label, type Plan } from '../../domain/plan.js';
import { ImportError, preview, type Draft, type Selection } from './index.js';
import type { Platform } from './sources.js';

const approvals = z.record(z.string().regex(/^u[1-9]\d*$/), id);
const planId = z.string().min(1).max(256);
const roster = z.object({
  id: planId,
  participants: z.record(id, z.object({ id, name: label })),
});
const mapping = z.strictObject({
  version: z.literal(1),
  planId,
  draftId: z.string().regex(/^[a-f0-9]{64}$/),
  approved: approvals,
});

export type LocalMapping = z.infer<typeof mapping>;
export type MatchOptions = Selection & { approved?: Record<string, string>; saved?: unknown };

type Reference = { row: string; source: string; platform: Platform; sender: string | null };
type Review = {
  alias: string;
  sender: string;
  label: string;
  source: string;
  platform: Platform;
  candidates: string[];
  reason: 'shared_name' | 'unlinked' | 'approval_required';
};

const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

// Local organizer data only. Only "people" belongs in the analysis request.
// P1 can change with the selection, and u1 can change with the draft. Neither
// is a durable account ID, so bind saved decisions to the full private review.
export function matchImport(
  draft: Draft,
  plan: Pick<Plan, 'id' | 'participants'>,
  options: MatchOptions = {},
) {
  const selected = preview(draft, options);
  if (!selected.chat) throw new ImportError('Resolve the local preview blockers before matching.');
  const checked = roster.safeParse(plan);
  if (!checked.success || Object.entries(checked.data.participants).some(([key, p]) => key !== p.id))
    throw new ImportError('Check the plan ID and participant list.');
  const saved = mapping.optional().safeParse(options.saved);
  const approved = approvals.optional().safeParse(options.approved);
  if (!saved.success || !approved.success) throw new ImportError('Check the local identity mapping.');
  const draftId = createHash('sha256').update(JSON.stringify(draft)).digest('hex');
  if (saved.data && (saved.data.planId !== plan.id || saved.data.draftId !== draftId))
    throw new ImportError('This mapping belongs to a different plan or review. Match again.');

  const senders = new Map(draft.participants.map((p) => [p.id, p]));
  const canonical = (sender: string) => senders.get(sender)?.aliasOf ?? sender;
  const assignments = new Map<string, string>();
  for (const choices of [saved.data?.approved, approved.data]) {
    const batch = new Map<string, string>();
    for (const [sender, person] of Object.entries(choices ?? {})) {
      if (!senders.has(sender) || !Object.hasOwn(checked.data.participants, person))
        throw new ImportError('Unknown sender or plan participant. Review the mapping.');
      const key = canonical(sender);
      if (batch.has(key) && batch.get(key) !== person)
        throw new ImportError('Conflicting assignments for linked senders. Review aliases.');
      batch.set(key, person);
    }
    for (const [key, person] of batch) assignments.set(key, person);
  }
  if (new Set(assignments.values()).size !== assignments.size)
    throw new ImportError('Link matching senders with aliasOf before assigning them to one person.');

  const labels = new Map<string, Set<string>>();
  for (const p of draft.participants) {
    const key = normalize(p.label);
    if (!labels.has(key)) labels.set(key, new Set());
    labels.get(key)!.add(canonical(p.id));
  }
  const participants = Object.values(checked.data.participants);
  const platforms = new Map(draft.sources.map((s) => [s.id, s.platform]));
  const duplicates = new Map<string, Reference[]>();
  const rows = new Map<string, Reference>();
  for (const m of draft.messages) {
    const ref = { row: m.id, source: m.source, platform: platforms.get(m.source)!, sender: m.sender };
    rows.set(m.id, ref);
    if (m.duplicateOf) {
      if (!duplicates.has(m.duplicateOf)) duplicates.set(m.duplicateOf, []);
      duplicates.get(m.duplicateOf)!.push(ref);
    }
  }

  const people: Record<string, string> = {};
  const review: Review[] = [];
  const references: Record<string, Reference[]> = {};
  const seen = new Set<string>();
  for (const { row, message, sender, alias } of selected.reference) {
    references[message] = [rows.get(row)!, ...(duplicates.get(row) ?? [])];
    const person = assignments.get(canonical(sender));
    if (person) {
      people[alias] = person;
      continue;
    }
    if (seen.has(sender)) continue;
    seen.add(sender);
    const p = senders.get(sender)!;
    const key = normalize(p.label);
    const candidates = participants.filter((entry) => normalize(entry.name) === key).map((entry) => entry.id);
    const shared = candidates.length > 1 || labels.get(key)!.size > 1;
    review.push({
      alias,
      sender,
      label: p.label,
      source: p.source,
      platform: platforms.get(p.source)!,
      candidates,
      reason: shared ? 'shared_name' : candidates.length ? 'approval_required' : 'unlinked',
    });
  }
  const local: LocalMapping = {
    version: 1,
    planId: plan.id,
    draftId,
    approved: Object.fromEntries(assignments),
  };
  return { people, review, mapping: local, references };
}
