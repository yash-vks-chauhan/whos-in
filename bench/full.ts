import { checkTrace } from '../src/score.js';
import { attempt } from '../src/history/measure.js';
import { digest, partition, type Row, type Window } from '../src/history/windows.js';
export { attempt, attemptSignals, reasonFor } from '../src/history/measure.js';
export * from '../src/history/windows.js';

export type Inventory = { id: string; total: number; sourceIds: string[]; inputDigest: string };
export function plansFor(groups: Record<string, Row[]>, manifest: Inventory[]) {
  if (
    !manifest.length ||
    new Set(manifest.map((g) => g.id)).size !== manifest.length ||
    Object.keys(groups).length !== manifest.length
  )
    throw Error('Invalid inventory.');
  return manifest.map((g) => {
    const rows = groups[g.id];
    if (
      !/^W[0-9]{2,4}$/.test(g.id) ||
      !rows ||
      !rows.length ||
      digest(rows) !== g.inputDigest ||
      rows.length !== g.total ||
      g.sourceIds.length !== g.total ||
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some((r, i) => r.id !== g.sourceIds[i] || !/^r[1-9]\d*$/.test(r.id))
    )
      throw Error('Mismatched inventory.');
    return { id: g.id, rows, parts: partition(rows) };
  });
}
export type Receipt = Window & { id: string; sha: string } & Awaited<ReturnType<typeof attempt>>;
export function validReceipt(r: Receipt, model: string, id: string, w: Window, sha: string) {
  if (
    r.sha !== sha ||
    r.id !== id ||
    r.start !== w.start ||
    r.end !== w.end ||
    r.left !== w.left ||
    r.right !== w.right ||
    r.trace.mode !== 'local'
  )
    return false;
  if (!r.ok) return typeof r.issue === 'string';
  const root = r.trace.spans.find((s) => s.op === 'gen_ai.invoke_agent');
  const lookup = r.trace.spans.find((s) => s.name === 'execute_tool retrieve_evidence');
  return (
    root?.checks?.coverage_targets === w.end - w.start &&
    root.checks.coverage_input === w.right - w.left &&
    lookup?.checks?.messages === w.right - w.left &&
    checkTrace(r.trace, r.usage) &&
    r.trace.spans
      .filter((s) => s.op === 'gen_ai.chat')
      .every(
        (s) =>
          s.name === 'chat ' + model &&
          s.usage &&
          s.usage.input > 0 &&
          s.usage.input < 6656 &&
          s.usage.output > 0 &&
          s.usage.output < 1536,
      )
  );
}
