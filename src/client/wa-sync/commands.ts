import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { privateDir } from './account.js';
import { analyzeDraft, previewDraft } from './analysis.js';
import type { GroupSync } from './sync.js';
import { analyzeHistory } from '../history/run.js';
import { previewHistory } from '../history/input.js';
import { memoryCheckpoints } from '../history/checkpoints.js';

export const help = [
  'groups                 List group codes, names, selection and stored counts',
  'status                 Show selected groups and counts',
  'refresh                Refresh available groups',
  'select CODE            Start syncing new text from this group',
  'history CODE N         Also import up to N recent messages (1–500, including older history)',
  'pause CODE | pause-all Stop collection, keep existing local records',
  'forget CODE            Stop and erase this group from the local sync database, even if you left it',
  'preview CODE N         Privately review up to N messages and their context (1–180)',
  'analyze CODE           Send that exact preview to local Ollama, with local-only Sentry',
  'preview-all CODE       Review all stored messages for one selected group locally',
  'analyze-all CODE       Analyze that exact full review locally, reusing unchanged batches',
  'snapshot CODE          Save an independent private review for the import CLI',
  'quit                   Close the browser, retain session and selected groups',
  'logout                 Clear selections and unlink this browser',
].join('\n');

export function list(sync: GroupSync, selected = false) {
  const rows = sync.groups().filter((g) => !selected || g.selected);
  const listed =
    rows
      .map((g) => [g.code, g.selected ? 'ON ' : 'off', g.stored, JSON.stringify(g.name)].join('  '))
      .join('\n') || (selected ? 'No selected groups.' : 'No groups available.');
  if (selected) return listed;
  // Names are not stored, so after a restart only the date tells which group it was.
  const day = (seconds: number) => 'last message ' + new Date(seconds * 1000).toISOString().slice(0, 10);
  const left = sync
    .left()
    .map((g) => [g.code, 'left', g.stored, g.name ? JSON.stringify(g.name) : day(g.latest ?? 0)].join('  '));
  const title = 'Not in your group list any more. Use forget CODE to erase the saved messages:';
  return left.length ? [listed, title, ...left].join('\n') : listed;
}

// Keep a revision check, never a cached copy of the reviewed messages.
export function commands(sync: GroupSync, refresh: () => Promise<unknown>, analyze = analyzeDraft, bulk = analyzeHistory) {
  let reviewed: { code: string; limit: number; current: () => boolean } | undefined;
  let all: { code:string; approval:string; current:()=>boolean } | undefined;
  // Session-only. Never persist a derived result from a revoked grant.
  const caches = new Map<string,ReturnType<typeof memoryCheckpoints>>();
  const usage = 'Check the group code and arguments. Type help for commands.';
  return async (line: string): Promise<string | undefined> => {
    const parts = line.trim().split(/\s+/u);
    const [action, code, n] = parts;
    const limit = Number(n);
    if (!sync.valid()) return;
    if (parts.length === 1) {
      if (action === 'help') return help;
      if (action === 'groups' || action === 'status') return list(sync, action === 'status');
      if (action === 'refresh') {
        await refresh();
        if (sync.valid()) return list(sync);
        return;
      }
      if (action === 'pause-all') {
        sync.pauseAll();
        reviewed = undefined;
        all = undefined;
        caches.clear();
        return 'All groups paused.';
      }
    }
    if (!code || !/^[a-f0-9]{12}$/.test(code)) return usage;
    if (!sync.groups().some((g) => g.code === code)) {
      if (!sync.left().some((g) => g.code === code)) return usage;
      if (action !== 'forget' || parts.length !== 2)
        return 'This group is not in your group list any more. You can only use forget ' + code + '.';
    }
    if (parts.length === 2) {
      if (action === 'select') {
        sync.select(code);
        return 'Selected ' + code + '. Live text sync is on. Use history separately for older messages.';
      }
      if (action === 'pause' || action === 'forget') {
        if (action === 'pause') sync.pause(code);
        else sync.forget(code);
        if (reviewed?.code === code) reviewed = undefined;
        if (all?.code === code) all = undefined;
        caches.delete(code);
        return action === 'pause'
          ? 'Group paused.'
          : 'Group paused and local sync rows erased. Independent snapshots remain.';
      }
      if (action === 'analyze') {
        const permit = reviewed;
        if (!permit || permit.code !== code || !permit.current())
          return 'Preview this group again before analysis.';
        reviewed = undefined;
        const { draft } = sync.snapshot(code);
        const result = await analyze(draft, permit.limit);
        return permit.current()
          ? JSON.stringify(result, null, 2)
          : 'Preview changed. Discarded the stale result.';
      }
      if (action === 'preview-all') {
        reviewed = all = undefined;
        const { draft, current }=sync.snapshot(code);
        const review=previewHistory(draft,code);
        if (review.truncated) return 'Older messages are missing. Use complete exports for full analysis.';
        if (!review.selected || review.blocked.length) return 'Review blocked. Resolve the snapshot first.';
        all={code,current,approval:review.review};
        const lines=JSON.stringify(review.rows,null,2).replace(/[\p{Cf}\p{Zl}\p{Zp}\u007f-\u009f]/gu,' ');
        return 'Private full review of '+review.selected+' stored messages. Free text may identify people.\n'+
          lines+'\nUse analyze-all '+code+' to analyze only this version locally.';
      }
      if (action === 'analyze-all') {
        const permit=all;
        all=undefined;
        if (!permit || permit.code!==code || !permit.current()) return 'Preview all stored messages again.';
        const cache=caches.get(code) ?? memoryCheckpoints();
        caches.set(code,cache);
        try {
          const result=await bulk(sync.snapshot(code).draft,{group:code, approval:permit.approval,
            current:permit.current,cache});
          return permit.current() ? JSON.stringify(result,null,2) : 'Preview changed. Discarded the stale result.';
        } catch (e) {
          if (!permit.current()) return 'Preview changed. Discarded the stale result.';
          throw e;
        }
      }
      if (action === 'snapshot') {
        const { draft } = sync.snapshot(code);
        const dir = privateDir(join(privateDir('local'), 'wa-reviews'));
        const path = join(dir, randomUUID() + '.json');
        writeFileSync(path, JSON.stringify(draft, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        return (
          'Saved private original text in ' + path + '. Check names and details before approving export.'
        );
      }
    }
    if (parts.length !== 3 || !n || !/^[1-9]\d{0,2}$/.test(n)) return usage;
    if (action === 'history' && limit <= 500) {
      const result = await sync.history(code, limit, 'explicit');
      return result ? 'History updated. ' + result.changed + ' local changes.' : 'History cancelled.';
    }
    if (action === 'preview' && limit <= 180) {
      all = undefined;
      reviewed = undefined;
      const { draft, current } = sync.snapshot(code);
      const review = previewDraft(draft, limit);
      if (!review.chat) return 'Review blocked. Save a snapshot to inspect missing or oversized records.';
      reviewed = { code, limit, current };
      const text = JSON.stringify(review.chat.messages, null, 2).replace(
        /[\p{Cf}\p{Zl}\p{Zp}\u007f-\u009f]/gu,
        ' ',
      );
      return (
        'Private preview. Free text may still identify people.\n' +
        text +
        '\nUse analyze ' +
        code +
        ' to run local Qwen on this selection.'
      );
    }
    return usage;
  };
}
