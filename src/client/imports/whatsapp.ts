import { checkDraft, ImportError, parseSource, prepare, type Draft } from './index.js';

type Row = Draft['messages'][number];
export type DateOrder = 'dmy' | 'mdy';

function newId(prefix: string, taken: Set<string>) {
  let i = taken.size + 1;
  while (taken.has(prefix + i)) i++;
  const id = prefix + i;
  taken.add(id);
  return id;
}

// One draft is explicitly bound to one user-chosen group. Copies have no
// conversation ID, message ID or trusted parent links. Never infer a reply.
export function appendWhatsApp(previous: unknown, text: string, order?: DateOrder) {
  const draft = previous === undefined ? undefined : checkDraft(previous);
  if (draft && (draft.sources.length !== 1 || draft.sources[0]!.platform !== 'whatsapp'))
    throw new ImportError('Choose a WhatsApp-only group.');
  const source = draft?.sources[0];
  const saved = source?.warnings.find((w) => w.startsWith('date-order-'));
  const dateOrder = order ?? (saved === 'date-order-mdy' ? 'mdy' : 'dmy');
  const setting = 'date-order-' + dateOrder;
  if (saved && setting !== saved)
    throw new ImportError('Use the same date order for all copies from this group.');
  const batch = prepare([parseSource(text, { format: 'whatsapp', dateOrder })]);
  if (!batch.messages.some((r) => r.sender && r.at && r.status === 'include'))
    throw new ImportError(
      'Copy messages with the sender, numeric date and time. No recognizable WhatsApp messages were saved.',
    );
  batch.sources[0]!.warnings.push(setting);
  if (!draft || !source) return { draft: batch, added: batch.messages.length, overlap: 0, dateOrder };

  const participants = new Set(draft.participants.map((p) => p.id));
  const ids = new Set(draft.messages.map((m) => m.id));
  const byLabel = new Map<string, string | null>();
  for (const p of draft.participants) byLabel.set(p.label, byLabel.has(p.label) ? null : p.id);
  const senders = new Map<string, string>();
  for (const p of batch.participants) {
    let id = byLabel.get(p.label);
    if (id === null)
      throw new ImportError('The same name identifies several people. Review the sender before importing.');
    if (!id) {
      id = newId('u', participants);
      draft.participants.push({ ...p, id, source: source.id });
    }
    senders.set(p.id, id);
  }

  // Count matching occurrences rather than collapsing identical texts in a batch.
  // Preserve prior edits, exclusions, reply links and redaction instructions.
  const signature = (r: Row) => JSON.stringify([r.at, r.sender, r.text]);
  const slot = (r: Row) => JSON.stringify([r.at?.slice(0, 16), r.sender]);
  const available = new Map<string, number>();
  const knownSlots = new Set<string>();
  for (const row of draft.messages) {
    const key = signature(row);
    available.set(key, (available.get(key) ?? 0) + 1);
    if (row.at && row.sender) knownSlots.add(slot(row));
  }
  let overlap = 0;
  for (const r of batch.messages) {
    const row = { ...r, source: source.id, sender: r.sender ? senders.get(r.sender)! : null };
    const key = signature(row);
    const remaining = available.get(key) ?? 0;
    if (remaining) {
      available.set(key, remaining - 1);
      overlap++;
      continue;
    }
    if (row.status === 'include' && knownSlots.has(slot(row))) {
      row.status = 'review';
      row.reason = 'possible-edit-or-repeat';
    }
    row.id = newId('r', ids);
    draft.messages.push(row);
  }
  source.warnings = [...new Set([...source.warnings, ...batch.sources[0]!.warnings])];
  if (draft.messages.every((r) => r.at)) draft.messages.sort((a, b) => a.at!.localeCompare(b.at!));
  else source.warnings = [...new Set([...source.warnings, 'undated-preserve-file-order'])];
  return { draft: checkDraft(draft), added: batch.messages.length - overlap, overlap, dateOrder };
}
