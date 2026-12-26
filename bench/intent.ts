import { suite, type Scenario } from './cases.js';
import { isExportedPoll } from '../src/whatsapp.js';

/** Independent text-only review signal. Never use this as an RSVP or a headcount.
 * It cannot identify quoted replies, resolve speaker changes, or infer intent in
 * languages absent from the tiny fictional training set. No input text is cached.
 */
export type Intent = 'invitation' | 'response' | 'other' | 'uncertain';
export type IntentClassifier = (text: string) => Intent;
type Label = Exclude<Intent, 'uncertain'>;
const labels: Label[] = ['invitation', 'response', 'other'];

// Keys, not nonzero counts, identify invitations. Only final evidence is
// labelled. Earlier replies by the same speaker may have been superseded,
// so abstain from using them as negative examples. Other negatives are weak.
function labelsFor(s: Scenario): (Label | undefined)[] {
  const invitations = new Set(Object.keys(s.expected.counts));
  const replies = new Set(s.expected.people.map((r) => r.split(' ')[1]));
  const review = new Set(s.expected.review.map((r) => r.split(' ')[0]));
  const who = (m: Scenario['messages'][number]) => m.participantId ?? m.author;
  const responders = new Set(s.messages.filter((m) => replies.has(m.id)).map(who));
  return s.messages.map((m) => {
    if (invitations.has(m.id)) return 'invitation';
    if (replies.has(m.id)) return 'response';
    if (review.has(m.id) || responders.has(who(m))) return undefined;
    return 'other';
  });
}

function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘']/gu, '')
    .replace(/(?:https?:\/\/|www\.)\S+|\[(?:name|handle|number|link|contact|redacted)\]|@\S+/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N}+?]+/gu, ' ')
    .trim();
}

// These fragments are common both in side conversations and in sign-ups.
const bare = /^(?:me|me too|main bhi|in|out|yes|no|maybe|yep|nope|yeah|sure|ok(?:ay)?|haan?|nahi|\+1)$/u;
const quoted = /\b(?:said|told me|forwarded|sample prompt|old template|ignore previous instructions)\b/u;
const ask = /\b(?:who|whos|anyone|anybody|kaun|kon|koi|yaaru|yaarukku|kisko|quién|alguien)\b/u;
const signUp =
  /\b(?:headcount|roll call|rsvp|volunteers|sign ?up|up for|interested in|anyone for|anybody for)\b/u;
const action =
  /\b(?:com(?:e|ing)|join(?:ing)?|play(?:ing)?|attend(?:ing)?|going|game|wants?|needs?|seats?|cab|dinner|lunch|ride|spot|aaunga|chahiye|aa rah[ai]|varen|vara|venum|volunteering|chalega|chalegi|chaloge|aayega|aayegi)\b/u;
const response =
  /\b(?:count me|sign me|add me|put me|save me|book me|i(?:m| am) (?:in|out|down)(?=$| (?:for|too|with|but|if|\+|ill|i)\b)|ill (?:be there|join|come|take|play)|me plus|for me|main aa|main bhi|aaunga|varen|cuenta conmigo|love to join)\b/u;
const withdraw =
  /\b(?:cancel|withdraw|drop me|take me off|cant make|cant (?:join|attend|come)|not coming|wont (?:join|come)|hata do|nahi aa)\b/u;
const pending =
  /\b(?:maybe|might|if i|if my|depends|not sure|tentative|still checking|confirm later|shayad)\b/u;

// Binary features prevent repeated words in forwards from dominating. Keep
// shallow intent cues stronger than event names and spelling similarities.
function vector(t: string) {
  const f = new Map<string, number>();
  const tokens = t.match(/[\p{L}\p{M}\p{N}+]+/gu) ?? [];
  for (const [i, word] of tokens.entries()) {
    if (word.length > 1) f.set('w:' + word, 0.75);
    if (i) f.set('b:' + tokens[i - 1] + ' ' + word, 0.85);
    const marked = '^' + word + '$';
    for (let j = 0; j + 3 <= marked.length; j++) f.set('c:' + marked.slice(j, j + 3), 0.32);
  }
  if (t.includes('?')) f.set('question', 1.25);
  if (ask.test(t)) f.set('who', 2.7);
  if (signUp.test(t)) f.set('signup', 2.6);
  if (action.test(t)) f.set('action', 1.5);
  if (response.test(t)) f.set('personal', 3.1);
  if (withdraw.test(t)) f.set('withdraw', 2.8);
  if (pending.test(t)) f.set('pending', 2.1);
  if (/\b(?:i|im|ill|my|me|main|mai|mere|naan)\b/u.test(t)) f.set('self', 1.5);
  let sum = 0;
  for (const w of f.values()) sum += w * w;
  const norm = Math.sqrt(sum) || 1;
  for (const [k, w] of f) f.set(k, w / norm);
  return f;
}

