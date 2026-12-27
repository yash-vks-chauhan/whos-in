import './plain-errors.js';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { inventory, keyFor, audit } from '../bench/full-report.js';
import { stageGroups } from '../bench/full-input.js';
import { screen } from '../bench/screen.js';
import { signupRuns } from '../src/signup-runs.js';
import {
  attempt,
  breaksFor,
  digest,
  makeChat,
  retryModel,
  retryWindow,
  partition,
  validReceipt,
  windowFor,
  type Receipt,
  type Row,
  type Window,
} from '../bench/full.js';
import { ollamaProvider } from '../src/providers.js';
import { lockProfile, privateDir } from '../src/client/wa-sync/account.js';

import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
async function powerCheck() {
  if (process.platform !== 'darwin') return;
  let paused = false;
  while (true) {
    let output = '';
    try {
      output = execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8', timeout: 5000 });
    } catch {
      return;
    }
    const percentage = Number(output.match(/(\d+)%/)?.[1]);
    if (!output.includes("drawing from 'Battery Power'") || !Number.isFinite(percentage) || percentage > 15) {
      if (paused) console.log('Power restored. Resuming local inference.');
      return;
    }
    if (!paused) console.log('Local inference waiting for power. Existing batches checkpointed.');
    paused = true;
    await delay(30000);
  }
}
process.umask(0o077);
const dir = process.argv[2];
if (!dir || !/^local\/phase11\/[a-z0-9-]+$/.test(dir)) throw Error('Choose a private run directory.');
const root = privateDir(dir);
const out = privateDir(join(root, 'attempts'));
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const save = (p: string, v: unknown) => {
  if (existsSync(p)) throw Error('Run file already exists.');
  const tmp = p + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(v) + '\n', { mode: 0o600, flag: 'wx', flush: true });
  renameSync(tmp, p);
};
const model = ollamaProvider('qwen3.5:4b', true);
const pathFor = (key: string, seq = 0) => join(out, key + (seq ? '-try' + seq : '') + '.json');
async function run() {
  const flags = process.argv.slice(3);
  if (flags.length === 1 && flags[0] === '--focus') {
    const { groups } = inventory(root);
    const dir = privateDir(join(root, 'focused-local'));
    let windows = 0,
      failures = 0;
    for (const [id, rows] of groups) {
      const messages = rows.map((r) => ({ id: r.id, author: r.speaker, text: r.text }));
      for (const { start, end } of signupRuns(messages)) {
        const w = windowFor(rows, start, end, false);
        if (end - start > 80 || breaksFor(rows, w).size) continue;
        const chat = makeChat(rows, w);
        const sha = digest(chat);
        windows++;
        for (const retry of [false, true]) {
          const path = join(dir, keyFor(id, w) + (retry ? '-retry' : '') + '.json');
          const old = existsSync(path);
          if (!old) await powerCheck();
          const r: Receipt = old
            ? read(path)
            : { id, ...w, sha, ...(await attempt(chat, retry ? retryModel(model) : model, end - start)) };
          if (!validReceipt(r, model.model, id, w, sha)) throw Error('Invalid focused trace.');
          if (!old) save(path, r);
          if (r.ok) break;
          if (retry) failures++;
        }
        console.log(JSON.stringify({ windows, failures }));
      }
    }
    console.log(JSON.stringify({ windows, failures, additionalCoverage: 0 }));
    if (failures) process.exitCode = 2;
    return;
  }
  if (flags.length === 1 && flags[0] === '--screen') {
    const { groups, summary } = inventory(root);
    const result = await screen(groups);
    if (result.total !== summary.total) throw Error('Screen mismatch.');
    save(join(root, 'screen.json'), result);
    console.log(
      JSON.stringify({
        total: result.total,
        groups: result.results.map((r) => [r.id, r.counts]),
        synthetic: result.synthetic,
      }),
    );
    return;
  }
  if (flags.length === 1 && flags[0] === '--audit') {
    const summary = audit(inventory(root));
    console.log(JSON.stringify(summary));
    if (summary.covered !== summary.total) process.exitCode = 2;
    return;
  }
  if (flags.length) {
    if (
      flags.shift() !== '--prepare' ||
      !flags.length ||
      flags.some((k) => !/^W[0-9]{2,4}$/.test(k)) ||
      new Set(flags).size !== flags.length
    )
      throw Error('Invalid group selection.');
    const { groups, manifest } = stageGroups(
      Object.fromEntries(flags.map((id) => [id, read(join(root, id + '.json'))])),
    );
    if (existsSync(join(root, 'work.json')) || existsSync(join(root, 'inventory.json')))
      throw Error('Already prepared.');
    save(join(root, 'inventory.json'), manifest);
    save(join(root, 'work.json'), groups);
    console.log(
      JSON.stringify({ groups: manifest.length, total: manifest.reduce((n, g) => n + g.total, 0) }),
    );
    return;
  }
  const initial = inventory(root);
  const plans = [...initial.groups].map(([id, rows]) => ({ id, rows, parts: partition(rows) }));
  const total = initial.summary.total;
  const recovered = new Set(
    initial.successes
      .filter((r) => 'repair' in r && r.repair === true && r.end - r.start === 1)
      .map((r) => r.id + '-' + r.start),
  );
  let seen = 0,
    errors = 0,
    missed = 0;
  const started = Date.now();
  console.log(JSON.stringify({ total, plan: plans.map((g) => [g.id, g.parts.length]) }));
  async function processWindow(id: string, rows: Row[], w: Window): Promise<void> {
    const n = w.end - w.start;
    if (n === 1 && recovered.has(id + '-' + w.start)) {
      seen++;
      return;
    }
    const key = keyFor(id, w);
    const chat = makeChat(rows, w);
    const sha = digest(chat);
    const mid = w.start + Math.floor(n / 2);
    const children =
      n > 1 ? [windowFor(rows, w.start, mid, n > 18), windowFor(rows, mid, w.end, n > 18)] : [];
    const hasChildren = children.some((c) => existsSync(pathFor(keyFor(id, c))));
    let fresh = 0;
    for (let seq = 0; ; seq++) {
      const name = pathFor(key, seq);
      const old = existsSync(name);
      if (!old) await powerCheck();
      const result: Receipt = old
        ? read(name)
        : { id, ...w, sha, ...(await attempt(chat, seq ? retryModel(model) : model, n, breaksFor(rows, w))) };
      if (!validReceipt(result, model.model, id, w, sha)) throw Error('Checkpoint mismatch.');
      if (!old) {
        save(name, result);
        fresh++;
      }
      if (result.ok) seen += n;
      else errors++;
      if (!old)
        console.log(
          JSON.stringify({
            key,
            seen,
            total,
            errors,
            missed,
            sec: Math.round((Date.now() - started) / 1000),
            issue: result.ok ? null : result.issue,
            spans: result.trace.spans.length,
          }),
        );
      if (result.ok) {
        if (hasChildren) throw Error('Overlapping checkpoints.');
        return;
      }
      if (existsSync(pathFor(key, seq + 1))) continue;
      if (hasChildren) break;
      // A laptop waking up can report a timeout after a very long sleep.
      // Retry the original input before dividing it. Give the model one
      // chance to correct bad references while the full context is intact.
      const transient = ['provider', 'timeout', 'lookup', 'trace', 'unknown'].includes(result.issue);
      if (transient && fresh >= 3) throw Error('Local model unavailable.');
      if (
        transient ||
        (n > 1 && seq === 0 && ['activity', 'reference', 'evidence', 'unknown_ref'].includes(result.issue))
      )
        continue;
      break;
    }
    if (n === 1) {
      for (const reach of [5, 10, 2]) {
        const context = retryWindow(rows, w.start, w.end, reach);
        const retryChat = makeChat(rows, context);
        const retryDigest = digest(retryChat);
        await powerCheck();
        const result = {
          id,
          ...context,
          sha: retryDigest,
          repair: true,
          ...(await attempt(retryChat, retryModel(model), 1, breaksFor(rows, context))),
        };
        if (!validReceipt(result, model.model, id, context, retryDigest)) throw Error('Invalid retry.');
        save(pathFor('repair-' + randomUUID()), result);
        if (result.ok) {
          seen++;
          return;
        }
        errors++;
      }
      missed++;
      return;
    }
    for (const child of children) await processWindow(id, rows, child);
  }
  for (let i = 0; i < Math.max(...plans.map((g) => g.parts.length)); i++) {
    for (const g of plans) if (g.parts[i]) await processWindow(g.id, g.rows, g.parts[i]!);
  }
  const summary = audit(inventory(root));
  const complete = summary.covered === total && seen === total;
  console.log(JSON.stringify({ complete, ...summary, missed }));
  if (!complete) process.exitCode = 2;
}
// Focus reads the immutable manifest and writes only to its own directory.
const unlock = lockProfile(
  process.argv.length === 4 && process.argv[3] === '--focus' ? privateDir(join(root, 'focused-local')) : root,
);
run()
  .catch(() => {
    console.error('Run stopped. Check integrity, permissions and local model availability.');
    process.exitCode = 1;
  })
  .finally(unlock);
