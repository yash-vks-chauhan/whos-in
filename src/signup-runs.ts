import type { Message } from './chat.js';
import { isExportedPoll } from './whatsapp.js';

// A short reply to a request for shared resources is easy to lose when the
// sender subsequently returns the item. Only identify evidence for rereading.
// Never infer the kind of resource or assign it to anybody here.
export function reservationReplies(messages: Message[]) {
  const requests = new Set<string>();
  const replies = new Set<string>();
  for (const m of messages) {
    if (m.replyTo && requests.has(m.replyTo) &&
        /^(?:me|me too|i[’']?m in|count me in|one for me|yes please|main bhi)[.!\s]*$|\b(?:release mine|book me|keep my place|take me off|cancel mine|reserve (?:one|a seat) for me)\b/iu.test(m.text.trim())) {
      replies.add(m.id);
    }
    if (!m.replyTo && m.text.length <= 400 &&
        /\b(?:who|anyone|anybody)\b.{0,32}\b(?:needs?|wants?|book|reserve|joining|attending)\b/iu.test(m.text) &&
        /\b(?:reserve|book|seats?|spots?|places?|tickets?|tents?|bags?|beds?|bicycles?|bikes?|rooms?|tables?|rides?|cabs?|lifts?|rentals?|equipment|gear|trip|tour|camp|dinner|breakfast|lunch|training|workshop|session)\b/iu.test(m.text))
      requests.add(m.id);
  }
  return replies;
}

// Find a small, independently reviewable excerpt when a long conversation
// may have hidden an entire invitation. Neither proximity nor a model's
// silence is sufficient evidence to write an RSVP.
export function signupRuns(messages: Message[]) {
  const runs: { start: number; end: number }[] = [];
  const topic =
    /\b(?:cab|ride|trip|bus|taxi|rooms?|dinner|lunch|breakfast|meal|coffee|chai|game|play|football|cricket|badminton|gym|cycling|match|turf|tennis|volleyball|basketball|movie|meetup|outing|hike|trek|picnic|party|tickets?|event|practice|tournament|workshop|session)\b/iu;
  const participate =
    /\b(?:join(?:ing)?|attend(?:ing)?|coming|going|come|in for|up for|interested|participate|wants?|needs?|aayega|aaoge|chale|chaloge|chalo|jaana|khelega|khelne|khelna)\b/iu;
  const group = /\b(?:who|anyone|anybody|kaun|kon|koi)\b/iu;
  const speaker = (m: Message) => m.participantId ?? m.author;
  for (let start = 0; start < messages.length - 1; start++) {
    const invite = messages[start]!;
    if (
      invite.replyTo ||
      isExportedPoll(invite.text) ||
      !/[?？]/u.test(invite.text) ||
      invite.text.length > 400
    )
      continue;
    const direct = group.test(invite.text) && participate.test(invite.text);
    if (!direct && !topic.test(invite.text)) continue;
    const peers = new Set([speaker(invite)]);
    let end = start + 1,
      opted = false;
    for (; end < messages.length; end++) {
      const m = messages[end]!;
      if (m.replyTo || peers.has(speaker(m))) break;
      const reply = m.text
        .trim()
        .toLowerCase()
        .replace(/[.!\s]+$/u, '');
      const opt =
        /^(?:in|me|main|mai|mein|me too|main bhi|mein bhi|count me in|i[’']?m in|i am in|coming)$/u.test(
          reply,
        );
      if (!opt && !/^(?:out|no|nope|nahi|nhi|not coming|can[’']t make it)$/u.test(reply)) break;
      opted ||= opt;
      peers.add(speaker(m));
    }
    if (opted && (direct || peers.size >= 3)) {
      runs.push({ start, end });
      start = end - 1;
    }
  }
  return runs;
}
