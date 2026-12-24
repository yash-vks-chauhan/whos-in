import type { Chat, Identity, Message } from './chat.js';
import type { Proposal } from './interpret.js';

type Status = 'confirmed' | 'cancelled' | 'tentative';
export type Decision = {
  participant: string;
  name: string;
  status: Status;
  guests: number;
  evidence: string[];
};
export type Question = {
  messageId: string;
  participant: string;
  reason: string;
  question: string;
};

export function bareReply(text: string): boolean {
  return /^(me( too)?|i[’']?m in|count me in|yes|yep|sure|no|maybe|haan( main)?|main( bhi)?|mein( bhi)?|\+1|👍)$/iu
    .test(text.trim().toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' '));
}

// A direct answer can be uncertain about attendance without being uncertain
// about the activity. Do not count such a person as a confirmed attendee.
function statusFor(m: Message, update: Proposal['updates'][number]) {
  if (m.replyTo && m.replyTo === update.activityId &&
      /^(maybe|possibly|shayad|not sure)\b/iu.test(m.text)) return 'tentative';
  return update.status;
}

/** Convert a model's proposals into a read-only roster. Identity and ordering
 * come from source messages, even if the model grouped responses by topic. */
export function detectConflicts(chat: Chat, ids: Identity, proposal: Proposal) {
  const positions = new Map(chat.messages.map((m, index) => [m.id, index]));
  const activities = new Map<string, { label: string; people: Map<string, Decision> }>();
  for (const { id, label } of proposal.activities) {
    if (!positions.has(id) || activities.has(id) || !label.trim() || label.length > 100)
      throw new Error('Unverifiable activity in model response.');
    activities.set(id, { label: label.trim(), people: new Map() });
  }
  const updates = new Map<string, Proposal['updates'][number]>();
  for (const u of proposal.updates) {
    if (!positions.has(u.id) || updates.has(u.id) || activities.has(u.id))
      throw new Error('Duplicate or unknown evidence in model response.');
    updates.set(u.id, u);
  }

  const questions: Question[] = [];
  function clarify(m: Message, reason: string, question: string) {
    questions.push({ messageId: m.id, participant: ids.speakers.get(m.id)!, reason, question });
  }
  // A model can omit one of the questions. An unlinked "Me" still isn't
  // evidence for the one invitation that survived extraction.
  const possibleInvites = new Set<string>();
  for (const m of chat.messages) {
    if (activities.has(m.id) || (!m.replyTo && /[?？]/u.test(m.text))) possibleInvites.add(m.id);
    const u = updates.get(m.id);
    const participant = ids.speakers.get(m.id)!;
    const name = ids.names.get(participant)!;
    if (ids.ambiguous.has(m.id)) {
      clarify(m, 'identity', 'Which participant sent this message?');
      continue;
    }
    if (activities.has(m.id)) continue;
    if (!u && !bareReply(m.text) && !m.replyTo) continue;
    const target = u?.activityId;
    const activity = target && activities.get(target);
    const status = u && statusFor(m, u);
    const ask = (reason: string) => {
      const choices = [...possibleInvites].map(id => activities.get(id)?.label);
      const hint = choices.length > 1 && choices.every(Boolean) ? ' (' + choices.join(' or ') + ')' : '';
      clarify(m, reason, name + ', which activity did you mean' + hint + '?');
    };
    if (m.replyTo && !positions.has(m.replyTo)) {
      ask('missing_parent');
      continue;
    }
    if (bareReply(m.text) && !m.replyTo && (possibleInvites.size !== 1 || !activities.size)) {
      ask('missing_link');
      continue;
    }
    if (!u || !target || !activity || !status || status === 'unclear') {
      if (activity) clarify(m, 'unclear', name + ', are you joining ' + activity.label + '?');
      else ask('unclear');
      continue;
    }
    if (positions.get(target)! >= positions.get(m.id)!) {
      ask('invalid_reference');
      continue;
    }
    if (m.replyTo && m.replyTo !== target && (possibleInvites.has(m.replyTo) || bareReply(m.text))) {
      ask('conflicting_link');
      continue;
    }
    const last = activity.people.get(participant);
    const guests = status === 'confirmed' ? u.guests : 0;
    activity.people.set(participant, {
      participant, name, status, guests,
      evidence: [...(last?.evidence ?? [target]), m.id],
    });
  }
  // Ask only about guests who still appear on the final roster.
  for (const {label, people} of activities.values()) {
    for (const person of people.values()) {
      if (person.guests) questions.push({
        participant: person.participant, messageId: person.evidence.at(-1)!,
        reason: 'guest_name', question: person.name + ', who is joining you for ' + label + '?',
      });
    }
  }
  return {
    activities: [...activities].map(([id, activity]) => {
      const people = [...activity.people.values()];
      const count = people.reduce((sum, p) => sum + (p.status === 'confirmed' ? 1 + p.guests : 0), 0);
      return { id, label: activity.label, count, people };
    }),
    questions,
  };
}
export type Roster = ReturnType<typeof detectConflicts>;
