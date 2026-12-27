import { checkDraft, ImportError, parseSource, prepare, type Draft } from './index.js';
import { orderByTime, orderName, type DateOrder } from './parse.js';

type Row = Draft['messages'][number];
export type { DateOrder };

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
  const setting = source?.warnings.find((w) => w.startsWith('date-order-'));
  const saved = setting ? (setting === 'date-order-mdy' ? 'mdy' : 'dmy') : undefined;
  if (saved && order && order !== saved)
    throw new ImportError('Use the same date order for all copies from this group.');
  const copy = parseSource(text, { format: 'whatsapp', dateOrder: order ?? saved });
  const batch = prepare([copy]);
  if (!batch.messages.some((r) => r.sender && r.at && r.status === 'include'))
    throw new ImportError(
      'Copy messages with the sender, numeric date and time. No recognizable WhatsApp messages were saved.',
    );
  const dateOrder = copy.dateOrder ?? 'dmy';
  const notes = batch.sources[0]!.notes ?? [];
  if (!draft || !source) {
    batch.sources[0]!.warnings.push('date-order-' + dateOrder);
    return { draft: batch, added: batch.messages.length, overlap: 0, dateOrder, notes };
  }
  if (!saved) source.warnings.push('date-order-' + dateOrder);
  // The order of the first copies was a guess, and this copy shows the other one.
  else if (dateOrder !== saved && source.warnings.some((w) => w.startsWith('ambiguous-day-month'))) {
    source.warnings = source.warnings.map((w) => (w === setting ? 'date-order-' + dateOrder : w));
    notes.push(`Earlier copies of this group were read as ${orderName[saved]}. Check their dates.`);
  }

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
  const slot = (r: Row) => JSON.stringify([r.at?.slice(0, 16), r.sender]);
  const signature = (r: Row) => slot(r) + JSON.stringify(r.text);
  const available = new Map<string, Row[]>();
  const knownSlots = new Set<string>();
  for (const row of draft.messages) {
    available.set(signature(row), [...(available.get(signature(row)) ?? []), row]);
    if (row.at && row.sender) knownSlots.add(slot(row));
  }
  // An export from an iPhone has seconds and a copied message has none.
  const noSeconds = (r: Row) => r.at?.slice(17, 19) === '00';
  let overlap = 0;
  let last: Row | undefined;
  for (const r of batch.messages) {
    const row = { ...r, source: source.id, sender: r.sender ? senders.get(r.sender)! : null };
    const same = available.get(signature(row)) ?? [];
    const known =
      same.find((old) => old.at === row.at) ?? same.find((old) => noSeconds(old) || noSeconds(row));
    if (known) {
      same.splice(same.indexOf(known), 1);
      overlap++;
      last = known;
      continue;
    }
    if (row.status === 'include' && knownSlots.has(slot(row))) {
      row.status = 'review';
      row.reason = 'possible-edit-or-repeat';
    }
    row.id = newId('r', ids);
    // A row without a time stays behind the row before it in this copy.
    if (row.at || !last) draft.messages.push(row);
    else draft.messages.splice(draft.messages.indexOf(last) + 1, 0, row);
    last = row;
  }
  source.warnings = [...new Set([...source.warnings, ...batch.sources[0]!.warnings])];
  if (draft.messages.some((r) => !r.at))
    source.warnings = [...new Set([...source.warnings, 'undated-preserve-file-order'])];
  // A review file holds up to 50 notes.
  if (notes.length) source.notes = [...new Set([...(source.notes ?? []), ...notes])].slice(-50);
  draft.messages = orderByTime(draft.messages);
  return { draft: checkDraft(draft), added: batch.messages.length - overlap, overlap, dateOrder, notes };
}
