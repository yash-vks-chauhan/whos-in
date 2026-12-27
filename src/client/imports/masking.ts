// Hides names, contacts and private numbers before a model reads a message. Dates, times and
// amounts stay readable, because the plan needs them. When in doubt a long number is hidden.

import { at, clean, clock, hideChains, hideNumbers, keep, restore, rule, showsContact } from '../../numbers.js';

/** Somebody whose names are known. Without an alias (P1, P2) the name becomes [name]. */
type Person = { labels: string[]; alias?: string };

// People save contacts as "Rahul Cab", "Ravi T" or "Neha No 2". Hiding such words changed
// other messages: "can't" lost its "t" and a "no" became a "yes". These always stay readable.
const everyday = new Set(
  `i a u an the this that these those some any each every all both either neither none another other same
  such only own me my mine myself you your yours yourself he him his she her hers it its we us our ours
  they them their who whom whose which what when where why how am is are was were be been being do does
  did done dont have has had having can cant cannot could wont would shall should may might must need
  needs want wants let lets go goes going gone went get gets got come comes coming came take takes took
  taking give gives gave make makes made see seen say says said tell told re ve ll know think ask asked
  keep put find bring buy book booked booking pay pays paid paying send sent call calls called join
  joins joining joined leave leaves leaving left meet meeting stay reach start stop wait check confirm
  confirmed cancel cancelled drop add count reply vote share split drive driving ride walk run play eat
  drink sleep work working try use help show look like love yes yeah yep yup yea ya no nope nah not
  skip skipping skipped pass attend attending attended interested available unavailable sick unwell ill prefer
  aaunga aaungi aayenge jaunga jaungi paunga paungi pakka zaroor bilkul yupp unable agreed perfect sounds noted
  chalega tentative absolutely probably hopefully unfortunately actually exactly awesome cool super lovely
  congrats congratulations welcome received reached waiting never ok okay fine sure maybe perhaps definitely in out on off up down and or but if so as at by for
  from of to with without into over under than then there here near around about after before between
  during until till since because also too again already always ever just still yet now later soon early
  late once twice very really quite even else instead together away back inside outside per via plus
  more most less few many much thanks thank please pls sorry hi hello hey bye good great nice best
  better bad new old big small free busy open ready extra main full half one two three four five six
  seven eight nine ten first last next today tomorrow tonight yesterday day days night nights morning
  noon afternoon evening midnight week weeks weekend month months year years hour hours hr hrs minute
  minutes min mins pm km kg monday tuesday wednesday thursday friday saturday sunday mon tue tues wed
  thu thur thurs fri sat sun january february march april june july august september october november
  december jan feb mar apr jun jul aug sep sept oct nov dec breakfast brunch lunch dinner supper snacks
  tea coffee drinks food veg party badminton cricket football tennis yoga music dance birthday wedding
  anniversary holiday event match game movie concert trek hike trip tour tours travel travels plan plans
  group diwali holi eid christmas xmas cab cabs taxi car bus train flight auto bike boat ferry van
  driver uber hotel hostel villa resort room rooms flat house home beach hill hills lake river park
  airport station gate road street office bank shop store market mall cafe restaurant bar club gym
  school college hospital clinic ticket tickets seat seats bed table ac wifi cost price total money cash
  card advance payment upi gpay paytm phonepe rs inr usd rupees rupee rupaye lakh crore link id otp pin
  code number nos phone mobile whatsapp google zoom list team class guide manager agent owner host guest
  guests member user friend friends family people person everyone anyone someone couple kids personal
  official business service support customer care admin cook maid doctor lawyer plumber electrician
  landlord neighbour neighbor colleague roommate trainer coach teacher tutor photographer dj city town
  village north south east west goa delhi mumbai pune bangalore bengaluru chennai kolkata hyderabad
  jaipur manali india mr mrs ms miss sir madam dr prof uncle aunty auntie aunt bro brother sis sister
  mom mum mummy mother dad papa daddy father wife husband son daughter cousin bhai bhaiya didi ji sahab
  saab boss dost yaar chacha chachi mama mami masi bua nana nani dada dadi aaj kal ab baad pehle
  subah shaam sham raat din haan han ha na nahi nahin nhi mat ho hai hain hu hun hoon tha thi hoga raha
  rahe rahi gaya gaye gayi kar karo karna karke kiya kya kyu kyun kab kahan kaha kidhar kaun kaise kitna
  kitne ka ke ki ko ne se mein mai mujhe mera meri mere hum tum tu tera aap apna ye yeh wo woh isko usko
  sab koi kuch log bhi toh aur par pe tak wala wale wali chalo aa aao aana jao jaunga de dedo le lo liya
  bolo bhej bheja bhejo diye paisa paise theek thik accha acha bas sahi ek teen char al el la da del der
  den di du von को ने से का के की में है और भी name names change changed created added removed message
  messages insta instagram facebook telegram airtel jio batch jr sr senior junior flatmate floor wing
  block sector society apartment tower`.split(/\s+/u),
);
// Everyday words that are also common names. Hide them only when they are written like a name.
const doubtful = new Set(
  `aarti abhi angel art arti baby bill black brown chase cherry daisy dawn dena diya don eve faith frank gold
  grace grant gray green grey guy happy honey hope ivy jack jana jo joy khushi king lena lily long lucky
  man mark max miles ola olive pat pearl penny pooja prince puja queen rich rose ruby sandy silver sky
  star sue summer sunny violet white will winter young`.split(/\s+/u),
);
// Everyday words that are also first names. The preview asks about "April" if there is an April Jones.
const alsoNames = new Set('abhi april may june july august jan mai al di karna nana nani'.split(' '));
// "Priya's mom" and "Aman & Neha" name somebody else too, so only the whole label stands for the sender.
const relation = new RegExp(
  '[&+/]|\\b(?:and|mom|mum|mummy|mother|dad|papa|daddy|father|wife|husband|son|daughter|cousin|brother|sister|' +
    'friends?|guests?)\\b',
  'iu',
);
// "Palolem Beach" and "Hotel Priya" are places, so nobody knows if the person is meant.
const place =
  '(?:beach|hotel|hostel|villa|resort|cafe|restaurant|bar|club|shop|store|mall|market|road|street|nagar|colony|' +
  'park|hills?|lake|school|college|hospital|clinic|station|airport|apartments?|tower)';
