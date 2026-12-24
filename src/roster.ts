import type { Chat, Identity, Message } from './chat.js';
import type { Proposal } from './interpret.js';

type Status = 'confirmed' | 'cancelled' | 'tentative';
type Update = Proposal['updates'][number];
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

function normalized(text: string) {
  return text.trim().toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' ');
}

// An explicitly inclusive party size is a total. Never subtract the host
// from a number of additional guests or from a booking made for others.
function guestCount(text: string, proposed: number) {
  const inclusive = /\b(one|two|three|four|five|six|seven|eight|nine|ten|[1-9]\d?)\s+(?:seats?|places?|spots?)\s*,?\s*(?:including (?:me|myself)|for (?:me|myself) and )\b/giu;
  const sizes = [...text.matchAll(inclusive)];
  if (sizes.length !== 1 || /\b(?:instead|actually|rather|extra|additional|not|from|down to)\b/iu.test(text)) return proposed;
  const n = sizes[0]![1]!.toLowerCase();
  const total = Number(n) || 'zero one two three four five six seven eight nine ten'.split(' ').indexOf(n);
  return total - 1;
}

export function bareReply(text: string): boolean {
  return /^(me( too)?|i[’']?m in|count me in|yes|yep|sure|no|maybe|haan( main)?|main( bhi)?|mein( bhi)?|\+1|👍)$/u
    .test(normalized(text));
}

// An unthreaded acknowledgement after a side question is weak evidence.
// Only suppress the fallback when extraction also found no RSVP. Neither an
// explicit opt-in nor a reply to a real poll goes through this shortcut.
function sideAcknowledgement(m: Message, previous: Message | undefined) {
  return !m.replyTo && previous && /^(yes|yep|sure|no|👍|haan)$/u.test(normalized(m.text))
    && (/[?？]/u.test(previous.text) || /^(can|is|are|did|does|could|please|pls|would)\b/iu.test(previous.text));
}

// An uncertainty word can introduce a correction, or refer to something else.
// Restrict the fallback to a current, standalone hedge. Preserve explicit corrections.
function statusFor(m: Message, u: Update, direct: boolean) {
  if (!direct || u.status === 'cancelled') return u.status;
  const text = normalized(m.text);
  if (/^(maybe|not sure( yet)?|possibly|shayad)( (will let you know|need to check|i[’']?ll confirm later|still checking))?$/u.test(text))
    return 'tentative';
  if (u.status === 'unclear' && /^(maybe|possibly|shayad|not sure)\b/iu.test(text)) return 'tentative';
  return u.status;
}

// Limit this override to a speaker's own existing party on a verified thread.
// A relative's absence, conditional plan or quoted withdrawal is insufficient.
function partyWithdrawal(text: string) {
  if (/[?"“”？]|\b(if|unless|might|maybe|but|instead|said|says|told|quoted|previously|yesterday)\b/iu.test(text)) return false;
  return /\b(?:we(?:[’']re| are) (?:both |all )?out|count (?:both of )?us (?:both |all )?out)(?=\s*(?:$|[.!;,]|for\b|of (?:the )?(?:trip|event|booking)\b))|\bneither of us (?:can make it|can come|will (?:attend|come))\b/iu.test(text);
}

function groupUpdates(positions: Map<string, number>, invites: Set<string>, updates: Update[]) {
  const groups = new Map<string, Update[]>();
  for (const u of updates) {
    const rows = groups.get(u.id) ?? [];
    // "Cancel Friday and add Sunday" is two decisions with one source.
    // Reject two incompatible instructions for the same (source, invitation).
    if (!positions.has(u.id) || invites.has(u.id) || rows.some(row => row.activityId === u.activityId))
      throw new Error('Duplicate or unknown evidence in model response.');
    rows.push(u);
    groups.set(u.id, rows);
  }
  return groups;
}

type Anchor = { id: string; status: Status };

// Short replies need a verifiable thread. A logistics question or an ambiguous
// change to two bookings does not pass an invitation on to the next "me too".
function threadReply(m: Message, anchor: Anchor | undefined, poll: Message | undefined, u?: Update): Update | undefined {
  const target = poll?.id ?? anchor?.id;
  if (!target) return u;
  const text = normalized(m.text);
  const unsure: Update = { id: m.id, activityId: target, status: 'unclear', guests: 0 };
  if (/[?？]/u.test(m.text)) return unsure;
  // A vote can have a local meaning (e.g. “Who can't attend?” or “+1 means one
  // seat”). Don't invert a grounded decision or invent a guest from the token.
  if (poll && u?.activityId === target && u.status !== 'unclear') return u;
  if (!poll && anchor?.status !== 'confirmed') return unsure;
  if (poll && /\b(can[’']?t|cannot|not|unable|won[’']?t|out|skip|decline|absent|nahi|nahin)\b/iu.test(poll.text)) return unsure;
  if (!/^(me( too)?|main( bhi)?|mein( bhi)?|count me in|i[’']?m in)$/u.test(text)) return unsure;
  return { ...unsure, status: 'confirmed' };
}

// A second action outside a quoted poll needs support in the same message.
// Look for a distinctive day, time or topic from the other invitation. When
// the wording is too indirect, leave the old booking alone and ask for review.
function mentionsOther(text: string, direct: Message, other: Message) {
  const terms = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const shared = new Set(terms(direct.text));
  const distinctive = terms(other.text).filter(t => !shared.has(t) && (/\d/u.test(t) || t.length > 3));
  return /\b(both|either|neither)\b/iu.test(text) || terms(text).some(t => distinctive.includes(t));
}

/** Rebuild the roster in source order, never model output order. Only an
 * accepted RSVP can act as an anchor for a later nested RSVP. */
export function detectConflicts(chat: Chat, ids: Identity, proposal: Proposal) {
  const byId = new Map(chat.messages.map(m => [m.id, m]));
  const positions = new Map(chat.messages.map((m, index) => [m.id, index]));
  const activities = new Map<string, { label: string; people: Map<string, Decision> }>();
  for (const { id, label } of proposal.activities) {
    if (!positions.has(id) || activities.has(id) || !label.trim() || label.length > 100)
      throw new Error('Unverifiable activity in model response.');
    activities.set(id, { label: label.trim(), people: new Map() });
  }
  const updates = groupUpdates(positions, new Set(activities.keys()), proposal.updates);
  const anchors = new Map<string, Anchor>();
  const questions: Question[] = [];
  const possibleInvites = new Set<string>();
  let hasInvitation = false;
  for (const [index, m] of chat.messages.entries()) {
    if (activities.has(m.id) || (!m.replyTo && /[?？]/u.test(m.text))) possibleInvites.add(m.id);
    if (activities.has(m.id)) { hasInvitation = true; continue; }
    let rows = updates.get(m.id) ?? [];
    const bare = bareReply(m.text);
    const direct = m.replyTo && activities.has(m.replyTo) ? m.replyTo : undefined;
    const anchor = m.replyTo ? anchors.get(m.replyTo) : undefined;
    const missingParent = m.replyTo && !positions.has(m.replyTo);
    const participant = ids.speakers.get(m.id)!;
    const name = ids.names.get(participant)!;
    const clarify = (reason: string, question?: string) => {
      const choices = [...possibleInvites].map(id => activities.get(id)?.label);
      const hint = choices.length > 1 && choices.every(Boolean) ? ' (' + choices.join(' or ') + ')' : '';
      questions.push({ participant, messageId: m.id, reason,
        question: question ?? name + ', which activity did you mean' + hint + '?' });
    };

    if (missingParent) {
      clarify('missing_parent');
      continue;
    }
    const linked = direct ?? anchor?.id;
    const ownBooking = linked && activities.get(linked)?.people.get(participant);
    if (linked && ownBooking && ownBooking.status === 'confirmed' && ownBooking.guests > 0 &&
        rows.length <= 1 && (!rows[0]?.activityId || rows[0].activityId === linked) && partyWithdrawal(m.text)) {
      rows = [{ id: m.id, activityId: linked, status: 'cancelled', guests: 0 }];
    }
    // A reply link alone is not an RSVP. Skip chatter omitted by extraction
    // and short acknowledgements in side threads (e.g. "Got the keys?" / "Yes").
    if (!rows.length && !bare) continue;
    const previous = chat.messages[index - 1];
    if (!rows.length && previous && !activities.has(previous.id) && sideAcknowledgement(m, previous)) continue;
    if (bare && m.replyTo && !direct && !anchor) {
      const prior = updates.get(m.replyTo);
      // If extraction missed an entire invitation, preserve explicit opt-ins
      // for review instead of producing a confidently empty plan.
      if (!prior && /^(count me in|i[’']?m in|haan main|main bhi|mein bhi)$/u.test(normalized(m.text))) {
        clarify('unclear');
        continue;
      }
      if (rows.some(u => u.activityId && u.activityId !== m.replyTo && u.status !== 'unclear'))
        clarify('conflicting_link');
      else if (prior && (prior.length > 1 || /^(me too|main bhi|mein bhi)$/u.test(normalized(m.text))))
        clarify('unclear');
      continue;
    }
    if (!hasInvitation && !rows.length) continue;
    if (ids.ambiguous.has(m.id)) {
      clarify('identity', 'Which participant sent this message?');
      continue;
    }
    if (bare && !m.replyTo && (possibleInvites.size !== 1 || !activities.size)) {
      clarify('missing_link');
      continue;
    }
    if (bare && (rows.length > 1 || (linked && rows[0]?.activityId && rows[0].activityId !== linked &&
        rows[0].activityId !== m.replyTo))) {
      clarify('conflicting_link');
      continue;
    }
    const candidates = bare ? [threadReply(m, anchor, direct ? byId.get(direct) : undefined, rows[0])] : rows;
    for (const u of candidates) {
      const target = u?.activityId;
      const activity = target && activities.get(target);
      const status = u && statusFor(m, u, !!direct && target === direct);
      if (!target || !activity || !status || status === 'unclear') {
        clarify('unclear', activity ? name + ', are you joining ' + activity.label + '?' : undefined);
        continue;
      }
      if (positions.get(target)! >= positions.get(m.id)!) {
        clarify('invalid_reference');
        continue;
      }
      const last = activity.people.get(participant);
      if (direct && direct !== target) {
        const grounded = rows.some(row => row.activityId === direct && row.status !== 'unclear');
        // A switch can echo a withdrawal already applied to the prior poll.
        // A redundant secondary row needs no new evidence or clarification.
        if (grounded && last?.status === status && last.guests === u.guests) continue;
        if (!grounded || !mentionsOther(m.text, byId.get(direct)!, byId.get(target)!)) {
          clarify('conflicting_link');
          continue;
        }
      }
      // Keep the actual withdrawal as the citation when a consecutive
      // sign-off repeats it without giving a new cancellation instruction.
      if (status === 'cancelled' && last?.status === 'cancelled' &&
          previous?.id === last.evidence.at(-1) &&
          /^(?:sorry\b|thanks?\b|yep\b|(?:i['’]ll |i will |maybe )?(?:catch |join |see you )?(?:the )?next (?:one|time)\b)/iu.test(m.text) &&
          !/\b(?:cancel|drop|withdraw|remove|take me off|can't|cannot)\b/iu.test(m.text)) continue;
      activity.people.set(participant, {
        participant, name, status, guests: status === 'confirmed'
          ? (rows.length === 1 ? guestCount(m.text, u.guests) : u.guests) : 0,
        evidence: [...(last?.evidence ?? [target]), m.id],
      });
      if (rows.length <= 1) anchors.set(m.id, { id: target, status });
    }
  }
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
