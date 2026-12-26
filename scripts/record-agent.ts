// Timestamp actual agent output, including time waiting on Claude. This command
// accepts only the fixed fictional trip and cannot send mail or modify a plan.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { runAgent } from '../src/agent.js';
import { getProvider, loadChat, options } from '../src/runtime.js';
import { score } from '../src/score.js';
import { roomPreview } from '../src/server/room.js';
import { createTelemetry, type Telemetry } from '../src/telemetry.js';

async function capture() {
  assert.deepEqual(process.argv.slice(2), ['--allow-cloud']);
  const { dsn } = options();
  assert(dsn);
  const chat = loadChat('hinglish');
  const provider = getProvider('anthropic', 'claude-haiku-5-5');
  const sdk = createTelemetry(dsn);
  const lines: { ms: number; line: string }[] = [];
  const recordedAt = new Date().toISOString();
  const start = performance.now();
  function log(line: string) {
    const ms = Math.round(performance.now() - start);
    lines.push({ ms, line });
    console.log((ms / 1000).toFixed(3).padStart(7) + ' s   ' + line);
  }
  let calls = 0;
  const live: Telemetry = {
    ...sdk,
    async chat(provider, model, run) {
      log('Claude Haiku 5.5   /   ' + (++calls === 1 ? 'Request the evidence' : 'Read the replies'));
      const answer = await sdk.chat(provider, model, run);
      log('Tokens             /   ' + answer.usage.input + ' input   ' + answer.usage.output + ' output');
      return answer;
    },
    tool(name, run) {
      const result = sdk.tool(name, run);
      log('Tool completed     /   ' + name);
      return result;
    },
  };
  log('Goa hotel          /   ' + chat.messages.length + ' fictional messages');
  const result = await runAgent(chat, provider, live, (roster, trace) => {
    const { correct } = score('hinglish', roster);
    trace.annotate({ 'plan.result': correct ? 'pass' : 'mismatch' });
    assert(correct);
    const charge = roomPreview(roster, 6000, trace);
    assert.deepEqual(charge.proposed, { neha: 200000, priya: 200000, rahul: 200000 });
    assert.equal(charge.expenseApprovals.length, 3);
    assert(!charge.applied);
    log('Aman               /   Friday cancelled   Saturday confirmed');
    log('Preview only       /   INR 2,000 each   3 approvals needed');
  });
  const trace = await sdk.finish();
  assert(trace.mode === 'sentry' && trace.flushed);
  assert.equal(calls, 2);
  assert.equal(trace.spans.length, 9);
  assert(trace.spans.every((s) => s.status === 'ok'));
  assert(trace.spans.slice(1).every((s) => s.parentSpanId === trace.spans[0]?.spanId));
  for (const field of ['input', 'output'] as const)
    assert.equal(
      trace.spans.reduce((n, s) => n + (s.usage?.[field] ?? 0), 0),
      result.usage[field],
    );
  log('Sentry accepted    /   ' + trace.traceId);
  mkdirSync('local', { recursive: true, mode: 0o700 });
  writeFileSync(
    'local/agent-recording.candidate.json',
    JSON.stringify({ recordedAt, lines, trace, usage: result.usage }, null, 2) + '\n',
    { mode: 0o600, flag: 'wx' },
  );
}
capture().catch(() => {
  console.error(
    'Could not verify the live demonstration. Check the environment, synthetic scenario and output path.',
  );
  process.exitCode = 1;
});
