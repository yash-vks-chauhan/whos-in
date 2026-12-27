import type { Chat } from '../chat.js';
import { bareReply, type Question, type Roster } from '../roster.js';
import { activityLabel, name, said } from './attention.js';
import { type Plan, Problem, type RSVP } from './plan.js';
import { type Preview, simulate } from './proposals.js';
import { sameSubject } from './subject.js';
import { list } from './wording.js';

/** Why a reply did not become a suggestion, in words for the organizer. */
export type Note = { text: string; sources: string[] };
type Links = { people: Record<string, string>; activities: Record<string, string> };
type Reply = { person: string; activity: string; found: { status: RSVP; sources: string[] }[] };

/**
 * Turns the replies in a chat into changes to review. An unclear or
 * conflicting reply is held back with a reason. It never removes what other
 * people, or the same person, clearly said about something else.
 */
export function suggest(plan: Plan, chat: Chat, roster: Roster, links: Links) {
  const position = new Map(chat.messages.map((m, i) => [m.id, i]));
  const text = new Map(chat.messages.map((m) => [m.id, m.text]));
  const notes: Note[] = [];
  const hold = (why: string, sources: string[]) => {
    const known = notes.find((n) => n.text === why);
    if (known) known.sources = [...new Set([...known.sources, ...sources])];
    else notes.push({ text: why, sources: [...new Set(sources)] });
  };
  const doubt = (alias: string, invitation: string, status: RSVP, last: string): Question | undefined =>
    roster.questions.find((q) => {
      if (q.activityId ? q.activityId !== invitation : !q.participant) return false;
      if (q.participant && q.participant !== alias) return false;
      // A "no" does not depend on whether the event still happens.
      if (!q.participant && status === 'cancelled') return false;
      // A later clear answer settles an earlier question.
      if ((position.get(q.messageId) ?? 0) < (position.get(last) ?? 0)) return false;
      // "Me too" about some other message cannot take back an earlier yes.
      const words = text.get(q.messageId) ?? '';
      const agrees = bareReply(words) && !/^\W*(?:out|no|maybe)\W*$/iu.test(words);
      return !!q.activityId || !(status === 'confirmed' && agrees);
    });

  const replies = new Map<string, Reply>();
  for (const a of roster.activities) {
    const activity = links.activities[a.id];
    for (const p of a.people) {
      const person = links.people[p.participant];
      const last = p.evidence.at(-1) ?? a.id;
      if (!activity) {
        hold(`“${a.label}” is not matched to an activity in this plan.`, [last]);
        continue;
      }
      if (!person) {
        hold(`${p.participant} is not matched to a person in this plan.`, [last]);
        continue;
      }
      const who = name(plan, person),
        where = activityLabel(plan, activity);
      if (p.guests) {
        hold(
          `${who} also answered for ${p.guests} more ${p.guests === 1 ? 'person' : 'people'} at ${where}. Add guests under People, then record these replies there.`,
          [last],
        );
        continue;
      }
      const open = doubt(p.participant, a.id, p.status, last);
      if (open) {
        hold(`${who} seems to be ${said[p.status]} for ${where}, but a later message is unclear. Ask first.`, [
          last,
          open.messageId,
        ]);
        continue;
      }
      const key = person + ' ' + activity;
      const reply = replies.get(key) ?? { person, activity, found: [] };
      reply.found.push({ status: p.status, sources: p.evidence });
      replies.set(key, reply);
    }
  }

  const changes: Preview['changes'] = [];
  const citations: string[][] = [];
  for (const { person, activity, found } of replies.values()) {
    const who = name(plan, person),
      where = activityLabel(plan, activity);
    const sources = [...new Set(found.flatMap((f) => f.sources))];
    const answers = [...new Set(found.map((f) => f.status))];
    // An invitation and its reminder can both belong to one activity.
    if (answers.length > 1) {
      hold(
        `${who} gave different answers for ${where}: ${list(answers.map((s) => said[s]))}. Check which one is right.`,
        found.map((f) => f.sources.at(-1)!),
      );
      continue;
    }
    const roster = plan.activities[activity]!.attendance;
    const after = answers[0]!;
    if (roster[person]?.status === after && !roster[person].disputed) continue;
    const conflict = Object.keys(roster).filter((id) => roster[id]!.disputed);
    if (conflict.length) {
      hold(
        `${list(conflict.map((id) => name(plan, id)))} ${conflict.length > 1 ? 'have' : 'has'} two different replies for ${where}. Resolve that under People, then import this chat again.`,
        [sources.at(-1)!],
      );
      continue;
    }
    const change = { kind: 'attendance' as const, person, activity, after };
    // The same chat was imported before.
    if (plan.proposals.some(({ state, item }) => state === 'pending' && sameSubject(item, change) && 'after' in item && item.after === after)) {
      hold('These answers already have an open request under Decisions.', [sources.at(-1)!]);
      continue;
    }
    try {
      simulate(plan, { revision: plan.revision, changes: [change] });
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      hold(`The reply of ${who} for ${where} could not be previewed. Record it under People.`, [sources.at(-1)!]);
      continue;
    }
    // One request can hold a hundred changes.
    if (changes.length === 100) {
      hold('Only the first 100 changes are listed. Save them, then import the rest.', [sources.at(-1)!]);
      continue;
    }
    changes.push(change);
    citations.push(sources);
  }
  return { changes, citations, notes };
}
