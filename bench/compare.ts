import '../scripts/plain-errors.js';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { assess, suite, type Scenario } from './cases.js';
import { checkTrace } from '../src/score.js';
import type { TraceSummary } from '../src/telemetry.js';

type Report = {
  name:string; stage:string; started:string; model:string; fingerprint:string;
  evaluator:string; implementation:string; trace:TraceSummary;
  observed:Scenario['expected']; score:ReturnType<typeof assess>;
  usage:{input:number;output:number;cached:number}; error?:string;
};
const {values,positionals}=parseArgs({allowPositionals:true,options:{json:{type:'boolean'},unseen:{type:'boolean'},long:{type:'boolean'}}});
const defaults=values.long ? ['wa-lift','wa-release','wa-release-repeat'] : values.unseen ? ['blind-before','blind-fixed'] : ['before','fixed'];
const runs=positionals.length ? positionals : defaults;
assert(runs.length >= 2 && runs.every(r=>/^[a-z][a-z0-9-]{0,31}$/.test(r)),'Supply at least two full run names');
const cases=suite(values.unseen,values.long);
const ids=new Set<string>();
const evaluators=new Set<string>();

function load(stage: string, c:Scenario) {
  const r:Report=JSON.parse(readFileSync('.runs/bench/'+stage+'/'+c.name+'.json','utf8'));
  assert.equal(r.name,c.name);
  assert.equal(r.stage, stage);
  assert.match(r.implementation, /^[a-f0-9]{64}$/);
  assert.match(r.evaluator, /^[a-f0-9]{64}$/);
  assert.equal(r.fingerprint,createHash('sha256').update(JSON.stringify(c)).digest('hex'));
  assert.equal(r.model,'claude-haiku-5-5');
  assert.equal(r.usage.cached,0,'Update the price formula if prompt caching is enabled');
  const t=r.trace;
  const checks=t.spans[0]?.checks;
  assert(t.mode==='sentry' && t.flushed && t.spans[0]?.op==='gen_ai.invoke_agent');
  assert.equal(checks?.case,c.name);
  assert.equal(checks?.stage,stage);
  assert.equal(checks?.split,c.split);
  assert.match(t.traceId,/^[a-f0-9]{32}$/);
  assert(!ids.has(t.traceId));
  ids.add(t.traceId);
  evaluators.add(r.evaluator);
  // A crashed long-chat baseline is an outcome. Keep it in the denominator,
  // but do not count the missing roster as zero seats or zero tokens.
  if (values.long && r.error) {
    assert(!r.observed && !r.score && checks?.result==='error');
    assert(t.spans[0].status==='error' && t.spans.some(s=>s.op==='gen_ai.chat' && s.status==='error'));
    return r;
  }
  assert(!r.error && r.observed, c.name+' has no usable result. Investigate before comparison.');
  assert.deepEqual(assess(c,r.observed),r.score);
  assert(checkTrace(t,r.usage),c.name+' missing a complete hosted trace');
  assert.equal(checks?.result,r.score.exact?'pass':'mismatch');
  assert.equal(checks?.extra_seats,r.score.extraSeats);
  assert.equal(checks?.lost_seats,r.score.lostSeats);
  assert.equal(checks?.extra_reviews,r.score.extraReview.length);
  assert.equal(checks?.missed_reviews,r.score.missedReview.length);
  assert.equal(checks?.extra_decisions,r.score.extra.length);
  assert.equal(checks?.missed_decisions,r.score.missing.length);
  return r;
}

function summarize(all:Report[]) {
  const rows=all.filter(r=>!r.error);
  const errors=all.length-rows.length;
  const sum=(pick:(r:Report)=>number)=>rows.reduce((n,r)=>n+pick(r),0);
  const times=all.map(r=>r.trace.spans[0]!.durationMs).sort((a,b)=>a-b);
  const input=sum(r=>r.usage.input),output=sum(r=>r.usage.output);
  return {
    n:all.length,...(values.long ? {errors,completed:rows.length} : {}),exact:sum(r=>Number(r.score.exact)),counts:sum(r=>Number(r.score.counts)),
    correctSeats:sum(r=>Number(r.score.lostSeats+r.score.extraSeats===0)),
    extraSeats:sum(r=>r.score.extraSeats),lostSeats:sum(r=>r.score.lostSeats),
    missedDecisions:sum(r=>r.score.missing.length),extraDecisions:sum(r=>r.score.extra.length),
    extraReview:sum(r=>r.score.extraReview.length),missedReview:sum(r=>r.score.missedReview.length),
    ...(errors ? {input:null,output:null,totalTokens:null,estimatedUSD:null}
      : {input,output,totalTokens:input+output,estimatedUSD:Number(((input*0.1+output*0.5)/1e6).toFixed(7))}),
    medianMs:(times[Math.floor((times.length-1)/2)]!+times[Math.floor(times.length/2)]!)/2,
    p95Ms:times[Math.ceil(times.length*0.95)-1]!,
    meanMs:Math.round(times.reduce((a,b)=>a+b,0)/times.length),
  };
}

const results = runs.map(stage=>{
  const rows=cases.map(c=>load(stage,c));
  assert.equal(new Set(rows.map(r=>r.implementation)).size,1,'Mixed builds in '+stage);
  const subset=(pick:(c:Scenario)=>boolean)=>{
    const chosen=rows.filter((_,i)=>pick(cases[i]!));
    return chosen.length ? summarize(chosen) : null;
  };
  return {
    stage, implementation:rows[0]!.implementation,
    all:summarize(rows), controls:subset(c=>c.split==='control'), complex:subset(c=>c.split!=='control'),
    development:subset(c=>c.split==='development'), holdout:subset(c=>c.split==='holdout'),
    rows:rows.map((r,i)=>({name:r.name,split:cases[i]!.split,group:cases[i]!.group,
      traceId:r.trace.traceId,started:r.started,durationMs:r.trace.spans[0]!.durationMs,usage:r.usage,
      ...(values.long ? {
        messages:cases[i]!.messages.length, evaluator:r.evaluator,
        outcome:r.error?'error':r.score.exact?'pass':'mismatch',
        spans:r.trace.spans.length, observedCounts:r.observed?.counts ?? null,
        expectedCounts:cases[i]!.expected.counts,
      } : {}),
      ...(r.error ? {exact:false,usage:null} : r.score)})),
  };
});
// Long reports cross the change from two model spans to batched spans.
// Every saved output is regraded above and compared to its recorded score.
if (!values.long) assert.equal(evaluators.size,1,'Scorer or telemetry changed between runs');
const pairs=results.slice(1).map(right=>{
  let fixed=0,regressed=0;
  for(const [i,l] of results[0]!.rows.entries()){
    const r=right.rows[i]!;
    if (!l.exact && r.exact) fixed++;
    if (l.exact && !r.exact) regressed++;
  }
  return {from:runs[0],to:right.stage,fixed,regressed};
});
if(values.json) console.log(JSON.stringify({evaluator:evaluators.size===1 ? [...evaluators][0] : null,pairs,results},null,2));
else {
  console.table(results.map(r=>({stage:r.stage,...r.all})));
  console.table(pairs);
  for (const r of results) console.log(r.stage, 'holdout', r.holdout?.exact, '/', r.holdout?.n);
}
