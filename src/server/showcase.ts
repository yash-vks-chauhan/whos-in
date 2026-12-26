import { chatSchema, resolveIdentity, retrieveEvidence } from '../chat.js';
import { proposalSchema } from '../interpret.js';
import { detectConflicts } from '../roster.js';
import { captures } from './captures.js';
import { roomPreview } from './room.js';

const choices = {
  original: '/api/replay/original',
  swapped: '/api/replay/swapped',
  missing: '/api/replay/missing',
  hotel: '/api/replay/hotel',
  cheaperRoom: '/api/replay/hotel?room=4500',
};
const explanation =
  'Fictional data. Recorded Claude proposals. The server resolves the speakers, retrieves the evidence and recomputes the roster for each request. No new model call, messages or saved changes.';
const invalid = { status: 400, data: { error: 'expected_fixed_example' } };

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
          'Compare original with swapped, then remove both links. In hotel, change room to a whole number of INR from 1 to 1000000. Money in the result uses paise.',
        demo: 'POST /api/demos with an empty JSON object to create a separate fictional trip with simulated codes.',
      },
    };
  }
  const key = raw.slice('/api/replay/'.length);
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
