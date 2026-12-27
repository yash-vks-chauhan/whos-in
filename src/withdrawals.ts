// Finds messages that take back an earlier answer, such as "Can't make it for
// dinner on Saturday, sorry". Typed days later without a reply, they are read in
// a window that does not show the invitation, so the model can miss them. This
// check reads English and Hinglish. It never changes an answer. It only picks
// messages for the organizer.
const list = (words: string) => new Set(words.split(' '));
const either = (...parts: string[]) => new RegExp('\\b(?:' + parts.join('|') + ')(?= |$)', 'u');

// Small talk, dates, common reasons and helping words. They name nobody.
const small = list(
  'sorry so ok okay hi hey hello guys all everyone team folks bro bhai yaar dude oh ah no nope yes yeah also please pls plz ' +
    'actually unfortunately sadly regretfully just really still again probably definitely sure then well both think guess afraid ' +
    'looks like seems need got gotta going want have had today tomorrow tonight now kal aaj weekend this next time after any more ' +
    'anymore either too for on at to in of am are will would can could may might be been do kar karo karna sick ill unwell fever ' +
    'busy stuck traffic last minute not feeling exam exams shift interview appointment doctor hospital',
);
const first = /^(?:i|me|we|us|main|mai|mein|hum|mera|mujhse|humse|im|ive|(?:i|we)'\w+)$/u;
const other =
  /^(?:he|she|it|they|you|u|who|that|these|those|nobody|someone|anyone|people|wo|woh|vo|ye|yeh|koi|tum|aap|\[\w+\]|.+'(?:s|re|ll|ve|d))$/u;
const owner = list('my our your his her their the mera meri mere uska uski');

// People also cancel, join and go to these.
const elsewhere = list(
  'office work college school class classes lecture lectures gym shop store market station airport hotel phone call calls meet ' +
    'meeting meetings zoom door gate home hometown bed sleep toilet group chat server network wifi flight flights train bus ' +
    'metro order orders subscription membership delivery tuition coaching mute speaker cash loan insurance decision',
);
const booking = '(?:seat|spot|place|slot|booking|reservation|rsvp|ticket|room|name)s?';
const event = new RegExp(
  '^(?:' + booking + '|party|event|trip|plans?|outing|function|meetup|gathering)$',
  'u',
);
// Words of an invitation that say nothing about its topic.
const general = list(
  "who who's what when where which how many anyone someone interested wants needs join joining come coming go let lets let's " +
    "know reply count confirm with and the you your our from that there here attend attending can't cannot not cancel skip out " +
    'seat seats spot spots slot slots place places ticket tickets name names book booking',
);

const cannot =
  "(?:(?:can|couldn|won|wouldn)'?t|cannot|not|unable|no longer|(?:neither|none) of us (?:can|will|is|are))" +
  '(?: (?:be|able|to|gonna|going|even|actually|really|longer))*';
const come = '(?:come|coming|make it|making it|join(?:ing)?|attend(?:ing)?|participat(?:e|ing)|be there)';
const never = '(?:nahi|nahin|nhi|nai)';
const verb = '(?:aa|ja|jaa|khel|join kar|attend kar)';
const absent = either(
  `${cannot} ${come}`,
  `(?:don'?t think|doubt) (?:i|we)(?:'?ll| can| will| would| could)?(?: be able to| be)? ${come}`,
  `${never} ${verb} (?:sakt[aei]|rah[aei]|pa+y?enge)`,
);
// "Make it work", "come up with", "not coming by car", "can't come before 8".
const otherUse =
  /^(?:up|across|home|back|online|early|earlier|late|later|alone|empty|without|properly|before|by|until|till|right now|rn|any (?!more)|work|load|stop|happen|better|clear|clearer|look|into|easier|through|last (?!minute))\b/u;
const release = either(
  '(?:count|leave|mark) (?:me|us|both of us)(?: both| all)? (?:out|absent)',
  '(?:take|strike|cross|scratch) (?:me|us|mine|(?:my|our) names?)(?: both| all)? off',
  '(?:remove|cancel|scratch|release) (?:me|us|mine|ours)',
  'drop (?:mine|ours|(?:me|us) from)',
  "don'?t (?:count|include|book|keep|save|reserve)(?: \\S+){0,3}? (?:me|us)(?! (?:out|yet))",
  `(?:remove|cancel|release|scratch|drop|give up|free up) (?:both |all )?(?:of )?(?:my|our)(?: \\S+){0,3}? ${booking}`,
  'give (?:away )?(?:my|our)(?: \\S+){0,2}? (?:seat|spot|place|slot|ticket)s?',
  '(?:mera|meri|hamara|hamari|mujhe|naam)(?: \\S+){0,2} (?:cancel(?! ho)|(?:hata|kaat) (?:do|de|dena|dijiye))',
);
// These verb forms always speak about the writer.
const myself = either(
  `(?:${never} ${verb}|${verb} ${never}) (?:pa+[uo]*ng[ai]|sakung[ai])`,
  `${never} j?a+[uo]*ng[ai]`,
);
// Clear when they stand alone or with the topic.
const short = either(
  "(?:i'?m|i am|we'?re|we are|main|mai|hum)(?: both| all)? out",
  '^out(?! now)',
  '(?:drop(?:ped|ping)?|back(?:ed|ing)?|pull(?:ed|ing)?|opt(?:ed|ing)?) out',
  'withdraw(?:ing|n)?',
  'bail(?:ing)?',
  "(?:'ll|will|to|gonna|gotta|must) (?:skip|miss|pass(?! (?:it|that)))",
  'skipping',
  'cancel(?:l?ing)?(?: on you)?',
  "(?:i|i've|have) cancell?ed",
  `${cannot} go`,
  'not going',
  `${never} ho pa+y?e?ga`,
);
// Clear only with the topic or the day of the event.
const tied = either(
  `${cannot} (?:make|do|play|help|cover|perform|host|need|free|available|possible)`,
  "don'?t need",
  'scratch',
  'no (?:\\S+ ){1,3}for me',
);
const kept = /\b(?:don'?t|do not|didn'?t|can'?t|cannot|never|not|won'?t|no need|mat)(?: \S+){0,2}$/u;

const wordsOf = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘`´]/gu, "'")
    .match(/[\p{L}\p{M}\p{N}'[\]]+/gu) ?? [];
const daysOf = (words: string[]) =>
  words.flatMap((w) => w.match(/^(?:mon|tue|wed|thu|fri|sat|sun)(?=(?:s|nes|rs?|ur)?(?:day)?s?$)/u) ?? []);

/** The statements of a message that hold cancellation words. Most messages have none. */
export function cancellations(text: string) {
  return text.split(/(?<=[.!?？])\s+|\n/u).flatMap((sentence) => {
    // Quoted words and "If it rains, I can't come" are no decision.
    if (/["“”]|^\W*(?:if|unless|agar)\b/iu.test(sentence)) return [];
    const parts = sentence
      .replace(/\b(?:me|i|main) (?:and|aur|&)(?: my| our)? \S+|\S+ (?:and|aur|&) (?:me|i|main)\b/giu, 'we')
      .split(
        /[,;()–—…]|:\s|\s-+\s|\.{2,}|\b(?:but|so|and|or|because|coz|cuz|cos|since|as|due to|lekin|par|aur|kyunki|isliye|hai)\b|\p{Extended_Pictographic}/iu,
      );
    // "Can't make Saturday, can we move it?" Only the last part is a question.
    if (/[?？]/u.test(sentence)) parts.pop();
    return parts
      .map((part) => wordsOf(part).join(' '))
      .filter(
        (part) =>
          !/\b(?:if|unless|agar|whether)\b/u.test(part) &&
          [absent, release, myself, short, tied].some((pattern) => pattern.test(part)),
      );
  });
}

/** Tells whether other messages are about the event of this invitation. */
export function topicOf(invitation: string) {
  const offer = wordsOf(invitation);
  // "Friday to Sunday" includes Saturday, so only a single day rules others out.
  const offered = new Set(daysOf(offer));
  const sameDay = (days: string[]) => offered.size !== 1 || days.some((day) => offered.has(day));
  const topic = offer.filter((w) => w.length > 2 && !small.has(w) && !general.has(w));
  const same = (a: string, b: string) => a.startsWith(b) || a.endsWith(b);
  const known = (w: string) => {
    const days = daysOf([w]);
    return days.length ? sameDay(days) : w.length > 2 && topic.some((t) => same(t, w) || same(w, t));
  };
  const foreign = (w: string) => elsewhere.has(w) && !known(w);

  /** Can the writer of this statement mean this event? */
  function cancelled(statement: string) {
    const words = statement.split(' ');
    const days = daysOf(words);
    if (days.length && !sameDay(days)) return false;
    const find = (pattern: RegExp) => {
      const found = statement.match(pattern);
      if (!found) return;
      const after = statement.slice(found.index! + found[0].length).trim();
      // What the phrase is about: "my flight ticket", "to the office today".
      const object = after
        .replace(
          /^(?:(?:to|for|from|of|at|on|in|the|an?|my|your|our|this|you|guys|all|today|tomorrow|now)(?: |$))+/u,
          '',
        )
        .split(' ')
        .slice(0, 3);
      const end = object.findIndex((w) => small.has(w));
      if ([...found[0].split(' '), ...(end < 0 ? object : object.slice(0, end))].some(foreign)) return;
      return { phrase: found[0], before: statement.slice(0, found.index).trim(), after };
    };
    // "Ravi can't come" and "my sister is not coming" are about somebody else.
    // In "mom is sick can't come" the first words are only the reason.
    const own = ({ phrase, before }: { phrase: string; before: string }) => {
      const said = before.split(' ').filter((w) => w && !small.has(w) && !known(w));
      const last = said.at(-1);
      if (!last || first.test(last)) return true;
      if (other.test(last)) return false;
      // Hindi puts the verb last: "main kal match nahi khel rahi".
      if (!/^(?:can|won|unable)/u.test(phrase))
        return phrase.startsWith('n') && /^(?:main|mai|hum) /u.test(before);
      return (
        (elsewhere.has(last) && !owner.has(said.at(-2) ?? '')) ||
        /\b(?:is|was|has|have|got)\b/u.test(before) ||
        (said.length > 2 && !said.slice(-3).some((w) => owner.has(w)))
      );
    };
    const gone = find(absent);
    if (gone && own(gone) && !otherUse.test(gone.after)) return true;
    const freed = find(release);
    if (freed && !kept.test(freed.before)) return true;
    if (myself.test(statement)) return !words.some(foreign);
    const related = words.some((w) => known(w) || event.test(w));
    const hint = find(short) ?? (related ? find(tied) : undefined);
    if (!hint || !own(hint) || kept.test(hint.before)) return false;
    // "I'm out", "I'll skip it", but not "I'm out of milk".
    const rest = hint.after.split(' ').filter((w) => w && !small.has(w) && !first.test(w));
    return related || (!/^of /u.test(hint.after) && rest.every((w) => /^(?:it|that|one)$/u.test(w)));
  }
  return { mentions: (text: string) => wordsOf(text).some(known), cancelled };
}
