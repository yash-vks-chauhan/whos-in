import assert from 'node:assert/strict';
import { getProvider, loadChat, options } from '../src/runtime.js';
import { goa } from '../src/domain/plan.js';
import { analyze } from '../src/server/analysis.js';

async function verify() {
  const config = options();
  const chat = loadChat('hinglish');
  for (const message of chat.messages) message.author = message.author === 'Neha' ? 'P1' : 'P2';
  const plan = goa('goa'),
    snapshot = structuredClone(plan);
  const provider = getProvider(config.provider, config.model);
  if (provider.name !== 'ollama') assert(config['allow-cloud'], 'Use --allow-cloud for the fictional test');
  const result = await analyze(
    plan,
    {
      chat,
      revision: 1,
      reviewed: true,
      allowCloud: true,
      people: { P2: 'aman' },
      activities: { q1: 'fri', q2: 'sat' },
    },
    provider,
    config.dsn,
  );
  console.log('Fictional Goa chat  /  ' + result.model + '  /  ' + chat.messages.length + ' messages');
  console.log('Aman    Friday nahi, Saturday hi aaunga');
  for (const span of result.trace.spans)
    console.log(
      span.name.padEnd(36) +
        ' ' +
        String(span.durationMs).padStart(6) +
        ' ms' +
        (span.usage ? '   ' + span.usage.input + ' in  ' + span.usage.output + ' out' : ''),
    );
  console.log('Tokens   ' + result.usage.input + ' input   ' + result.usage.output + ' output');
  console.log(
    'Trace    ' + result.trace.mode + '   ' + result.trace.traceId + '   flushed ' + result.trace.flushed,
  );
  assert.deepEqual(plan, snapshot);
  assert.deepEqual(result.changes, [
    { kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' },
  ]);
  assert.equal(result.preview?.items[1]?.item.kind, 'split');
  assert.deepEqual(result.preview?.items[1]?.item.after, { neha: 200000, priya: 200000, rahul: 200000 });
  assert.equal(result.roster.activities.find((a) => a.id === 'q2')?.count, 1);
  assert.equal(result.trace.spans.filter((s) => s.op === 'gen_ai.execute_tool').length, 6);
  assert(result.trace.flushed);
  console.log('Verified   Cancel Friday only. Saturday stays confirmed.');
  console.log('Preview    INR 2,000 each. Three approvals required. No writes.');
}
verify().catch((e) => {
  console.error(
    e instanceof assert.AssertionError ? e.message : 'Check provider configuration and trace delivery.',
  );
  process.exitCode = 1;
});
