import { isExportedPoll } from '../src/whatsapp.js';
import type { Chat } from '../src/chat.js';

// Fixed categories only. Never interpolate text, dates, numbers, hashes,
// names, existing IDs or other substrings from the original export.
const flags: [string, RegExp][] = [
  [
    'ask',
    /[?？]|\b(?:what|where|why|who|when|how|anyone|anybody|kaun|kon|kya|kab|kidhar|kaha|kitne|kitna)\b/u,
  ],
  [
    'ask-group',
    /\b(?:who(?:'s| is| all)?|anyone|anybody|any one|kaun|kon|koi|sab log|everyone|all those|interested people)\b/u,
  ],
  [
    'signup',
    /\b(?:sign.?up|rsvp|add your name|put your name|drop (?:a|your)|reply with|names? for|comment below|respond by|interested|register|confirm your|vote for|attendance list|fill (?:this|the) form)\b/u,
  ],
  [
    'attend',
    /\b(?:join(?:ing)?|play(?:ing)?|attend(?:ing)?|coming|come|going|go|in for|show up|up for|participate|participating|gather|meet|aayega|aaoge|aayenge|aare|aye|aa rahe|aana|aau|chaloge|chale|chalo|jaana|jaa rahe|jara|khelega|khelenge|khelne|khelna)\b/u,
  ],
  ['want', /\b(?:wants?|needs?|willing|available|free|interested|up for|down for|ready|chahiye)\b/u],
  [
    'seat',
    /\b(?:book(?:ed|ing)?|ticket[s]?|spot[s]?|places?|seats?|slots?|vacanc(?:y|ies)|room[s]?|registrations?|reservations?|reserve)\b/u,
  ],
  [
    'travel',
    /\b(?:carpool|cabs?|taxis?|uber|ride|trip|outing|travel|flights?|bus|train|bikes?|cars?|lift|airport|station|drop off|pickup)\b/u,
  ],
  [
    'game',
    /\b(?:game|football|team|sport|cricket|badminton|swimming|gym|match|ground|turf|tournament|basketball|volleyball|tennis)\b/u,
  ],
  ['food', /\b(?:lunch|dinner|breakfast|food|meal|coffee|chai|eat|party|dining|cafe|khana)\b/u],
  [
    'event',
    /\b(?:plans?|events?|meetup|meeting|hangout|movie|picnic|concert|rehearsal|session|camp|workshop|practice|practice session|get together|birthday party|fest|trek|wedding|outing|reunion|functions?)\b/u,
  ],
  [
    'schedule',
    /\b(?:today|tomorrow|tonight|sunday|monday|tuesday|wednesday|thursday|friday|saturday|sat|sun|weekend|next week|aaj|kal|shaam|subah|evening|morning|night|time|baje|date|when|kab|kitne|[0-9]{1,2}(?::\d\d)?\s*(?:pm|am))\b/u,
  ],
  [
    'opt-in',
    /\b(?:i(?:'m| am) (?:in|coming|joining|attending|going|interested|available|down|up for)|i (?:can|will|shall) (?:make it|attend|go|join|come|play)|i'll (?:come|join|be there|play|go|attend)|count me (?:in|for)|add me|book me|put me down|sign me up|coming for sure|i want to (?:come|join|play)|main bhi|mai bhi|mein bhi|aaunga|aunga|aaungi|jaunga|jaungi|i am also coming|me too)\b|^(?:me|in|coming|yes i am|will join|i'm down|main|mai|mein|interested)[.! ]*$/u,
  ],
  ['self', /\b(?:i|me|my|im|mai|main|mein|mujhe|we|us|mera|hum)\b/u],
  ['affirm', /^(?:yes|ok|okay|haan?|haa+|yep|yup|yeah|sure|ha+|done|👍|✅)(?:\b|$)/u],
  [
    'decline',
    /\b(?:can't make|won't (?:join|come|attend|make)|can't (?:attend|come|join)|not (?:coming|joining|available|going|attending|in)|unable to|drop (?:me|out)|count me out|remove (?:me|my)|cancel(?:led)?|backing out|skip|pull out|nahi aa|nhi aa)\b|^(?:out|no|nope|na|nahi|nhi)[.! ]*$/u,
  ],
  ['negative', /\b(?:no|not|never|can't|won't|don't|cannot|nahi|nahin|nhi|mat|bina)\b/u],
  [
    'uncertain',
    /\b(?:if|maybe|perhaps|might|not sure|possibly|pending|tentative|depends|shayad|let you know|confirmation pending|will confirm|unless)\b/u,
  ],
  [
    'guest',
    /\b(?:guests?|my friend|bringing|bring my|two of us|plus one|both of us|with me|including me|extra seat)\b|\+\s*[1-9]\b/u,
  ],
  [
    'social',
    /\b(?:wish|congrats|congratulations|birthday|happy|hbd|good morning|good night|thank|thanks|thx|welcome)\b/u,
  ],
  ['forward', /\b(?:forwarded|message from|reminder|on behalf of|dear students|dear all)\b/u],
];
export function tags(text: string): string {
  const t = text.normalize('NFKC').trim().toLowerCase().replaceAll('’', "'").replace(/\s+/gu, ' ');
  const tags = flags.filter(([, expression]) => expression.test(t)).map(([label]) => label);
  if (isExportedPoll(text)) tags.unshift('anonymous-poll');
  return tags.join(' ') || 'other';
}
export function signalChat(source: Chat): Chat {
  const aliases = new Map<string, string>();
  return {
    messages: source.messages.map((m, i) => {
      const key = m.participantId ?? m.author;
      if (!aliases.has(key)) aliases.set(key, 'P' + (aliases.size + 1));
      const name = aliases.get(key)!;
      return {
        id: 'm' + String(i + 1).padStart(3, '0'),
        author: name,
        participantId: name,
        text: tags(m.text),
      };
    }),
  };
}
export const signalInstructions =
  'The evidence contains only locally derived, unordered categories per message. There are no original quotes or dates. Use only ask-group or signup with an activity or explicit participation request as invitations. anonymous-poll may be an invitation but never counts as a vote. A schedule, social post, forwarded notice or question alone is not an invitation. No attendance inferred from self, affirm, want, ask, guest or attend alone. Require clear opt-in or decline and an unambiguous previous invitation. Never assign guests from a category. If unsupported, emit no update. Use only earlier invitation IDs and do not use the invitation row as its own reply. Prefer empty arrays over guesses. The word other describes an unclassified row, not an invitation. This is an evaluation, no real actions.';
export const focusedInstructions =
  'This is a short exchange flagged for a second reading. An ask about a specific activity (game, travel, event, seat, or food) followed immediately by two or more independent opt-in or decline messages may be a signup even without ask-group. Evaluate each reply separately. Include the source of the original question. Keep suggestions provisional.';
