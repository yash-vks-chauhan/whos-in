import { z } from 'zod';
import { chatSchema, MAX_MESSAGES, MAX_TEXT, type Chat } from '../../chat.js';
import { ImportError, ocrSource, platforms, type OCRLine, type Source } from './sources.js';
export { ImportError, parseSource, readImport, type Source, type OCRLine } from './sources.js';

const sourceId = z.string().regex(/^s[1-9]\d*$/);
const rowId = z.string().regex(/^r[1-9]\d*$/);
const personId = z.string().regex(/^u[1-9]\d*$/);
const displayLabel = z.string().trim().min(1).max(256);
const reason = z.string().regex(/^[a-z-]{1,64}$/);
const draftSchema = z.strictObject({
  version: z.literal(1),
  sources: z
    .array(
      z.strictObject({
        id: sourceId,
        platform: z.enum(platforms),
        warnings: z.array(reason),
      }),
    )
    .min(1)
    .max(30),
  aliasesReviewed: z.boolean(),
  participants: z
    .array(
      z.strictObject({
        id: personId,
        source: sourceId,
        label: displayLabel,
        otherLabels: z.array(displayLabel).max(20_000).optional(),
        aliasOf: personId.nullable(),
      }),
    )
    .max(20_000),
  redact: z.array(z.string().trim().min(1).max(256)).max(200),
  messages: z
    .array(
      z.strictObject({
        id: rowId,
        source: sourceId,
        sender: personId.nullable(),
        text: z.string(),
        at: z.iso.datetime().nullable(),
        replyTo: z.union([rowId, z.literal('missing')]).nullable(),
        status: z.enum(['include', 'review', 'exclude']),
        reason: reason.optional(),
        duplicateOf: rowId.optional(),
        confidence: z.number().min(0).max(1).optional(),
        cropped: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(20_000),
});
export type Draft = z.infer<typeof draftSchema>;
type Row = Draft['messages'][number];
export type Selection = { from?: string; to?: string; rows?: string[]; localOnly?: boolean };
export const CLOUD_SELECTION_LIMIT = 180;

export function checkDraft(value: unknown): Draft {
  const result = draftSchema.safeParse(value);
  if (!result.success)
    throw new ImportError('Invalid local review. Check row fields, IDs, dates and selection statuses.');
  const { sources, participants, messages } = result.data;
  const sourceIds = new Set(sources.map((s) => s.id));
  const people = new Map(participants.map((p) => [p.id, p]));
  const rows = new Map(messages.map((m) => [m.id, m]));
  if (
    sourceIds.size !== sources.length ||
    people.size !== participants.length ||
    rows.size !== messages.length
  )
    throw new ImportError('Repeated source, participant or row ID in the review.');
  for (const p of participants) {
    if (!sourceIds.has(p.source) || (p.aliasOf && people.get(p.aliasOf)?.aliasOf !== null))
      throw new ImportError(
        'Check participants. Each alias must point directly to a different canonical participant.',
      );
  }
  for (const row of messages) {
    if (!sourceIds.has(row.source) || (row.sender && !people.has(row.sender)))
      throw new ImportError('Unknown sender or source on ' + row.id + '.');
    if (
      row.duplicateOf &&
      (!rows.has(row.duplicateOf) || rows.get(row.duplicateOf)?.duplicateOf || row.status !== 'exclude')
    )
      throw new ImportError('Invalid duplicate target or status on ' + row.id + '.');
  }
  return result.data;
}

export function prepareOCR(lines: OCRLine[]): Draft {
  return prepare([ocrSource(lines)]);
}

// Keep native IDs and source identity out of the reviewed chat. Within one
// import only, namespace native message IDs by their actual conversation.
export function prepare(sources: Source[]): Draft {
  const draft: Draft = {
    version: 1,
    sources: [],
    participants: [],
    messages: [],
    redact: [],
    aliasesReviewed: false,
  };
  const native = new Map<string, { row: Row; speaker: string }>();
  const refs = new Map<Row, string>();
  const repeats = new Map<string, Row>();
  const earlierExport = new Map<string, number>();
  for (const [i, source] of sources.entries()) {
    if (!source.records.length)
      throw new ImportError('An input has no records. Select a conversation with text.');
    const id = 's' + (i + 1);
    const serialized = JSON.stringify(source);
    const previous = earlierExport.get(serialized);
    if (previous === undefined) earlierExport.set(serialized, draft.messages.length);
    draft.sources.push({ id, platform: source.platform, warnings: source.warnings });
    const key = (msg: string) =>
      JSON.stringify([source.platform, source.namespace ?? null, source.namespace ? null : id, msg]);
    // Scan the entire source first. An anonymous message can precede the
    // first ID-bearing post by a person with the same display name.
    const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
    const identified = new Set<string>();
    const labels = new Map<string, Set<string>>();
    for (const record of source.records) {
      const label = record.author?.trim();
      const speaker = record.speakerId?.trim();
      if (!label || !speaker) continue;
      identified.add(fold(label));
      const names = labels.get(speaker) ?? new Set<string>();
      names.add(label);
      labels.set(speaker, names);
    }
    const speakers = new Map<string, string>();
    for (const [position, entry] of source.records.entries()) {
      if (previous !== undefined) {
        const original = draft.messages[previous + position]!;
        draft.messages.push({
          ...original,
          id: 'r' + (draft.messages.length + 1),
          source: id,
          duplicateOf: original.duplicateOf ?? original.id,
          status: 'exclude',
          reason: 'repeated-export',
        });
        continue;
      }
      let sender: string | null = null;
      const label = entry.author?.trim();
      const stable = entry.speakerId?.trim();
      const ambiguous = label && !stable && identified.has(fold(label));
      if (label && !ambiguous) {
        const identity = stable ? 'id:' + stable : 'label:' + label;
        sender = speakers.get(identity) ?? null;
        if (!sender) {
          sender = 'u' + (draft.participants.length + 1);
          speakers.set(identity, sender);
          const others = stable ? [...labels.get(stable)!].filter((name) => name !== label) : [];
          draft.participants.push({
            id: sender,
            source: id,
            label,
            aliasOf: null,
            ...(others.length ? { otherLabels: others } : {}),
          });
        }
      }
      const row: Row = {
        id: 'r' + (draft.messages.length + 1),
        source: id,
        at: entry.at ?? null,
        sender,
        text: entry.text,
        replyTo: null,
        status: entry.skip ? 'exclude' : entry.check || ambiguous ? 'review' : 'include',
        reason: entry.skip ?? entry.check ?? (ambiguous ? 'ambiguous-sender' : undefined),
        confidence: entry.confidence,
        cropped: entry.cropped,
      };
      if (entry.parent) refs.set(row, key(entry.parent));
      if (entry.nativeId) {
        const prior = native.get(key(entry.nativeId));
        const speaker = JSON.stringify([entry.author, entry.speakerId]);
        if (!prior) native.set(key(entry.nativeId), { row, speaker });
        else if (
          prior.row.text === row.text &&
          prior.row.at === row.at &&
          refs.get(prior.row) === refs.get(row) &&
          prior.speaker === speaker
        ) {
          Object.assign(row, { duplicateOf: prior.row.id, status: 'exclude', reason: 'duplicate-id' });
        } else {
          row.status = 'review';
          row.reason = 'conflicting-id';
        }
      }
      // A timestamp match alone is insufficient to merge two messages.
      if (row.at && row.status === 'include' && row.sender) {
        const fingerprint = JSON.stringify([row.at, entry.author, row.text]);
        const old = repeats.get(fingerprint);
        if (old && old.source !== row.source) {
          row.status = 'review';
          row.reason = 'possible-duplicate';
        } else repeats.set(fingerprint, row);
      }
      draft.messages.push(row);
    }
  }
  for (const [message, link] of refs) message.replyTo = native.get(link)?.row.id ?? 'missing';
  if (draft.messages.every((m) => m.at)) draft.messages.sort((a, b) => a.at!.localeCompare(b.at!));
  return checkDraft(draft);
}

export function redactor(draft: Draft) {
  const names = new Set(
    draft.participants
      .flatMap((p) => [p.label, ...(p.otherLabels ?? [])])
      .flatMap(
        (label) =>
          label
            .normalize('NFKC')
            .toLowerCase()
            .match(/[\p{L}\p{M}]+/gu) ?? [],
      ),
  );
  const extra = draft.redact
    .map((s) => s.normalize('NFKC').replace(/[.*+?^$()|[\]\\]/gu, '\\$&'))
    .sort((a, b) => b.length - a.length);
  const manual = extra.length ? new RegExp(extra.join('|'), 'giu') : undefined;
  return (text: string) => {
    // Mask contact data before splitting names into words. Preserve ordinary
    // headcounts, short times, and explicit guest counts such as "+1".
    const normalized = text.normalize('NFKC');
    const cleaned = (manual ? normalized.replace(manual, '[redacted]') : normalized)
      .replace(/(?:https?:\/\/|www\.)[^\s]+/giu, '[link]')
      .replace(/(?<![\p{L}\d_.+'-])[\p{L}\d_.+'-]+@[\p{L}\d_.-]+/gu, '[contact]')
      .replace(/@[\p{L}\p{M}\d_.-]+/gu, '[handle]')
      .replace(/(?:\+?\d[\s().-]*){6,}\d/gu, '[number]')
      .replace(/\b\d{4,6}\b/gu, (value, offset: number, source: string) =>
        /(?:₹|\$|€|\b(?:INR|USD|EUR|RS\.?))\s*$/iu.test(source.slice(0, offset)) ? value : '[number]',
      );
    return cleaned.replace(/[\p{L}\p{M}]+/gu, (word) => (names.has(word.toLowerCase()) ? '[name]' : word));
  };
}

function dateFilter(day?: string) {
  if (day !== undefined && !z.iso.date().safeParse(day).success)
    throw new ImportError('Use YYYY-MM-DD for a UTC day.');
  return day;
}

export function preview(value: unknown, selection: Selection = {}) {
  const draft = checkDraft(value);
  const from = dateFilter(selection.from),
    to = dateFilter(selection.to);
  if (from && to && from > to) throw new ImportError('Start date must precede end date.');
  const all = new Map(draft.messages.map((r) => [r.id, r]));
  const ids = selection.rows && new Set(selection.rows);
  if (ids && [...ids].some((id) => !all.has(id))) throw new ImportError('Unknown row in selection.');
  const warnings = new Set(draft.sources.flatMap((s) => s.warnings));
  const chosen = new Set<string>();
  const blocked = new Set<string>();
  for (const row of draft.messages) {
    if (row.status === 'exclude' || (ids && !ids.has(row.id))) continue;
    if ((from || to) && !row.at) {
      blocked.add(row.id + ' needs a date or explicit exclusion');
      continue;
    }
    const day = row.at?.slice(0, 10);
    if (day && ((from && day < from) || (to && day > to))) continue;
    chosen.add(row.id);
  }

  // Include earlier parents outside the selected range. Manual exclusions
  // always win. Unavailable links stay missing for the agent's conflict check.
  const context = new Set<string>();
  const included = new Set(chosen);
  const parents = new Map<string, string>();
  for (const id of included) {
    const row = all.get(id)!;
    if (row.status === 'review' || !row.sender || !row.text.trim()) blocked.add(id + ' needs review');
    if (row.text.length > 1_200) blocked.add(id + ' exceeds 1,200 characters. Shorten the message.');
    if (!row.replyTo) continue;
    const parent = all.get(row.replyTo);
    const actual = parent?.duplicateOf ? all.get(parent.duplicateOf) : parent;
    if (!actual || actual.status === 'exclude') {
      warnings.add(id + ' missing parent');
      continue;
    }
    parents.set(id, actual.id);
    if (!included.has(actual.id)) {
      included.add(actual.id);
      context.add(actual.id);
    }
  }
  const rows = draft.messages.filter((row) => included.has(row.id));
  if (!rows.length) blocked.add('Select at least one message');
  const limit = selection.localOnly ? MAX_MESSAGES : CLOUD_SELECTION_LIMIT;
  if (rows.length > limit) blocked.add('Selected messages and parents exceed ' + limit + ' rows');
  const speakers = new Map(draft.participants.map((p) => [p.id, p.aliasOf ?? p.id]));
  if (
    !draft.aliasesReviewed &&
    (new Set(rows.map((r) => r.source)).size > 1 || draft.participants.some((p) => p.aliasOf))
  )
    blocked.add('Review aliases before combining identities or sources');
  if (rows.some((r) => !r.at)) warnings.add('undated-preserve-file-order');
  const tokens = new Map<string, string>();
  const idsOut = new Map(rows.map((r, i) => [r.id, 'm' + String(i + 1).padStart(3, '0')]));
  const redact = redactor(draft);
  const reference: { row: string; sender: string; alias: string; message: string }[] = [];
  const messages = blocked.size
    ? []
    : rows.map((row) => {
        const key = speakers.get(row.sender!) ?? row.id;
        if (!tokens.has(key)) tokens.set(key, 'P' + (tokens.size + 1));
        const alias = tokens.get(key)!;
        reference.push({ row: row.id, sender: row.sender!, alias, message: idsOut.get(row.id)! });
        return {
          id: idsOut.get(row.id)!,
          author: alias,
          participantId: alias,
          text: redact(row.text),
          ...(row.replyTo ? { replyTo: idsOut.get(parents.get(row.id)!) ?? 'missing' } : {}),
        };
      });
  const parsed = chatSchema.safeParse({ messages });
  if (!blocked.size && !parsed.success)
    blocked.add(
      'Check message order, reply links, 1,200 characters per message and ' + MAX_TEXT + ' total characters',
    );
  return {
    imported: draft.messages.length,
    selected: chosen.size,
    context: [...context],
    excluded: draft.messages.length - rows.length,
    warnings: [...warnings],
    blocked: [...blocked],
    reference,
    chat: parsed.success && !blocked.size ? parsed.data : null,
  };
}

export function exportChat(value: unknown, options: Selection & { approve?: boolean } = {}): Chat {
  if (options.approve !== true)
    throw new ImportError('Review the local preview and explicitly approve export.');
  const result = preview(value, options);
  if (!result.chat) throw new ImportError('Resolve the local preview blockers before export.');
  return result.chat;
}
