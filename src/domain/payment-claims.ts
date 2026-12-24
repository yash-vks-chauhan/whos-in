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
const currencies: Record<string, PaymentClaim['currency']> = {
  '₹': 'INR',
  rs: 'INR',
  'rs.': 'INR',
  inr: 'INR',
  $: 'USD',
  usd: 'USD',
  '€': 'EUR',
  eur: 'EUR',
  '£': 'GBP',
  gbp: 'GBP',
};
const unit = /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)/.source;
const number = /\d[\d,]*(?:\.\d+)?/.source;
const price = new RegExp(
  '(?<!\\S)(?:(' + unit + ')\\s*(' + number + ')|(' + number + ')\\s*(' + unit + '))(?=\\s|$)',
  'iu',
);
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');

// Accept only explicit, positive amounts in supported two-decimal currencies.
// Parse digits directly as minor units. Never round a claim to fit a ledger.
function payment(text: string) {
  const line = normalize(text).replace(/[!.]+$/u, '');
  if (
    /[?]|\b(?:not|never|maybe|if|failed|pending|reversed|declined|cancelled|refunded|unsuccessful|didn['’]t)\b/u.test(
      line,
    )
  )
    return;
  const rest = /^(?:i(?: have|['’]ve)? )?(?:(?:already|just) )?(?:paid|transferred|sent) (.+)$/u.exec(
    line,
  )?.[1];
  if (!rest) return;
  const match = price.exec(rest);
  if (!match) return;
  const currency = currencies[(match[1] ?? match[4])!]!;
  const [whole, fraction = ''] = (match[2] ?? match[3])!.split('.');
  if (
    !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(whole!) &&
    !(currency === 'INR' && /^\d{1,2}(?:,\d{2})+,\d{3}$/u.test(whole!))
  )
    return;
  if (fraction.length > 2) return;
  const amount = Number(whole!.replaceAll(',', '') + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount <= 0) return;

  const before = rest.slice(0, match.index).trim().replace(/^to /u, '');
  const after = rest.slice(match.index + match[0].length).trim();
  const target = /^(?:to (.+?))?(?: ?(?:for|towards?) ([\p{L}\p{M}\d -]+))?$/u.exec(after);
  return {
    currency,
    amount,
    name: before || target?.[1],
    purpose: target?.[2],
    unclear: !target || !!(before && target[1]) || price.test(before) || price.test(after),
  };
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
 * Local suggestions only. The caller supplies reviewed source apps by message ID.
 * A match never establishes a receipt, an expense, or a participant's consent.
 */
export function paymentClaims(chat: Chat, apps: Record<string, string> = {}): PaymentClaim[] {
  const { speakers } = resolveIdentity(chat);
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
  for (const m of chat.messages) {
    const parsed = payment(m.text);
    if (!parsed) continue;
    const { currency, amount, name, purpose, unclear } = parsed;
    const participant = speakers.get(m.id)!;
    const matches = name && names.get(name);
    const recipient = matches && matches.size === 1 ? [...matches][0] : undefined;
    let reason: Reason | undefined;
    if (!m.participantId) reason = 'unclear_sender';
    else if (unclear || (m.replyTo && !ordered.has(m.replyTo))) reason = 'unclear_context';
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
    group.push({ claim, app: apps[m.id], context: JSON.stringify([purpose, m.replyTo]) });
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