const placeBefore = new RegExp(`(?<!\\p{L})${place} $`, 'iu');
const placeAfter = new RegExp(`^ ${place}(?!\\p{L})`, 'iu');
// "Rahuls share", "Rahulbhai", "Nehaji"
const ending = /^(?:(.{4,})s|(.{2,}?)(?:bhai|bhaiya|ji|ben|didi|sir))$/u;
// Chats that were made anonymous before call everybody P1, P2 and so on.
const code = /^p\d{1,4}$/iu;

// The marks that are already in the text are no names. "P2" is one only in an anonymous chat.
const token = /\[(?:link|contact|handle|redacted)\]|(?<![\p{L}\d])[Pp]\d{1,4}(?![\p{L}\d])|[\p{L}\p{M}]+/gu;
const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{M}]+/gu) ?? [];
const keyOf = (words: string[]) => words.join(' ').toLowerCase();
const isName = (word: string) => word.length > 1 && !everyday.has(word.toLowerCase());
const isCapital = (word = '') => /^\p{Lu}/u.test(word);
const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');
// "Rahul Mehta" is also called "Rahul". Everyday words before the first real name do not count.
function namesIn(words: string[]) {
  const first = words.findIndex(isName);
  return words.flatMap((word, n) => (isName(word) ? [words.slice(first, n + 1)] : []));
}

