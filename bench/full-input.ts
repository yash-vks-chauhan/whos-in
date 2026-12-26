import { stageHistory } from '../src/client/history/input.js';
import { checkDraft } from '../src/client/imports/index.js';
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
  const staged = stageHistory(draft,'benchmark');
  if (staged.blocked.some(k=>draft.messages.find(m=>m.id===k)?.status==='include')) throw Error('Review blocked.');
  if (!staged.rows.length) throw Error('Empty group.');
  return staged.rows;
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
