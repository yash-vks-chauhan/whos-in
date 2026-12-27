import type { retrieveEvidence } from './chat.js';
import { OutputLimit, type ModelReply, type ModelRequest } from './contracts.js';
import { interpretation, proposalSchema, type Proposal } from './interpret.js';
import { LocalModelLimit } from './providers.js';
import { auditSources, auditExcerpt, auditPrompt, intent } from './recheck.js';

type Evidence = ReturnType<typeof retrieveEvidence>;
export type Batch = { offset:number; length:number; recheck:boolean; audit?:boolean };
type Ask = (request: ModelRequest, batch?: Batch) => Promise<ModelReply>;

export function parseProposal(reply: ModelReply): Proposal {
  if (reply.calls.length) throw new Error('Model exceeded the lookup limit.');
  // Some models put the report in a Markdown code block.
  const text = reply.text.replace(/^\s*`+\s*\w*|`+\s*$/gu, '');
  try { return proposalSchema.parse(JSON.parse(text)); }
  catch { throw new Error('Model returned an invalid attendance report.'); }
}

const instructions = interpretation + `

The tool contains a chronological WhatsApp thread divided into before, target and after. Each row is [source ID, speaker alias, quoted source ID or null, text]. "?" means the quoted message was removed. An optional fifth field quotes the speaker's own earlier text for context. Check each such reply for a revision, including a tentative response becoming firm. Cite the NEW source and the ORIGINAL poll.
Read all three sections for context. Only emit activities and updates whose own source ID is in target. Use the original invitation ID for activityId even if it is in before. Do not move a later correction back to an earlier message. Extract each change of mind in its own right.
Capture each speaker's explicit confirmation even if unchanged. For an unthreaded message declining one event but explicitly reaffirming another, emit both decisions with the new source. Never collapse consecutive signups by different people.
Check what people are actually responding to. Read replies to the message before judging its intent. For example asking someone to write your name on an object is different from putting your name on a sign-up list. Ignore personal jokes, banter, mistaken replies, forwarded examples and ordinary acknowledgements. Unclear is only for genuine attendance intent. Do not summarise, output the rows directly.`;

// Keep the entire conversation for disambiguation but assign every message
// to exactly one output batch. No local renumbering or duplicated decisions.
const maxTarget = 210;

// Words that messages share by chance. They never make a burst longer.
const filler = new Set(('this that with from your have will would they them then there here what when ' +
  'where which please anyone everyone just also some about').split(' '));

// A well-formed answer can still skip a whole burst of replies. Look for
// multiple participants quoting a poll or repeating its distinctive topic
// in an otherwise empty region. This only triggers a reread or a question,
// never an RSVP. The burst ends after ten messages about something else.
function passedOver(evidence: Evidence, proposal: Proposal, position:Map<string,number>) {
  const words = (s:string) => s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const invitations = new Set(proposal.activities.map(a=>a.id));
  const claimed = new Set(proposal.updates.map(u=>u.id));
  return proposal.activities.flatMap(activity => {
    const poll = position.get(activity.id)!;
    const topic = new Set(words(evidence[poll]!.text));
    const matches = new Map<string,Set<string>>();
    const replies: {id:string; activityId:string}[] = [];
    let empty = true, burst = false;
    for (let i=poll+1, last=poll; i<evidence.length && i-last<=10; i++) {
      const m = evidence[i]!;
      const near = i <= poll+10;
      if (invitations.has(m.id)) break;
      if (claimed.has(m.id)) { empty = false; continue; }
      const hits = words(m.text).filter(w=>topic.has(w) && (near || !filler.has(w)));
      if ('replyTo' in m && m.replyTo.id === activity.id) hits.push('#reply');
      if (hits.length) last = i;
      for (const hit of near && empty ? hits : []) {
        const authors = matches.get(hit) ?? new Set<string>();
        if (m.speaker) authors.add(m.speaker);
        if (authors.size >= 4) burst = true;
        matches.set(hit,authors);
      }
      // Questions go on after the first answers, and hosts talk about their own event.
      if (!empty && /[?？]/u.test(m.text)) continue;
      if (intent.test(m.text) || (hits.length && m.speaker !== evidence[poll]!.speaker))
        replies.push({id:m.id,activityId:activity.id});
    }
    return burst ? replies : [];
  });
}

