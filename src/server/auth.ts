import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import { requireThat, Problem } from '../domain/plan.js';
import type { SQL } from './db.js';

export const token = () => randomBytes(32).toString('base64url');
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const digits = z.string().regex(/^\d{6}$/);
export type Sender = (email: string, code: string) => Promise<void>;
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
};
type Challenge = {
  verifier: string;
  expires: string;
  sent: string;
  attempts: number;
  verified: string | null;
};
export type Delivery = { to: string; code: string; binding: string; verifier: string };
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
    lifetime = 86400000,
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
      'select owner_id as owner,plan_id as plan,person,scope,digest from whos.sessions where digest=$1 and expires>$2',
      [this.digest('token', raw), this.now()],
    );
    requireThat(session, 'access_unavailable', 401);
    return session;
  }
  async start(sql: SQL, binding: string, to: string | undefined, plan: string | null, demo: boolean) {
    const now = this.now();
    if (!demo) requireThat(to && this.sender, 'delivery_unavailable', 503);
    const code = String(randomInt(0, 1000000)).padStart(6, '0'),
      verifier = this.digest('code', binding, code);
    const row = await sql.one(
      `insert into whos.challenges(binding,verifier,sent,expires,plan_id) values($1,$2,$3,$4,$5)
      on conflict(binding) do update set verifier=excluded.verifier, sent=excluded.sent, expires=excluded.expires,
      attempts=0,verified=null where whos.challenges.sent<=$6 returning binding`,
      [binding, verifier, now, now + 300000, plan, now - 30000],
    );
    requireThat(row, 'wait_before_resend', 429);
    const result = {
      expires: now + 300000,
      resendAt: now + 30000,
      ...(demo
        ? { mode: 'Simulated inbox · No email sent', code }
        : { mode: 'email', destination: to![0] + '***@' + to!.split('@')[1] }),
    };
    return { result, delivery: demo ? undefined : { binding, to: to!, verifier, code } };
  }
  async confirm(sql: SQL, binding: string, code: string, login = false) {
    const row = await sql.one<Challenge>('select * from whos.challenges where binding=$1 for update', [
      binding,
    ]);
    if (!row || row.verified || Number(row.expires) <= this.now() || row.attempts >= 5) return false;
    if (!timingSafeEqual(Buffer.from(row.verifier), Buffer.from(this.digest('code', binding, code)))) {
      await sql.rows('update whos.challenges set attempts=attempts+1 where binding=$1', [binding]);
      return false;
    }
    if (login) await sql.rows('delete from whos.challenges where binding=$1', [binding]);
    else await sql.rows('update whos.challenges set verified=$2 where binding=$1', [binding, this.now()]);
    return true;
  }
  async consume(sql: SQL, binding: string) {
    const row = await sql.one<{ verified: string }>(
      'delete from whos.challenges where binding=$1 and verified is not null and expires>$2 returning verified',
      [binding, this.now()],
    );
    if (!row) throw new Problem(403, 'verification_required');
    return new Date(Number(row.verified)).toISOString();
  }
}
