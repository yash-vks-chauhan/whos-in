import type { Chat, Identity, Message } from './chat.js';
import type { Proposal } from './interpret.js';
import { isExportedPoll } from './whatsapp.js';
import { reservationReplies, signupRuns } from './signup-runs.js';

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
function guestCount(text: string, proposed: number, invitation: string, previousGuests: number) {
  // A first-person opt-in can name the activity without bringing another person.
  // Guard only a plain reply or an exact phrase from the original invitation.
  if (proposed > 0 && !previousGuests) {
    const solo = normalized(text).match(/^(?:yes|yep|haan|sure|👍|in|me|me too|main bhi|mein bhi|count me in|i['’]?m in|i am in)(?: for (?:the )?([\p{L} ]+))?$/u);
    const target = solo?.[1];
    const poll = ' ' + normalized(invitation) + ' ';
    if (solo && (!target || poll.includes(' ' + target + ' ')) &&
        !/(?:\+|\b(?:guests?|partners?|pairs?|couples?|family|families|two|plus|both|bring|friends?|buddy|double|duo)\b)/u.test(poll))
      return 0;
  }
  const inclusive = /\b(one|two|three|four|five|six|seven|eight|nine|ten|[1-9]\d?)\s+(?:seats?|places?|spots?)\s*,?\s*(?:including (?:me|myself)|for (?:me|myself) and )\b/giu;
  const sizes = [...text.matchAll(inclusive)];
  if (sizes.length !== 1 || /\b(?:instead|actually|rather|extra|additional|not|from|down to)\b/iu.test(text)) return proposed;
  const n = sizes[0]![1]!.toLowerCase();
  const total = Number(n) || 'zero one two three four five six seven eight nine ten'.split(' ').indexOf(n);
  return total - 1;
}

// A number in the event time or a count of poll votes cannot justify an
// extra seat. A weak proposal goes to the organizer for clarification.
function mentionsParty(text:string, invitation:string) {
  const joint = /\b(?:two|three|four|five|six|seven|eight|nine|ten|both|couples?|pairs?|partners?|famil(?:y|ies)|guests?|friends?|buddy|bring(?:ing)?|plus|extra|additional|duo|dost|saath|sath|deux|avec)\b|\+\s*\d/iu;
  const rule = /\b(?:each|every|per|means|counts? as|books? for|in pairs|as a pair|for couples)\b/iu;
  return joint.test(text) || (joint.test(invitation) && rule.test(invitation)) ||
    /\b(?:we|our|us|and|another|wife|husband|someone|spouse|more|with|hum|aur|do log|seats|tickets|places|spots)\b|[&+]/iu.test(text);
}

// A forwarded roster may be copied once per group member and gain a line
// each time. Neither the line count nor a list of names is a personal RSVP.
export function isSharedList(text: string) {
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const numbered = lines.filter(line => /^(?:[*_~]*\d{1,3}\s*[.):\-]|[-•*]\s+)\s*\S/u.test(line));
  const masked = lines.filter(line => /\[(?:name|contact|handle|number)\]/iu.test(line));
  return numbered.length >= 3 || masked.length >= 4;
}

function looksLikeRoster(text: string) {
  const header = text.trim().split('\n', 1)[0]!;
  // Require the role to describe the list itself. "Equipment list for
  // cyclists" is logistics, even in a direct reply to a signup question.
  const role = /^(?:cyclist|rider|runner|guest|volunteer|hiker|travell?er|attendee|registrant|driver|walker|dancer)s?$/iu;
  if (/\bwait(?:ing)?[ -]?list\b/iu.test(header) ||
      role.test(header.match(/\blist\s+of\s+(\w+)/iu)?.[1] ?? '') ||
      role.test(header.match(/\b(\w+)['’]?\s+list\b/iu)?.[1] ?? '')) return true;
  return /^(?:[*_~]*\d{1,3}\s*[.):\-]|[-•*]\s+|\[(?:name|contact|handle)\])|\b(?:roster|people|members?|team|names?|attendees|participants?|confirmed|sign.?ups?|table|joining|going|coming|players?|passengers?)\b/iu.test(header);
}

function closesDecision(text: string, previous: Status) {
  if (previous === 'tentative') return false;
  const clean = normalized(text);
  if (previous === 'cancelled' && /^(?:maybe |catch you |see you )?next (?:one|time)$/u.test(clean)) return true;
  if (previous === 'confirmed' && /^(?:see you|see ya|c u) there$/u.test(clean)) return true;
  return /^(?:thanks|thank you)(?: anyway| again)?$/u.test(clean);
}

function withdrawalSignoff(text: string) {
  const closing = /^(?:sorry\b|thanks?\b|yep\b|yes\b|(?:i['’]ll |i will |maybe )?(?:catch |join |see you )?(?:the )?next (?:one|time)\b)/iu;
  const change = /\b(?:cancel(?:led|ed|ling|ing)?|drop|withdraw|remove|take me off|can['’]t|cannot|skip|unable|won['’]t|no longer|not (?:joining|coming|attending))\b/iu;
  // "I'm out" is a decision. "I found out" explains the previous one.
  const out = /\b(?:i(?:['’]m| am)|we(?:['’]re| are)|still|count me|count us|mark me|both) out\b/iu;
  return closing.test(text) && !change.test(text) && !out.test(text);
}

export function bareReply(text: string): boolean {
  return /^(in|out|me( too)?|i[’']?m in|count me in|yes|yep|sure|no|maybe|haan( main)?|main( bhi)?|mein( bhi)?|\+1|👍)$/u
    .test(normalized(text));
}

// An unthreaded acknowledgement after a side question is weak evidence.
// An explicit opt-in or a linked reply never goes through this shortcut.
function sideAcknowledgement(m: Message, previous: Message | undefined) {
  return !m.replyTo && previous && /^(yes|yep|sure|no|👍|haan)$/u.test(normalized(m.text))
    && (/[?？]/u.test(previous.text) || /^(can|is|are|did|does|could|please|pls|would)\b/iu.test(previous.text));
}

// A host often acknowledges somebody else's answer. A logistics question
// or a distant "okay" also needs a check before it can change a booking.
function weakReply(m: Message, owner: boolean, distance: number) {
  const text = normalized(m.text);
  const ack = /^(?:ok(?:ay)?|yes|sure|done|yep|yup|yeah|ha+n?|thanks?|thank you|👍)(?: (?:bro|bhai|sir|thanks?))?$/u;
  if (ack.test(text)) return !m.replyTo && (owner || distance > 3);
  if (/\b(?:book|reserve|save|add|include|put|coming|join(?:ing)?|attend(?:ing)?|count|cancel|withdraw|drop|out|can't|cannot|won't|not|nahi|nhi|aaunga|aunga|main bhi|i['’]?m in|i am in|yes|in for)\b/iu.test(text))
    return false;
  return /^(?:(?:at |by |for )?(?:what time|when|where|how (?:much|many|far|late)|kab|kitne baje|kaha[n]?|kidhar)(?: |$)|(?:today|tomorrow|tonight|kal|aaj|subah|shaam) (?:what time|when|where|kya|kab|kitne|kaha[n]?)(?: |$))/u.test(text)
    || (/[?？]/u.test(m.text) && /^(?:at |by )?\d{1,2}(?::\d\d)?\s*(?:am|pm|baje)?$/u.test(text));
}

// An uncertainty word can introduce a correction, or refer to something else.
// Restrict the fallback to a current, standalone hedge. Preserve explicit corrections.
function statusFor(m: Message, u: Update, direct: boolean) {
  if (u.status === 'cancelled') return u.status;
  const text = normalized(m.text);
  if ((direct || u.status === 'confirmed') &&
      /^(maybe|not sure( yet)?|possibly|shayad)( (will let you know|need to check|i[’']?ll confirm later|still checking))?$/u.test(text))
    return 'tentative';
  if (!direct) return u.status;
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

// In an unthreaded export the model can attach a short reply to a much
// earlier invitation. Distance triggers a check, never an implicit match.
function namesInvitation(reply: string, invitation: string) {
  const stop = /^(?:anyone|everyone|anybody|somebody|please|wants?|come|coming|joining|join|going|your|this|that|what|when|from|with|will|have|some|would|there|which|count|hello|just|guys|need|like|sure|confirmed|ready|poll|votes?|option|name|link|number|handle|contact|redacted)$/u;
  const terms = (s:string) => (s.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? [])
    .filter(w => !stop.test(w) && (w.length > 3 || /^(?:cab|bus|gym|car|van)$/u.test(w)));
  const timeOnly = /^(?:morning|evening|tonight|today|tomorrow|night|time|date|when|then|later|after|before|weekend|next|kal|aaj|baje|shaam|subah|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/u;
  const topic = new Set(terms(invitation).filter(t=>!timeOnly.test(t)));
  return terms(reply).some(term => topic.has(term));
}

const weekdays = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gu;

// A targeted reread can return only the new booking. A change of day is
// indivisible: verify both dates against the messages, not generated labels.
// A weekday by itself must never relax the ordinary distance check.
function dayChange(text: string) {
  const lower = text.trim().toLowerCase().replace(/\s+/gu, ' ');
  const intent = lower.match(/\b(?:move|shift|transfer|switch|reschedule|change) my (\w+) from (\w+) to (\w+)\b/u);
  if (!intent || intent.index === undefined) return;
  const [, item, from, to] = intent;
  if (!from?.match(weekdays) || !to?.match(weekdays)) return;
  const prefix = lower.slice(0, intent.index);
  const tail = lower.slice(intent.index + intent[0].length).replace(/[.!]$/u, '');
  const restatement = tail.match(/^[.,] i (?:want|need) only (?:the )?(\w+) (\w+)$/u);
  const named = item === 'reservation' || item === 'booking' ? restatement?.[2] : item;
  const clear = (!prefix || prefix === 'please ') && from !== to &&
    (!tail || (restatement?.[1] === to && restatement?.[2] === named)) &&
    named && /^(?:seat|ticket|bed|room|cab|ride|spot|slot|desk|pass)$/u.test(named);
  return { from, to, resource: clear ? named : undefined };
}

function pairedOffers(change: NonNullable<ReturnType<typeof dayChange>>, offers: Message[], ids: Identity,
    positions: Map<string, number>) {
  if (!change.resource) return;
  const dates = offers.map(m => ({ m, days: Array.from(m.text.toLowerCase().match(weekdays) ?? []) }));
  const matches = (day: string) => dates.filter(d => d.days.includes(day));
  const start = matches(change.from), end = matches(change.to);
  if (start.length !== 1 || end.length !== 1 || start[0]!.days.length !== 1 || end[0]!.days.length !== 1) return;
  const from = start[0]!.m, to = end[0]!.m;
  if (ids.ambiguous.has(from.id) || ids.ambiguous.has(to.id) ||
      ids.speakers.get(from.id) !== ids.speakers.get(to.id)) return;
  const distance = positions.get(to.id)! - positions.get(from.id)!;
  const [first, second] = distance > 0 ? [from, to] : [to, from];
  const phrase = (m: Message) => normalized(m.text).replace(/^and /u, '').replace(weekdays, '#');
  const a = phrase(first), b = phrase(second);
  if (!a.split(' ').includes(change.resource)) return;
  // “And who needs one on Saturday?” can inherit its object only from
  // the immediately preceding, otherwise equivalent, invitation.
  if (a !== b) {
    const noun = new RegExp('\\b(?:a|an|the) (?:[a-z]+ ){0,2}' + change.resource + '\\b', 'u');
    if (Math.abs(distance) !== 1 || a.replace(noun, 'one') !== b) return;
  }
  return { from: from.id, to: to.id };
}

function introducesMeal(context: string, invitation: string) {
  const text = normalized(context);
  const venue = /^(?:the|our|that) (?:restaurant|diner|caf[eé]|bistro|eatery|pizzeria|canteen|(?:noodle|pizza|burger|sushi|ramen|taco|pasta) (?:place|shop|joint)) /u;
  const availability = /\b(?:has (?:room|space|availability|tables)|can fit us)\b/u;
  const meal = /\b(?:breakfast|brunch|lunch|dinner|supper|meal)\b/iu;
  // An independent offer can stay empty, even if the next meal fills up.
  const timedOrOpen = /\d|\b(?:today|tomorrow|tonight|weekend|anyone|who|please|sign up|join us|reserve|reply|count me|let me know|book)\b/u;
  const separate = /\b(?:first|second|separate(?:ly)?|different|another|other|also|elsewhere|instead|alternative(?:ly)?)\b/iu;
  return venue.test(text) && availability.test(text) && !timedOrOpen.test(text) &&
    !separate.test(text) && !separate.test(invitation) &&
    !text.match(weekdays) && !meal.test(text) && !/[?？\n]/u.test(context) &&
    /[?？]/u.test(invitation) && /\b(?:who|anyone|anybody)\b/iu.test(invitation) && meal.test(invitation);
}

/** Rebuild the roster in source order, never model output order. Only an
 * accepted RSVP can act as an anchor for a later nested RSVP. */
export function detectConflicts(chat: Chat, ids: Identity, proposal: Proposal, breaks?: ReadonlySet<string>) {
  const byId = new Map(chat.messages.map(m => [m.id, m]));
  const positions = new Map(chat.messages.map((m, index) => [m.id, index]));
  const activities = new Map<string, { label: string; people: Map<string, Decision> }>();
  for (const { id, label } of proposal.activities) {
    if (!positions.has(id) || activities.has(id) || !label.trim() || label.length > 100)
      throw new Error('Unverifiable activity in model response.');
    activities.set(id, { label: label.trim(), people: new Map() });
  }
  // The poll author posted the question. The export does not identify voters.
  // A poll can anchor replies but cannot be evidence of an individual RSVP.
  const polls = new Set(chat.messages.filter(m => isExportedPoll(m.text)).map(m => m.id));
  const attemptedVotes = new Set(proposal.updates.filter(u => polls.has(u.id)).map(u => u.id));
  const updates = groupUpdates(positions, new Set(activities.keys()), proposal.updates.filter(u => !polls.has(u.id)));
  // Hosts often split venue context and the actual signup across two
  // messages. Never remove an invitation used by a reply or decision.
  const referenced = new Set<string>();
  for (const m of chat.messages) if (m.replyTo) referenced.add(m.replyTo);
  for (const u of proposal.updates) if (u.activityId) referenced.add(u.activityId);
  for (const id of activities.keys()) {
    const next = chat.messages[positions.get(id)! + 1];
    if (!next || !activities.has(next.id) || referenced.has(id) || breaks?.has(next.id) ||
        ids.ambiguous.has(id) || ids.ambiguous.has(next.id) ||
        ids.speakers.get(id) !== ids.speakers.get(next.id)) continue;
    const first = byId.get(id)!;
    if (!first.replyTo && !next.replyTo && introducesMeal(first.text, next.text)) activities.delete(id);
  }
  const anchors = new Map<string, Anchor>();
  const reservations = reservationReplies(chat.messages);
  const questions: Question[] = [];
  const adjacent = new Map<string,string>();
  for (const run of signupRuns(chat.messages)) {
    const question = chat.messages[run.start]!.id;
    for (const m of chat.messages.slice(run.start+1,run.end)) adjacent.set(m.id,question);
  }
  const possibleInvites = new Set<string>();
  const multiLine = new Map<string, Set<string>>();
  for (const m of chat.messages) {
    if (m.replyTo || !m.text.includes('\n') || m.text.length < 20) continue;
    const participants = multiLine.get(m.text) ?? new Set<string>();
    participants.add(ids.speakers.get(m.id)!);
    multiLine.set(m.text,participants);
  }
  let hasInvitation = false;
  let lastInvite = -1;
  let segmentStart = 0;
  for (const [index, m] of chat.messages.entries()) {
    if (breaks?.has(m.id)) {
      segmentStart = index;
      possibleInvites.clear();
      hasInvitation = false;
    }
    if (polls.has(m.id)) {
      possibleInvites.add(m.id);
      if (activities.has(m.id)) hasInvitation = true;
      if (activities.has(m.id) || attemptedVotes.has(m.id)) questions.push({
        participant: ids.speakers.get(m.id)!, messageId: m.id, reason: 'missing_link',
        question: 'This export shows poll totals only. Who confirmed separately?',
      });
      continue;
    }
    if (activities.has(m.id) || (!m.replyTo && /[?？]/u.test(m.text))) possibleInvites.add(m.id);
    if (activities.has(m.id)) { hasInvitation = true; lastInvite = index; continue; }
    let rows = updates.get(m.id) ?? [];
    const bare = bareReply(m.text);
    const direct = m.replyTo && activities.has(m.replyTo) ? m.replyTo : undefined;
    const anchor = m.replyTo ? anchors.get(m.replyTo) : undefined;
    const missingParent = m.replyTo && !positions.has(m.replyTo);
    const participant = ids.speakers.get(m.id)!;
    const name = ids.names.get(participant)!;
    const clarify = (reason: string, question?: string) => {
      const choices = possibleInvites.size <= 4 ? [...possibleInvites].map(id => activities.get(id)?.label) : [];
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
    const nearby = adjacent.get(m.id);
    if (reservations.has(m.id) && !linked && !rows.length) {
      clarify('unclear', 'This looks like a reservation reply. Which allocation does it change?');
      continue;
    }
    if (nearby && (!activities.has(nearby) || !rows.length || rows.some(u=>u.activityId!==nearby))) {
      clarify('missing_link');
      continue;
    }
    const shared = m.text.includes('\n') && isSharedList(m.text);
    const recent = lastInvite >= segmentStart && index - lastInvite <= 4;
    const needsAttribution = shared && (direct || (!m.replyTo && recent)) && looksLikeRoster(m.text);
    const change = !m.replyTo && hasInvitation && dayChange(m.text);
    if (!rows.length && !bare && !needsAttribution && !change) continue;
    if (shared || (!m.replyTo && (multiLine.get(m.text)?.size ?? 0) >= 3)) {
      clarify('unclear', 'This looks like a shared list or repeated announcement. Who signed up personally?');
      continue;
    }
    const previous = chat.messages[index - 1];
    const priorDecision = previous && anchors.get(previous.id);
    if (!m.replyTo && previous && priorDecision && ids.speakers.get(previous.id) === participant &&
        !breaks?.has(m.id) && !/[?？]/u.test(m.text) && closesDecision(m.text, priorDecision.status) &&
        rows.every(r => (!r.activityId || r.activityId === priorDecision.id) &&
          (r.status === 'unclear' || r.status === priorDecision.status))) continue;
    if (previous && !activities.has(previous.id) && sideAcknowledgement(m, previous)) {
      if (rows.length) clarify('missing_link');
      continue;
    }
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
    if (!hasInvitation && !rows.length && !linked) continue;
    if (ids.ambiguous.has(m.id)) {
      clarify('identity', 'Which participant sent this message?');
      continue;
    }
    if (/^(?:\[(?:name|number|contact|redacted|handle|link|at|token)\][\s.,!?-]*)+$/iu.test(m.text.trim())) {
      clarify('unclear');
      continue;
    }
    // A number may be a vote code, a time or a headcount. Without a
    // thread or an explicit voting key, do not infer attendance or extras.
    if (!m.replyTo && /^\d{1,2}$/u.test(normalized(m.text.replace(/\[(?:name|handle|contact|at)\]/giu,''))) &&
        !rows.every(u=>u.activityId && /\b(?:reply|type|send|vote|respond|comment)\b.{0,30}\d/iu.test(byId.get(u.activityId)?.text??''))) {
      clarify('unclear');
      continue;
    }
    if (change) {
      const pair = pairedOffers(change, [...possibleInvites].map(id => byId.get(id)!), ids, positions);
      const prior = pair && activities.get(pair.from)?.people.get(participant);
      if (!pair || prior?.status !== 'confirmed' || prior.guests ||
          !activities.has(pair.to) || activities.get(pair.to)!.people.has(participant) ||
          !rows.some(u => u.activityId === pair.to && u.status === 'confirmed') ||
          rows.some(u => u.guests || (u.activityId === pair.to ? u.status !== 'confirmed' :
            u.activityId !== pair.from || u.status !== 'cancelled'))) {
        clarify('missing_link', name + ', which booking should change and which one should replace it?');
        continue;
      }
      rows = [
        { id: m.id, activityId: pair.from, status: 'cancelled', guests: 0 },
        { id: m.id, activityId: pair.to, status: 'confirmed', guests: 0 },
      ];
    } else if (!m.replyTo && rows.some(u => {
      if (!u.activityId || u.status === 'unclear' || !activities.has(u.activityId)) return false;
      const recent = (id: string) => positions.get(id)! >= Math.max(index-32,segmentStart);
      if (recent(u.activityId) || namesInvitation(m.text, byId.get(u.activityId)!.text)) return false;
      const previousId = activities.get(u.activityId)?.people.get(participant)?.evidence.at(-1);
      return !previousId || !recent(previousId);
    })) {
      clarify('missing_link');
      continue;
    }
    // A short conversational acknowledgement near a poll cannot be linked
    // to one of its anonymous votes. Preserve explicit, standalone sign-ups.
    if (!m.replyTo && rows.some(row => row.activityId && polls.has(row.activityId)) &&
        /^(?:yes|no|yeah|yep|ok|okay|ha+|haan|hmm+|thanks?|sure)\b/iu.test(normalized(m.text)) &&
        !/\b(?:i|me|main|mai|mein|coming|join(?:ing)?|attend(?:ing)?|count|book|cancel)\b/iu.test(m.text)) {
      clarify('missing_link');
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
      if (weakReply(m, ids.speakers.get(target) === participant, index - positions.get(target)!)) {
        clarify('missing_link');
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
      // Acknowledging a scheduling conflict doesn't replace the withdrawal.
      // A reply can quote the author's latest cancellation even with a
      // question from someone else in between. Keep actual changes of mind.
      if (status === 'cancelled' && last?.status === 'cancelled' &&
          (previous?.id === last.evidence.at(-1) || m.replyTo === last.evidence.at(-1)) &&
          withdrawalSignoff(m.text)) continue;
      const guests = status === 'confirmed'
        ? (rows.length === 1 ? guestCount(m.text, u.guests, byId.get(target)!.text, last?.guests ?? 0) : u.guests) : 0;
      if (guests > (last?.guests ?? 0) && !m.replyTo && !mentionsParty(m.text, byId.get(target)!.text)) {
        clarify('unclear', name + ', how many places did you want to reserve, including yourself?');
        continue;
      }
      activity.people.set(participant, {
        participant, name, status, guests,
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
