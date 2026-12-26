import { isDeepStrictEqual } from 'node:util';
import { chatSchema, resolveIdentity, retrieveEvidence } from '../chat.js';
import { observe } from '../history/observation.js';
import { proposalSchema } from '../interpret.js';
import { detectConflicts } from '../roster.js';
import { captures } from './captures.js';
import { roomPreview } from './room.js';
import { traceExamples } from './trace-examples.js';

const choices = {
  pottery: '/api/replay/pottery',
  clinic: '/api/replay/clinic',
  original: '/api/replay/original',
  swapped: '/api/replay/swapped',
  missing: '/api/replay/missing',
  hotel: '/api/replay/hotel',
  cheaperRoom: '/api/replay/hotel?room=4500',
};
const explanation =
  'Fictional data. Recorded Claude proposals. The server resolves the speakers, retrieves the evidence and recomputes the roster for each request. No new model call, messages or saved changes.';
const invalid = { status: 400, data: { error: 'expected_fixed_example' } };

// The reference never enters the roster algorithm. Run the same code on
// both original model proposals, then grade against the frozen labels.
function comparison(key: keyof typeof traceExamples) {
  const { messages, reference, before, fixed } = traceExamples[key];
  const chat = chatSchema.parse({ messages });
  const identities = resolveIdentity(chat);
  const expected = {
    counts: reference.counts,
    people: [...reference.people].sort(),
    review: [...reference.review].sort(),
  };
  const replay = (record: typeof before | typeof fixed) => {
    const roster = detectConflicts(chat, identities, proposalSchema.parse(record.proposal));
    const observed = observe(chat, roster);
    return { exact: isDeepStrictEqual(observed, expected), ...observed };
  };
  const original = replay(before);
  const revised = replay(fixed);
  return {
    example: key,
    mode: 'Two recorded Claude runs on one fictional chat. Both proposals are rechecked now. No new model request or saved change.',
    question: 'Can the current roster code fix the original result without a new model answer?',
    rulesAloneFixOriginal: !before.exact && original.exact,
    compare: {
      originalResult: { exact: before.exact, ...before.observed },
      originalProposalWithCurrentRules: original,
      revisedProposalWithCurrentRules: revised,
      expected,
    },
    inspect:
      key === 'pottery'
        ? 'In message a6 Raj switches days. Compare updates for a6 in the two proposals. The original omitted the Saturday cancellation.'
        : 'Check u5 and u6. The original proposal already captured the correction and cancellation. The last tool changed both to tentative.',
    key: 'People rows list invitation ID, decisive message ID, status and optional extra guests. Span durations are rounded to milliseconds.',
    messages,
    recordings: { before, fixed },
  };
}

// Stateless and independent of PostgreSQL, SMTP, Sentry and provider access.
// The quote is the only user-controlled input. It cannot reach a model.
export function showcase(method: string, path: string) {
  const [raw, parameters] = path.split('?');
  if (raw !== '/api/replay' && !raw?.startsWith('/api/replay/')) return;
  if (method !== 'GET') return { status: 405, data: { error: 'get_only' } };
  if (path.split('?').length > 2) return invalid;
  const query = new URLSearchParams(parameters);
  if (raw === '/api/replay') {
    if (query.size) return invalid;
    return {
      status: 200,
      data: {
        project: 'Who’s In?',
        mode: explanation,
        examples: choices,
        experiment:
          'Try pottery and clinic to isolate two different bugs. Compare original with swapped, then remove both links. In hotel, change room to a whole number of INR from 1 to 1000000. Money in the result uses paise.',
        demo: 'POST /api/demos with an empty JSON object to create a separate fictional trip with simulated codes.',
      },
    };
  }
  const key = raw.slice('/api/replay/'.length);
  if (key === 'clinic' || key === 'pottery')
    return query.size ? invalid : { status: 200, data: comparison(key) };
  if (key !== 'hotel' && key !== 'original' && key !== 'swapped' && key !== 'missing')
    return { status: 404, data: { error: 'unknown_example' } };
  if (
    query.size &&
    (key !== 'hotel' || query.size !== 1 || !/^(?:[1-9][0-9]{0,5}|1000000)$/.test(query.get('room') ?? ''))
  )
    return invalid;
  const { chat: input, proposal, ...recording } = captures[key === 'hotel' ? 'hinglish' : key];
  const chat = chatSchema.parse(input);
  const identities = resolveIdentity(chat);
  const evidence = retrieveEvidence(chat, identities);
  const roster = detectConflicts(chat, identities, proposalSchema.parse(proposal));
  const quote = Number(query.get('room') ?? 6000);
  return {
    status: 200,
    data: {
      example: key,
      mode: explanation,
      ...(key === 'hotel'
        ? {
            comparison:
              'Only the new room quote varies. The recorded run used INR 6,000. The live calculation uses the requested quote.',
            roomINR: quote,
            preview: roomPreview(roster, quote),
          }
        : {}),
      roster,
      messages: chat.messages,
      evidence,
      recording: { ...recording, proposal },
    },
  };
}