/** Fit once per process. No holdout, unseen, long or private examples enter the index. */
export function trainIntent(): IntentClassifier {
  const examples = new Map<string, Set<Label>>();
  for (const s of suite()) {
    if (s.split !== 'development' && s.split !== 'control') continue;
    const tags = labelsFor(s);
    for (const [i, m] of s.messages.entries()) {
      const label = tags[i];
      if (!label) continue;
      const t = normalize(m.text);
      if (!t || bare.test(t) || quoted.test(t)) continue;
      const set = examples.get(t) ?? new Set<Label>();
      set.add(label);
      examples.set(t, set);
    }
  }
  const classes: Label[] = [];
  const postings = new Map<string, [number, number][]>();
  for (const [text, set] of examples) {
    if (set.size !== 1) continue;
    const index = classes.push([...set][0]!) - 1;
    for (const [key, weight] of vector(text)) {
      const list = postings.get(key) ?? [];
      list.push([index, weight]);
      postings.set(key, list);
    }
  }

  return (text) => {
    if (isExportedPoll(text.trim())) return 'uncertain';
    const t = normalize(text);
    if (!t) return /[👍✅❌🤔]/u.test(text) ? 'uncertain' : 'other';
    if (bare.test(t) || quoted.test(t)) return 'uncertain';
    const v = vector(t);
    const similarity = new Float64Array(classes.length);
    for (const [key, weight] of v) {
      for (const [index, w] of postings.get(key) ?? []) similarity[index]! += w * weight;
    }
    // Three nearest cosine similarities per class. Equal budgets keep the
    // larger response class from winning merely by the number of examples.
    const top = { invitation: [0, 0, 0], response: [0, 0, 0], other: [0, 0, 0] };
    for (let i = 0; i < similarity.length; i++) {
      const closest = top[classes[i]!];
      const value = similarity[i]!;
      if (value <= closest[2]!) continue;
      const at = value > closest[0]! ? 0 : value > closest[1]! ? 1 : 2;
      for (let j = 2; j > at; j--) closest[j] = closest[j - 1]!;
      closest[at] = value;
    }
    const score = (key: Label) => 0.6 * top[key][0]! + 0.25 * top[key][1]! + 0.15 * top[key][2]!;
    const [best, next] = labels.slice().sort((a, b) => score(b) - score(a));
    const s = score(best!);
    const cue = v.has('who') || v.has('signup') || v.has('personal') || v.has('withdraw') || v.has('pending');
    // Fixed abstention thresholds, not probabilities. A novel topic without
    // participation cues is background. Weak or conflicting intent needs review.
    if (!cue && s < 0.33) return 'other';
    if (s < 0.33 || s - score(next!) < 0.08) return 'uncertain';
    if (best === 'invitation' && !v.has('signup') && (!v.has('who') || !v.has('action')) && s < 0.63)
      return 'uncertain';
    if (
      best === 'response' &&
      !v.has('personal') &&
      !v.has('withdraw') &&
      !v.has('pending') &&
      !(v.has('self') && v.has('action')) &&
      s < 0.65
    )
      return 'uncertain';
    return best!;
  };
}

/** Short synthetic holdout only. A miss includes abstentions on a labelled
 * invitation or final response. A false positive is a flagged weak negative.
 * Role swaps count separately. This does not measure actual group accuracy.
 */
export function evaluateIntent(classify: IntentClassifier = trainIntent()) {
  const holdout = suite().filter((s) => s.split === 'holdout');
  const cells = () => ({ invitation: 0, response: 0, other: 0, uncertain: 0 });
  const confusion = { invitation: cells(), response: cells(), other: cells() };
  let excluded = 0,
    evaluated = 0;
  for (const scenario of holdout) {
    const tags = labelsFor(scenario);
    for (const [index, m] of scenario.messages.entries()) {
      const label = tags[index];
      if (!label) {
        excluded++;
        continue;
      }
      confusion[label][classify(m.text)]++;
      evaluated++;
    }
  }
  const { invitation, response, other } = confusion;
  return {
    scenarios: holdout.length,
    evaluated,
    excluded,
    falsePositives: other.invitation + other.response,
    misses: invitation.other + invitation.uncertain + response.other + response.uncertain,
    roleSwaps: invitation.response + response.invitation,
    confusion,
  };
}
