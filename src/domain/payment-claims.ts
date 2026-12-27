import { resolveIdentity, type Chat } from '../chat.js';

type Reason =
  | 'unclear_sender'
  | 'unclear_recipient'
  | 'different_recipients'
  | 'unclear_context'
  | 'different_context'
  | 'unknown_source'
  | 'same_source';
export type PaymentClaim = {
  participant: string;
  recipient?: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  amount: number;
  sources: string[];
  review: boolean;
  reason?: Reason;
};

const platforms = new Set(['whatsapp', 'telegram', 'instagram', 'messenger', 'paste', 'screenshot']);
const currencies: Record<PaymentClaim['currency'], string> = {
  INR: '₹|rs\\.?|inr|rupees?|rupaye?|\\/[-=]',
  USD: '\\$|usd|dollars?',
  EUR: '€|eur|euros?',
  GBP: '£|gbp|pounds?',
};
// "₹1.2 lakh" is 1,20,000. The keys are the number of zeros.
const scales = { 2: 'hundred', 3: 'k|thousand|hazaa?r', 5: 'la(?:kh|c)s?|l', 6: 'million', 7: 'crores?|cr' };
const keyOf = <K extends string | number>(table: Record<K, string>, text: string) =>
  (Object.keys(table) as `${K}`[]).find((key) => new RegExp(`^(?:${table[key as K]})$`, 'u').test(text));
const any = (words: string, flags = 'u') =>
  new RegExp(`(?<![\\p{L}\\p{M}])(?:${words})(?![\\p{L}\\p{M}])`, flags);

const unit = Object.values(currencies).join('|');
const number = `(\\d+(?:,\\d+)*(?:\\.\\d+)?)(?:\\s*(${Object.values(scales).join('|')})(?!\\p{L}))?`;
const price = new RegExp(
  // "Paid₹1200" is fine, but "A$1200" is another currency.
  `(?:((?<![\\d.,-])₹|(?<![\\p{L}\\d.,-])(?:${unit}))\\s*${number}(?:\\s*(?:\\/[-=]|inr|rs\\.?))?|` +
    `(?<![\\p{L}\\p{Sc}\\d.,-])${number}\\s*(${unit}))(?![\\p{L}\\d]|[.,]\\d)`,
  'gu',
);
// Currencies that this reader does not know: "AED 200", "500 baht".
const foreign =
  '(?:aed|dirhams?|sgd|aud|cad|thb|baht|npr|lkr|bdt|myr|ringgit|idr|rupiah|vnd|dong|jpy|yen|chf|cny|yuan|hkd|sar|qar|omr|kwd|bhd|nzd|' +
  'zar|try|lira|euro?s? cents?)';
const bare = new RegExp(
  `(?<![\\p{L}\\p{Sc}\\d.,:/-]|(?<!\\p{L})${foreign}\\.? ?)${number}(?![\\p{L}\\d:/%-]|[.,]\\d| ?${foreign}(?!\\p{L}))`,
  'gu',
);
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');

const upi = 'g ?pay|google ?pay|upi|paytm|phone ?pe|bhim';
const ways =
  `${upi}|neft|imps|cash|cheque|online(?! book)|net ?banking|bank(?: transfer)?|amazon ?pay|cred|venmo|zelle|paypal|` +
  'revolut|(?:(?:credit|debit|hdfc|icici|sbi|axis|kotak|bajaj|idfc|visa|rupay|amex) )?card';
const days = 'today|yesterday|last night|this (?:morning|afternoon|evening)';
const details = any(`${ways}|${days}`, 'gu');
// Signs and words that change nothing: "Paid ₹1200 by card just now, please check".
const marks =
  '(?![❌✖❎🚫⛔⏳⌛❓❔🤔🙃😜😂🤣])\\p{Extended_Pictographic}|[\\u{1f3fb}-\\u{1f3ff}\\ufe0f\\u200d:=()]|' +
  '(?<!\\S)[*_]+|[*_]+(?!\\S)|(?<!\\S)[-–—](?!\\S)';