export async function extractLong(evidence: Evidence, base: ModelRequest, first: ModelReply, ask: Ask) {
  const position = new Map(evidence.map((m, i) => [m.id, i]));
  const rows = evidence.map(m => {
    const parent = 'replyTo' in m ? m.replyTo.id : 'missingParent' in m ? '?' : null;
    const row = [m.id, m.speaker, parent, m.text];
    if (parent && parent !== '?') {
      const quoted = evidence[position.get(parent)!];
      if (quoted && quoted.speaker === m.speaker) row.push(quoted.text.slice(0,120));
    }
    return row;
  });
  let splits = 0, skipped = 0, rechecks = 0;
  const parts: {start:number; proposal:Proposal}[] = [];
  async function extract(start: number, end: number, depth = 0, recheck = false): Promise<void> {
    const payload = JSON.stringify({before: rows.slice(0,start), target: rows.slice(start,end), after: rows.slice(end)});
    const hint = recheck ? '\nVerify every signup immediately after each poll. Do not skip consecutive answers by different speakers.' : '';
    const req = { ...base, instructions: instructions + hint, history: [{ reply: first, outputs: [payload] }] };
    let reply: ModelReply;
    try {
      reply = await ask(req, { offset: start, length: end-start, recheck });
    } catch (err) {
      // Every batch carries the whole chat, so a split shortens only the answer.
      const clipped = err instanceof OutputLimit && !(err instanceof LocalModelLimit && err.kind === 'context');
      if (!clipped || depth >= 2 || end-start < 2) throw err;
      splits++;
      const mid = start + Math.floor((end-start)/2);
      await extract(start,mid,depth+1,recheck);
      await extract(mid,end,depth+1,recheck);
      return;
    }
    const proposal = parseProposal(reply);
    const owned = (row: {id:string}) => {
      const i = position.get(row.id);
      if (i === undefined) throw new Error('Unknown evidence in batch response.');
      if (i >= start && i < end) return true;
      skipped++;
      return false;
    };
    const scoped = {
      activities:proposal.activities.filter(owned), updates:proposal.updates.filter(owned),
    };
    if (!recheck && passedOver(evidence.slice(0,end), scoped, position).length) {
      rechecks++;
      await extract(start,end,depth,true);
      return;
    }
    parts.push({start, proposal:scoped});
  }
  const n = Math.ceil(rows.length/maxTarget);
  let next = 0;
  let failure: unknown;
  // Wait for an in-flight sibling before closing Sentry, even on a fatal error.
  async function worker() {
    while (next < n && !failure) {
      const i = next++;
      try { await extract(Math.floor(i*rows.length/n), Math.floor((i+1)*rows.length/n)); }
      catch (error) { failure = error; return; }
    }
  }
  await Promise.all(Array.from({length:Math.min(n,2)},worker));
  if (failure) throw failure;
  parts.sort((a,b) => a.start - b.start);
  const proposal = {
    activities:parts.flatMap(p=>p.proposal.activities),
    updates:parts.flatMap(p=>p.proposal.updates),
  };
  const open = passedOver(evidence,proposal,position);
  const flagged = [...auditSources(evidence,proposal)];
  let audits=0, recovered=0, reductions=0;
  for (let i=0; i<flagged.length; i+=24) {
    const targets = new Set(flagged.slice(i,i+24));
    const review = auditExcerpt(evidence,proposal,targets);
    const payload = JSON.stringify({invitations:review.invitations, targets:review.targets,
      excerpt:rows.filter((_,index)=>review.selected.has(evidence[index]!.id))});
    const req = {...base,instructions:auditPrompt,history:[{reply:first,outputs:[payload]}]};
    const result = parseProposal(await ask(req,{offset:i,length:targets.size,recheck:false,audit:true}));
    audits++;
    if (result.updates.some(u=>!position.has(u.id))) throw new Error('Unknown evidence in focused review.');
    const replacements = result.updates.filter(u=>targets.has(u.id) &&
      (u.activityId === null || review.invitations.includes(u.activityId)));
    const seen = new Set(proposal.updates.map(u=>u.id));
    recovered += replacements.filter(r=>!seen.has(r.id)).length;
    // Only replace a previous decision when its source was actually revisited.
    // The exception is an unclear follow-up to the same person's cancellation.
    const revised = new Set(replacements.map(u=>u.id));
    // A reduction can remove a false positive or lose half of a move.
    // Count affected sources separately from sign-offs and new decisions.
    for (const id of revised) {
      const before = proposal.updates.filter(u=>u.id===id).length;
      if (before > replacements.filter(u=>u.id===id).length) reductions++;
    }
    proposal.updates = proposal.updates.filter(u=>!revised.has(u.id) &&
      !(targets.has(u.id) && u.status==='unclear')).concat(replacements);
  }
  // A reread passed over these replies as well. Ask once per person and invitation,
  // unless another message holds the answer. Prefer a statement to a question.
  const row = (id:string) => evidence[position.get(id)!]!;
  const answer = (u:{id:string; activityId:string|null}) => row(u.id).speaker+' '+u.activityId;
  const settled = new Set(proposal.updates.flatMap(u=>[u.id,answer(u)]));
  let passed = 0;
  for (const reply of [...open.filter(r=>!/[?？]/u.test(row(r.id).text)),...open]) {
    if (settled.has(reply.id) || settled.has(answer(reply))) continue;
    settled.add(answer(reply));
    proposal.updates.push({...reply,status:'unclear',guests:0});
    passed++;
  }
  proposal.updates.sort((a,b)=>position.get(a.id)!-position.get(b.id)!);
  return {
    proposal,
    checks:{ 'plan.batches':parts.length, 'plan.splits':splits, 'plan.rechecks':rechecks,
      'plan.audits':audits, 'plan.audit_sources':flagged.length, 'plan.audit_reductions':reductions,
      'plan.recovered':recovered, 'plan.out_of_range':skipped, 'plan.passed_over':passed },
  };
}
