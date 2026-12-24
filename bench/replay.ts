// Rerun only the deterministic roster code on saved synthetic proposals.
// This makes zero API calls and cannot substitute for a fresh full evaluation.
import { readFileSync } from 'node:fs';
import { resolveIdentity } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';
import { proposalSchema } from '../src/interpret.js';
import { suite, assess, observe } from './cases.js';
const stage = process.argv[2] ?? 'before';
if (!/^[a-z][a-z0-9-]{0,31}$/.test(stage)) throw Error('Expected a run name');
let previous = 0, current = 0, total = 0;
for (const c of suite().filter(c => c.split !== 'holdout')) {
  const report = JSON.parse(readFileSync('.runs/bench/' + stage + '/' + c.name + '.json', 'utf8'));
  const p = proposalSchema.parse(report.proposed);
  const check = assess(c, observe(c, detectConflicts(c, resolveIdentity(c), p)));
  if (report.score?.exact) previous++;
  if (check.exact) current++;
  else console.log(c.name, JSON.stringify(check));
  total++;
}
console.log({previous,current,total});
