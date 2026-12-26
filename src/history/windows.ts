import { createHash } from 'node:crypto';
import { historyChatSchema, type Chat } from '../chat.js';
import type { Provider } from '../contracts.js';

export type Row = { id: string; speaker: string; gap: number; text: string; parent?: string };
export type Window = { start: number; end: number; left: number; right: number };
export const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

// Limit the entire payload, including context. Each row belongs to exactly one
// half-open target interval. Avoid cuts through a burst of related replies.
const weight = (r: Row) => Buffer.byteLength(JSON.stringify(r.text)) + 24;
export function windowFor(rows: Row[], start: number, end: number, bridge = true): Window {
  let left = start,
    right = end;
  if (bridge) {
    let spare = 600;
    while (
      left > 0 &&
      start - left < 5 &&
      rows[left]!.gap >= 0 &&
      rows[left]!.gap <= 180 &&
      (spare -= weight(rows[left - 1]!)) >= 0
    )
      left--;
    while (
      right < rows.length &&
      right - end < 2 &&
      rows[right]!.gap >= 0 &&
      rows[right]!.gap <= 180 &&
      (spare -= weight(rows[right]!)) >= 0
    )
      right++;
  }
  return { start, end, left, right };
}
export function partition(rows: Row[]) {
  const parts: Window[] = [];
  for (let start = 0; start < rows.length;) {
    let end = start,
      size = 0;
    while (end < rows.length && end - start < 180) {
      const n = weight(rows[end]!);
      if (end > start && size + n > 9200) break;
      size += n;
      end++;
    }
    if (end < rows.length) {
      let maxGap = 60,
        stop = end;
      for (let j = end; j > start + Math.floor((end - start) * 0.76); j--) {
        if (rows[j]!.gap > maxGap) {
          maxGap = rows[j]!.gap;
          stop = j;
        }
      }
      end = stop;
    }
    parts.push(windowFor(rows, start, end));
    start = end;
  }
  return parts;
}
export function makeChat(rows: Row[], w: Window): Chat {
  const names = new Map<string, string>();
  const refs = new Map<string, string>();
  return historyChatSchema.parse({
    messages: rows.slice(w.left, w.right).map((r, i) => {
      const name = names.get(r.speaker) ?? 'P' + (names.size + 1);
      names.set(r.speaker, name);
      const id = 'm' + String(i + 1).padStart(3, '0');
      const replyTo = r.parent && (refs.get(r.parent) ?? 'missing');
      refs.set(r.id, id);
      return { id, author: name, participantId: name, text: r.text, ...(replyTo ? { replyTo } : {}) };
    }),
  });
}
// Keep time on the device. A negative gap also means chronology is uncertain.
export function breaksFor(rows: Row[], w: Window) {
  const breaks = new Set<string>();
  for (let i = w.left + 1; i < w.right; i++) {
    if (rows[i]!.gap > 180 || rows[i]!.gap < 0) breaks.add('m' + String(i - w.left + 1).padStart(3, '0'));
  }
  return breaks;
}

// When segmentation has left a reply without its invitation, do not keep
// asking the same isolated question. Re-read the group context with the real
// evidence lookup. Only the missing interval is credited for coverage.
export function retryModel(base: Provider): Provider {
  if (base.name !== 'ollama') throw Error('Local model required.');
  return {
    ...base,
    complete(req) {
      if (!req.history.length) return base.complete(req);
      const hint =
        'Validate every reference before returning. A message can be an invitation or a reply, never both. An update needs a separate response message. Use only supplied IDs. An activityId must refer to an earlier invitation in the activities list. If nothing asks people to participate, return {"activities":[],"updates":[]}. Do not classify generic information, acknowledgements or ordinary social messages as invitations.';
      return base.complete({ ...req, instructions: req.instructions + '\n' + hint });
    },
  };
}
export function retryWindow(rows: Row[], start: number, end: number, reach: number): Window {
  let left = start,
    right = end;
  let bytes = 0;
  for (let step = 0; step < reach; step++) {
    if (
      left > 0 &&
      rows[left]!.gap >= 0 &&
      rows[left]!.gap <= 180 &&
      bytes + weight(rows[left - 1]!) <= 3000
    ) {
      left--;
      bytes += weight(rows[left]!);
    }
    if (
      right < rows.length &&
      rows[right]!.gap >= 0 &&
      rows[right]!.gap <= 180 &&
      bytes + weight(rows[right]!) <= 3000
    ) {
      bytes += weight(rows[right]!);
      right++;
    }
  }
  return { start, end, left, right };
}
