// Rerun only the deterministic roster code on saved synthetic proposals.
// This makes zero API calls and cannot substitute for a fresh full evaluation.
import '../scripts/plain-errors.js';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { resolveIdentity } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';
import { proposalSchema } from '../src/interpret.js';
import { fieldSuite, suite, stressSuite, assess, observe } from './cases.js';
const {values,positionals}=parseArgs({allowPositionals:true,options:{
  help:{type:'boolean',short:'h'}, all:{type:'boolean'}, long:{type:'boolean'}, unseen:{type:'boolean'},
  stress:{type:'boolean'}, field:{type:'boolean'}, split:{type:'string'},
}});
if(values.help){
  console.log('npm run replay -- [--all|--long|--unseen|--stress|--field --split development|holdout] [stage]   Offline only, using .runs/bench saved reports.');
  process.exit(0);
}
if ([values.all,values.stress,values.long,values.unseen,values.field].filter(Boolean).length>1)
  throw Error('Choose exactly one suite.');
if ((values.stress || values.field) && !positionals[0]) throw Error('Provide an explicit stage.');
if (values.field ? !['development','holdout'].includes(values.split ?? '') : values.split !== undefined)
  throw Error('Use --field with --split development or --split holdout.');
const stage = positionals[0] ?? (values.long ? 'wa-release' : values.unseen ? 'blind-before' : 'before');
if (!/^[a-z][a-z0-9-]{0,31}$/.test(stage)) throw Error('Expected a run name');
let previous = 0, current = 0, total = 0;
const cases = values.field ? fieldSuite().filter(c=>c.split === values.split)
  : values.stress ? stressSuite() : suite(values.unseen,values.long);
for (const c of cases.filter(c => values.field || values.all || values.long || values.unseen || c.split !== 'holdout')) {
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