const noise = new RegExp(
  marks +
    '|' +
    any(
      `(?:(?:by|via|on|through|using|in|with|from) (?:my )?)?(?:${ways})|${days}|already|just|now|only|` +
        // "Confirm kar diya" says that something was confirmed, not paid.
        '(?:check|confirm) kar (?:diy[ae]|di|liy[ae]|li|chuk[aei])|' +
        '(?:(?:please|pls|plz|kindly|do) )?(?:check|confirm)(?: once| karo?(?: lo| le| lena| do| dena)?)?|' +
        'thanks|thank you|' +
        'from my (?:side|end|account)|hai|hain|hu|hun|hoon',
    ).source,
  'gu',
);
const symbols = new RegExp(marks, 'gu');
const hindi = '(?:bhej|de|daal|dal) (?:diy[ae]|di|chuk[aei])|bhej[ae]|(?<!kar )diy[ae]';
const english =
  'pa(?:id|yed)|sent|transferr?ed|settled(?: up)?(?! (?:on|at|for) ¤)|cleared|deposited|gave|given|g ?paye?d';
// An earlier debt can be the reason, so the organizer checks these.
const repaid = any('repaid|reimbursed|handed');
const done = any(`${english}|${repaid.source}|${hindi}`);
// "UPI done" and "payment kar diya" are payments. "Booking done" is not.
const ready = 'done|made|completed?|successful|kar (?:diy[ae]|di|chuk[aei])|kiy[ae]|ho ?gay[aei]';
const finished = any(ready);
const transfer = any(`${ways}|payments?|pay|transfer|send(?= ki| kar)|jama(?= kar)|pais[ae]`);
const rupees = any(`${upi}|g ?paye?d|pais[ae]|${hindi}|(?:payments?|transfer|pay|send) (?:${ready})`);
const dues =
  '(?:payments?|transfer|advance|deposit|security|token|rent|share|hiss[ae]|contribution|kist|emi|balance|amount|' +
  'fees?|pais[ae])';
// "Sent the ₹1200 ticket" and "₹1200 ka bill bhej diya": a paper was sent, no money.
const paper = '(?:bill|invoice|receipt|quote|link|qr|tickets?|screenshot|menu)';
const posted = '(?:sent|bhej (?:diy[ae]|di)|bhej[ae]|send kar diy[ae])';
// Nothing but the paper itself was sent: "sent ₹1200 to Rahul (tickets)" and "for the tickets sent" pay.
// So does "sent ₹1200 screenshot attached".
const papers = any(
  `sent (?:(?!(?:for|towards|to|ko|ke|by|via|¤) )[^\\s([]+ ){0,3}${paper}(?! (?:money|amount|share|cost|fare|price|advance|k[aei]) ?)|` +
    'sent (?:¤ (?:bill|invoice|quote)|(?:the|an?|my|your) ¤ (?:bill|invoice|quote|tickets?|menu))' +
    '(?! (?:money|amount|share|cost|fare|price|k[aei]) ?)|' +
    `(?<!for (?:\\S+ ){0,2})${paper} ${posted}|` +
    `¤ (?:k[aei]|wal[aei]) (?!\\S+ ko )(?:(?!${dues} )\\S+ ){1,3}${posted}`,
  'gu',
);
// "diye jayenge", "bhej diya hoga", "bhej diya karo", "bheje to batao": plans, habits and conditions.
const open =
  '(?:diy[ae]|di|bhej[ae]) (?:jaa?(?:y[aei]|yen(?:ge)?|ye?g[ai]|en(?:ge)?|eg[ai]|inge|[nt][aei]| sak\\p{L}*| rah[aei])|ho(?:g[ai]|nge|t[aei])|kar(?:e|t[aei])?|toh|' +
  'to (?:bata|bol|confirm|ms?g|message|reply|ok|the?ek|screenshot)\\p{L}*)';
