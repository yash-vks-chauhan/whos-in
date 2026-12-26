// Rerun only the deterministic roster code on saved synthetic proposals.
// This makes zero API calls and cannot substitute for a fresh full evaluation.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { resolveIdentity } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';
import { proposalSchema } from '../src/interpret.js';
import { suite, stressSuite, assess, observe } from './cases.js';
const {values,positionals}=parseArgs({allowPositionals:true,options:{help:{type:'boolean',short:'h'},all:{type:'boolean'},long:{type:'boolean'},unseen:{type:'boolean'},stress:{type:'boolean'}}});
if(values.help){
  console.log('npm run replay -- [--all|--long|--unseen|--stress] [stage]   Offline only, using .runs/bench saved reports.');
  process.exit(0);
}
if (values.stress && (values.long || values.unseen || !positionals[0])) throw Error('Use --stress and an explicit stage.');
const stage = positionals[0] ?? (values.long ? 'wa-release' : values.unseen ? 'blind-before' : 'before');
if (!/^[a-z][a-z0-9-]{0,31}$/.test(stage)) throw Error('Expected a run name');
let previous = 0, current = 0, total = 0;
const cases = values.stress ? stressSuite() : suite(values.unseen,values.long);
for (const c of cases.filter(c => values.all || values.long || values.unseen || c.split !== 'holdout')) {
  const report = JSON.parse(readFileSync('.runs/bench/' + stage + '/' + c.name + '.json', 'utf8'));
  if (report.name !== c.name || report.stage !== stage ||
    report.fingerprint !== createHash('sha256').update(JSON.stringify(c)).digest('hex'))
    throw Error('Mismatched scenario or stage in '+c.name);
  if (!report.observed || report.error) throw Error('No completed proposal to replay for '+c.name);
  const p = proposalSchema.parse(report.proposed);
  const check = assess(c, observe(c, detectConflicts(c, resolveIdentity(c), p)));
  if (report.score?.exact) previous++;
  if (check.exact) current++;
  else console.log(c.name, JSON.stringify(check));
  total++;
}
console.log({previous,current,total});
