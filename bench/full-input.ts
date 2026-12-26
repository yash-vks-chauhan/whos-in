import { checkDraft, preview } from '../src/client/imports/index.js';
import { digest, type Row, type Inventory } from './full.js';

// Whole plain-text group exports only. The generic importer also supports
// sources with reply links, for which a flat transcript is inappropriate.
export function stageGroup(value: unknown) {
  const draft = checkDraft(value);
  if (
    draft.sources.length !== 1 ||
    draft.sources[0]?.platform !== 'whatsapp' ||
    draft.participants.some((p) => p.aliasOf) ||
    draft.messages.some((m) => m.replyTo)
  )
    throw Error('Use one reviewed WhatsApp text export per group.');
  const selected = draft.messages.filter((m) => m.status === 'include');
  if (!selected.length) throw Error('Empty group.');
  const rows: Row[] = [];
  let last = NaN;
  for (let i = 0; i < selected.length;) {
    let size = 0;
    const ids: string[] = [];
    for (const row of selected.slice(i, i + 500)) {
      if (size + row.text.length > 48000) break;
      ids.push(row.id);
      size += row.text.length;
    }
    if (!ids.length) throw Error('Oversized row.');
    const p = preview(draft, { localOnly: true, rows: ids });
    if (!p.chat || p.chat.messages.length !== ids.length || p.blocked.length) throw Error('Review blocked.');
    for (const [n, m] of p.chat.messages.entries()) {
      const orig = selected[i + n]!;
      if (!orig.sender || p.reference[n]?.row !== orig.id || p.reference[n]?.sender !== orig.sender)
        throw Error('Unexpected source.');
      const time = Date.parse(orig.at ?? '');
      const text =
        m.text
          .replace(/[\p{Cf}\u007f-\u009f]/gu, ' ')
          .replace(/(?:[\w-]+\.)+[a-z]{2,10}\b(?:\/\S*)?/gi, '[link]')
          .replace(/@/gu, '[at]')
          .replace(/(?:\d[\s().-]*){7,}/gu, '[number]')
          .replace(/[\w-]{32,}/gu, '[token]')
          .trim() || '[redacted]';
      if (text.length > 1200) throw Error('Redacted row too long.');
      rows.push({
        id: orig.id,
        speaker: orig.sender,
        gap: Number.isFinite(last) && Number.isFinite(time) ? Math.round((time - last) / 60000) : 0,
        text,
      });
      last = time;
    }
    i += ids.length;
  }
  return rows;
}

export function stageGroups(drafts: Record<string, unknown>) {
  const groups: Record<string, Row[]> = {};
  const manifest: Inventory[] = [];
  for (const [id, value] of Object.entries(drafts)) {
    if (!/^W[0-9]{2,4}$/.test(id)) throw Error('Use a group alias.');
    const rows = stageGroup(value);
    groups[id] = rows;
    manifest.push({ id, total: rows.length, inputDigest: digest(rows), sourceIds: rows.map((m) => m.id) });
  }
  if (!manifest.length) throw Error('Review a group first.');
  return { groups, manifest };
}
