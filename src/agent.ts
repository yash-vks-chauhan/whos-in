import type { ModelReply, Provider } from './contracts.js';
import { type Chat, resolveIdentity, retrieveEvidence } from './chat.js';
import { interpretation, modelRequest, proposalSchema } from './interpret.js';
import { detectConflicts } from './roster.js';
import { createTelemetry, type Telemetry } from './telemetry.js';

export async function runAgent(chat: Chat, model: Provider, trace: Telemetry) {
  return trace.run(async () => {
    const request = modelRequest();
    const replies: ModelReply[] = [];
    async function ask() {
      const answer = await trace.chat(model.name, model.model, () => model.complete(request));
      replies.push(answer);
      return answer;
    }

    const first = await ask();
    const call = first.calls[0];
    if (first.calls.length !== 1 || call?.name !== 'retrieve_evidence' ||
        !call.args || typeof call.args !== 'object' || Array.isArray(call.args) ||
        Object.keys(call.args).length > 0) {
      throw new Error('The model did not request the required evidence lookup.');
    }

    const ids = trace.tool('resolve_identity', () => resolveIdentity(chat));
    const evidence = trace.tool('retrieve_evidence', () => {
      const rows = retrieveEvidence(chat, ids);
      trace.annotate({ 'plan.messages': rows.length, 'plan.linked': rows.filter(r => 'replyTo' in r).length });
      return rows;
    });
    request.history.push({ reply: first, outputs: [JSON.stringify(evidence)] });
    request.instructions = interpretation;
    const last = await ask();
    if (last.calls.length) throw new Error('Model exceeded the lookup limit.');
    const proposal = (() => {
      try { return proposalSchema.parse(JSON.parse(last.text)); }
      catch { throw new Error('Model returned an invalid attendance report.'); }
    })();
    const roster = trace.tool('detect_conflicts', () => {
      const result = detectConflicts(chat, ids, proposal);
      trace.annotate({
        'plan.missing_link': result.questions.filter(q => q.reason === 'missing_link').length,
        'plan.conflicting_link': result.questions.filter(q => q.reason === 'conflicting_link').length,
        'plan.model_claims': proposal.updates.filter(u => u.status === 'confirmed').length,
        'plan.model_unclear': proposal.updates.filter(u => u.status === 'unclear').length,
        'plan.tentative': result.activities.reduce((n, a) => n + a.people.filter(p => p.status === 'tentative').length, 0),
        'plan.confirmed': result.activities.reduce((n, a) => n + a.count, 0),
      });
      return result;
    });
    trace.annotate({ 'plan.outcome': roster.questions.length ? 'review' : 'resolved',
      'plan.questions': roster.questions.length, 'plan.activities': roster.activities.length });
    const usage = {
      input: replies.reduce((n, r) => n + r.usage.input, 0),
      output: replies.reduce((n, r) => n + r.usage.output, 0),
      cached: replies.reduce((n, r) => n + (r.usage.cached ?? 0), 0),
    };
    return { roster, usage, model: last.model, provider: model.name, proposal };
  });
}

// The SDK owns process-wide state. Finish one run before starting the next.
export async function execute(chat: Chat, provider: Provider, dsn?: string) {
  const telemetry = createTelemetry(dsn);
  try {
    const result = await runAgent(chat, provider, telemetry);
    return { ...result, trace: await telemetry.finish() };
  } catch (error) {
    await telemetry.finish();
    throw error;
  }
}