// Words of a sentence, not the name of a mailbox or a site: "tickets", "check-in", "can't", "8", "7pm".
const isWord = (text: string) =>
  /\p{L}['’](?:s|t|m|d|re|ve|ll)$|^\d+(?:[.:]\d+)*(?:[ap]m|st|nd|rd|th)?$/iu.test(text) ||
  text
    .toLowerCase()
    .replace(/\.+$/u, '')
    .split('-')
    .every((word) => everyday.has(word) || everyday.has(word.replace(/s$/u, '')));

// "asha@example.com" and "asha@okaxis", also "asha @ okaxis"
const account = "(?<![\\p{L}\\p{M}\\d_.+'’-])([\\p{L}\\p{M}\\d_.+'’-]+)";
const contact = rule(
  // "98765 43210@ybl" has a space inside the number.
  `(?:(?<![\\p{L}\\p{Sc}\\d.,])(?:\\d{2,5}[ -]){1,2}(?=\\d{3,7}@))?${account}(?:${at}[\\p{L}\\p{M}\\d_.-]+|\\s+@\\s+(?:ok(?:axis|sbi|icici|hdfcbank)|[aiy]bl|axl|upi|paytm)(?!\\p{L}))`,
);
// "asha(at)gmail.com", "asha @ gmail . com" and "asha at gmail dot com". A full stop with a space only behind it
// ends a sentence: "Badminton at Phoenix. Net is broken". Phones add one in "asha at gmail. com".
const dot = '\\.(?!\\s)|\\.\\s+(?=com?(?!\\p{L}))|\\s+dot\\s+|\\s*[([]\\s*dot\\s*[)\\]]\\s*';
const host = (stop: string) => `([\\p{L}\\d-]+)(?:${stop})(com|org|net|co\\.? ?in)(?!\\p{L})(?:\\/[^\\s]*)?`;
const spelled = [
  rule(`${account}(\\s*(?:@|[([]\\s*at\\s*[)\\]])\\s*)${host(dot + '|\\s+\\.\\s*')}`),
  rule(`${account}(\\s+at\\s+)${host(dot)}`),
];

const domain = "(?<![\\p{L}\\d'’-]|[\\p{L}\\d'’-]\\.)((?:[\\p{L}\\d'’-]+\\.)*)([\\p{L}\\d'’-]+)\\.";
const site = rule(
  `${domain}(com|org|net|edu|gov|io|gl|ly|xyz|(?:co|org|ac|gov)\\.\\p{L}{2})(?![\\p{L}\\d])(\\/[^\\s]*)?`,
);
const path = new RegExp(domain + '(\\p{Ll}{2,}|\\p{Lu}{2,})\\/([^\\s]*)', 'gu');

// "Great.Net cost 500" goes on with the next sentence.
const goesOn = (word: string, ending: string) =>
  /^(?:net|org)$/iu.test(ending) && (/^\p{Lu}\p{Ll}/u.test(ending) || everyday.has(word.toLowerCase()));
// Links whose name is also a word: "about.me/asha", "telegram.me/asha", "uber.app.link/x".
const named = /(?:^|\.)(?:about\.me|zoom\.us|instagr\.am|[^.]+\.(?:app|link|page|site))$/iu;
const apps = /^(?:whatsapp|google|zoom|insta(?:gram)?|facebook|telegram|uber|airtel|jio|gpay|paytm|phonepe|cash)$/iu;
const webEnding =
  /^(?:com|org|net|edu|gov|int|info|biz|app|link|page|site|shop|store|club|live|xyz|dev|blog|online|tech|space|world|events?|bar|pub|cafe|menu|pro|top|fun|bio|chat|zone|cloud|digital|social|studio|agency|email|web|website|wedding|love|restaurant)$/u;
// "7pm" and "25th" can be a choice too.
const short = /(?<![\p{L}\d])\d\d?(?:[ap]m|st|nd|rd|th)?(?![\p{L}\d])/giu;
// "Count me in.sat/sun", "8.veg/nonveg" and "works.Saturday/Sunday" are two choices behind a full stop without a
// space. "t.me/x9Kd" has an address behind the slash, and "insider.in/goa" the name of a site before the full stop.
function isChoice(before: string, word: string, first: string, rest: string) {
  const [name, option] = [word.replace(/^['’]+/u, ''), first.toLowerCase()];
  if (named.test(before + name + '.' + first)) return false;
  if (/[\d_=$@]|\p{Ll}\p{Lu}/u.test(rest.replace(short, ''))) return false;
  // "I will.me/my wife", "8 p.m.sat/sun"
  const sentence =
    (isWord(name) && !apps.test(name)) ||
    /^(?:will|may)$/iu.test(name) ||
    // "Attending.me/wife", "main aaunga.me/wife"
    /(?:ing|ed|[ai]ble|ng[aei])$/iu.test(name) ||
    (name.length === 1 && /(?:^|\.)\p{L}\.$/u.test(before));
  // Only some longer endings belong to sites: "skip.fever/cold" is a sentence, "olive.cafe/menu" is a link.
  if (option.length > 2) return sentence || !webEnding.test(option);
  // Two letters are mostly a country: "insider.in/goa", "phon.pe/abc". "We can go.or/not" is no link.
  const country = !/^(?:or|we|he|on|if|ok|by)$/u.test(option);
  return everyday.has(option) && (sentence || !country || /^(?:my|you|us|them|out|for|from)\b/iu.test(rest));
}
const hidePaths = (text: string): string =>
  text.replace(path, (all: string, before: string, word: string, first: string, rest: string) =>
    isChoice(before, word, first, rest) ? all.slice(0, all.length - rest.length) + hidePaths(rest) : '[link]',
  );

function hideContacts(text: string) {
  text = text.replace(/(?:(?:https?|ftp):\/\/|www\.)[^\s]+/giu, '[link]').replace(contact, '[contact]');
  // "Book your tickets at bookmyshow.com" names a site and no mailbox.
  for (const pattern of spelled)
    text = text.replace(pattern, (all: string, name: string, gap: string, word: string, ending: string) => {
      if (all.includes(word + '.' + ending) && goesOn(word, ending)) return all;
      return isWord(name) && !/[([]/u.test(gap) ? name + gap + '[link]' : '[contact]';
    });
  text = text.replace(site, (all: string, _: string, word: string, ending: string, rest?: string) =>
    !rest && goesOn(word, ending) ? all : '[link]',
  );
  return hidePaths(text);
}

// "@Priya Sharma" is one mention. In "@Priya Can’t come" the next sentence follows.
const mention = new RegExp(
  at +
    `(?!${clock}(?!\\d))(?:~ ?)?([\\p{L}\\p{M}\\d_.-]*[\\p{L}\\p{M}\\d_]` +
    "(?: \\p{Lu}[\\p{L}\\p{M}]+(?![\\p{L}\\p{M}]|['’](?:t|s|m|d|re|ve|ll)(?!\\p{L})))*)",
  'gu',
);

/**
 * Returns a function that masks one message. Writers of the selection become P1, P2 and so on, so
 * "I paid Rahul" still says who got the money. Everybody else, and a name that could mean two
 * people, becomes [name].
 */
export function masker(people: Person[], phrases: string[]) {
  // Who a name can stand for. '' means somebody unknown, for example any person with this surname.
  const owners = new Map<string, Set<string>>();
  const add = (words: string[], owner: string) => {
    for (const key of [keyOf(words), keyOf([words.join('')])])
      owners.set(key, (owners.get(key) ?? new Set()).add(owner));
  };
  const relatives: string[] = [];
  const firstNames = new Set<string>();
  const written = new Set<string>();
  let coded = false;
  for (const { labels, alias = '' } of people)
    for (const label of labels.map((text) => clean(text).trim())) {
      const words = wordsOf(label);
      const names = words.filter(isName);
      if (code.test(label)) {
        coded = true;
        owners.set(label.toLowerCase(), new Set([alias]));
      } else if (!names.length || relation.test(label)) {
        if (words.length > 1) add(words, alias);
        written.add(words.join(' '));
        relatives.push(...names);
      } else {
        // "Goa Taxi Ramesh K Rao" is Ramesh, Ramesh Rao or Ramesh K Rao. "Rao" alone can be anybody.
        firstNames.add(keyOf([names[0]!]));
        for (const name of namesIn(words)) [name, name.filter(isName)].forEach((name) => add(name, alias));
        for (const [n, word] of words.entries()) {
          if (!isName(word) || word === names[0]) continue;
          add([word], '');
          // D'Souza
          if (words[n - 1]?.length === 1) add(words.slice(n - 1, n + 1), '');
        }
      }
    }
  for (const name of relatives) if (!owners.has(keyOf([name]))) add([name], '');
  const longest = Math.max(1, ...[...owners.keys()].map((key) => key.split(' ').length));

  const hideNames = (text: string, aliases: boolean) => {
    const found = [...text.matchAll(token)].map(({ 0: word, index: from }) => ({
      word,
      from,
      to: from + word.length,
    }));
    let out = '';
    let done = 0;
    for (let i = 0; i < found.length; i++) {
      // The longest known name that starts here.
      let size = coded && code.test(found[i]!.word) ? 1 : 0;
      for (let n = 1; n <= longest && i + n <= found.length; n++) {
        const gap = n > 1 ? text.slice(found[i + n - 2]!.to, found[i + n - 1]!.from) : ' ';
        if (!/^(?:[ ._'’-]|\. )$/u.test(gap)) break;
        if (owners.has(keyOf(found.slice(i, i + n).map((f) => f.word)))) size = n;
      }
      if (!size) {
        const [, one, two] = ending.exec(keyOf([found[i]!.word])) ?? [];
        const stem = one ?? two;
        if (!stem || !firstNames.has(stem) || doubtful.has(stem)) continue;
        out += text.slice(done, found[i]!.from) + '[name]';
        done = found[i]!.to;
        continue;
      }
      const words = found.slice(i, i + size).map((f) => f.word);
      const before = text.slice(0, found[i]!.from);
      const after = text.slice(found[i + size - 1]!.to);
      const mentioned = before.endsWith('@');
      if (!mentioned) {
        // "Don't" is not Don.
        if (/^['’]t(?!\p{L})/u.test(after)) continue;
        if (doubtful.has(keyOf(words)) && !looksLikeName(before, words[0]!, after)) continue;
        // A contact called "Sunday Brunch" does not hide "the Sunday brunch".
        if (!words.some(isName) && !written.has(words.join(' '))) continue;
      }
      // "Rahul Verma" is not the Rahul we know. "rahul_99" is an account name.
      const other = after.match(/^ (\p{Lu}[\p{L}\p{M}]+)(?![\p{L}\p{M}]|['’](?:t|m|d|re|ve|ll)(?!\p{L}))/u)?.[1];
      const exact =
        !(other && isName(other)) &&
        !(/[\d_]$/u.test(before) || /^[\d_]/u.test(after)) &&
        !(placeBefore.test(before) || placeAfter.test(after));
      const [owner, another] = owners.get(keyOf(words)) ?? [];
      const known = aliases && exact && owner && another === undefined;
      out += text.slice(done, found[i]!.from - (mentioned && !known ? 1 : 0)) + (known ? keep(owner) : '[name]');
      i += size - 1;
      done = found[i]!.to;
    }
    return out + text.slice(done);
  };

  // Hiding "May" must not change "Maybe". A longer phrase is also found inside a word: "Rahuls".
  const whole = (phrase: string) =>
    /^[\p{L}\p{M}\d]+$/u.test(phrase) &&
    (phrase.length < 5 || everyday.has(phrase.toLowerCase()) || doubtful.has(phrase.toLowerCase()));
  const edge = '[\\p{L}\\p{M}\\d]';
  const extra = phrases
    .map((phrase) => clean(phrase))
    .sort((a, b) => b.length - a.length)
    .map((phrase) =>
      whole(phrase.trim()) ? `(?<!${edge})${literal(phrase)}(?!${edge})` : literal(phrase),
    );
  const manual = extra.length ? rule(extra.join('|')) : undefined;
  return (raw: string) => {
    let text = clean(raw);
    if (manual) text = text.replace(manual, '[redacted]');
    text = hideContacts(text).replace(mention, (_, name: string) => {
      const words = name.split(' ');
      let size = words.length;
      while (size > 1 && !owners.has(keyOf(words.slice(0, size)))) size--;
      // Known people are handled with the other names. "@Rahul Verma" is not the Rahul we know. The words behind him
      // stay, because they can be an answer: "@Rahul Unable to come".
      const known = owners.has(keyOf(words.slice(0, size)));
      if (known && !isName(words[size] ?? '')) return '@' + name;
      if (known) return ['[handle]', ...words.slice(size)].join(' ');
      while (words[1] && isName(words[1])) words.splice(1, 1);
      return ['[handle]', ...words.slice(1)].join(' ');
    });
    // "Parking P2" is a place. The page and the model read P2 as the alias of a person.
    if (!coded) text = text.replace(/\b(p)(\d{1,4})\b/giu, '$1-$2');
    // Lists of names and answers that are only a name are nobody's own reply. The roster finds
    // them by the [name] mark.
    const aliased = hideNames(text, true);
    const rest = aliased.replace(/P[\ue000-\ue009]+|\[\w+\]/gu, '');
    const list = text.trim().split(/\n\s*/u).length > 2 || !/\p{L}/u.test(rest);
    const masked = restore(hideNumbers(list ? hideNames(text, false) : aliased));
    // The server refuses ten digits in a row, also in "1,500 + 250 + 2027". It has to accept every masked text.
    return showsContact(masked) ? hideChains(masked) : masked;
  };
}

// "Ask Will" and "with Rose" mean people. "Will you come?" and "the White house" do not.
function looksLikeName(before: string, word: string, after: string) {
  const previous = before.match(/([\p{L}\p{M}]+)([ ,]+)$/u);
  if (!isCapital(word) || !previous) return false;
  if (/^(?:the|an?|this|that|very|so|too|is)$/iu.test(previous[1]!)) return false;
  if (isCapital(previous[1]) && isName(previous[1]!) && !previous[2]!.includes(',')) return false;
  return !isCapital(after.match(/^ ([\p{L}\p{M}]+)/u)?.[1]?.replace(/^(?:rs|inr|usd)$/iu, ''));
}

/** Names of known people that are still readable, because they are also a common word. */
export function readableNames(labels: string[], texts: string[]) {
  const names = new Set(
    labels
      .map((label) => wordsOf(clean(label)))
      .flatMap((words) =>
        words.length > 1
          ? words.filter((word, n) => isName(word) || (!n && alsoNames.has(word.toLowerCase())))
          : words,
      )
      .map((word) => word.toLowerCase()),
  );
  // Scripts without capitals, such as Hindi, count too.
  const found = new Map<string, string>();
  for (const word of texts.flatMap(wordsOf)) {
    const key = word.toLowerCase();
    const small = !/^[^\p{Ll}]./u.test(word);
    if (names.has(key) && !found.has(key) && (!small || (doubtful.has(key) && !alsoNames.has(key))))
      found.set(key, word);
  }
  return [...found.values()];
}