// Questions, quotes, requests, and payments that did not happen.
const blocked = new RegExp(
  '[?"“”«»]|n[\'’]t|^(?:is|was|has|have) ¤|^given (?:the|that|this|our|an?) ¤ (?!to |for )\\p{L}|' +
    any(
      'not|never|dont|didnt|havent|hasnt|cant|cannot|couldnt|wont|wasnt|isnt|nahi|nahin|nhi|maybe|perhaps|' +
        '(?<!(?:yoga|gym|picnic|beach|door|floor|bath|the|a) )mat|no (?:¤|payments?|money|amount|cash|full|transfer|advance)|' +
        'if|unless|agar|fail(?:ed|s)?|pending|reversed|declined|cancell?ed|refund(?:ed)?|bounced|' +
        'unsuccessful|unpaid|forwarded|said|says|told|who|did|does|do|kya|kisne|kaun|kaise|kab|reminder|' +
        `request(?:ed)?|kar(?:o|na|enge)|ja[iy]?e?ga|${open}|¤ (?:k[aei] )?(?:discount|cashback|coupon)`,
    ).source,
  'u',
);
// "Paid ₹1200 but can't come" tells of a payment, "I paid ₹1200 if needed" does not.
const undone =
  /[?]|(?<!\p{L})(?:not|never|maybe|perhaps|if|unless|agar|fail(?:ed|s)?|pending|reversed|declined|cancell?ed|refund(?:ed)?|bounced|unsuccessful|did ?n['’]?t)(?!\p{L})/u;
const told = new RegExp(
  '^(?:(?:hey|hi|hello|ok|okay|done|yes|yep|yeah|haan|bhai|bro|guys|sorry) )*' +
    `(?:(?:i|we)(?: have|['’]ve)? )?(?:(?:already|just|also|finally) )*(?:${english}) [^?"“”«»]*?¤`,
  'u',
);
// "Just transfer ₹1200 to Rahul and done" tells others what to do.
const instruction = /(?<!\p{L})(?:and|n|then|aur) (?:all |it is |its |it’s )?(?:done|ho ?gay[ae])$/u;
const planned = any(
  'will|shall|should|would|could|can|must|may|might|needs?|be|have to|has to|going|want(?:s|ed)?|plan|let|please|' +
    'pls|get|owe',
);
// The writer. "Main ne" and "maine" are the same.
const own = '(?:main?|mein|me|h[au]m) ne|m(?:ai|ei|e)ne|h[au]mne';
const writer = any(own);
const self = any(`i(?:['’]ve| have| had)?(?!['’])|we(?: have|['’]ve)?(?!['’])|${own}`);
const together = any('we|h[au]m ?ne');
// In Hindi the payer has "ne": "Rahul ne", "usne", "sabne", "jisne".
const payer = '\\S+ ne|(?:tu|tumh?|aap|[iu]s|[iu]nhon?|jis|jinhon?|kisi?|sab(?:hi)?)ne';
const receiver = 'mujhe|mujhko|h[au]m(?:ko|e|ein)';
const others = any(`${payer}|${receiver}|jo(?! (?:ko|baa?ki|bach[aei]|th[aei]))|he|she|they|you|everyone|someone|anyone`);
// "₹1200 diye Rahul ne", "bhej diye Rahul ne ₹1200 kal", "₹1200 bhej diye mujhe"
const theirs = new RegExp(`^(?:${payer}|${receiver})(?: |$)|(?:^| )(?:${payer}|${receiver})(?: (?:${receiver}|\\S+ ko))?$`, 'u');
// "Paid parking ₹150" and "paid tickets ₹500 each" say what something costs.
const offer = new RegExp(
  '^paid (?:(?:parking|entry|event|leave|members?) ¤(?= (?:per|each) |$)|' +
    '(?:treks?|trips?|tours?|tickets?|drinks|seats?|rides?|shows?|class(?:es)?|workshops?) ¤ (?:per|each)(?: |$))',
  'u',
);
const filler = any(
  'hey|hi|hello|ok|okay|yes|yep|yeah|haan|so|and|also|have|hav|hv|bhai|bro|finally|fully|done|' +
    'payment|pay|transfer|send|pais[ae]|money|amount|full|of|ka|the',
  'gu',
);
// "Advance paid ₹1200" can be the writer's payment. "Finch paid ₹1200" is not.
const topic = new RegExp(
  '^(?:(?:my|our|first|last|final|half|rest|advance|deposit|token|rent|bill|share|dues|balance|fees?|fare|' +
    'book(?:ing|ed)|tickets?)(?: |$))+$',
  'u',
);
// "to Rahul for the room", "Rahul ko", "for the room"
const target = /^(?:(?:to )?(.+?) ko|to (.+?))?(?: ?(?:for|towards?) ([\p{L}\p{M}\d ,&/'’+-]+))?$/u;

// "for Rahul's share" and "for my brother": the money counts for somebody else.
const proxy =
  /(?<!\S)for (?:@?p\d+\b|\[name\]|both\b|us\b|him\b|her\b|them\b|\S+['’]s (?:share|part|half|seat|ticket|room)|my (?!(?:share|part|half|seat|ticket|room|side|stay)\b)\p{L})/u;
// The words behind "for" can change the payment: "for tickets but he returned it", "for cab and 200 for snacks",
// "for your share", "for me and my wife", "for the same room last year".
const changed = new RegExp(
  any(
    'but|he|she|they|it|its|got|gave|return(?:ed|s)?|back|wap[ai]s|stuck|process(?:ing)?|mistake|wrong|kidding|jk|joke|' +
      'lol|haha|each|per|total|left|more|extra|same|similar|last|earlier|x|you|u|your|his|her|their|everyone|' +
      'everybody|all|sab|both|us|hum|kids?|children|parents|mom|mum|mummy|mother|dad|papa|father|wife|husband|' +
      'brother|sister|son|daughter|friends?|family|(?:two|three|four|five|\\d+) (?:people|persons|log|pax|guests?)|' +
      '(?:me|myself) ?(?:and|&|\\+|,) ?\\S+',
  ).source +
    '|(?:[+&,/]|(?<!\\p{L})(?:and|aur|plus)) ?\\d{2,}(?! ?(?:nights?|days?|tickets?|seats?|rooms?)(?!\\p{L}))|\\d{3,}|^\\d+$',
  'u',
);
// "Bro paid ₹500" can be about somebody else.
const addressed = new RegExp(`^(?:(?:so|ok|okay|hey) )*(?:bhai|bhaiya|bro|sir|guys?) (?:(?:has|have|just|also) )*(?:${english})(?!\\p{L})`, 'u');
// "Paid Rahul's ₹1200" pays his share. "Sent ₹1200 to Rahul's gpay" pays him.
const owned = /['’]s(?! (?:gpay|google pay|upi|paytm|phonepe|account|number|bank)\b)/u;

type Payment = Pick<PaymentClaim, 'currency' | 'amount'> & {
  name?: string;
  context: string;
  unclear: boolean;
};

// Accept only explicit, positive amounts in supported two-decimal currencies.
// Parse digits directly as minor units. Never round a claim to fit a ledger.
function minorUnits(number: string, scale: string | undefined, currency: PaymentClaim['currency']) {
  const [whole, fraction = ''] = number.split('.');
  if (
    !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(whole!) &&
    !(currency === 'INR' && /^\d{1,2}(?:,\d{2})+,\d{3}$/u.test(whole!))
  )
    return 0;
  const places = 2 + Number(scale ? keyOf(scales, scale) : 0);
  const amount = Number(whole!.replaceAll(',', '') + fraction.padEnd(places, '0'));
  return fraction.length <= places && Number.isSafeInteger(amount) ? amount : 0;
}

// Without a currency sign the words around a number decide. In "150 photos bhej diye" and "500 ka discount diya" the
// word behind it is what was given. In "1200 kal Rahul ko bhej diye" only a time, a way, a receiver or a purpose stands
// before the verb. Such phrases end with ko, ke, se, pe or me.
const adverb =
  `${ways}|${days}|abhi|aaj|kal|subah|raat|pehle|phir|fir|turant|already|just|now|only|sirf|total|full|half|` +
  'poora|pura|extra|zyada|kam|baa?ki|aur|bhi|hi|to|pay|send|wap[ai]s|(?:us|un|is|in|tum|aap|sab)ko|unhe|tumhe|use|' +
  'finally|each|per (?:head|person)|the|tha|wale|woh?|jo|toh|filhal|fatafat|jaldi|usi? (?:time|din|waqt)|lekar|' +
  '(?:qr )?scan kar ?ke';
// What people count and send. In "150 photos Rahul ko bhej diye" the photos were sent.
const things =
  '(?:log|people|persons?|guests?|members?|photos?|pics?|images?|videos?|files?|messages?|msgs?|cards?|invit\\p{L}*|' +
  'plates?|chairs?|copies|pieces?|pcs|packets?|boxes|bottles?|points?|runs?|steps?|baar|times|percent)';
const units = '(?:ml|kgs?|km|gms?|lit(?:er|re)s?|grams?|tickets?|seats?|rooms?|days?|din|min(?:ute)?s?|hours?|hrs?|ghant[ae])';
const phrase =
  `(?!(?:${things}|${units}) )\\S+(?: (?!${things} )\\S+){0,3}? (?:ko|ke liye|ke|se|pe|par|me|mein)`;
const isMoney = new RegExp(
  `^ (?:(?:${adverb}|${own}|(?:k[aei] )?(?:${dues}|${ways})|(?!(?:${things}|${units}) )\\S+ ${dues}|${phrase}) ){0,6}` +
    `(?:(?:bhej|de|daal|dal) (?:diy[ae]|di|chuk[aei])|bhej[ae]|diy[ae]|${english}|${ready}|` +
    '(?:to|for|by|via|on|from|through|in|with|at) .*|(?:(?:bhai|bro|sir|check|confirm|dekh|please|pls|thanks) .*)?$)' +
    '(?![\\p{L}\\p{M}])',
  'u',
);
// "Room 204 de diya" gives a key.
const numbered = any(
  '(?:room|flat|floor|table|seat|berth|coach|bus|train|flight|gate|platform|shop|locker|slot|page|order|invoice|' +
    'number|no\\.?|ref|id) ?$',
);

// "I paid Rahul 1500" and "1500 sent to Rahul", but not "sent the list at 1830" or "paid attention till 1500".
const numberPaid = new RegExp(
  `(?<!\\p{L})(?:${english})(?: (?!(?:at|by|on|in|from|till|until|since|around|before|after|the|an?|my|all|attention) )\\S+){0,2} $`,
  'u',
);
const paidBehind = new RegExp(`^ (?:(?:already|just|now) )?(?:${english})(?!\\p{L})`, 'u');

// Reads one sentence such as "I paid Rahul ₹1200 for the room" or "Rahul ko ₹1200 bhej diye".
function payment(line: string, usual?: PaymentClaim['currency']): Payment | undefined {
  const found: Pick<PaymentClaim, 'currency' | 'amount'>[] = [];
  let text = line.replace(price, (_, before, n1, scale1, n2, scale2, behind) => {
    const currency = keyOf(currencies, before ?? behind)!;
    found.push({ currency, amount: minorUnits(n1 ?? n2, scale1 ?? scale2, currency) });
    return ' ¤ ';
  });
  // "UPI kar diya 1200" has no currency sign, so the organizer checks it. English words do not
  // tell the currency. It is the one of the bills.
  const spoken = rupees.test(line);
  const guess = !found.length && (spoken || !!usual);
  if (guess)
    text = line.replace(bare, (all, number, scale, at: number) => {
      const currency = spoken ? 'INR' : usual!;
      const amount = minorUnits(number, scale, currency);
      const front = line.slice(0, at);
      if (amount < (currency === 'INR' ? 10_000 : 100)) return all;
      // "NYE 2026", "pickup 0530" and "see you at 1930"
      if (/^(?:0\d+|20[2-3]\d)$/u.test(number)) return all;
      if (/^[01]\d[0-5]\d$|^2[0-3][0-5]\d$/u.test(number) && /(?<!\p{L})(?:at|by|till|until|from|before|after|around|pick ?up|drop|reach|leave|start) $/u.test(front)) return all;
      const after = ` ${line.slice(at + all.length).replace(symbols, ' ')} `.replace(/\s+/gu, ' ');
      if (!spoken && !numberPaid.test(line.slice(0, at)) && !(at < 3 && paidBehind.test(after))) return all;
      // "Room 4500 de diya" is a price again.
      const price = amount >= 100_000 && amount % 5_000 === 0;
      if (!isMoney.test(after) || (!price && numbered.test(line.slice(0, at)))) return all;
      found.push({ currency, amount });
      return ' ¤ ';
    });
  if (!found.length) return;
  const detail = text.match(details) ?? [];
  text = text
    .replace(noise, ' ')
    .replace(/(?:(?<!\S)(?:to|with) )?@|(?<!\S)with /gu, 'to ')
    .replace(/\s+/gu, ' ')
    .trim();
  const opening = told.exec(text)?.[0];
  const later = blocked.test(text);
  if (later && (!opening || blocked.test(opening) || undone.test(text))) return;
  if (/^\W*paid /u.test(line) && offer.test(text) && !detail.length) return;
  // "Paid ₹1200, bill sent" still pays.
  const besides = text.replace(papers, ' ');
  if (besides !== text && !done.test(besides) && !(finished.test(besides) && transfer.test(line))) return;
  // "Rahul ko ₹1200 kar diye" can be a payment, "room ko ₹1200 kar diya" is a price.
  const vague = / wap[ai]s kar /u.test(text) || (!transfer.test(line) && / ko ¤ (?:kar diye|kiye)(?!\p{L})/u.test(text));
  const plain = vague || transfer.test(line) || /^(?:¤ done|done ¤)/u.test(text);
  const paying = done.exec(text);
  const verb = paying ?? (plain ? finished.exec(text) : null);
  // The Hindi verb stands behind the amount or the receiver. "Diya ₹500" is a name, "Diye ₹200" are lamps.
  if (!verb || (/^diy[ae]$/u.test(verb[0]) && !verb.index)) return;
  if (!paying && instruction.test(text) && !self.test(text)) return;

  const clean = (part: string) => part.replace(filler, ' ').replace(/\s+/gu, ' ').trim();
  const before = text.slice(0, verb.index);
  // "₹1200 bhej diye maine" names the writer behind the verb.
  const after = text
    .slice(verb.index + verb[0].length)
    .replace(writer, '')
    .replace(/^ by (?:me|myself|us|mistake)(?!\p{L})/u, (all) => (all.endsWith('mistake') ? all : ''))
    .replace(/\s+/gu, ' ')
    .trim();
  const rest = before.replace(self, ' ').replaceAll('¤', ' ').replace(/\s+/gu, ' ');
  const start = clean(rest);
  const first = target.exec(start);
  // "Finch paid ₹1200", "₹1200 will be paid" and "I was paid ₹1200" are not the writer's payments.
  if (others.test(rest) || theirs.test(after) || planned.test(start)) return;
  // "₹1200 paid by Rahul", but "Paid by HDFC card ₹1200" can be the writer's.
  const by = /^by /u.test(after);
  if (by && (before.includes('¤') || /^by (?:@?p\d+|\[name\]|him|her|them|the )/u.test(after))) return;
  if (!first && self.test(before) && /^(?:was|got|am|been)/u.test(start)) return;
  if (repaid.test(verb[0]) && /(?:^| )(?:got|getting|get|was|were|been) /u.test(before)) return;
  if (/^(?:back )?to (?:me|us)(?: |$)/u.test(after)) return;
  // "Rahul ₹1200 de chuka hai" is about Rahul. The writer says "hu" or "hoon".
  if (/chuk[aei] (?:hai|hain|ho|the|tha)(?!\p{L})/u.test(line) && !writer.test(line)) return;
  if (!first && !self.test(before) && !before.includes('¤') && !topic.test(start)) return;

  // With several amounts, the one next to "paid" is shown. The organizer checks it.
  const earlier = before.split('¤').length - 1;
  const money = found[after.includes('¤') ? earlier : earlier - 1]!;
  if (!money.amount) return;
  // "Paid Rahul ₹1200" needs no "to". After the amount only "to Rahul" or "Rahul ko" is a receiver.
  const [left = '', right = ''] = earlier ? ['', after] : after.split(/ ?¤ ?/u, 2);
  const near = target.exec(clean(left)) ?? target.exec('to ' + clean(left));
  const last = target.exec(right.replace(/^(?:bhai|bro|sir|guys)$/u, ''));
  const parts = [first, near, last];
  const names = parts.flatMap((part) => part?.[1] ?? part?.[2] ?? []);
  const name = names[0]?.replace(/(?:['’]s)?(?: (?:bhai|bhaiya|ji|sir|didi|bro))?$/u, '');
  if (name && /^(?:me|us)$/u.test(name)) return;
  // "₹4500 done" can be an agreed price, "₹1200 bheje" a question and "₹500 Diya" a list.
  const lone =
    (!paying && !transfer.test(line)) ||
    (/^(?:bhej[ae]|diy[ae])$/u.test(verb[0]) && !writer.test(line) && !/ ko /u.test(` ${text} `.replace(/ ko ¤ bhej[ae] $/u, '')));
  return {
    ...money,
    name,
    context: [parts.map((part) => part?.[3]).find(Boolean), ...detail].join(),
    unclear:
      guess ||
      later ||
      by ||
      lone ||
      addressed.test(text) ||
      parts.some((part) => changed.test(part?.[3] ?? '')) ||
      found.length > 1 ||
      names.length > 1 ||
      parts.includes(null) ||
      // "@Rahul paid ₹1200" and "We paid ₹1200"
      (/^\W*@/u.test(line) && !first?.[1]) ||
      // "Paid ₹1200 with Rahul" shares a payment. "Settled ₹1200 with Rahul" pays him.
      (/(?<!\S)with @?\S/u.test(line) && !/settle/u.test(line)) ||
      proxy.test(line) ||
      vague ||
      repaid.test(verb[0]) ||
      (!!name && owned.test(line.slice(line.indexOf(name) + name.length))) ||
      together.test(before) ||
      /h[au]m ?ne/u.test(text),
  };
}

// Only the sentence with the payment has to be clear. Any other sentence can change its meaning.
const harmless = /^(?:(?:ok|okay|done|hey|hi|hello|yes|all|everyone|guys|please|pls|bhai|bro|sir)(?: |$))*$/u;
function payments(text: string, usual?: PaymentClaim['currency']): Payment[] {
  const lines = text
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('¤', ' ')
    // Other spellings: "bhejdiye", "de dia" and "kardi".
    .replace(/(?<!\p{L})(bhej|de|daal|dal|kar) ?diy?([ae])\2?(?!\p{L})/gu, '$1 diy$2')
    .replace(/(?<!\p{L})(bhej|daal|dal|kar)di(?!\p{L})/gu, '$1 di')
    // "₹1200 k payment done" says "ka", and the L of "₹500 L" is a size.
    .replace(/(\d{3,}) k(?!\p{L})/gu, '$1 ka')
    .replace(/(\d{3,}) l(?!\p{L})/gu, '$1 size l')
    .split(/(?<=\?)|[;!\n]|,(?!\d)|(?<!(?<!\p{L})rs)\.(?!\d)/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => !harmless.test(line.replace(noise, ' ').trim()));
  const found = lines.flatMap((line) => payment(line, usual) ?? []);
  if (found.length) return lines.length > 1 ? found.map((p) => ({ ...p, unclear: true })) : found;
  // "Paid. ₹1200"
  return lines.slice(1).flatMap((line, i) => {
    const both = payment(lines[i] + ' ' + line);
    return both && !both.unclear ? { ...both, unclear: true } : [];
  });
}

type Evidence = { claim: PaymentClaim; app?: string; context: string };
function conflict(rows: Evidence[]): Reason | undefined {
  const uncertain = rows.find((r) => r.claim.review);
  if (uncertain) return uncertain.claim.reason;
  if (rows.length === 1) return;
  if (new Set(rows.map((r) => r.claim.recipient)).size > 1) return 'different_recipients';
  if (new Set(rows.map((r) => r.context)).size > 1) return 'different_context';
  if (rows.some((r) => !r.app || !platforms.has(r.app))) return 'unknown_source';
  if (new Set(rows.map((r) => r.app)).size !== rows.length) return 'same_source';
}

/**
 * Local suggestions only. The caller supplies reviewed source apps by message ID, and the
 * currency of the bills if they all have the same one.
 * A match never establishes a receipt, an expense, or a participant's consent.
 */
export function paymentClaims(chat: Chat, apps: Record<string, string> = {}, bills?: string): PaymentClaim[] {
  const { speakers } = resolveIdentity(chat);
  const usual = Object.keys(currencies).find((c) => c === bills) as PaymentClaim['currency'] | undefined;
  const names = new Map<string, Set<string>>();
  const ordered = new Map<string, number>();
  for (const [i, m] of chat.messages.entries()) {
    ordered.set(m.id, i);
    const name = normalize(m.author);
    const matches = names.get(name) ?? new Set<string>();
    matches.add(m.participantId ? speakers.get(m.id)! : '');
    names.set(name, matches);
  }
  const groups = new Map<string, Evidence[]>();
  for (const { m, parsed } of chat.messages.flatMap((m) => payments(m.text, usual).map((parsed) => ({ m, parsed })))) {
    const { currency, amount, name, context, unclear } = parsed;
    const participant = speakers.get(m.id)!;
    const matches = name && names.get(name);
    const recipient = matches && matches.size === 1 ? [...matches][0] : undefined;
    // "For me and Neha" pays somebody else's share too.
    const shared = context.split(/[ ,&/+]+/u).some((word) => names.has(word));
    let reason: Reason | undefined;
    if (!m.participantId) reason = 'unclear_sender';
    else if (unclear || shared || (m.replyTo && !ordered.has(m.replyTo))) reason = 'unclear_context';
    else if (name && (!recipient || recipient === participant)) reason = 'unclear_recipient';
    const claim: PaymentClaim = {
      participant,
      amount,
      currency,
      sources: [m.id],
      review: !!reason,
      ...(reason ? { reason } : {}),
      ...(recipient && !reason ? { recipient } : {}),
    };
    const key = [participant, currency, amount].join('/');
    const group = groups.get(key) ?? [];
    group.push({ claim, app: apps[m.id], context: JSON.stringify([context, m.replyTo]) });
    groups.set(key, group);
  }

  const suggestions: PaymentClaim[] = [];
  for (const group of groups.values()) {
    const reason = conflict(group);
    if (reason) {
      for (const { claim } of group)
        suggestions.push({ ...claim, review: true, reason: claim.reason ?? reason });
    } else {
      suggestions.push({ ...group[0]!.claim, sources: group.flatMap((r) => r.claim.sources) });
    }
  }
  return suggestions.sort((a, b) => ordered.get(a.sources[0]!)! - ordered.get(b.sources[0]!)!);
}
