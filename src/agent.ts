import { OutputLimit, type ModelReply, type ModelRequest, type Provider } from './contracts.js';
import { type Chat, resolveIdentity, retrieveEvidence } from './chat.js';
import { interpretation, modelRequest, type Proposal } from './interpret.js';
import { extractLong, parseProposal, type Batch } from './long-chat.js';
import { detectConflicts, isSharedList, readProposal } from './roster.js';
import { createTelemetry, type Telemetry } from './telemetry.js';
import { isExportedPoll } from './whatsapp.js';
import { reservationReplies } from './signup-runs.js';

export async function runAgent(chat: Chat, model: Provider, trace: Telemetry,
  review?: (roster: ReturnType<typeof detectConflicts>, trace: Telemetry) => void,
  breaks?: ReadonlySet<string>, onRejectedSelfReply?: (source: string) => void) {
  return trace.run(async () => {
    const request = modelRequest();
    const replies: Pick<ModelReply,'usage'|'model'>[] = [];
    async function ask(req: ModelRequest, batch?: Batch) {
      try {
        const answer = await trace.chat(model.name, model.model, () => {
          if (batch) trace.annotate({ 'plan.offset':batch.offset, 'plan.batch_size':batch.length,
            'plan.recheck':Number(batch.recheck), 'plan.audit':Number(!!batch.audit) });
          return model.complete(req);
        });
        replies.push(answer);
        return answer;
      } catch (error) {
        if (error instanceof OutputLimit) replies.push(error);
        throw error;
      }
    }

    const first = await ask(request);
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
    const long = evidence.length > 80 || evidence.reduce((n,m)=>n+m.text.length,0)>12000;
    let proposal: Proposal;
    if (long) {
      const extracted = await extractLong(evidence, request, first, ask);
      proposal = extracted.proposal;
      trace.annotate(extracted.checks);
    } else {
      request.history.push({ reply:first, outputs:[JSON.stringify(evidence)] });
      request.instructions = interpretation;
      if (onRejectedSelfReply && evidence.length === 1)
        request.instructions += '\nThere is only one message. It cannot reply to itself. Report no attendance updates. If it is a follow-up to an earlier booking, report no new invitation either. The planner checks existing bookings separately.';
      proposal = parseProposal(await ask(request));
      if (!proposal.activities.length && !proposal.updates.length && reservationReplies(chat.messages).size) {
        const audit = { ...request, instructions: interpretation +
          '\nCheck the quoted allocation requests and whether each person kept or released their reservation. A zero final count is valid. Only include grounded decisions.' };
        trace.annotate({ 'plan.audits': 1, 'plan.empty_reservation_audit': 1 });
        proposal = parseProposal(await ask(audit, {offset:0, length:evidence.length, recheck:false, audit:true}));
      }
    }
    const roster = trace.tool('detect_conflicts', () => {
      // Without its invitation, a single reply is easily taken for one.
      // Only the plan-aware importer can route this case for independent
      // review. Keep the original proposal for diagnosis and discard every
      // model claim in this case.
      const only=chat.messages.length===1?chat.messages[0]:undefined;
      const selfReply=only && !only.replyTo && proposal.activities.length===1 &&
        proposal.activities[0]?.id===only.id && proposal.updates.length===1 &&
        proposal.updates[0]?.id===only.id && proposal.updates[0].activityId===only.id;
      if(selfReply&&onRejectedSelfReply){
        onRejectedSelfReply(only.id);
        trace.annotate({'plan.rejected_self_reply':1});
      }
      const grounded=selfReply&&onRejectedSelfReply?{activities:[],updates:[]}:proposal;
      const result = detectConflicts(chat, ids, grounded, breaks);
      const polls = new Set(chat.messages.filter(m => isExportedPoll(m.text)).map(m => m.id));
      const lists = new Set(chat.messages.filter(m => isSharedList(m.text)).map(m=>m.id));
      // Count final decisions sharing one source, including a withdrawal
      // restored from the author's own explicitly directed transfer.
      const people = result.activities.flatMap(a => a.people);
      const arrivals = new Set(people.filter(p=>p.status==='confirmed').map(p=>p.evidence.at(-1)!));
      const paired = new Set(people.filter(p=>p.status==='cancelled').map(p=>p.evidence.at(-1)!)
        .filter(id=>arrivals.has(id)));
      const withdrawals = new Set(proposal.updates.filter(u=>u.status==='cancelled').map(u=>u.id));
      trace.annotate({
        'plan.paired_changes': paired.size,
        'plan.venue_introductions': grounded.activities.length - result.activities.length,
        'plan.restored_withdrawals': [...paired].filter(id=>!withdrawals.has(id)).length,
        'plan.aggregate_polls': polls.size,
        'plan.shared_list_updates': proposal.updates.filter(u=>lists.has(u.id)).length,
        'plan.shared_list_reviews': result.questions.filter(q=>lists.has(q.messageId)).length,
        'plan.poll_updates_rejected': proposal.updates.filter(u => polls.has(u.id)).length,
        'plan.model_guests': proposal.updates.filter(u => u.status === 'confirmed').reduce((n, u) => n + u.guests, 0),
        'plan.roster_guests': result.activities.reduce((n, a) => n + a.people.reduce((s, p) => s + p.guests, 0), 0),
        'plan.missing_link': result.questions.filter(q => q.reason === 'missing_link').length,
        'plan.conflicting_link': result.questions.filter(q => q.reason === 'conflicting_link').length,
        'plan.invalid_reference': result.questions.filter(q => q.reason === 'invalid_reference').length,
        'plan.model_claims': proposal.updates.filter(u => u.status === 'confirmed').length,
        'plan.model_unclear': proposal.updates.filter(u => u.status === 'unclear').length,
        'plan.tentative': result.activities.reduce((n, a) => n + a.people.filter(p => p.status === 'tentative').length, 0),
        'plan.confirmed': result.activities.reduce((n, a) => n + a.count, 0),
      });
      return result;
    });
    trace.annotate({ 'plan.outcome': roster.questions.length ? 'review' : 'resolved',
      'plan.questions': roster.questions.length, 'plan.activities': roster.activities.length });
    review?.(roster, trace);
    const usage = {
      input: replies.reduce((n, r) => n + r.usage.input, 0),
      output: replies.reduce((n, r) => n + r.usage.output, 0),
      cached: replies.reduce((n, r) => n + (r.usage.cached ?? 0), 0),
    };
    // A saved history keeps invitations apart from replies. If an invitation holds
    // an answer as well, the rules find it in the text again and ask about it.
    const { activities, updates } = readProposal(chat, proposal);
    const replied = updates.filter(u => !activities.some(a => a.id === u.id));
    return { roster, usage, model: replies.at(-1)!.model, provider: model.name,
      proposal: { activities, updates: replied } };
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
