import type { retrieveEvidence } from './chat.js';
import { OutputLimit, type ModelReply, type ModelRequest } from './contracts.js';
import { interpretation, proposalSchema, type Proposal } from './interpret.js';

type Evidence = ReturnType<typeof retrieveEvidence>;
type Ask = (request: ModelRequest, batch?: { offset: number; length: number }) => Promise<ModelReply>;

export function parseProposal(reply: ModelReply): Proposal {
  if (reply.calls.length) throw new Error('Model exceeded the lookup limit.');
  try { return proposalSchema.parse(JSON.parse(reply.text)); }
  catch { throw new Error('Model returned an invalid attendance report.'); }
}

const instructions = interpretation + `

The tool contains a chronological WhatsApp thread divided into before, target and after. Every array is [source ID, speaker alias, quoted source ID or null, text]. "?" means the quoted message was removed.
Read all three sections for context. Only emit activities and updates whose own source ID is in target. Use the original invitation ID for activityId even if it is in before. Do not move a later correction back to an earlier message. Extract each change of mind in its own right.
Check what people are actually responding to. Read the follow-up to distinguish real signups from jokes, wordplay, mistaken replies and forwarded examples. Omit those and ordinary acknowledgements. Unclear is only for genuine attendance intent. Do not summarise, output the rows directly.`;

// Keep the entire conversation for disambiguation but assign every message
// to exactly one output batch. No local renumbering or duplicated decisions.
const maxTarget = 210;
export async function extractLong(evidence: Evidence, base: ModelRequest, first: ModelReply, ask: Ask) {
  const rows = evidence.map(m => [m.id, m.speaker,
    'replyTo' in m ? m.replyTo.id : 'missingParent' in m ? '?' : null, m.text]);
  const position = new Map(evidence.map((m, i) => [m.id, i]));
  let splits = 0, skipped = 0;
  const parts: {start:number; proposal:Proposal}[] = [];
  async function extract(start: number, end: number, depth = 0): Promise<void> {
    const payload = JSON.stringify({before: rows.slice(0,start), target: rows.slice(start,end), after: rows.slice(end)});
    const req = { ...base, instructions, history: [{ reply: first, outputs: [payload] }] };
    let reply: ModelReply;
    try {
      reply = await ask(req, { offset: start, length: end-start });
    } catch (err) {
      if (!(err instanceof OutputLimit) || depth >= 2 || end-start < 2) throw err;
      splits++;
      const mid = start + Math.floor((end-start)/2);
      await extract(start,mid,depth+1);
      await extract(mid,end,depth+1);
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
    parts.push({start, proposal:{
      activities:proposal.activities.filter(owned), updates:proposal.updates.filter(owned),
    }});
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
  return {
    proposal:{
      activities:parts.flatMap(p=>p.proposal.activities),
      updates:parts.flatMap(p=>p.proposal.updates),
    },
    checks:{ 'plan.batches':parts.length, 'plan.splits':splits, 'plan.out_of_range':skipped },
  };
}
