import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runAgent } from '../src/agent.js';
import { anthropicProvider } from '../src/anthropic.js';
import { ollamaProvider } from '../src/providers.js';
import { OutputLimit, type Provider } from '../src/contracts.js';
import { proposalSchema, type Proposal } from '../src/interpret.js';
import { checkTrace } from '../src/score.js';
import { createTelemetry } from '../src/telemetry.js';
import { assess, fieldSuite, observe, stressSuite, suite, type Scenario } from './cases.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hashFiles = (files: string[]) => sha(files.map(f => readFileSync(f, 'utf8')).join('\n'));
const implementation = hashFiles(['src/agent.ts', 'src/anthropic.ts', 'src/chat.ts', 'src/interpret.ts', 'src/roster.ts', 'src/long-chat.ts', 'src/contracts.ts', 'src/whatsapp.ts','src/recheck.ts', 'src/signup-runs.ts', 'src/providers.ts']);
const evaluator = hashFiles(['bench/cases.ts', 'bench/run.ts', 'src/score.ts', 'src/telemetry.ts', 'src/history/observation.ts']);

async function measure(c: Scenario, stage: string, provider: Provider, dsn?: string) {
  const t = createTelemetry(dsn);
  const chat = { messages: c.messages };
  let proposed: Proposal | undefined;
  let actualModel = provider.model;
  const usage = { input: 0, output: 0, cached: 0 };
  let error: string | undefined;
  let observed: ReturnType<typeof observe> | undefined;
  // Diagnostic copy of structured output from these synthetic cases only.
  // It stays in ignored local reports, including when the conflict tool throws.
  const watched: Provider = { ...provider, async complete(req) {
    const r = await provider.complete(req).catch(error=>{
      if (error instanceof OutputLimit) {
        usage.input += error.usage.input;
        usage.output += error.usage.output;
        usage.cached += error.usage.cached ?? 0;
      }
      throw error;
    });
    actualModel = r.model;
    usage.input += r.usage.input;
    usage.output += r.usage.output;
    usage.cached += r.usage.cached ?? 0;
    if (req.history.length) {
      try { proposed = proposalSchema.parse(JSON.parse(r.text)); } catch { /* agent validates */ }
    }
    return r;
  }};
  const started = new Date().toISOString();
  try {
    await t.run(async () => {
      // One root span. The scorer runs *after* the live agent has returned.
      t.annotate({ 'plan.stage': stage, 'plan.case': c.name, 'plan.split': c.split });
      try {
        const result = await runAgent(chat, watched, { ...t, run: work => work() });
        proposed = result.proposal;
        observed = observe(chat, result.roster);
        const score = assess(c, observed);
        t.annotate({
          'plan.result': score.exact ? 'pass' : 'mismatch',
          'plan.extra_seats': score.extraSeats, 'plan.lost_seats': score.lostSeats,
          'plan.extra_reviews': score.extraReview.length, 'plan.missed_reviews': score.missedReview.length,
          'plan.extra_decisions': score.extra.length, 'plan.missed_decisions': score.missing.length,
        });
      } catch (e) {
        t.annotate({ 'plan.result': 'error' });
        throw e;
      } finally {
        if (proposed) t.annotate({
          'plan.updates': proposed.updates.length,
          'plan.reused_sources': proposed.updates.length - new Set(proposed.updates.map(u => u.id)).size,
          'plan.invites': proposed.activities.length,
        });
      }
    });
  } catch (e) {
    error = e instanceof Error ? e.message : 'Unknown error';
  }
  const trace = await t.finish();
  return { name:c.name, group:c.group, split:c.split, stage, started, model:actualModel,
    fingerprint:sha(JSON.stringify(c)), implementation, evaluator,
    observed, score:observed ? assess(c, observed) : undefined, error, proposed, usage,
    trace, traced:checkTrace(trace,usage) };
}

async function main() {
  const { values: v } = parseArgs({ options: {
    long:{type:'boolean'}, unseen: {type:'boolean'}, live: {type:'boolean'}, run:{type:'string'}, part:{type:'string',default:'1/1'},
    only:{type:'string'}, split:{type:'string'}, field:{type:'boolean'}, local:{type:'boolean'}, cpu:{type:'boolean'}, stress:{type:'boolean'},
  }});
  if ([v.field,v.unseen,v.long,v.stress].filter(Boolean).length>1) throw Error('Choose exactly one suite');
  if (v.local && v.live) throw Error('Use --local for local Ollama and local SDK traces, or --live for Claude and hosted traces');
  if (v.cpu && !v.local) throw Error('Use --cpu only with --local');
  const cases = v.stress ? stressSuite() : v.field ? fieldSuite() : suite(v.unseen, v.long);
  const [part,total] = v.part!.split('/').map(Number);
  if (!part || !total || !/^[1-4]\/[1-4]$/.test(v.part!) || part > total) throw Error('Use --part 1/2 or similar');
  const selected = cases.filter(c => (!v.only || v.only.split(',').includes(c.name)) &&
    (!v.split || v.split.split(',').includes(c.split))).filter((_, i) => i % total === part - 1);
  if (!selected.length) throw Error('No matching cases');
  console.log(selected.length, 'cases,', selected.reduce((n,c)=>n+c.messages.length,0), 'messages. Suite', sha(JSON.stringify(cases)));
  if (!v.live && !v.local) return;
  if (!v.run || !/^[a-z][a-z0-9-]{0,31}$/.test(v.run)) throw Error('Use a short public run label with --run');
  if (v.live && existsSync('.env')) process.loadEnvFile('.env');
  const dsn = v.live ? process.env.SENTRY_DSN?.trim() : undefined;
  if (v.live && !dsn) throw Error('Hosted benchmark requires SENTRY_DSN');
  const model = v.live ? anthropicProvider('claude-haiku-5-5') : ollamaProvider('qwen3.5:4b', true, v.cpu ? 'cpu' : 'auto');
  const dir = '.runs/bench/' + v.run;
  mkdirSync(dir, {recursive:true, mode:0o700});
  let failed = 0;
  for (const c of selected) {
    const path = dir + '/' + c.name + '.json';
    if (existsSync(path)) throw Error('Report exists. Use a fresh run name or select only unmeasured cases.');
    const result = await measure(c, v.run, model, dsn);
    const report = v.local ? { ...result, device: v.cpu ? 'cpu' : 'auto' } : result;
    writeFileSync(path, JSON.stringify(report, null, 2)+'\n', {flag:'wx',mode:0o600});
    const ok = result.score?.exact && result.traced;
    if (!ok) failed++;
    console.log(c.split === 'holdout' ? 'held out' : c.name + ' ' + (result.error || (ok ? 'PASS' : 'FAIL')),
      result.trace.traceId, result.trace.flushed ? (dsn ? 'accepted' : 'local') : 'delivery failed');
    if (/HTTP (401|403|429)/.test(result.error ?? '')) throw Error('Check API access or rate limit before resuming.');
  }
  if (failed) process.exitCode = 1;
}

main().catch(e=>{console.error(e instanceof Error ? e.message : 'Benchmark stopped');process.exitCode=2;});
