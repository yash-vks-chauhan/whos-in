import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import { requireThat, Problem } from '../domain/plan.js';
import type { SQL } from './db.js';

const hour = 3600000;
const day = 24 * hour;
export const token = () => randomBytes(32).toString('base64url');
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const digits = z.string().regex(/^\d{6}$/);
export type Sender = (email: string, code: string) => Promise<void>;
/** One home or office can use a huge range of IPv6 addresses. Its first 64 bits count as one visitor. */
export function visitor(address = 'unknown') {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  if (!isIPv6(ip)) return ip;
  const [start = [], end = []] = new URL('http://[' + ip + ']').hostname
    .slice(1, -1)
    .split('::')
    .map((part) => part.split(':').filter(Boolean));
  const gap = Array(8 - start.length - end.length).fill('0');
  return [...start, ...gap, ...end].slice(0, 4).join(':');
}
type SmtpOptions = { env?: NodeJS.ProcessEnv; ca?: Buffer };
export function smtp({ env = process.env, ca }: SmtpOptions = {}): Sender | undefined {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.SMTP_FROM) return;
  const from = email.parse(env.SMTP_FROM);
  const only = env.API_TEST_INBOX === undefined ? undefined : email.parse(env.API_TEST_INBOX);
  if (only && (from !== only || env.SMTP_USER.trim().toLowerCase() !== only)) return;
  const port = Number(env.SMTP_PORT ?? 465);
  const transport = createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: true,
    tls: { ca, rejectUnauthorized: true },
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    connectionTimeout: 8000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return async (to, code) => {
    if (only) requireThat(to === only, 'delivery_unavailable', 503);
    const info = await transport.sendMail({
      from,
      to,
      subject: 'Who’s In? Verification code',
      text:
        'Your code is ' +
        code +
        '. It expires in five minutes. Verification alone never accepts a proposal. Do not share this code.',
    });
    requireThat(info.accepted.length === 1, 'delivery_unavailable', 503);
  };
}
type Session = {
  owner: string | null;
  plan: string | null;
  person: string | null;
  scope: string | null;
  digest: string;
  expires: string;
};
type Challenge = {
  verifier: string;
  expires: string;
  sent: string;
  attempts: number;
  verified: string | null;
};
/** What a code opens, and the counters for its wrong guesses. */
type Purpose = { binding: string; tries: readonly [here: string, everywhere: string]; login?: boolean };
export type Delivery = { to: string; code: string; binding: string; verifier: string; again: boolean };
export class Access {
  constructor(
    private secret: string,
    readonly now: () => number,
    readonly sender?: Sender,
  ) {
    requireThat(secret.length >= 32, 'configure_access_secret', 503);
  }
  digest(...values: unknown[]) {
    return createHmac('sha256', this.secret).update(JSON.stringify(values)).digest('base64url');
  }
  async issue(
    sql: SQL,
    owner: string | null,
    plan: string | null = null,
    person: string | null = null,
    scope: string | null = null,
    lifetime = day,
    raw = token(),
  ) {
    await sql.rows(
      'insert into whos.sessions(digest,owner_id,plan_id,person,scope,expires) values ($1,$2,$3,$4,$5,$6)',
      [this.digest('token', raw), owner, plan, person, scope, this.now() + lifetime],
    );
    return raw;
  }
  async identify(sql: SQL, raw: string) {
    requireThat(raw && raw.length < 150, 'access_unavailable', 401);
    const session = await sql.one<Session>(
      'select owner_id as owner,plan_id as plan,person,scope,digest,expires from whos.sessions where digest=$1 and expires>$2',
      [this.digest('token', raw), this.now()],
    );
    requireThat(session, 'access_unavailable', 401);
    return session;
  }
  /** Starts a session for an account. This is also the moment to remove what has ended. */
  async signIn(sql: SQL, owner: string) {
    await this.clean(sql);
    return this.issue(sql, owner);
  }
  /** Keeps organizers signed in while they use the planner. Links and sample trips keep their own end. */
  async extend(sql: SQL, session: Session) {
    const now = this.now();
    if (!session.owner || Number(session.expires) > now + day - hour) return;
    const kept = await sql.one(
      `update whos.sessions set expires=$2 where digest=$1
      and not exists (select id from whos.plans where owner_id=$3 and demo) returning digest`,
      [session.digest, now + day, session.owner],
    );
    if (kept) await this.clean(sql);
  }
  private async clean(sql: SQL) {
    const now = this.now();
    await sql.rows('delete from whos.sessions where expires<=$1', [now]);
    // The answer to a late approval says that its code expired, so keep that code a little longer.
    await sql.rows('delete from whos.challenges where expires<=$1', [now - hour]);
    await sql.rows('delete from whos.request_budget where window_end<=$1', [now]);
    // Without a session nobody can repeat the request, so its saved answer is of no use.
    await sql.rows(
      'delete from whos.requests where not exists (select digest from whos.sessions where principal in (digest,owner_id))',
    );
  }
  /** Counts wrong guesses from this connection and from everywhere, so that a stranger is refused first. */
  tries(subject: string, address?: string) {
    return [this.digest('tries', subject, visitor(address)), this.digest('tries', subject)] as const;
  }
  /** Wrong guesses add up for an hour. A new code does not start the count again. */
  async guard(sql: SQL, [here, everywhere]: Purpose['tries']) {
    const full = await sql.one(
      `select bucket from whos.request_budget where window_end>$3
      and ((bucket=$1 and hits>=10) or (bucket=$2 and hits>=30))`,
      [here, everywhere, this.now()],
    );
    requireThat(!full, 'too_many_wrong_codes', 429);
  }
  async miss(sql: SQL, tries: Purpose['tries']) {
    const now = this.now();
    for (const bucket of tries) {
      await sql.rows('delete from whos.request_budget where bucket=$1 and window_end<=$2', [bucket, now]);
      await sql.rows(
        `insert into whos.request_budget(bucket,window_end,hits) values ($1,$2,1)
        on conflict (bucket) do update set hits=whos.request_budget.hits+1`,
        [bucket, now + hour],
      );
    }
  }
  private code(binding: string, verifier: string) {
    const bytes = Buffer.from(this.digest('code', binding, verifier), 'base64url');
    return String(bytes.readUIntBE(0, 6) % 1000000).padStart(6, '0');
  }
  async start(sql: SQL, purpose: Purpose, to: string | undefined, plan: string | null, demo: boolean) {
    const { binding, tries, login } = purpose;
    const now = this.now();
    if (!demo) requireThat(to && this.sender, 'delivery_unavailable', 503);
    await this.guard(sql, tries);
    // Anybody can ask for a sign-in code. Send the same one again while it works, so that
    // a stranger cannot make the code in the owner's mailbox useless.
    const open = login
      ? await sql.one<Challenge>(
          'select * from whos.challenges where binding=$1 and expires>$2 and attempts<5 for update',
          [binding, now],
        )
      : undefined;
    const verifier = open?.verifier ?? token(),
      code = this.code(binding, verifier);
    const recent = open && Number(open.sent) > now - 30000;
    if (!recent) {
      const row = await sql.one(
        `insert into whos.challenges(binding,verifier,sent,expires,plan_id,attempts) values($1,$2,$3,$4,$5,$6)
        on conflict(binding) do update set verifier=excluded.verifier, sent=excluded.sent, expires=excluded.expires,
        attempts=excluded.attempts,verified=null where whos.challenges.sent<=$7 returning binding`,
        [binding, verifier, now, now + 300000, plan, open?.attempts ?? 0, now - 30000],
      );
      requireThat(row, 'wait_before_resend', 429);
    }
    const sent = recent ? Number(open.sent) : now;
    const result = {
      expires: sent + 300000,
      resendAt: sent + 30000,
      ...(demo
        ? { mode: 'Simulated inbox · No email sent', code }
        : { mode: 'email', destination: to![0] + '***@' + to!.split('@')[1] }),
    };
    return { result, delivery: demo || recent ? undefined : { binding, to: to!, verifier, code, again: !!open } };
  }
  async confirm(sql: SQL, { binding, tries, login }: Purpose, code: string) {
    const row = await sql.one<Challenge>('select * from whos.challenges where binding=$1 for update', [
      binding,
    ]);
    await this.guard(sql, tries);
    if (!row || row.verified || Number(row.expires) <= this.now() || row.attempts >= 5) return false;
    if (!timingSafeEqual(Buffer.from(code), Buffer.from(this.code(binding, row.verifier)))) {
      await sql.rows('update whos.challenges set attempts=attempts+1 where binding=$1', [binding]);
      await this.miss(sql, tries);
      return false;
    }
    if (login) await sql.rows('delete from whos.challenges where binding=$1', [binding]);
    else await sql.rows('update whos.challenges set verified=$2 where binding=$1', [binding, this.now()]);
    return true;
  }
  async consume(sql: SQL, binding: string) {
    const row = await sql.one<{ verified: string; expires: string }>(
      'delete from whos.challenges where binding=$1 and verified is not null returning verified,expires',
      [binding],
    );
    if (!row) throw new Problem(403, 'verification_required');
    requireThat(Number(row.expires) > this.now(), 'verification_expired', 403);
    return new Date(Number(row.verified)).toISOString();
  }
}
