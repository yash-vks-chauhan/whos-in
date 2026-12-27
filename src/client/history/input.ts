import { z } from 'zod';
import { checkDraft, redactor, type Draft } from '../imports/index.js';
import { digest, makeChat, partition, type Row, type Window } from '../../history/windows.js';

// Texts for the organizer. They name row IDs at most, never a person or a quote.
export class HistoryError extends Error {}

export const groupKey = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
export type HistorySource = ReturnType<typeof stageHistory>;

export function sanitizeText(text: string) {
  return (
    text
      .replace(/[\p{Cf}\u007f-\u009f]/gu, ' ')
      .replace(/(?:[\w-]+\.)+[a-z]{2,10}\b(?:\/\S*)?/gi, '[link]')
      .replace(/@/gu, '[at]')
      .replace(/(?:\d[\s().-]*){7,}/gu, '[number]')
      .replace(/[\w-]{32,}/gu, '[token]')
      .trim() || '[redacted]'
  );
}

// Stage one conversation at a time. Dates and native identities never need
// to enter inference. The full review fingerprint is local and invalidates
// an old approval even when a change does not affect redacted text.
export function stageHistory(value: unknown, group: string) {
  groupKey.parse(group);
  const draft = checkDraft(value);
  if (draft.sources.length !== 1) throw Error('Select one group per history run.');
  const source = draft.sources[0]!;
  if (draft.participants.some((p) => p.aliasOf) && !draft.aliasesReviewed)
    throw Error('Review participant aliases first.');
  const names = new Map(draft.participants.map((p) => [p.id, p.aliasOf ?? p.id]));
  const identities = new Map(draft.participants.map((p) => [p.id, digest(p)]));
  const originals = new Map(draft.messages.map((m) => [m.id, m]));
  const positions = new Map<string, number>();
  const redact = redactor(draft);
  const rows: Row[] = [];
  const blocked: string[] = [];
  let last = NaN;
  for (const m of draft.messages) {
    if (m.status === 'exclude') continue;
    if (m.status !== 'include' || !m.sender || !m.text.trim() || m.text.length > 8192) {
      blocked.push(m.id);
      continue;
    }
    const text = sanitizeText(redact(m.text));
    if (text.length > 8192 || Buffer.byteLength(JSON.stringify(text)) > 8192) {
      blocked.push(m.id);
      continue;
    }
    const time = Date.parse(m.at ?? '');
    const gap =
      Number.isFinite(last) && Number.isFinite(time)
        ? time < last
          ? -1
          : Math.ceil((time - last) / 60000)
        : 0;
    const target = m.replyTo && originals.get(m.replyTo);
    const ref = target ? (target.duplicateOf ?? target.id) : undefined;
    const parent = m.replyTo ? (ref && positions.has(ref) ? ref : 'missing') : undefined;
    positions.set(m.id, rows.length);
    rows.push({ id: m.id, speaker: names.get(m.sender)!, gap, text, ...(parent ? { parent } : {}) });
    last = time;
  }
  const review = digest({ group, draft });
  const ranges = partition(rows);
  return {
    review,
    group,
    platform: source.platform,
    total: draft.messages.length,
    skipped: draft.messages.filter((m) => m.status === 'exclude').length,
    truncated: source.warnings.includes('latest-messages-only'),
    warnings: source.warnings,
    blocked,
    positions,
    rows,
    ranges,
    identities,
  };
}

export function previewHistory(value: unknown, group: string) {
  const { rows, positions: _, identities: _id, ranges, ...metadata } = stageHistory(value, group);
  return { ...metadata, selected: rows.length, batches: ranges.length, rows };
}

export function requireApproval(src: HistorySource, approval: string) {
  if (approval !== src.review) throw new HistoryError('The review changed. Preview the group again.');
  if (src.blocked.length) throw new HistoryError('Resolve or exclude blocked rows before analysis.');
  if (!src.rows.length) throw new HistoryError('Choose at least one included message.');
  if (src.truncated)
    throw new HistoryError('The snapshot omits older messages. Use complete exports instead.');
}

// The messages that a row quotes, nearest first. A parent always comes earlier.
export function quotedBy(src: Pick<HistorySource, 'rows' | 'positions'>, id: string) {
  const parent = (key: string) => src.rows[src.positions.get(key)!]!.parent;
  const chain: string[] = [];
  for (let next = parent(id); next && next !== 'missing'; next = parent(next)) chain.push(next);
  return chain;
}

// Include explicit older parents as sparse context, never as extra targets.
// Limit expansion across pathological quote chains. Missing ancestry stays
// unresolved, and no synthetic parent or speaker is supplied to a model.
export function segment(src: Pick<HistorySource, 'rows' | 'positions'>, range: Window) {
  const { left, right, start, end } = range;
  const indexes = new Set<number>();
  for (let i = left; i < right; i++) indexes.add(i);
  let budget = 3500;
  const uncertain = new Set<string>();
  for (let i = start; i < end; i++) {
    let next = src.rows[i]!.parent;
    for (let depth = 0; next && next !== 'missing'; depth++) {
      const index = src.positions.get(next);
      if (index === undefined || index >= i || depth >= 16) {
        uncertain.add(src.rows[i]!.id);
        break;
      }
      const p = src.rows[index]!;
      if (!indexes.has(index)) {
        const size = Buffer.byteLength(JSON.stringify(p.text)) + 30;
        if (size > budget || indexes.size >= 200) {
          uncertain.add(src.rows[i]!.id);
          break;
        }
        indexes.add(index);
        budget -= size;
      }
      next = p.parent;
    }
  }
  const order = [...indexes].sort((a, b) => a - b);
  const entries = order.map((i) => src.rows[i]!);
  const chat = makeChat(entries, { left: 0, right: entries.length, start: 0, end: entries.length });
  const breaks = new Set<string>();
  for (const [i, m] of chat.messages.entries()) {
    const row = entries[i]!;
    if (i && (row.gap < 0 || row.gap > 180 || order[i - 1]! + 1 !== order[i])) breaks.add(m.id);
  }
  const ids = new Map(chat.messages.map((m, i) => [m.id, entries[i]!.id]));
  const target = new Set(src.rows.slice(start, end).map((r) => r.id));
  return { chat, ids, target, breaks, uncertain, entries };
}

export function readDraft(value: string): Draft {
  return checkDraft(JSON.parse(value));
}
