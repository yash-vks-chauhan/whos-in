import type { Chat, Identity, Message } from './chat.js';
import type { Proposal } from './interpret.js';
import { isExportedPoll } from './whatsapp.js';
import { reservationReplies, signupRuns } from './signup-runs.js';
import { cancellations, topicOf } from './withdrawals.js';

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
  /** Missing when the question is about the event and not about one person. */
  participant?: string;
  /** The invitation this question is about, when that is known. */
  activityId?: string;
  reason: string;
  question: string;
};

// ---- What the words of one message say. These rules never decide alone: when
// ---- they disagree with the model, the organizer gets a question.

function normalized(text: string) {
  return text.trim().toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' ');
}

const dayName = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';

// A change of plan often shortens the day ("Fri to Sat").
const anyDay = new RegExp('\\b' + dayName + '\\b', 'gu');
function daysIn(text: string) {
  return new Set(Array.from(text.toLowerCase().matchAll(anyDay), d => d[0].slice(0, 3)));
}

/** The words that tell one event from another. */
function topics(text: string) {
  const stop = /^(?:anyone|everyone|anybody|somebody|please|wants?|come|coming|joining|join|going|your|this|that|what|when|from|with|will|have|some|would|there|which|count|hello|just|guys|need|like|sure|confirmed|ready|poll|votes?|option|name|link|number|handle|contact|redacted)$/u;
  const timeOnly = /^(?:morning|evening|tonight|today|tomorrow|night|time|date|when|then|later|after|before|weekend|next|kal|aaj|baje|shaam|subah|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/u;
  return (text.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? [])
    .filter(w => !stop.test(w) && !timeOnly.test(w) && (w.length > 3 || /^(?:cab|bus|gym|car|van)$/u.test(w)));
}

// "Movie on Saturday and brunch on Sunday": two events, each with its own day.
// If the model names only one of them, the other one is a side remark. A trip
// with a programme for every day is one event.
const event = /\b(?:breakfast|brunch|lunch|dinner|supper|drinks|coffee|chai|barbecue|bbq|picnic|movie|film|concert|party|match|game|cricket|football|badminton|tennis|bowling|karaoke|trek|hike|gym|yoga|swim|museum|workshop|haldi|mehe?ndi|sangeet|wedding|reception|trip|tour|outing|camp)\b/gu;
const oneStay = new RegExp('\\b(?:trip|weekend|camp\\w*|outing|tour|wedding|festival|retreat|getaway|vacation|holidays?|programme|program|itinerary|celebrations?|functions?|whole thing|included)\\b|' +
  dayName + "\\w* ?(?:to|till|until|-|–) ?" + dayName + '|\\d{1,2} ?[-–] ?\\d{1,2}(?:st|nd|rd|th)? ?[a-z]{3}', 'iu');
function invitesTwice(text: string, label: string) {
  if (oneStay.test(text)) return false;
  const day = new RegExp('\\b(?:' + dayName + '|today|tonight|tomorrow|aaj|kal|parso|\\d{1,2}(?:st|nd|rd|th))\\b', 'u');
  const dated = text.toLowerCase().split(/(?<!\b[ap]\.m)[.!]\s/u).some(sentence => {
    const parts = sentence.split(/[,;+&/\n?]|\b(?:and|or|then|also|plus|aur|ya)\b/u)
      .map(part => ({ event: part.match(event)?.[0], day: part.match(day)?.[0] })).filter(p => p.event && p.day);
    return parts.some(p => parts.some(q => p.event !== q.event && p.day !== q.day));
  });
  const events = new Set(label.toLowerCase().match(event)).size, days = daysIn(label).size;
  return (events > 1 && days > 1) || (dated && Math.max(events, days) !== 1);
}

const invites = /[?？]|\b(?:who|anyone|anybody|everyone|join|reply|rsvp|let me know|sign up|kaun|koi)\b/iu;

// "I am going, who else is coming?" is an invitation and the sender's answer.
// Read only a sentence that invites, or a short one. Booking the bus for the
// others and going home are not answers.
function ownAnswer(text: string, listed = false): Status | undefined {
  if (!invites.test(text)) return;
  for (const line of text.toLowerCase().split(/(?<=[.!?？])\s+|\n/u)) {
    if (/\bi (?:can|could|will|['’]ll) (?:only |probably |maybe )?(?:go|come|join|attend|be there)\b.*\bif\b/u.test(line)) return 'tentative';
    if (!listed && !/\b(?:who|anyone|anybody|else|kaun|koi)\b/u.test(line) && line.split(/\s+/u).length > 8) continue;
    if (/\bi (?:can['’]?t|cannot|won['’]?t|will not) (?:go|come|make it|join|attend|play|be there)\b/u.test(line)) return 'cancelled';
    if (/\b(?:i (?:might|may) (?:go|come|join|attend|play|be there)|maybe i)\b/u.test(line)) return 'tentative';
    const going = line.match(/\bcount me in\b|\b(?:i['’]?m|i am|i['’]?ll be|i will be|we['’]re|we are|we['’]ll be|we will be|(?:\S+ )?\S+ and (?:i|me) are|(?:me|i) and (?:my )?\S+ are) ((?:[\w'’]+ ){0,2}?)(?:going(?! (?:home|away|back|out|to (?:book|buy|order|get|reserve|make|cook|call|ask|send|post|check|bring|arrange|organi[sz]e|plan)))|coming(?! from)|joining|attending|playing|there|in(?=\s*(?:$|[^\s\p{L}\p{N}]|for\b|too\b|also\b|already\b|of course\b)))|\b(?:i|we)(?:['’]ll| will) (?:go|come|join|play|attend)\b(?! (?:home|away|back|out|and ))|\b(?:(?:jaa?|aa) (?:raha|rahi|rha|rhi) (?:hoon|hun|hu)|(?:aa?|jaa?)ung[ai]|hum\b.* (?:jaa?|aa|khel) rahe(?: hain?)?)\b/u);
    if (!going) continue;
    if (/\bnot\b/u.test(going[1] ?? '')) return 'cancelled';
    return /\b(?:unless|agar|if (?!you|u\b|any|some|interested))/u.test(line) ? 'tentative' : 'confirmed';
  }
  return undefined;
}

// "Let's go to the zoo, who is coming with me?" sounds like the host comes too.
const seemsToCome = /\b(?:with (?:me|us)|let['’]?s|i (?:want|plan|have)|i['’]?m (?:planning|taking|driving|off to|hosting|organi[sz]ing)|main|hum)\b/iu;

// "Can't", "isnt": never "count" or "event".
const nt = "(?:ca|wo|do|does|did|is|are|was|were|could|would|should|have|has|had)n['’]?t";

// "At 8", "in 10 mins" and "7:30" say nothing about the number of people.
const times = /\b(?:at|by|around|in|till|until) \d+(?::\d+)?\b|\b\d+(?::\d+)?\s*(?:am|pm|baje|mins?|minutes|hours?|hrs?)\b|\b\d+:\d+\b/giu;

const relative = '(?:wife|husband|hubby|partner|spouse|girlfriend|boyfriend|gf|bf|sister|brother|bhai|behen|mom|mum|mummy|mother|dad|papa|father|parents|son|daughter|kids?|child|children|cousins?|friends?|dost|flatmate|roommate|colleague|guests?|family)';

// "Me and my wife", "+1", "1 seat for me and one for Ravi": more than one person.
const noCompany = /^(?:dogs?|cats?|pupp(?:y|ies)|pets?|guitar|ukulele|car|bike|camera|speakers?|laptop|phone|charger|cake|cookies|pizza|wine|beer|drinks?|snacks?|food|lemonade|juice|chips|salad|desserts?|music|games?|cards?|balls?|rackets?|shoes|umbrella|blanket|tent|bags?|luggage|books?|appetite|pleasure|love|joy)$/u;
function namesCompanion(text: string, invitation: string, people?: ReadonlyMap<string, unknown>) {
  const reply = normalized(text.replace(/[^\p{L}\p{M}\p{N}'’+&\s]/gu, ' '));
  // "Me and the dog", "me with lemonade" and "me with Omar", who answers for himself.
  const [, link, extra] = reply.match(/^(?:\p{L}+ )?(?:me|myself|main|mai|mein)(?: too)?(?: (and|n|with|plus|aur) | ?[&+] ?)(?:(?:my|a|an|the|our|meri|mera|mere) )*([\p{L}\p{N}]+)(?: (?:please|pls|too|both|also))?$/u) ?? [];
  if (extra && (noCompany.test(extra) || people?.has(extra) ||
      (link === 'with' && !new RegExp('^(?:' + relative + '|one|two|three|\\d+)$', 'u').test(extra) &&
        !new RegExp('with ' + extra[0]!.toUpperCase() + extra.slice(1), 'u').test(text)))) return false;
  // Some groups agree on "+1" as the word for "me too".
  if (/^\+ ?1$/u.test(reply)) return !/\+\s*1/u.test(invitation);
  const many = '(?:(?:my|a|an|the|one|two|three|\\d+|another|meri|mera|mere|ek|do) )*', and = '(?: (?:and|n|with|plus|aur) | ?[&+] ?)';
  const end = '(?: (?:please|pls|too|both|also))?$';
  return [
    '^(?:\\p{L}+ )?(?:me|myself|main|mai|mein)(?: too)?' + and + many + '[\\p{L}\\p{N}]+' + end,
    '^(?:\\S+ ){0,3}with ' + many + relative + end,
    '^(?:plus |\\+ ?)' + many + '(?:' + relative + '|one|two|three|\\d+)' + end,
    '\\b(?:seats?|places?|spots?|tickets?|one|\\d) for (?:me|myself)' + and + '(?:(?:my|one|two|three|\\d+|another) |[\\p{L}]+' + end + ')',
  ].some(pattern => new RegExp(pattern, 'u').test(reply));
}

// "Lea has to work, I'm still coming" and "She is sick, but I'm in".
const staysAway = /(?:^|[.,;!?\n]\s*|\b(?:but|and|because|so) )(?:he|she|they|He|She|They|(?!(?:I|We|It|This|That|You|There)\b)\p{Lu}\p{L}+)(?:['’]s)? (?:has|have|had|is|are|was|got|gets|needs|stays?|works?|changed|cancelled|can['’]?t|won['’]?t|isn['’]?t|cannot|couldn['’]?t|must|will not|nahi)(?!\p{L})/u;
// "Yes I am in, see you at 8" does not send an earlier guest home.
function changesParty(text: string) {
  return staysAway.test(text) || new RegExp('[\\d+]|\\b(?:one|two|three|four|five|plus|only|just|alone|solo|myself|without|no|not|cannot|' + nt + '|out|' +
    'drop\\w*|cancel\\w*|bail\\w*|instead|change|update|correction|akel[ai]|sirf|nahi|nahin|nhi|' + relative + ')\\b', 'iu')
    .test(text.replace(times, '').replace(/\bwe(?:['’]re| are) (?:both |all )?out\b/iu, ''));
}

// "On our way" and "see you at 8" are the opposite of a cancellation.
function onTheWay(text: string) {
  return /\b(?:reaching|(?:will|['’]ll|should) (?:reach|be there)|on (?:my|our|the) way|omw|see you (?:there|at|in|soon|tonight)|leaving (?:now|home)|(?:just|have) left|almost there|nearly there|out\b[^.!?]*\bback (?:by|at|before)|(?:save|keep|hold) (?:our|my|the|us|me)|(?:shopping|drinks|a walk|coffee) first|then (?:dinner|lunch|brunch|breakfast))\b/iu.test(text) &&
    !new RegExp('\\b(?:not|no longer|cannot|' + nt + '|cancel\\w*|skip\\w*|drop\\w*|scratch|remove|unable|bail\\w*|pull\\w* out|' +
      '(?:take|count) (?:me|us) (?:off|out)|instead|next)\\b', 'iu').test(text);
}

// "Can't wait", "can't find the place" and "no idea" are no cancellations.
const harmless = new RegExp("\\b(?:(?:(?:ca|could|would|wo)n['’]?t|cannot) (?:wait|miss|find|see(?! myself)|open|hear|believe|remember|decide|stop|complain)|" +
  "no (?:idea|problem|worries|rush|doubt|stress|issues?|way (?:i['’]?m|i am) missing))\\b", 'giu');
const refusal = new RegExp('\\b(?:no|nope|not|never|cannot|' + nt + '|nahi|nahin|nhi|cancel\\w*|skip\\w*|drop\\w*|out|unable|pass|sorry|next time)\\b', 'iu');
function otherNo(text: string) {
  const rest = text.replace(harmless, ' ');
  return rest !== text && !refusal.test(rest);
}

// "Is Ada coming?" and "Who else is in?" say nothing about their writer.
// "Can we bring the kids?", "+1?", "Room for one more?" and "Can't, how about
// Sunday?" do.
function asksOnly(text: string) {
  return /[?？]/u.test(text) && text.split(/(?<=[.!?？])\s+|\n/u).every(part => !part.trim() || /[?？]\W*$/u.test(part)) &&
    !/[\d+]|\b(?:i|i['’]\w+|me|my|mine|(?:can|may) we|us|our|ours|main|mai|mein|mujhe|mera|meri|hum|hamara|one more|another|in|yes|haan|ha|sure|no|nope|nah|can['’]?t|cannot|won['’]?t|not|nahi|nahin|nhi|busy|skip|sorry|rain ?check)\b/iu
      .test(text.replace(/\b(who(?:['’]?s)?|anyone|anybody|everyone|everybody|kaun)\b([^?？]*?)\bin\b/giu, '$1$2'));
}

// "Count me out for dessert" and "take me off the wine list" keep the seat at
// dinner, and "last week I couldn't come" is no news.
const otherThing = /\b(?:(?:out|me|us|mine) (?:for|from|off|of)|pass (?:by|on|the)|out now)\b(?! (?:the )?(?:trip|event|plans?|list|roster|it|this|that|now|today|tonight|tomorrow|good|sure|everything|both)\b)/u;
const longAgo = /\b(?:last (?:week|time|month|year|night|weekend)|yesterday|couldn['’]?t)\b/iu;

// "In for both" and "neither works" are about events. "Both of us are in",
// "cancel both seats" and "not me either" are not.
const severalEvents = new RegExp("(?<!\\b(?:we|us|are|we['’]re|hum|me) )\\b(?:both|dono|neither|all (?:three|four))(?=\\s*(?:$|[^\\p{L}\\p{N}\\s])|" +
  "\\s+(?:please|pls|plz|days?|nights?|evenings?|events?|plans?|games?|matches|trips?|of (?:them|these|those)|then|for me|guys|yaar|bhai|works?|are|sounds?)\\b)|" +
  "\\beither (?:one|day|works?|is|of them)\\b|\\ball of them\\b", 'iu');

// Limit this override to a speaker's own existing party on a verified thread.
// A relative's absence, conditional plan or quoted withdrawal is insufficient.
// "We're out" alone can also mean that both have left home.
function partyWithdrawal(text: string, invitation: string): 'cancelled' | 'unclear' | undefined {
  if (/[?"“”？]|\b(if|unless|might|maybe|but|instead|said|says|told|quoted|previously|yesterday)\b/iu.test(text) || onTheWay(text)) return;
  if (/\bneither of us (?:can make it|can come|will (?:attend|come))\b/iu.test(text)) return 'cancelled';
  const out = text.match(/\b(we|count)(?:(?:[’']re| are) (?:both |all )?| (?:both of )?us (?:both |all )?)out(?:\s*(?:$|[^\p{L}\p{N}\s])| (?:for|of) ((?:the )?[^.!;,\n]+))/iu);
  if (!out) return;
  const what = out[2];
  if (!what) return out[1]!.toLowerCase() === 'count' ? 'cancelled' : 'unclear';
  const offered = daysIn(invitation), event = topics(invitation), named = topics(what);
  if (/^(?:the )?(?:trip|event|booking|plan)\b/iu.test(what) || named.some(t => event.includes(t)) ||
      [...daysIn(what)].some(day => offered.has(day))) return 'cancelled';
  // "Out for shopping" leaves the plan alone. An invitation that names only a
  // day cannot tell "the workshop" from something else.
  if (event.length && named.length) return;
  return named.length && /^the /iu.test(what) ? 'cancelled' : 'unclear';
}

// "Who can't make it?" turns "me" and "no" around.
function asksAbsence(text: string) {
  const asks = text.split(/(?<=[.!?？\n])\s*|,\s/u).filter(part => /[?？]|\b(?:who|anyone|anybody|reply|if you|let me know|kaun|koi)\b/iu.test(part));
  return asks.length > 0 && asks.every(part =>
    /\b(?:can['’]?t(?! wait)|cannot(?! wait)|won['’]?t|isn['’]?t|aren['’]?t|unable|absent|away|busy|against|unavailable|skip(?:ping)?|miss(?:ing)?|nahi|nahin|nhi|mind|no time|bad (?:for|day)|(?:any|a) (?:problems?|issues?|objections?|clash))\b|(?<!\b(?:why|or) )\bnot\b|\b(?:who(?:['’]?s| is)|anyone|anybody|you(?:['’]re| are)) out\b/iu.test(part));
}

/** The words of a message without politeness, or nothing for a question. */
function answerWords(text: string) {
  return /[?？]/u.test(text) ? '' : normalized(text.replace(/’/gu, "'").replace(/[^\p{L}\p{M}\p{N}'+👍👎\s]/gu, ' ')
    .replace(/\b(?:can'?t|cannot) wait(?: (?:for (?:it|this|that)|to (?:come|join|see (?:you|everyone))))?\b/giu, ' ')
    .replace(/\b(?:sorry|please|pls|plz|guys|bro|bhai|yaar|thanks|unfortunately|definitely|surely|for sure|oh|ok|okay|actually|still|today|tonight|tomorrow|this time|now|kal|aaj)\b/giu, ' '));
}
const whole = (pattern: string) => new RegExp('^(?:' + pattern + ')$', 'u');
const yes = '(?:(?:yes|yeah|yep|yup|haan|ha|han|sure|pakka|zaroor|bilkul|👍) ?)', no = '(?:(?:no|nope|nah|nahi|nahin|nhi|👎) ?)';
const subject = "(?:(?:i|i'm|im|i am|i'll|i will|we|we're|we are|we'll|main|mai|mein|hum|mera|mujhse|humse) (?:(?:bhi|toh|to|pakka|zaroor) )*)?";
const take = '(?:come|make it|join|go|attend|play|be there)';
const declined = [
  whole('(?:' + yes + '|' + no + ')*' + subject + "(?:not (?:coming|going|joining|attending|in|playing|available|free|able to " + take +
    ")|(?:can't|cannot|can not|cant|won't|wont|will not|unable to)(?: be able to)?(?: " + take + ')?|skip(?:ping)?|pass|' +
    '(?:nahi|nahin|nhi) (?:(?:aa|ja|jaa|ho) )?(?:paunga|paungi|payega|paega|hoga|raha|rahi|sakta|sakti|aa?unga|aa?ungi|jaa?unga|jaa?ungi)(?: hoon| hun| hu)?)'),
  whole(no + "*(?:(?:i'm |i am |im |count me |mark me )?out|(?:remove|drop|skip) me)"),
];
const accepted = whole(yes + '*(?:' + subject + '(?:in|coming|joining|going|attending|playing|(?:will |can )' + take + '|come|join|be there|there|' +
  "aa?unga|aa?ungi|(?:aa|ja) (?:raha|rahi) (?:hoon|hun|hu))|count me in)(?: too)?");
const perhaps = '(?: (?:come|join|make it|be there|aa?unga|aa?ungi))?';
const undecided = whole("(?:i |i'll |i will |will )?(?:(?:maybe|may|might|possibly|perhaps|shayad)(?: yes)?" + perhaps + '(?: if .+)?|not sure(?: yet| if .+)?|tentative|50 50|' +
  'depends(?: on .+)?|let me (?:check|see|confirm)|check|see|dekhte hain?|dekh(?:ta|ti) (?:hoon|hun|hu)|dekhenge|confirm later|let you know(?: later)?|try(?: to)?' + perhaps + ')');
const meToo = whole(yes + '+|' + yes + '*(?:me|me too|main|mai bhi|main bhi|mein bhi|\\+ ?1)'), notMe = whole(no + '+|not me');

// "Not coming, sorry" and "Yes, count me in" mean the same after any question.
function clearAnswer(words: string): 'confirmed' | 'cancelled' | undefined {
  return declined.some(pattern => pattern.test(words)) ? 'cancelled' : accepted.test(words) ? 'confirmed' : undefined;
}

// "Me", "no" and "maybe" are clear once the question is known. If the model
// read a plain answer the other way round, somebody has to look.
function plainAnswer(text: string, asked: string): Status | undefined {
  const words = answerWords(text), clear = clearAnswer(words);
  if (clear) return clear;
  if (undecided.test(words)) return 'tentative';
  if (meToo.test(words)) return asksAbsence(asked) ? 'cancelled' : 'confirmed';
  return notMe.test(words) ? asksAbsence(asked) ? 'confirmed' : 'cancelled' : undefined;
}

// "What time?" and "Did anyone see my charger?" invite nobody, so a later "me"
// still has one event to mean. "How about Friday?" and "Who is driving?" might.
function asksDetail(text: string) {
  const parts = text.replace(firstAnswer, '').toLowerCase().split(/(?<=[.!?？])\s+|\n/u)
    .filter(part => /[?？]/u.test(part) || part.split(/\s+/u).length > 3 || part.match(event) || daysIn(part).size);
  const people = '(?:any(?:one|body)|every(?:one|body)|some(?:one|body)|you|u|all)';
  const offer = new RegExp('\\b' + people + '\\b.*\\b(?:com(?:e|ing)|join\\w*|go|going|attend\\w*|play\\w*|free|available|keen|wants?|needs?|like|up for|in(?=\\s*[?？]))\\b|' +
    '\\b(?:who|interest\\w*|takers|think|say|sounds?|(?:what|how) about|why (?:not|don[\'’]?t)|(?:can|could|shall|should) we (?:do|go|have|meet|play|plan|get|catch|watch|try)|' +
    'how many\\b.*\\b(?:com(?:e|ing)|join\\w*|in|want|need))\\b', 'u');
  const detail = new RegExp('^(?:(?:hey|hi|hello|guys|btw|also|and|so|ok|okay|wait|sorry|but|lol|bro|bhai|yaar|arre)[ ,]+)*(?:' +
    '(?:what|when|where|which|why|whose|how|is|are|was|were|does|do|did|has|have|kab|kahan?|kidhar|kitn[aei]|kaun ?s[aei]|kyun?|kya)\\b|' +
    '(?:can|could|will|would) ' + people + ' (?:\\w+ )?(?:send|share|resend|post|check|tell|call|confirm|repeat|explain|forward|remind|open|pin|read)\\b|' +
    '(?:any|some)(?:one|body) (?:here |else )?(?:ha[sv]e?|got|saw|seen?|knows?|found|find)\\b|' +
    '(?:can|could|should|shall|may|must) (?:i|we) (?!do\\b|go\\b|have\\b|meet|play|plan|get\\b|catch|watch|try)|(?:will|would) (?:there|it|\\w+) be\\b|' +
    '(?:really|seriously|sure|right|ok|okay|sach|pakka)\\W*$|(?:same|the (?:usual|old|new|same)|no|with|any (?:dress|idea|news|updates?|parking)|everything|need (?:any )?help|at) (?:[\\p{L}\\p{N}]+ ?){0,5}[?？]\\W*$|' +
    '(?:the )?(?:time|address|location|venue|parking|price|cost|menu|budget|dress code|link|map|timings?)\\b|' +
    '(?:at |by |around )?\\d{1,2}(?::\\d\\d)?\\s*(?:am|pm|baje)?\\s*[?？])', 'u');
  return parts.length > 0 && parts.every(part => detail.test(part) && !offer.test(part));
}

// Right after such a question, "yes" or "me" can still be the answer to it.
function answersDetail(reply: string, question: string) {
  const words = normalized(reply);
  if (!/[?？]/u.test(question)) return false;
  if (/^(?:me( too)?|main( bhi)?|mein( bhi)?|haan main|\+1)$/u.test(words)) return /\b(?:any(?:one|body)|some(?:one|body)|koi|kisi)\b/iu.test(question);
  return /^(?:yes|yep|sure|no|haan|👍|maybe)$/u.test(words) &&
    !/^(?:what|when|where|which|why|whose|how|kab|kahan?|kidhar|kitn[aei]|\d)/iu.test(question.replace(firstAnswer, '').trim());
}

// "Last call for dinner" and "Table is booked, 8 pm sharp" talk about an event
// that people already know. "Who can bring a cake for dinner?" wants something else.
function isReminder(text: string) {
  if (/\b(?:not|cannot|(?:ca|wo|is|are|did)n['’]?t|cancel\w*|postpone\w*)\b/iu.test(text)) return false;
  if (/\b(?:remind\w*|last (?:call|chance)|final (?:call|count|numbers?|list)|head ?count|rsvp|confirm\w*|coming|joining|attending|(?:who|anyone|anybody|everyone|everybody|nobody|no one) else|(?:the )?(?:others|rest)(?: of you)?|any ?(?:one|body|more|takers)(?=\W*$)|numbers|(?:who|all|everyone)(?:['’]?s| is| are)? (?:still )?in)\b/iu.test(text)) return true;
  return !/[?？]|\b(?:can|could|need|want|was|were|had|last)\b/iu.test(text) &&
    (/\b(?:table|venue|tickets?|booked|sharp|don['’]?t forget)\b/iu.test(text) ||
      (/\b(?:today|tonight|tomorrow|\d{1,2}(?::\d\d)?\s*(?:am|pm|baje)|at \d{1,2})\b/iu.test(text) && !/\b(?:i|i['’]\w+|my|me)\b/iu.test(text)));
}

// Words of a reminder that name no other event.
// "Is the call still on?" and "Did you book the flight?" ask about something else.
const otherPlan = new RegExp(event.source + '|\\b(?:call|meeting|stand ?up|session|class|lecture|exam|interview|appointment|flight|train|bus|delivery|order|booking|show|play|race|final|practice|rehearsal|gathering|event|plan)\\b', 'gu');
const reminding = /^(?:else|others|rest|nobody|takers|anyone|anybody|one|two|three|four|five|again|also|already|still|last|call|chance|remind\w*|final|numbers?|list|table|book(?:ed|ing)?|confirm\w*|rsvp|reply|update|people|folks|everybody|more|left|spots?|seats?|slots?|places?|tickets?|know|soon|make|making|here|only|sharp|please)$/u;

// Words that can stand around "dinner is off". Any other word makes the clause
// about something else, like "the cake order for dinner is cancelled".
const aroundEvent = /^(?:guys|folks|all|everyone|everybody|hey|hi|hello|ok|okay|sorry|unfortunately|sadly|hence|update|fyi|btw|so|the|our|this|that|a|it|there|is|are|was|were|has|have|had|be|been|being|got|get|getting|now|stands?|officially|completely|totally|also|just|please|note|reminder|bad|news|call|called|calling|decided|on|for|at|in|of|to|by|till|until|we|we're|we've|we'll|i|i'm|i've|i'll|am|will|must|need|needs|go|going|gonna|gotta|let's|lets|do|doing|having|happen|happening|any|anymore|more|longer|further|notice|today|tonight|tomorrow|aaj|kal|week|weekend|month|day|date|time|next|another|other|some|later|instead|team|group|birthday|farewell|whole|rain|weather|ka|ki|ko|ke|wala|wali|hai|hain|ho|hoga|hogi|gaya|gya|gayi|raha|rahi|rahe|padega|pad|kar|karna|karni|karo|karenge|karte|diya|toh|ab|bhi|payega|payegi|yaar|bhai|log|bro|after|work|working|possible|plans?|event|everything|not|no|nahi|nahin|nhi|\w+n't|\d+(?:st|nd|rd|th)?)$/u;
const offWord = /^(?:cancel\w*|off|postpon\w*|reschedul\w*|scrap\w*)$/u, moveWord = /^(?:mov(?:e|ed|ing)|shift\w*|push\w*|prepon\w*|instead)$/u;
const oneDay = new RegExp('^' + dayName + '$', 'u'), anyPlan = ['plan', 'plans', 'event', 'everything', 'it', 'this'];
/** "Dinner is cancelled guys", "no dinner tonight", "aaj ka dinner cancel": the
 * host speaks about the event. "I have to cancel" is about one seat, and "if it
 * rains" about another day. Without a name, only a reply to the event counts. */
function callsOff(text: string, names: string[], days: ReadonlySet<string> = new Set(), linked = false, toAll = false) {
  const clean = text.toLowerCase().replace(/’/gu, "'").replace(/[*_~]/gu, '').replace(/\b(it|this|that|there)'s\b/gu, '$1 is')
    .replace(/(^|[.!,;]\s*)(?:(?:it )?(?:looks|seems)(?: like)?|i(?:'m| am) afraid)(?: that)? /gu, '$1')
    .replace(/\b(off|cancell?ed|postponed) (?:then|though|again)\b/gu, '$1');
  return clean.split(/(?<=[.!?？;])\s+|\n/u).some(sentence =>
    !/[?？"“”%]|\b(?:if|unless|in case|might|maybe|may|agar|shayad|almost|nearly|should|never|nobody|don't|do not|didn't|did not)\b/u.test(sentence) &&
    sentence.split(/[,;:!.()–—]|\b(?:and|but|so|because|as|since|due to|coz|cause|cuz)\b/u).some(clause => {
      const words = (clause.match(/[\p{L}\p{M}\p{N}']+/gu) ?? []).map(w => w.replace(/^(?!let's)(.+)'s$/u, '$1'));
      const has = (pattern: RegExp) => words.some(w => pattern.test(w));
      const isEvent = (w: string) => names.includes(w) || (oneDay.test(w) && days.has(w.slice(0, 3)));
      const named = words.some(isEvent), self = has(/^i(?:'\w+)?$/u), not = has(/^(?:not|no|nahi|nahin|nhi)$|n't$/u);
      // "Cancel my seat", "lunch next month" and another day are not this event.
      const elsewhere = has(/^(?:my|mine|me|last|previous)$/u) || (days.size > 0 && words.some(w => oneDay.test(w)) && !words.some(w => oneDay.test(w) && days.has(w.slice(0, 3))));
      const move = has(moveWord) || has(/^let'?s$/u);
      if ((elsewhere && !(move && !has(/^(?:my|mine|me)$/u))) || (has(/^(?:next|other|another)$/u) && !move &&
          !/\b(?:to|till|until) (?:the )?(?:next|other|another)\b/u.test(clause))) return false;
      if ((!named && !linked) || !words.every(w => isEvent(w) || oneDay.test(w) || offWord.test(w) || moveWord.test(w) ||
          /^(?:skip|host)\w*$/u.test(w) || aroundEvent.test(w))) return false;
      if (has(/^host/u)) return not;
      if (/^\W*off (?:we|i|to)\b/u.test(clause)) return false;
      // "Off to dinner now" goes there. "Have to cancel" can be one seat.
      if (has(offWord)) return !not && !/\boff (?:to|for|at)\b(?! (?:now|today|tonight|this))/u.test(clause) &&
        (named || toAll || !(self || (has(/^(?:have|need|gotta|must)$/u) && !has(/^we/u))));
      if (has(/^skip/u)) return !not && named && !self;
      if (has(moveWord) || (has(/^let'?s$/u) && has(/^(?:do|have|plan)$/u) && has(/^(?:next|another|other)$/u)))
        return !not && (has(/^(?:next|another|other|later|tomorrow|kal)$/u) || words.some(w => oneDay.test(w) && !isEvent(w)));
      if (named && /\bno(?: more|[- ]go)(?: guys| folks| all)?\s*$/u.test(clause)) return true;
      return not && !self && (isEvent(clause.match(/\bno (?:more )?(\S+)/u)?.[1] ?? '') ||
        has(/^(?:there|happen\w*|doing|do|having|work|working|possible|hai|ho|hoga|hogi|payega|payegi|kar|karenge|karte)$/u) || /\b(?:not|longer|n't) on(?: any ?more| now)?\s*$/u.test(clause));
    }));
}

const pronoun = /^(?:he|she|they)$/iu;
// Words that start a sentence and are not a person.
const nobody = /^(?:i|me|myself|we|us|you|u|it|this|that|these|those|who|which|what|there|here|every\w*|nobody|none|some\w*|any\w*|all|both|most|many|few|others?|one|two|three|people|weekend|deadline|friends?|main|mai|mein|hum|yeh|koi|sab|still|not|maybe|just|count|please|yes|no|yeah|yep|nope|nah|sure|ok|okay|sorry|thanks|our|your|his|her|their|the|an?|and|but|or|if|when|while|because|so|then|now|also|am|im|is|are|will|can|cannot|could|would|should|might|may|has|have|had|nahi|nhi|bhi|today|tonight|tomorrow|aaj|kal|damn|ugh|oops|argh|sigh|hmm|same|again|lift|uber|ola|cab|taxi|auto|bus|train|metro|driver|delivery|flights?|traffic|work|office|school|college|meetings?|class(?:es)?|exams?|appointment|interview|orders?|shift|show|weather|rain|food|plans?|\w+ly|mon|tue|wed|thu|fri|sat|sun|\w+day|storm|monsoon|winter|summer|spring|autumn|snow|sun|season|diwali|holi|eid|christmas|holidays?|vacation|coming|joining|going|attending|staying|bringing|leaving|in|out|off|cancell?ed|skipping|need|gonna|gotta|wanna|want|having|got|get|getting|trying|must|hoping|looking|thinking|running|working|stuck|pizza|desserts?|cake|snacks?|drinks?|beer|coffee|tea|chai|help|police|guests|relatives|visitors|clients?|parcel|package|mail|electrician|plumber|landlord|boss|doctor|dentist|babysitter|nanny|maid|teacher|cat|dog|pets?|team|movie|series|season|news|updates?|time|something|life|stuff|things?|money|internet|wifi|power|water|car|bike|fever|cold|flu)$/iu;
const opening = /^(?:(?:hey|hi|hello|guys|folks|all|btw|also|and|but|so|ok|okay|fyi|sorry|unfortunately|sadly|update|i think|i heard|just heard|heard|looks like)\b[ ,:]*)*/iu;
const said = /^ (?:just |also )?(?:said|says|told (?:me|us)|texted|messaged|called|wrote|mentioned|asked me to (?:say|tell \w+|let \w+ know))(?: me| us)?(?: that)?(?: (?:he|she|they)(?=\b))?/iu;
const attend = '(?:come|coming(?! to (?:pick|drop|get|fix|collect|take|see|meet|help)\\b)|(?:make|making) (?:it|(?:it to )?(?:the )?' + event.source + ')|join|joining|attend|attending|be there)';
const adverb = '(?:(?:also|too|both|now|still|sadly|actually|definitely|probably|just|bhi|toh|ab|aaj) )*';
const stays = new RegExp('^ ?' + adverb + '(?:(?:' + nt + '|cannot|(?:can|will|might|may) not|(?:is |are |[\'’]s |[\'’]re )?(?:not|unable to)) ' + adverb + '(?:be )?(?:able to )?(?:' + attend + '|(?:in|there)(?! \\w+ing\\b))|(?:(?:has|have|had|just) )?' + adverb +
  '(?:dropped out|backed out|bailed|cancell?ed)|(?:is|are) dropping out|(?:has|had|have) to (?:skip|drop|cancel)|(?:nahi|nahin|nhi) (?:aa|ja|chal|pahu)\\p{L}*(?: (?:raha|rahi|rahe|pay?eg[aie]|sakt[aie]|hai))*)(?![\\p{L}\\p{M}])', 'iu');
const comes = new RegExp('^ ?' + adverb + '(?:(?:(?:is|are|will|can|[\'’]s|[\'’]re|[\'’]ll) ' + adverb + '|(?:wants?|would like) to )(?:be )?' + attend + '|(?:is|are|[\'’]s|[\'’]re) ' + adverb + 'in(?= for\\b|[.,!]|$)|(?:aa|ja|chal) (?:raha|rahi|rahe)(?: hai)?|aa?ye?g[aie]|jaa?ye?g[aie]|chaleg[aie])(?![\\p{L}\\p{M}])', 'iu');
const wavers = new RegExp('^ ?' + adverb + '(?:might|may|(?:is |are |[\'’]s )?not sure)\\b', 'iu');
// "Is out", "is sick" and "'s in a meeting" depend on what the model saw.
const hints = /^ ?(?:is |are |['’]s |has |have |got )(?:\w+ )?(?:out|sick|ill|unwell|(?:a )?(?:fever|flu|cold))(?! of)\b/iu;
// "Dev is coming", but not "Dev is coming to town".
const ends = new RegExp('^\\s*(?:$|[^\\p{L}\\p{N}\\s]|(?:(?:to|at) (?:the |our )?' + event.source + '|today|tonight|tomorrow|on|for|this|either|too|also|though|anymore|any more|now|because|cause|coz|as|since|due|sorry|guys|yaar|he|she|they|with (?:me|us)|and|but|so)(?!\\p{L}))', 'iu');
const verbs: [RegExp, Status][] = [[stays, 'cancelled'], [comes, 'confirmed'], [wavers, 'tentative'], [hints, 'cancelled']];
const attends = new RegExp('\\b' + attend + '\\b|\\bin$|\\b(?:nahi|nahin|nhi|aa|ja|chal|aa?ye?g|jaa?ye?g|chaleg)', 'iu');
type Named = { who?: string; mine: boolean; length: number; sure?: boolean };
/** The person that a line starts with: a name, "she" or "my sister". The last
 * one is a guest of the writer. An unknown name counts only with a capital. */
function personAt(line: string, people: ReadonlyMap<string, string | undefined>, writer: string, last?: string): Named | undefined {
  const parts = line.split(/ |(?=['’]\p{L}+\b|,)/u), start = (n: number) => parts.slice(0, n).join(' ');
  const plain = (text: string) => text.replace(/^@/u, '').toLowerCase();
  const first = plain(parts[0]!), my = first === 'my' && /^\p{L}+$/u.test(parts[1] ?? '');
  // "Kids are coming too" means the kids of the writer.
  const mine = my || new RegExp('^' + relative + '$', 'u').test(first);
  const known = [3, 2, 1].find(n => parts.length > n && people.has(plain(start(n))) && (n > 1 || !nobody.test(first)));
  const size = known ?? (!my ? 1 : /^\p{Lu}/u.test(parts[2] ?? '') ? 3 : 2), name = plain(start(size));
  if (name === writer || name === writer.split(' ')[0]) return;
  if (!known && !mine && !pronoun.test(first) && !/^@?\[(?:name|contact|handle)\]$/u.test(parts[0]!) &&
      (!/^@?\p{Lu}[\p{L}\p{M}]+$/u.test(parts[0]!) || nobody.test(first) || booking.test(first) || first.match(event))) return;
  const sure = !!known || pronoun.test(first) || /^@?\[/u.test(parts[0]!);
  return { who: pronoun.test(first) ? last : people.get(name), mine, sure, length: start(size).length };
}

type Told = { who?: string; mine: boolean; status: Status; clear: boolean; plain: boolean };
/** What a message says about other people: "Priya can't make it, she has fever".
 * A comma ("Priya, can't make it") speaks to her instead. The rest of the
 * message can still be about its writer. */
function reports(text: string, people: ReadonlyMap<string, string | undefined>, writer: string) {
  const told: Told[] = [];
  let rest = '', last: string | undefined;
  for (const part of text.split(/(?<=[.!;\n])\s*|, (?=(?:and|but|also|btw|so|he|she|they)\b)/iu)) {
    let line = part.trim().replace(opening, '');
    let named: Named[] = [];
    // "Priya, Dev and Ravi are coming"
    while (!/[?？"“”]/u.test(part)) {
      const person = personAt(line, people, writer, last);
      if (!person) named = [];
      if (!person) break;
      named.push(person);
      last = person.who;
      line = line.slice(person.length);
      const next = line.match(/^(?:,? (?:and|&|n|aur) |, )(?=\S+ )/u);
      if (!next) break;
      line = line.slice(next[0].length);
    }
    const quote = named.length ? line.match(said)?.[0] ?? '' : '';
    const verb = named.length ? verbs.flatMap(([pattern, status]) => {
      const words = line.slice(quote.length).match(pattern)?.[0];
      return words ? { words, status, clear: pattern !== hints && ends.test(line.slice(quote.length + words.length)) } : [];
    })[0] : undefined;
    // "Flight cancelled" and "Cat is sick" start with a capital too. A name that
    // nobody here has needs a verb such as "is coming" or "can't make it".
    const stranger = named.some(n => !n.who && !n.mine && !n.sure);
    if (verb && !(stranger && !(attends.test(verb.words) && verb.clear))) {
      const { words, status, clear } = verb, plain = !quote && !/^ ?(?:is|are|has|have|['’]s)\b/iu.test(words);
      for (const { who, mine } of named) if (!told.some(t => t.who === who)) told.push({ who, mine, status, clear, plain });
      rest += ' ' + line.slice(quote.length + words.length);
      continue;
    }
    rest += ' ' + part;
    // "I spoke to Priya, she can't come."
    for (const word of part.toLowerCase().match(/[\p{L}\p{M}\d]+/gu) ?? []) if (people.get(word) && !nobody.test(word)) last = people.get(word);
  }
  const hearsay = /\bi (?:just |have |also )?(?:think|heard|guess|hope|spoke|talked|asked|called|met|messaged|texted)\b|\b(?:told|asked|messaged|texted|called|let) (?:me|us)\b/giu;
  return { told, rest: rest.replace(hearsay, '') };
}
// "Priya can't make it so I'll bring the cake" does not cancel its writer.
function speaksForWriter(rest: string, status: Update['status']) {
  if (/\b(?:me neither|neither (?:can|will|am) i|same here|me too|both of us|us both)\b/iu.test(rest)) return true;
  const all = rest.split(/[.,;!?\n]|\b(?:and|but|so|because)\b/iu);
  const parts = all.filter(p => /\b(?:i|we|me|us|my|our|myself|main|hum|mera|meri|mere|mujhe|hamare)\b/iu.test(p));
  // "Omar is sick and I have to do his shift, can't come"
  const reason = all.findIndex(p => /\b(?:i|we) (?:have to|need to|must|got to|gotta|(?:['’]ll|will|am|are) \w+ing)\b/iu.test(p));
  return status === 'cancelled' ? parts.some(p => noWords.test(p)) || (reason >= 0 && all.slice(reason + 1).some(p => noWords.test(p))) : parts.length > 0;
}
const noWords = new RegExp(nt + '\\b(?! (?:know|worry|mind|care|remember))|\\b(?:not|no(?! (?:idea|clue|worries|problem|matter|doubt))|nope|nah|out|cancel\\w*|skip\\w*|drop\\w*|pass|remove|leave|cannot|unable|nahi|nahin|nhi|' +
  'instead of me|in my place|meri jagah|next time|another time|miss|stay(?:ing)? (?:home|in|back|with))\\b', 'iu');
// "Yes! Karl is coming too" and "Kids are sick, can't come" need no "I".
function answersShortly(rest: string, status: Update['status']) {
  if (status === 'cancelled') return noWords.test(rest);
  if (status === 'tentative') return /\b(?:maybe|might|may|not sure|unsure|depends|if|will (?:tell|see|check|confirm|try)|let (?:you|u) know|tell you|have to (?:see|check))\b/iu.test(rest);
  return status === 'confirmed' &&
    /\b(?:yes+|yeah|yep|yup|ya|haan|ha|sure|ofc|of course|definitely|pakka|zaroor|in|count|coming|joining|attending|me|see (?:you|u|ya)|\d+ (?:of us|people|seats?))\b|👍|🙋|\+ ?\d/iu.test(rest);
}

// "1. Asha", "2) Dev", "3️⃣ Ravi", "- Neha" and "✅ Kabir".
const item = /^\s*(?:[*_~]*\d{1,3}(?:\s*[.):\-]|\uFE0F?\u20E3|\s+(?=\p{Lu}))|[-•*▪◦‣–]\s+|[✅☑✔❌👉🔸🔹]\uFE0F?)\s*/u;
const notNames = /^(?:i|i['’]m|im|me|my|we|you|he|she|it|this|that|yes|yep|yeah|no|not|none|ok|okay|in|out|at|on|to|for|from|with|and|or|by|of|the|a|an|is|are|be|will|can|can['’]t|need|needs|want|bring|bringing|coming|going|joining|late|early|veg|vegan|non|nonveg|egg|food|water|snacks|chips|cake|tent|torch|jacket|shoes|cash|tickets?|seats?|spots?|please|pls|thanks|today|tomorrow|tonight|morning|evening|afternoon|night|mon|tue|wed|thu|fri|sat|sun|\w+day|am|pm|half|full|team|group|table|room|round|batch|slot|one|two|three|option|yes\/no|main|bhi|nahi|haan|aur|hai|ka|ki|ke)$/iu;
/** The people on the lines of a list: "3. Asha (veg)", "- Dev +1", "4) [name]". */
function listedNames(text: string) {
  return text.split(/\r?\n/u).filter(line => item.test(line)).flatMap(line => {
    const name = line.replace(item, '').replace(/[*_~]/gu, '').split(/\s*[(,:/+]|\s[-–—]\s|\s\d|\s(?:and|&|aur)\s/u)[0]!
      .replace(/[^\p{L}\p{M}\p{N}\s'’.[\]-]/gu, '').trim().toLowerCase();
    if (/^(?:\[(?:name|contact|handle|number)\]|p\d+)$/u.test(name)) return name;
    const parts = name.split(/\s+/u);
    return parts.length <= 3 && parts.every(p => /^\p{L}[\p{L}\p{M}'’.-]*$/u.test(p) && !notNames.test(p)) && !name.match(event) ? name : [];
  });
}
// Title lines of lists that hold things, times or places.
const things = /\b(?:shopping|suppl(?:y|ies)|equipment|kit|gear|grocer\w*|items?|things?|stuff|pack(?:ing)?|checklist|to ?-?do|tasks?|menu|dishes|food|snacks|drinks|songs?|movies?|films?|books?|options?|choices|ideas?|vote|where|which|what|agenda|schedule|timetable|programme|program|itinerary|plan|route|stops?|places|rules?|steps|notes|topics|questions?|answers?|links?|prices?|costs?|expenses|bills?|bring|buy|need(?:ed)?|carry)\b/iu;
// A list says who signed up, but not whether its sender did. It can have any
// title, so its lines decide: at least three of them name a person.
export function isSharedList(text: string, people?: ReadonlyMap<string, unknown>) {
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.filter(line => /\[(?:name|contact|handle|number)\]|\bP\d+\b/u.test(line)).length >= 4) return true;
  const names = listedNames(text);
  return names.length >= 3 && (item.test(lines[0]!) || !things.test(lines[0]!) || names.some(name => people?.has(name)));
}

// ---- How answers become attendance.

// An explicitly inclusive party size is a total. Never subtract the host
// from a number of additional guests or from a booking made for others.
function guestCount(text: string, proposed: number, invitation: string, previousGuests: number) {
  // A first-person opt-in can name the activity without bringing another person.
  // Guard only a plain reply or an exact phrase from the original invitation.
  if (proposed > 0 && !previousGuests) {
    // "Reply +1 if you're in" makes "+1" the word for "me too".
    if (/^\W*\+\s*1\W*$/u.test(text) && /\b(?:reply|type|say|send|write|comment|drop|put|post|react)\b[^.?!\n]*\+\s*1\b/iu.test(invitation)) return 0;
    const solo = normalized(text).match(/^(?:yes|yep|haan|sure|👍|in|me|me too|main bhi|mein bhi|count me in|i['’]?m in|i am in)(?: for (?:the )?([\p{L} ]+))?$/u);
    const target = solo?.[1];
    const poll = ' ' + normalized(invitation) + ' ';
    // "Tickets come as a set of 2 seats": every reply books that many.
    const sold = Array.from(poll.matchAll(/\b(\d{1,2}) (?:seats|tickets|places|spots|beds|people)\b|\b(?:table|set|pack) (?:of|for) (\d{1,2})\b/gu),
      size => Number(size[1] ?? size[2]));
    if (solo && (!target || poll.includes(' ' + target + ' ')) && !sold.includes(proposed + 1) &&
        !/(?:\+|\b(?:guests?|partners?|pairs?|couples?|family|families|household|two|plus|both|bring|friends?|buddy|double|duo)\b)/u.test(poll))
      return 0;
  }
  const number = 'one|two|three|four|five|six|seven|eight|nine|ten|[1-9]\\d?';
  const sizes = [...text.matchAll(new RegExp('\\b(' + number + ')\\s+(?:seats?|places?|spots?)\\s*,?\\s*' +
    '(?:including (?:me|myself)|for (?:me|myself) and )\\b', 'giu'))];
  if (sizes.length !== 1 || /\b(?:instead|actually|rather|extra|additional|not|from|down to)\b/iu.test(text)) return proposed;
  const n = sizes[0]![1]!.toLowerCase();
  const total = Number(n) || 'zero one two three four five six seven eight nine ten'.split(' ').indexOf(n);
  // "One seat for me and two for my parents" is not a total.
  const rest = text.slice(sizes[0]!.index + sizes[0]![0].length).replace(times, '');
  return total < 2 || new RegExp('\\b(?:' + number + '|more|another)\\b|\\+', 'iu').test(rest) ? proposed : total - 1;
}

// A number in the event time or a count of poll votes cannot justify an
// extra seat. A weak proposal goes to the organizer for clarification.
function mentionsParty(text:string, invitation:string) {
  const joint = /\b(?:two|three|four|five|six|seven|eight|nine|ten|both|couples?|pairs?|partners?|famil(?:y|ies)|guests?|friends?|buddy|bring(?:ing)?|plus|extra|additional|duo|dost|saath|sath|deux|avec|party of \d|\d{1,2} (?:people|persons?|pax|heads?|log|coming))\b|\+\s*\d/iu;
  const rule = /\b(?:each|every|per|means|counts? as|books? for|in pairs|as a pair|for couples)\b/iu;
  return joint.test(text) || (joint.test(invitation) && rule.test(invitation)) ||
    new RegExp('\\b(?:my|our|mera|meri|mere) (?:\\p{L}+ )?' + relative + '\\b', 'iu').test(text) ||
    /\b(?:we|our|us|and|another|wife|husband|someone|spouse|more|with|hum|aur|do log|seats|tickets|places|spots)\b|[&+]/iu.test(text);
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

// "I'm in, what time?" and "Yes, but when?" answer first.
const firstAnswer = /^(?:(?:yes|yeah|yep|sure|ok|okay|haan|me|me too|in|count me in|(?:i['’]?m|i am) (?:in|coming|there)|got it|cool|great|nice|perfect)(?:[,.!]+| but| and| -)\s*)+/iu;
// No short word can answer "What time?".
const openQuestion = /^(?:but |and |so )?(?:what|when|where|which|why|whose|how|kab|kahan?|kidhar|kitn[aei])\b/iu;

const bringsCompany = new RegExp('\\b(?:bring\\w*|with (?:you|u)|alone|plus ?one|how many|' + relative + ')\\b|\\+ ?1', 'iu');
// "Can you bring your speaker?" and "Who brings drinks?" are about things.
const bringsThings = new RegExp('\\bbring\\w*(?: (?:your|the|a|an|some|any|my|our|us|me|along))* (?!(?:your|the|an?|some|any|my|our|us|me|along|' + relative + '|some ?(?:one|body)|any ?(?:one|body)|friends?|guests?|people|[+\\d])(?![\\p{L}]))\\p{Ll}', 'u');
// "Can I sit with you?" and "Are kids welcome?" ask for something else.
const asksPermission = /\b(?:can|could|may|shall|should) (?:i|we)\b|\b(?:allowed|welcome|invited|(?:is|are) .*\b(?:ok|okay|fine|possible))\b/iu;
// "Omar, can you make it?" is about the event, "Can you join the call at 5, Omar?" is not.
const aboutAttendance = /\b(?:coming|joining us|still in|make it|attending|are you (?:in|out|there)|will you be there|rsvp|confirm\w*)\b/iu;
// "Can't, sorry" and "nahi yaar" refuse whatever was asked. "Can't come, sorry" is about the event.
const plainNo = /^(?:sorry )*(?:no|nope|nahi|nahin|nhi|can'?t|can’t|cannot|won'?t|won’t|not possible|not me)(?: (?:sorry|yaar|bhai|bro|today|this time|possible|ho payega|i'm afraid))*$/u;
const calls = (text: string, name: string) =>
  [name, name.split(' ')[0]!].some(n => (' ' + normalized(text.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')) + ' ').includes(' ' + n.toLowerCase() + ' '));

// An unthreaded acknowledgement after a side question is weak evidence.
// An explicit opt-in or a linked reply never goes through this shortcut.
function sideAcknowledgement(m: Message, previous: Message | undefined) {
  if (m.replyTo || !previous || !/^(yes|yep|sure|no|👍|haan)$/u.test(normalized(m.text))) return false;
  const text = previous.text.trim().replace(firstAnswer, '');
  if (openQuestion.test(text)) return false;
  return /[?？]/u.test(text) || /^(?:(?:can|could|would|will) (?:you|u|we|i|some|any)|(?:is|are|did|does)\b|(?:please|pls) (?!(?:count|add|put|save|book|reserve|include|keep|mark)\b))/iu.test(text);
}

// A host often acknowledges somebody else's answer. A logistics question
// or a distant "okay" also needs a check before it can change a booking.
// Many people say "yes" one after the other: `talk` leaves such answers out.
function weakReply(m: Message, owner: boolean, distance: number, talk: number) {
  const text = normalized(m.text);
  const ack = /^(ok(?:ay)?|yes|sure|done|yep|yup|yeah|ha+n?|thanks?|thank you|👍)(?: (?:bro|bhai|sir|thanks?))?$/u.exec(text)?.[1];
  if (ack) return ack.startsWith('thank') || (!m.replyTo && (owner || (/^(?:ok|done)/u.test(ack) ? distance : talk) > 3));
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

function shorten(text: string, limit = 100) {
  const line = text.trim().replace(/\s+/gu, ' ');
  return line.length > limit ? line.slice(0, limit - 1).trimEnd() + '…' : line;
}

/** Small slips of the model must not cost everybody's answers. Drop repeated
 * rows and shorten long names. Two different answers of one message about one
 * invitation become an unclear one. Nobody can be counted for a message that
 * invites to several events, because a reply does not say which one it means. */
export function readProposal(chat: Chat, proposal: Proposal) {
  const text = new Map(chat.messages.map(m => [m.id, m.text]));
  const names = new Map<string, string[]>();
  const words = (label: string) => normalized(label).split(' ').sort().join(' ');
  for (const { id, label } of proposal.activities) {
    if (!text.has(id)) throw new Error('Unverifiable activity in model response.');
    const known = names.get(id) ?? [], name = label.trim() || text.get(id)!;
    if (!known.some(n => words(n) === words(name))) names.set(id, [...known, name]);
  }
  const several = new Set([...names].filter(([id, labels]) =>
    labels.length > 1 || invitesTwice(text.get(id)!, labels[0]!)).map(([id]) => id));
  const updates = new Map<string, Update>();
  for (const u of proposal.updates) {
    if (!text.has(u.id)) throw new Error('Duplicate or unknown evidence in model response.');
    // "Cancel Friday and add Sunday" is two decisions with one source.
    const pair = u.id + ' ' + u.activityId, known = updates.get(pair);
    const same = !known || (known.status === u.status && known.guests === u.guests);
    updates.set(pair, same && !several.has(u.activityId ?? '') ? u : { ...u, status: 'unclear', guests: 0 });
  }
  return {
    activities: [...names].map(([id, labels]) => ({ id, label: shorten(labels.join(' and ')) })),
    updates: [...updates.values()], several,
  };
}

// "Can't do Friday dinner. Who wants lunch on Saturday instead?"
function declines(text: string, invitation: Message) {
  const offered = daysIn(invitation.text);
  return text.split(/(?<=[.!?？])\s+|\n/u).some(line => !/[?？]/u.test(line) &&
    /\b(?:can['’]?t|cannot|won['’]?t|not|no longer|cancel|skip|drop|out)\b/iu.test(line) &&
    (namesInvitation(line, invitation.text) || [...daysIn(line)].some(day => offered.has(day))));
}

type Anchor = { id: string; status: Status };

// Short replies need a verifiable thread. A logistics question or an ambiguous
// change to two bookings does not pass an invitation on to the next "me too".
function threadReply(m: Message, anchor: Anchor | undefined, poll: Message | undefined, own: boolean, u?: Update): Update | undefined {
  const target = poll?.id ?? anchor?.id;
  if (!target) return u;
  const text = normalized(m.text);
  const unsure: Update = { id: m.id, activityId: target, status: 'unclear', guests: 0 };
  if (/[?？]/u.test(m.text)) return unsure;
  // A vote can have a local meaning (e.g. “Who can't attend?” or “+1 means one
  // seat”). Don't invert a grounded decision or invent a guest from the token.
  // "Maybe" and later "I'm in" to the same message is one person's change of
  // mind. A mere "yes" to one's own "out" can mean either.
  const clear = !own || anchor?.status !== 'cancelled' || /^(?:in|out|no|maybe|count me in|i[’']?m in)$/u.test(text);
  if ((poll || own) && clear && u?.activityId === target && u.status !== 'unclear') return u;
  if (!poll && anchor?.status !== 'confirmed') return unsure;
  if (poll && /\b(can[’']?t|cannot|not|unable|won[’']?t|out|skip|decline|absent|nahi|nahin)\b/iu.test(poll.text)) return unsure;
  if (!/^(me( too)?|main( bhi)?|mein( bhi)?|count me in|i[’']?m in)$/u.test(text)) return unsure;
  return { ...unsure, status: 'confirmed' };
}

// A second action outside a quoted poll needs support in the same message.
// Look for a distinctive day, time or topic from the other invitation. When
// the wording is too indirect, leave the old booking alone and ask for review.
function mentionsOther(text: string, direct: Message, other: Message) {
  return /\b(both|either|neither)\b/iu.test(text) || distinct(text, other, direct);
}
// Many replies are compared with the same invitation, so read it once.
const invitationTerms = new WeakMap<Message, ReturnType<typeof termsOf>>();
function termsOf(text: string) {
  return { days: daysIn(text), words: new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu)) };
}
function offerOf(m: Message) {
  const known = invitationTerms.get(m) ?? termsOf(m.text);
  invitationTerms.set(m, known);
  return known;
}
/** A day, a time or a topic in the text that only the first invitation has. */
function distinct(text: string | ReturnType<typeof termsOf>, invitation: Message, other?: Message) {
  const { days, words } = typeof text === 'string' ? termsOf(text) : text, mine = offerOf(invitation), theirs = other && offerOf(other);
  return [...days].some(d => mine.days.has(d) && !theirs?.days.has(d)) || [...words].some(w => mine.words.has(w) &&
    !theirs?.words.has(w) && (/\d/u.test(w) || w.length > 3 || /^(?:cab|bus|gym|car|van)$/u.test(w)));
}

/** "Cab and dinner please" names two invitations in one breath. */
function namesPair(text: string, one: Message, two: Message) {
  const words = (s: string) => topics(s).filter(w => !booking.test(w));
  const [a, b] = [[one, two], [two, one]].map(([x, y]) => words(x!.text).filter(w => !words(y!.text).includes(w)).join('|'));
  const join = '(?: \\w+){0,2} ?(?:and|&|\\+|aur|plus|as well as) ?(?:\\w+ ){0,2}';
  return !!a && !!b && new RegExp(`\\b(?:${a})${join}(?:${b})\\b|\\b(?:${b})${join}(?:${a})\\b`, 'iu').test(text);
}

// In an unthreaded export the model can attach a short reply to a much
// earlier invitation. Distance triggers a check, never an implicit match.
function namesInvitation(reply: string, invitation: string) {
  const event = topics(invitation);
  return topics(reply).some(term => event.includes(term));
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
  // A condition, a quote, a question or a second thought about the first day
  // still needs a person. "Can you move my booking …?" is a request.
  const firm = from !== to && !daysIn(tail).has(from.slice(0, 3)) &&
    !/["“”]|\b(?:if|unless|until|depending|agar|maybe|might|perhaps|possibly|shayad|not sure|thinking|said|says|asked|told|should i|do i|did)\b/u.test(lower) &&
    !/\b(?:don['’]?t|do not|never|mat)(?: \w+){0,2} $/u.test(prefix) &&
    (!/[?？]/u.test(lower) || /\b(?:can|could|would|will|please|pls|plz|possible)\b/u.test(lower));
  return { from, to, item: item!, firm, resource: clear ? named : undefined };
}

// Words for any booking. They never tell one invitation from another.
const booking = /^(?:bookings?|reservations?|rsvps?|seats?|spots?|slots?|places?|names?|sign-?ups?)$/u;

// "Had to move my flight from Friday to Saturday" has the same shape as a
// booking change. If the model found no decision, ask only when the item can
// belong to an invitation for that day.
function concernsOffer(change: NonNullable<ReturnType<typeof dayChange>>, offers: Message[]) {
  return offers.some(m => daysIn(m.text).has(change.from.slice(0, 3)) &&
    (booking.test(change.item) || normalized(m.text).split(' ').includes(change.item)));
}

/** Both halves came from the model. Trust them as far as any other reply,
 * unless an invitation is for a different day than the message says. */
function completeChange(change: NonNullable<ReturnType<typeof dayChange>>, rows: Update[],
    offer: (id: string) => Message | undefined) {
  const before = rows.find(u => u.status === 'cancelled'), after = rows.find(u => u.status === 'confirmed');
  if (!change.firm || rows.length !== 2 || !before?.activityId || !after?.activityId || rows.some(u => u.guests)) return;
  const old = offer(before.activityId), next = offer(after.activityId);
  if (!old || !next) return;
  const from = change.from.slice(0, 3), to = change.to.slice(0, 3);
  const fits = (m: Message, day: string, other: string) => {
    const days = daysIn(m.text);
    return !days.size || (days.has(day) && !days.has(other));
  };
  return fits(old, from, to) && fits(next, to, from) ? { from: old.id, to: next.id } : undefined;
}

// "Saturday instead of Friday", "switch me to Saturday": the words for the
// booking that goes and the one that replaces it. Never enough on their own.
const swapPatterns = (() => {
  const word = '([\\p{L}\\p{N}]+)', the = '(?:(?:the|my|this|next) )?';
  const verb = '(?<!(?:my|the|our|his|her|a) )(?:mov(?:e|ing)|shift(?:ing)?|transfer(?:ring)?|switch(?:ing)?|swap(?:ping)?|reschedul(?:e|ing)|chang(?:e|ing))';
  const mine = '(?:me|us|it|mine|(?:my|our)(?: [\\p{L}\\p{N}]+){1,3}?)';
  // The groups of every pattern that name what goes and what comes.
  const patterns: [pattern: string, goes: number[], comes: number[]][] = [
    [verb + '(?: (?:me|us|it|mine|(?:my|our)((?: [\\p{L}\\p{N}]+){1,3}?)))?(?: from ' + the + word + ')? (?:to|for|with) ' + the + word, [1, 2], [3]],
    [verb + ' ' + the + word + ' (?:to|for|with) ' + the + word, [1], [2]],
    ['(?:make it|update ' + mine + ' to|prefer|rather (?:come|go|do|join|be)(?: on| for)?) ' + the + word, [], [1]],
    [word + ' (?:works|suits|is|would be) (?:me )?better', [], [1]],
    ['better (?:for me )?than ' + the + word, [1], []],
    [word + ' instead', [], [1]],
    ['(?:instead of|rather than|in place of) ' + the + word, [1], []],
    [word + ' (?:ki jagah|ke badle|ke bajaye?)(?: ' + word + ')?', [1], [2]],
    ['(' + dayName + ') se (' + dayName + ')', [1], [2]],
  ];
  return patterns.map(([pattern, goes, comes]) =>
    ({ pattern: new RegExp('(?<![\\p{L}\\p{N}])' + pattern + '(?![\\p{L}\\p{N}])', 'gu'), goes, comes }));
})();
function swapWords(text: string) {
  const lower = normalized(text), old: string[] = [], next: string[] = [];
  for (const { pattern, goes, comes } of swapPatterns) for (const found of lower.matchAll(pattern)) {
    old.push(...goes.flatMap(i => found[i] ?? []));
    next.push(...comes.flatMap(i => found[i] ?? []));
  }
  const specific = (words: string[]) => words.join(' ').split(' ').filter(w => !booking.test(w)).join(' ');
  return { old: specific(old), next: specific(next) };
}

const refuses = /^(?:can['’]?t|cannot|won['’]?t|not|no|cancel\w*|skip\w*|drop\w*|out|off|remove|nahi|nahin|nhi)$/u;
// Words around a booking. "Boss put me on the Wednesday shift" has others too.
const aroundBooking = /^(?:i|i['’]?ll|i['’]?d|i['’]?m|am|we|me|us|my|mera|meri|you|it|the|this|a|an|is|are|was|be|to|on|for|from|in|at|of|with|so|then|now|please|pls|plz|sorry|thanks|hey|hi|guys|can|could|will|would|do|make|take|put|add|book|count|keep|move|switch|shift|change|come|coming|came|going|go|join|joining|attend|attending|down|there|any|more|anymore|longer|able|possible|fine|works?|ok|okay|good|great|better|rather|instead|only|just|sure|definitely|pakka|confirm\w*|yes|haan|about|yet|kar|karo|ko|ka|ke|ki|wala|se|aa|aaunga|aaungi|paunga|paungi|raha|rahi|hai|name|though|tho)$/u;
/** What the words do to two bookings: "Can't do Friday, put me down for
 * Saturday" leaves one and takes the other. "My flight" is neither of them. */
function swaps(text: string) {
  const { old, next } = swapWords(text);
  const parts = text.toLowerCase().split(/[.,;!?\n]|\b(?:and|but|aur|par|lekin)\b/u)
    .map(p => p.match(/[\p{L}\p{M}\p{N}'’]+/gu)?.map(w => w.replace(/['’]s$/u, '')) ?? []).filter(p => p.length);
  const away = parts.filter(p => p.some(w => refuses.test(w))), here = parts.filter(p => !away.includes(p));
  const only = (p: string[], from: Message, to: Message) => {
    const known = topics(from.text);
    return distinct(p.join(' '), from, to) &&
      p.every(w => refuses.test(w) || aroundBooking.test(w) || booking.test(w) || daysIn(w).size > 0 || known.includes(w));
  };
  if (!old && !next && !away.length) return;
  const named = (from: Message, to: Message) => distinct(next, to, from);
  return {
    named,
    leaves: (from: Message, to: Message) => distinct(old, from, to) || away.some(p => only(p, from, to)),
    takes: (from: Message, to: Message) => named(from, to) || here.some(p => only(p, to, from)),
    foreign: (from: Message, to: Message) => topics(old).some(word => ![...topics(from.text), ...topics(to.text)].includes(word)),
  };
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

/** The question about an event that its own host seems to call off. */
export const stillOn = (label: string) => 'Is ' + label + ' still happening?';
/** The start of a question about a message that names a person who does not write here. */
export const aboutSomebody = 'This message is about somebody else.';
/** What a message can take back. "I'm out, on my way" and "I can't bring drinks" keep the booking. */
export const withdrawals = (text: string, own = text) =>
  onTheWay(text) || otherNo(text) || longAgo.test(text) ? [] : cancellations(own);
export const takesBack = (topic: ReturnType<typeof topicOf>, words: string) =>
  topic.cancelled(words) && (topic.mentions(words) || !otherThing.test(words));

/** Rebuild the roster in source order, never model output order. Only an
 * accepted RSVP can act as an anchor for a later nested RSVP. */
export function detectConflicts(chat: Chat, ids: Identity, proposal: Proposal, breaks?: ReadonlySet<string>) {
  const byId = new Map(chat.messages.map(m => [m.id, m]));
  const positions = new Map(chat.messages.map((m, index) => [m.id, index]));
  const read = readProposal(chat, proposal);
  const activities = new Map(read.activities.map(({ id, label }) => [id, { label, people: new Map<string, Decision>() }]));
  // The poll author posted the question. The export does not identify voters.
  // A poll can anchor replies but cannot be evidence of an individual RSVP.
  const polls = new Set(chat.messages.filter(m => isExportedPoll(m.text)).map(m => m.id));
  const attemptedVotes = new Set(read.updates.filter(u => polls.has(u.id)).map(u => u.id));
  const updates = new Map<string, Update[]>();
  for (const u of read.updates) if (!polls.has(u.id)) updates.set(u.id, [...updates.get(u.id) ?? [], u]);
  // Hosts often split venue context and the actual signup across two
  // messages. Never remove an invitation used by a reply or decision.
  const referenced = new Set<string>();
  for (const m of chat.messages) if (m.replyTo) referenced.add(m.replyTo);
  for (const u of read.updates) if (u.activityId) referenced.add(u.activityId);
  for (const id of activities.keys()) {
    const next = chat.messages[positions.get(id)! + 1];
    if (!next || !activities.has(next.id) || referenced.has(id) || breaks?.has(next.id) ||
        ids.ambiguous.has(id) || ids.ambiguous.has(next.id) ||
        ids.speakers.get(id) !== ids.speakers.get(next.id)) continue;
    const first = byId.get(id)!;
    if (!first.replyTo && !next.replyTo && introducesMeal(first.text, next.text)) activities.delete(id);
  }
  const anchors = new Map<string, Anchor>();
  // Everybody by full name and first name. A name of two people names nobody.
  const people = new Map<string, string | undefined>();
  for (const [id, name] of ids.names) {
    const words = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s.'’-]/gu, ' ').trim().replace(/\s+/gu, ' ');
    for (const n of new Set([words, words.split(' ')[0]!])) if (n) people.set(n, people.has(n) ? undefined : id);
  }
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
  // One message can replace a booking while the model returns only one side, or
  // the wrong way round. Applying that counts the person twice, or for nothing.
  const halfChange = (source: string, text: string, rows: Update[], participant: string) => {
    const words = !/\b(?:both|also|too|as well|bhi)\b/iu.test(text) && swaps(text);
    if (!words) return false;
    const status = (id: string) => rows.find(u => u.activityId === id)?.status;
    const any = (wanted: string) => rows.some(u => u.status === wanted);
    const going = (id: string) => activities.get(id)!.people.get(participant)?.status === 'confirmed';
    const now = positions.get(source)!, terms = termsOf(text);
    const open = [...activities.keys()].filter(id => positions.get(id)! < now &&
      (now - positions.get(id)! <= 500 || possibleInvites.has(id) || status(id))).slice(-50);
    const news = open.filter(id => status(id) || (!going(id) && distinct(terms, byId.get(id)!)));
    return news.length > 0 && open.filter(going).some(old => news.some(next => {
      const before = status(old), after = status(next), pair = [byId.get(old)!, byId.get(next)!] as const;
      if (next === old || (rows.length && !before && !after)) return false;
      if (after === 'cancelled') return !going(next) && words.takes(...pair);
      if (before === 'cancelled') return !any('confirmed') && !after && !going(next) && words.takes(...pair);
      if (after ? after !== 'confirmed' || before || any('cancelled') : before || going(next)) return false;
      const same = words.named(...pair) && namesInvitation(pair[0].text, pair[1].text);
      if (after) return same || words.leaves(...pair);
      return !words.foreign(...pair) && (same || (words.leaves(...pair) && words.takes(...pair)));
    }));
  };
  /** The only open event that a reminder can be about. */
  const remindedEvent = (reminder: Message) => {
    if (!isReminder(reminder.text)) return;
    const open = [...possibleInvites].filter(id => id !== reminder.id);
    const named = open.filter(id => namesInvitation(reminder.text, byId.get(id)!.text + '\n' + (activities.get(id)?.label ?? '')));
    const meant = named.length ? named : open.filter(id => ids.speakers.get(id) === ids.speakers.get(reminder.id));
    return meant.length === 1 && activities.has(meant[0]!) ? meant[0] : undefined;
  };
  /** "Anyone else?" and "Reminder: dinner tomorrow, who else is coming?" ask
   * again about an open event. A word for something else makes it a new one. */
  const asksAgain = (m: Message) => {
    if (!isReminder(m.text)) return;
    const id = remindedEvent(m) ?? (possibleInvites.size === 1 ? [...possibleInvites][0]! : '');
    if (!activities.has(id)) return;
    const invitation = byId.get(id)!.text + '\n' + activities.get(id)!.label, known = topics(invitation), days = daysIn(invitation);
    const named = new Set([...ids.names.values()].flatMap(name => topics(name)));
    const firm = /\b(?:remind\w*|last (?:call|chance)|final|else|still|confirm\w*)\b/iu.test(m.text);
    return (firm || !/\b(?:today|tonight|tomorrow|aaj|kal|weekend|\d{1,2}(?:st|nd|rd|th))\b/iu.test(m.text)) &&
      [...daysIn(m.text)].every(day => days.has(day)) &&
      topics(m.text).every(word => known.includes(word) || named.has(word) || reminding.test(word)) ? id : undefined;
  };
  /** The events that their own host calls off with this message. */
  const calledOff = (m: Message, host: string, linked?: string) => {
    if (!/\b(?:cancel|off|(?:post|pre)pon|reschedul|scrap|skip|mov|shift|push|instead|let['’]?s|no|nahi|nhi)|n['’]?t\b/iu.test(m.text)) return [];
    const own = [...activities].filter(([id]) => id !== m.id && positions.get(id)! < positions.get(m.id)! && ids.speakers.get(id) === host);
    const named = own.filter(([id, { label }]) => {
      return callsOff(m.text, topics(byId.get(id)!.text + '\n' + label).filter(w => !booking.test(w)), offerOf(byId.get(id)!).days);
    });
    if (!named.length && linked) return own.some(([id]) => id === linked) && callsOff(m.text, anyPlan, undefined, true) ? [linked] : [];
    // "Let's postpone" and "Cancelled! The restaurant is closed" are for everybody.
    // "It's cancelled" after a question of somebody else is about that question.
    const before = chat.messages[positions.get(m.id)! - 1];
    const everybody = /\b(?:let['’]?s|we|everyone|everybody|guys|folks|all|log|sab)\b/iu.test(m.text);
    const answers = !!before && /[?？]/u.test(before.text) && ids.speakers.get(before.id) !== host && !activities.has(before.id) &&
      (!everybody || (before.text.toLowerCase().match(otherPlan) ?? []).some(w => !own.some(([id, { label }]) => (byId.get(id)!.text + ' ' + label).toLowerCase().includes(w))));
    // "No worries Pia, let's do it next time" comforts one person.
    const toOne = /^\W*(?:no (?:worries|problem|stress)|np|all good|it['’]?s ok(?:ay)?)\b/iu.test(m.text) || [...ids.names].some(([id, n]) => id !== host && calls(m.text, n));
    const toAll = !answers && !toOne && (everybody || /^\W*(?:cancell?ed|postponed)\W/iu.test(m.text));
    const plan = callsOff(m.text, ['plan', 'plans', 'event', 'everything']) || (toAll && callsOff(m.text, anyPlan, undefined, true, true));
    const meant = (named.length ? named : plan ? own : []).map(([id]) => id);
    const days = daysIn(m.text), dated = meant.filter(id => [...daysIn(byId.get(id)!.text)].some(day => days.has(day)));
    const current = (dated.length ? dated : meant).filter(id => possibleInvites.has(id));
    return named.length && current.length ? current : (current.length ? current : meant).slice(-1);
  };
  /** "Priya can't make it" asks about Priya. It never changes the answer of the
   * writer. Returns what is left for the writer, or nothing without a report. */
  const aboutOthers = (m: Message, writer: string, rows: Update[], linked?: string) => {
    const { told, rest } = reports(m.text, people, ids.names.get(writer)!.toLowerCase());
    if (!told.length) return;
    const party = (id?: string | null) => activities.get(id ?? '')?.people.get(writer)?.guests ?? 0;
    const member = told.some(t => t.who);
    // "Zoya can't make it" after "Me and Zoya" is about the guest of the writer,
    // and so is "Zoya is coming too" if the model counted one more.
    const guest = member ? [] : rows.filter(u => u.status === 'confirmed' && told.every(t =>
      t.status === 'cancelled' ? u.guests < party(u.activityId) : u.guests > 0));
    // "Omar is sick, can't come" can be about both of them.
    const either = (u: Update) => member && u.status === 'cancelled' && !speaksForWriter(rest, u.status) && answersShortly(rest, u.status);
    // "Mia will be there!" from her father is one seat, even if nobody here is called Mia.
    const child = (u: Update) => !member && u.status !== 'cancelled' && u.status !== 'unclear' && told.every(t => t.status === u.status) &&
      !activities.get(u.activityId ?? '')?.people.has(writer);
    const kept = rows.filter(u => guest.includes(u) || child(u) || speaksForWriter(rest, u.status) || (answersShortly(rest, u.status) && !either(u)));
    const lost = rows.filter(u => !kept.includes(u));
    const open = [...possibleInvites].filter(id => activities.has(id) && id !== m.id && positions.get(id)! < positions.get(m.id)!);
    const named = open.filter(id => namesInvitation(m.text, byId.get(id)!.text + '\n' + activities.get(id)!.label));
    const only = named.length ? named : open;
    const event = (lost.length === 1 && lost[0]!.activityId) || linked ||
      (only.length === 1 && !(m.replyTo && !positions.has(m.replyTo)) ? only[0] : undefined);
    if (!event && !open.length && !rows.length) return;
    // "Priya can't make it" can also be said to Priya, the host.
    if (!kept.length && told.some(t => t.plain && t.who && event && t.who === ids.speakers.get(event)) &&
        !/\b(?:she|he|they|her|his)\b/iu.test(m.text)) return { rows: kept, rest, event, ask: true };
    if (lost.some(either)) return { rows: kept, rest, event, ask: true };
    const label = event && activities.get(event)?.label, unclear = lost.some(u => u.status === 'unclear');
    const days = daysIn(m.text), offered = event ? offerOf(byId.get(event)!).days : days;
    const otherDay = days.size > 0 && offered.size > 0 && ![...days].some(day => offered.has(day));
    let asked = false;
    for (const { who, status, clear, mine } of told) {
      // The model can leave such a message out. Then only a plain report counts.
      if (!lost.length && (!clear || otherDay)) continue;
      if (who ? activities.get(event ?? '')?.people.get(who)?.status === status && !unclear
        // Somebody unknown matters if the model counted the writer instead, or if one more person comes.
        : asked || guest.length || (!lost.length && (mine || (kept.length > 0 && status !== 'confirmed')))) continue;
      if (!who) asked = true;
      // Nobody knows whose answer this is, so it holds nobody back.
      questions.push({
        ...(who ? { participant: who, ...(event ? { activityId: event } : {}) } : {}), messageId: m.id, reason: 'unclear',
        question: who ? ids.names.get(who)! + ', are you ' + (label ? 'joining ' + label : 'coming') + '?'
          : aboutSomebody + ' Who is it, and are they ' + (label ? 'joining ' + label : 'coming') + '?',
      });
    }
    // If the message says more than that, the answer that the model gave to the writer needs a question.
    const more = /\p{L}{3}/u.test(rest.replace(/\b(?:he|she|they|her|his|their)\b[^.,;!?]*/giu, ''));
    return { rows: kept, rest, event, ask: lost.length > 0 && more && questions.at(-1)?.messageId !== m.id };
  };
  const lists: { id: string; names: Set<string> }[] = [];
  // Messages that ask again about an event, and the latest one of each event.
  const repeats = new Map<string, string>(), askedAgain = new Map<string, number>();
  let hasInvitation = false;
  let details = 0;
  let lastInvite = -1;
  let segmentStart = 0;
  for (const [index, m] of chat.messages.entries()) {
    if (breaks?.has(m.id)) {
      segmentStart = index;
      possibleInvites.clear();
      details = 0;
      hasInvitation = false;
    }
    if (polls.has(m.id)) {
      possibleInvites.add(m.id);
      if (activities.has(m.id)) hasInvitation = true;
      if (activities.has(m.id) || attemptedVotes.has(m.id)) questions.push({
        messageId: m.id, ...(activities.has(m.id) ? { activityId: m.id } : {}), reason: 'missing_link',
        question: 'This export shows poll totals only. Who confirmed separately?',
      });
      continue;
    }
    if (activities.has(m.id)) possibleInvites.add(m.id);
    else if (!m.replyTo && /[?？]/u.test(m.text)) {
      const event = asksAgain(m);
      if (event) {
        repeats.set(m.id, event);
        askedAgain.set(event, index);
      } else if (asksDetail(m.text) || (!/\b(?:who|anyone|anybody|everyone|everybody|kaun|koi)\b/iu.test(m.text) &&
          [...ids.names].some(([id, n]) => id !== ids.speakers.get(m.id) && calls(m.text, n)))) details++;
      else possibleInvites.add(m.id);
    }
    let rows = updates.get(m.id) ?? [];
    const direct = m.replyTo && activities.has(m.replyTo) ? m.replyTo : undefined;
    const anchor = m.replyTo ? anchors.get(m.replyTo) : undefined;
    const missingParent = m.replyTo && !positions.has(m.replyTo);
    const participant = ids.speakers.get(m.id)!;
    const name = ids.names.get(participant)!;
    // "Not coming" is as clear as "out". The model must not miss it, unless
    // it only repeats what is known.
    const missed = rows.length || activities.has(m.id) ? undefined : clearAnswer(answerWords(m.text));
    const bare = bareReply(m.text) || (!!missed && ![...activities].some(([id, { people }]) =>
      people.get(participant)?.status === missed && id === (direct ?? anchor?.id ?? id)));
    const previous = chat.messages[index - 1];
    // "Are you bringing Karl?"
    const company = !rows.length && (m.replyTo ? byId.get(m.replyTo) : breaks?.has(m.id) ? undefined : previous);
    const brings = !!company && !activities.has(company.id) && /[?？]/u.test(company.text) &&
      ids.speakers.get(company.id) !== participant && bringsCompany.test(company.text) && !bringsThings.test(company.text) &&
      !asksPermission.test(company.text);
    const offered = [...possibleInvites].filter(id => !brings || id !== company.id);
    const nearest = offered.length ? offered : [...activities.keys()].filter(id => positions.get(id)! < index);
    const current = direct ?? anchor?.id ?? (nearest.length === 1 ? nearest[0]! : '');
    const asks = !!previous && !breaks?.has(m.id) && /[?？]/u.test(previous.text) && ids.speakers.get(previous.id) !== participant && !activities.has(previous.id) && !m.replyTo;
    // "Omar, can you bring your speaker?" and "Can't, sorry" are not about the event.
    const favour = asks && calls(previous.text, name) && !aboutAttendance.test(previous.text.replace(name, '')) &&
      ![...possibleInvites].some(id => id !== previous.id && namesInvitation(previous.text, byId.get(id)!.text));
    if (!rows.length && !activities.has(m.id) && previous && !brings) {
      // A thumbs up or "yes" of somebody who is going already adds nothing, unless
      // it answers "Are you bringing Karl?".
      const asked = byId.get(m.replyTo ?? '') ?? (asks ? previous : byId.get(current));
      if (/^(?:yes|yep|yeah|yup|sure|haan|👍|in|me|me too|i['’]?m in|count me in|main bhi|mein bhi)$/u.test(normalized(m.text)) &&
          activities.get(current)?.people.get(participant)?.status === 'confirmed' && asked && !asksAbsence(asked.text)) continue;
      if (ids.speakers.get(current) === participant && !activities.get(current)?.people.has(participant) && /^(?:👍|ok(?:ay)?|sure|haan|done)$/u.test(normalized(m.text))) continue;
      if (favour) continue;
    }
    const clarify = (reason: string, question?: string, activityId?: string) => {
      const choices = possibleInvites.size <= 4 ? [...possibleInvites].map(id => activities.get(id)?.label) : [];
      const hint = choices.length > 1 && choices.every(Boolean) ? ' (' + choices.join(' or ') + ')' : '';
      questions.push({ participant, ...(activityId ? { activityId } : {}), messageId: m.id, reason,
        question: question ?? name + ', which activity did you mean' + hint + '?' });
    };
    const askAbout = (target?: string | null) => {
      const activity = activities.get(target ?? '');
      if (activity) clarify('unclear', name + ', are you joining ' + activity.label + '?', target!);
      else clarify('unclear');
    };

    // The model can read that refusal as a cancellation of the event.
    if (favour && rows.length === 1 && rows[0]!.status === 'cancelled' && !activities.has(m.id) &&
        plainNo.test(normalized(m.text).replace(/[.,!]+/gu, '')) &&
        activities.get(rows[0]!.activityId ?? '')?.people.get(participant)?.status === 'confirmed') {
      askAbout(rows[0]!.activityId);
      continue;
    }

    if (activities.has(m.id)) {
      hasInvitation = true;
      lastInvite = index;
      if (read.several.has(m.id)) questions.push({
        messageId: m.id, activityId: m.id, reason: 'unclear', question: 'This message invites to more than one event: '
          + activities.get(m.id)!.label + '. Who is coming to which one?',
      });
    }
    // That question covers every reply to a message with two events.
    const meant = direct ?? (bare && !m.replyTo && possibleInvites.size === 1 ? [...possibleInvites][0]! : '');
    const covered = read.several.has(meant) || rows.some(u => read.several.has(u.activityId ?? ''));
    rows = rows.filter(u => !read.several.has(u.activityId ?? ''));
    if (covered && !rows.length) continue;
    // The answers stay as they are until the organizer has asked the host.
    const off = calledOff(m, participant, direct ?? anchor?.id);
    for (const id of off) {
      const question = stillOn(activities.get(id)!.label);
      const earlier = questions.findIndex(q => q.activityId === id && q.question === question);
      if (earlier >= 0) questions.splice(earlier, 1);
      questions.push({ messageId: m.id, activityId: id, reason: 'unclear', question });
    }
    if (off.length) {
      rows = rows.filter(u => u.status !== 'unclear' && !off.includes(u.activityId ?? ''));
      if (!rows.length && !activities.has(m.id)) continue;
    }
    const about = aboutOthers(m, participant, rows, direct ?? anchor?.id);
    if (about) {
      if (about.ask) askAbout(about.event);
      rows = about.rows;
      if (!rows.length && !activities.has(m.id)) continue;
    }
    if (activities.has(m.id)) {
      const own = rows.find(u => u.activityId === m.id), said = ownAnswer(m.text, !!own);
      if (own ? own.status === 'unclear' || (said ? said !== own.status : !invites.test(m.text) || seemsToCome.test(m.text)) : said === 'confirmed')
        askAbout(m.id);
      if (!own || own.status !== said) rows = rows.filter(u => u !== own);
      // The new idea can hide that its author leaves an earlier event.
      for (const [id, { people }] of activities) {
        if (people.get(participant)?.status === 'confirmed' && !rows.some(u => u.activityId === id) &&
            !off.includes(id) && declines(m.text, byId.get(id)!)) askAbout(id);
      }
      if (!rows.length) continue;
    }
    if (missingParent) {
      clarify('missing_parent');
      continue;
    }
    const linked = direct ?? anchor?.id;
    const ownBooking = linked && activities.get(linked)?.people.get(participant);
    if (linked && ownBooking && ownBooking.status === 'confirmed' && ownBooking.guests > 0 &&
        rows.length <= 1 && (!rows[0]?.activityId || rows[0].activityId === linked)) {
      const leaves = partyWithdrawal(m.text, byId.get(linked)!.text + '\n' + activities.get(linked)!.label);
      if (leaves && rows[0]?.status !== 'cancelled') rows = [{ id: m.id, activityId: linked, status: leaves, guests: 0 }];
    }
    // A reply link alone is not an RSVP. Skip chatter omitted by extraction
    // and short acknowledgements in side threads (e.g. "Got the keys?" / "Yes").
    const asking = adjacent.get(m.id) ?? '', nearby = repeats.get(asking) ?? asking;
    if (reservations.has(m.id) && !linked && !rows.length) {
      clarify('unclear', 'This looks like a reservation reply. Which allocation does it change?');
      continue;
    }
    if (nearby && (!activities.has(nearby) || !rows.length || rows.some(u=>u.activityId!==nearby))) {
      clarify('missing_link');
      continue;
    }
    const shared = m.text.includes('\n') && isSharedList(m.text, people);
    const names = new Set(shared ? listedNames(m.text) : []);
    const copies = !shared ? [] : lists.filter(l => positions.get(l.id)! >= segmentStart && [...l.names].filter(n => names.has(n)).length >= 2);
    const recent = lastInvite >= segmentStart && index - lastInvite <= 4;
    const needsAttribution = shared && (direct || (!m.replyTo && recent) || copies.length);
    const offers = () => [...possibleInvites].map(id => byId.get(id)!);
    const requested = !m.replyTo && hasInvitation ? dayChange(m.text) : undefined;
    const change = requested && (rows.length || concernsOffer(requested, offers().filter(o => o.id !== m.id))) ? requested : undefined;
    const half = !bare && !shared && halfChange(m.id, about?.rest ?? m.text, rows, participant);
    // The model can pass over a later "can't come anymore".
    if (!rows.length && !bare && !shared && !half && (!m.replyTo || linked) && m.text.length <= 1200) {
      const booked = [...activities].filter(([id, a]) => (!linked || id === linked) && positions.get(id)! < index &&
        ['confirmed', 'tentative'].includes(a.people.get(participant)?.status ?? ''));
      const said = booked.length ? withdrawals(m.text, about?.rest) : [];
      const lost = !said.length ? [] : booked.filter(([id]) => {
        const topic = topicOf(byId.get(id)!.text);
        return said.some(words => takesBack(topic, words));
      });
      if (lost.length) {
        if (lost.length === 1) askAbout(lost[0]![0]);
        else clarify('missing_link');
        continue;
      }
    }
    if (!rows.length && !bare && !needsAttribution && !change && !half) continue;
    if (shared || (!m.replyTo && (multiLine.get(m.text)?.size ?? 0) >= 3)) {
      const question = 'This looks like a shared list or repeated announcement. Who signed up personally?';
      if (!shared) clarify('unclear', question);
      else {
        // A list says nothing about its sender's own answer. Two lists can be two
        // versions. From the third copy on it goes round, and the latest is enough.
        lists.push({ id: m.id, names });
        if (copies.length > 1) for (const { id } of copies) {
          const earlier = questions.findIndex(q => q.messageId === id && q.question === question);
          if (earlier >= 0) questions.splice(earlier, 1);
        }
        questions.push({ messageId: m.id, reason: 'unclear', question });
      }
      continue;
    }
    const priorDecision = previous && anchors.get(previous.id);
    if (!m.replyTo && previous && priorDecision && ids.speakers.get(previous.id) === participant &&
        !breaks?.has(m.id) && !/[?？]/u.test(m.text) && closesDecision(m.text, priorDecision.status) &&
        rows.every(r => (!r.activityId || r.activityId === priorDecision.id) &&
          (r.status === 'unclear' || r.status === priorDecision.status))) continue;
    const known = (u: Update) => {
      const before = activities.get(u.activityId ?? '')?.people.get(participant);
      return u.status !== 'unclear' && before?.status === u.status &&
        (u.guests === before.guests || (u.guests < before.guests && !changesParty(m.text)));
    };
    // "Are you bringing Karl?" and "Yes".
    const howMany = (id: string) => clarify('unclear', name + ', how many places did you want to reserve, including yourself?', id);
    if (brings) {
      // Other open questions do not matter, only where this person has a seat.
      const seats = nearest.filter(id => activities.get(id)?.people.get(participant)?.status === 'confirmed');
      const event = current || (seats.length === 1 ? seats[0]! : '');
      const booked = activities.get(event)?.people.get(participant), words = normalized(m.text);
      const says = /^(?:yes|yep|yeah|yup|ya|sure|haan|ha|👍|of course|ofc)$/u.test(words) ? 'yes'
        : /^(?:no|nope|nah|nahi|nahin|nhi|not this time)$/u.test(words) ? 'no' : '';
      if (booked?.status === 'confirmed' && says) {
        // "Are you coming alone?" turns the answer around.
        const more = says === (/\balone\b/iu.test(company.text) ? 'no' : 'yes');
        if (more !== booked.guests > 0) howMany(event);
        continue;
      }
    }
    if (previous && !activities.has(previous.id) && (!repeats.has(previous.id) || !rows.length) && sideAcknowledgement(m, previous)) {
      // "No" right after "Everyone still coming?" is an answer.
      const event = bare ? repeats.get(previous.id) ?? remindedEvent(previous) : undefined;
      const other = rows.find(u => !known(u));
      if (other) {
        if (activities.get(other.activityId ?? '')?.people.get(participant)?.status === other.status) howMany(other.activityId!);
        else clarify('missing_link');
      } else if (!rows.length && event && activities.get(event)!.people.get(participant)?.status !== plainAnswer(m.text, previous.text)) askAbout(event);
      continue;
    }
    const reminded = bare && m.replyTo && !linked ? remindedEvent(byId.get(m.replyTo)!) : undefined;
    if (bare && m.replyTo && !linked && (!reminded || rows.length !== 1 || rows[0]!.activityId !== reminded || rows[0]!.status === 'unclear')) {
      const prior = updates.get(m.replyTo), quoted = byId.get(m.replyTo)!.text;
      // "Do you have a soldering iron?" and "Yes" say nothing about an event, also if the model is unsure.
      if (!reminded && !prior && rows.every(u => u.status === 'unclear' && !u.activityId) && /^(?:yes|yep|yeah|yup|sure|no|nope|haan|nahi|👍)$/u.test(normalized(m.text)) &&
          asksDetail(quoted) && !aboutAttendance.test(quoted) && !bringsCompany.test(quoted)) continue;
      // If extraction missed an entire invitation, preserve explicit opt-ins
      // for review instead of producing a confidently empty plan.
      const optIn = /^(count me in|i[’']?m in|haan main|main bhi|mein bhi)$/u, words = normalized(m.text);
      // "👍" only acknowledges a reminder, unless it asks for an answer.
      const answers = reminded && (!/^(?:yes|yep|sure|haan|👍)$/u.test(words) ||
        (/[?？]|\b(?:confirm|rsvp|reply)\b/iu.test(byId.get(m.replyTo)!.text) && activities.get(reminded)!.people.get(participant)?.status !== 'confirmed'));
      if (rows.some(u => u.activityId && u.activityId !== m.replyTo && u.status !== 'unclear'))
        clarify('conflicting_link');
      else if (rows.length || answers || (prior ? prior.length > 1 || /^(me too|main bhi|mein bhi)$/u.test(words) : optIn.test(words)))
        askAbout(rows.length === 1 && rows[0]!.activityId ? rows[0]!.activityId : reminded);
      continue;
    }
    if (!hasInvitation && !rows.length && !linked) {
      // A pause ends the conversation, but not the event. A short answer can
      // still be a change of mind that the model did not see, unless it answers
      // a question of the new conversation or only nods to a remark.
      const open = [...activities].filter(([id]) => positions.get(id)! < index && index - positions.get(id)! <= 500);
      const answered = open.filter(([, a]) => ['confirmed', 'tentative'].includes(a.people.get(participant)?.status ?? ''));
      const meant = answered.length ? answered : open;
      const answersOther = chat.messages.slice(Math.max(segmentStart, index - 3), index)
        .some(q => /[?？]/u.test(q.text) && (asksDetail(q.text) ? answersDetail(m.text, q.text) : !missed));
      const nods = index !== segmentStart && /^(?:yes|yep|sure|haan|👍)$/u.test(normalized(m.text));
      if (segmentStart && !answersOther && !nods && meant.length) askAbout(meant.length === 1 ? meant[0]![0] : undefined);
      continue;
    }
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
    let verified = false;
    if (change) {
      const pair = pairedOffers(change, offers(), ids, positions);
      const prior = pair && activities.get(pair.from)?.people.get(participant);
      verified = !!pair && prior?.status === 'confirmed' && !prior.guests &&
        activities.has(pair.to) && !activities.get(pair.to)!.people.has(participant) &&
        rows.some(u => u.activityId === pair.to && u.status === 'confirmed') &&
        rows.every(u => !u.guests && (u.activityId === pair.to ? u.status === 'confirmed' :
          u.activityId === pair.from && u.status === 'cancelled'));
      if (pair && verified) {
        rows = [
          { id: m.id, activityId: pair.from, status: 'cancelled', guests: 0 },
          { id: m.id, activityId: pair.to, status: 'confirmed', guests: 0 },
        ];
      } else {
        const both = completeChange(change, rows, id => activities.has(id) ? byId.get(id) : undefined);
        const old = both && activities.get(both.from)!.people.get(participant);
        if (!both || (old && (old.status !== 'confirmed' || old.guests)) ||
            activities.get(both.to)!.people.get(participant)?.guests) {
          clarify('missing_link', name + ', which booking should change and which one should replace it?');
          continue;
        }
      }
    }
    if (!verified && !m.replyTo && rows.some(u => {
      if (!u.activityId || u.status === 'unclear' || !activities.has(u.activityId)) return false;
      // Other answers to the same invitation do not push it further away.
      const recent = (id: string) => positions.get(id)! >= segmentStart &&
        chat.messages.slice(positions.get(id)! + 1, index).filter(x => anchors.get(x.id)?.id !== id).length < 32;
      if (recent(u.activityId) || namesInvitation(m.text, byId.get(u.activityId)!.text)) return false;
      const previousId = activities.get(u.activityId)?.people.get(participant)?.evidence.at(-1);
      return !previousId || !recent(previousId);
    })) {
      const moves = ['cancelled', 'confirmed'].every(status => rows.some(u => u.status === status));
      clarify('missing_link', moves ? name + ', which booking should change and which one should replace it?' : undefined);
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
    const rival = chat.messages.slice(Math.max(index - 3, lastInvite + 1, segmentStart), index)
      .some(q => !activities.has(q.id) && !repeats.has(q.id) && answersDetail(m.text, q.text));
    // "Which bus should I get?" and "Me": is that one going, or needing a bus as well?
    const advice = !!previous && !breaks?.has(m.id) && !activities.has(previous.id) && ids.speakers.get(previous.id) !== participant &&
      /^(?:me|me too|main|main bhi|mein bhi)$/u.test(normalized(m.text)) &&
      /^(?:what|which|where|how)\b.*\b(?:should|shall|do|can|could) i\b.*[?？]/iu.test(previous.text.trim());
    const unsure = !rows[0]?.activityId || rows[0].status === 'unclear';
    // "Can anyone pick me up?", then "Dinner on Monday, who's free?" and "Me" right
    // after it: the last question is meant.
    const latest = rows.length === 1 ? rows[0]!.activityId ?? '' : '';
    const follows = activities.has(latest) &&
      chat.messages.slice(positions.get(latest)! + 1, index).every(x => anchors.get(x.id)?.id === latest);
    const choices = [...possibleInvites].filter(id => !follows || activities.has(id) || positions.get(id)! > positions.get(latest)!);
    if (bare && !m.replyTo && (choices.length !== 1 || !activities.size || rival || advice || (unsure && details))) {
      clarify('missing_link');
      continue;
    }
    if (bare && (rows.length > 1 || (linked && rows[0]?.activityId && rows[0].activityId !== linked &&
        rows[0].activityId !== m.replyTo))) {
      clarify('conflicting_link');
      continue;
    }
    if (half && !verified) {
      clarify('missing_link', name + ', which booking should change and which one should replace it?');
      continue;
    }
    // "In for both" and "cab and dinner please" need two rows.
    const only = rows.length === 1 && rows[0]!.status !== 'unclear' ? rows[0]!.activityId ?? '' : '';
    const others = activities.has(only) ? [...possibleInvites].filter(id => id !== only && activities.has(id) && positions.get(id)! < index &&
      (rows[0]!.status === 'cancelled' ? ['confirmed', 'tentative'].includes(activities.get(id)!.people.get(participant)?.status ?? '')
        : activities.get(id)!.people.get(participant)?.status !== rows[0]!.status)) : [];
    if (others.length && (severalEvents.test(m.text) || others.some(id => namesPair(m.text, byId.get(only)!, byId.get(id)!)))) {
      clarify('missing_link');
      continue;
    }
    const own = !direct && !!m.replyTo && ids.speakers.get(m.replyTo) === participant;
    const candidates = bare ? [threadReply(m, anchor, direct ? byId.get(direct) : undefined, own, rows[0])] : rows;
    for (const u of candidates) {
      const target = u?.activityId;
      const activity = target && activities.get(target);
      const status = u && statusFor(m, u, !!direct && target === direct);
      if (!target || !activity || !status || status === 'unclear') {
        askAbout(target ?? meant);
        continue;
      }
      if (target !== m.id && positions.get(target)! >= positions.get(m.id)!) {
        clarify('invalid_reference');
        continue;
      }
      const last = activity.people.get(participant);
      // Other answers to the same invitation do not push it further away.
      const asked = Math.max(positions.get(target)!, askedAgain.get(target) ?? 0);
      const talk = chat.messages.slice(asked + 1, index + 1).filter(x => anchors.get(x.id)?.id !== target).length;
      if (weakReply(m, ids.speakers.get(target) === participant, index - asked, talk)) {
        // A second "yes" changes nothing, so there is nothing to ask.
        if (!known(u)) clarify('missing_link', possibleInvites.size === 1 ? name + ', are you joining ' + activity.label + '?' : undefined, target);
        continue;
      }
      if (direct && direct !== target) {
        const grounded = rows.some(row => row.activityId === direct && row.status !== 'unclear');
        // A switch can echo a withdrawal already applied to the prior poll.
        // A redundant secondary row needs no new evidence or clarification.
        if (grounded && last?.status === status && last.guests === u.guests) continue;
        // "Switch me to Saturday" need not name the day that it replaces.
        const replaced = status === 'cancelled' && last?.status === 'confirmed' && distinct(swapWords(m.text).next, byId.get(direct)!, byId.get(target)!);
        if (!grounded || !(replaced || mentionsOther(m.text, byId.get(direct)!, byId.get(target)!))) {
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
      const invitation = byId.get(target)!.text;
      const said = plainAnswer(m.text, m.replyTo ? byId.get(m.replyTo)!.text : invitation);
      if ((said && said !== status) || (status !== 'tentative' && asksOnly(m.text)) ||
          (status === 'cancelled' ? onTheWay(m.text) || otherNo(m.text) : /\b(?:instead of me|in my place|meri jagah)\b/iu.test(m.text)) ||
          (status === 'confirmed' && /\bmushkil\b(?! nah?i)/iu.test(m.text))) {
        askAbout(target);
        continue;
      }
      let guests = status === 'confirmed'
        ? (rows.length === 1 ? guestCount(m.text, u.guests, invitation, last?.guests ?? 0) : u.guests) : 0;
      if (status === 'confirmed' && last?.status === 'confirmed' && guests < last.guests && !changesParty(m.text))
        guests = last.guests;
      const more = guests > (last?.guests ?? 0) && !m.replyTo && !mentionsParty(m.text, invitation);
      if (more || (status === 'confirmed' && !guests && namesCompanion(m.text, invitation, people)))
        clarify('unclear', name + ', how many places did you want to reserve, including yourself?', target);
      // The writer comes in any case. Only the number is open.
      if (more) continue;
      activity.people.set(participant, {
        participant, name, status, guests,
        evidence: [...new Set([...(last?.evidence ?? [target]), m.id])],
      });
      if (rows.length <= 1) anchors.set(m.id, { id: target, status });
    }
  }
  for (const [activityId, { label, people }] of activities) {
    for (const person of people.values()) {
      if (person.guests) questions.push({
        participant: person.participant, activityId, messageId: person.evidence.at(-1)!,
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
