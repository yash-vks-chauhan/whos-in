import { resolveIdentity, type Chat } from '../chat.js';
import type { Roster } from '../roster.js';

// Include the final source in every decision, so e.g. a same-name mix-up cannot pass.
export function observe(chat: Chat, roster: Roster) {
  const ids = resolveIdentity(chat);
  const from = (source: string, participant: string, name?: string) =>
    ids.speakers.get(source) === participant && (name === undefined || ids.names.get(participant) === name)
      ? source
      : 'wrong-speaker-' + source;
  return {
    counts: Object.fromEntries(roster.activities.map((a) => [a.id, a.count])),
    people: roster.activities
      .flatMap((a) =>
        a.people.map((p) => {
          const source = from(p.evidence.at(-1)!, p.participant, p.name);
          return [a.id, source, p.status].join(' ') + (p.guests ? ' +' + p.guests : '');
        }),
      )
      .sort(),
    review: roster.questions
      // "P2 can't make it" is a message about somebody else.
      .map((q) => (!q.participant || ids.names.has(q.participant) ? '' : 'unknown-person-') + q.messageId + ' ' + q.reason)
      .sort(),
  };
}
