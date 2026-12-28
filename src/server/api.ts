import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Store, SQL } from './db.js';
import { Access, token, email, digits, visitor, type Delivery, type Sender } from './auth.js';
import { goa, id, makePlan, Problem, requireThat, type Plan } from '../domain/plan.js';
import {
  decide,
  invalidate,
  openProposal,
  requiresVerification,
  simulate,
  simulation,
} from '../domain/proposals.js';
import { ask, ledger, organizer, personal, reply, withdrawPayment } from './workspace.js';
import { analyze, AnalysisFailure, readCrop, runReceipt, type Vision } from './analysis.js';
import type { Provider } from '../contracts.js';
import { validDsn } from '../telemetry.js';

import type { OrganizerLogin } from './supabase.js';
import { showcase } from './showcase.js';
import { admit, demoLifetime, publicOperation, reserveDemo } from './public-demo.js';

type Config = {
  publicDemo?: boolean;
  /** The most analyses in 24 hours, for one account and for everybody. */
  daily?: { own: number; all: number };
  /** Isolated loopback sandbox with simulated verification and no email or cloud provider. */
  localSandbox?: boolean;
  localOcr?: (body: unknown) => Promise<unknown>;
  rateLimit?: boolean;
  login?: OrganizerLogin;
  secret: string;
  now?: () => number;
  sender?: Sender;
  provider?: Provider;
  vision?: Vision;
  dsn?: string;
};
type Input = {
  method: string;
  path: string;
  bearer?: string;
  operation?: string;
  body?: unknown;
  address?: string;
  /** Ends a running analysis when the browser has disconnected. */
  signal?: AbortSignal;
};
type Result = { status: number; data: unknown };
const version = z.int().positive();
const verify = z
  .strictObject({ proposal: id, version, amount: z.int().positive() })
  .or(z.strictObject({ payment: id, amount: z.int().positive() }));
const vote = z.strictObject({
  version,
  amount: z.int().positive().optional(),
  accept: z.boolean(),
  /** The organizer has seen that this replaces the person's own reply. */
  resolve: z.boolean().optional(),
});
const scopes = z.enum(['routine', 'finance', 'all']);
const link = z.strictObject({
  person: id,
  scope: scopes.default('all'),
  hours: z.int().min(1).max(168).default(24),
});
const revision = z.strictObject({ revision: version });
const empty = z.strictObject({});
const success = (data: unknown): Result => ({ status: 200, data });
const receipt = (plan: Plan, key: string, person: string, amount: number) => {
  const payment = plan.payments.find((p) => p.id === key);
  requireThat(
    payment?.status === 'reported' && payment.to === person && payment.amount === amount,
    'receipt_unavailable',
    409,
  );
  return payment;
};
async function save(sql: SQL, p: Plan, actor: string, verb: string) {
  invalidate(p);
  ledger(p);
  const before = p.revision++;
  await sql.rows('select whos.save_revision($1,$2,$3,$4,$5::jsonb)', [
    p.id,
    before,
    actor,
    verb,
    JSON.stringify(p),
  ]);
}
async function read(sql: SQL, plan: Plan, query: URLSearchParams, own: (email: string) => boolean) {
  const target = query.get('revision');
  if (target) {
    const found = await sql.one<{ snapshot: Plan }>(
      'select snapshot from whos.decisions where plan_id=$1 and revision=$2',
      [plan.id, version.max(2147483647).parse(Number(target))],
    );
    requireThat(found, 'unknown_revision', 404);
    plan = found.snapshot;
  }
  const rows = await sql.rows<{ ref: string; body: string }>(
    'select ref,body from whos.excerpts where plan_id=$1 and saved_revision<=$2',
    [plan.id, plan.revision],
  );
  const snippets = new Map(rows.map((r) => [r.ref, r.body]));
  const contacts = await sql.rows<{ person: string; email: string }>(
    'select person,email from whos.contacts where plan_id=$1 order by person',
    [plan.id],
  );
  return {
    plan,
    readOnly: !!target,
    balances: ledger(plan),
    excerpts: Object.fromEntries(Object.keys(plan.evidence).map((k) => [k, snippets.get(k) ?? null])),
    // Who can receive codes. Never send the addresses themselves.
    contacts: contacts.map((c) => c.person),
    organizerContact: contacts.find((c) => own(c.email))?.person,
  };
}

export function createApi(db: Store, config: Config) {
  if (config.localOcr && !config.localSandbox) throw Error('Local OCR is restricted to the sandbox.');
  if (config.localSandbox && (config.publicDemo || config.login || config.sender || config.dsn ||
    config.vision || (config.provider && config.provider.name !== 'ollama'))) {
    throw Error('Local sandbox cannot use external services.');
  }
  const auth = new Access(config.secret, config.now ?? Date.now, config.sender);
  // On the internet a sample trip ends after two hours, next to the lasting trips of real accounts.
  const samplesEnd = !!(config.publicDemo || config.rateLimit);
  const readable = config.publicDemo
    ? 'demo and demo_ends>$2'
    : samplesEnd
      ? '(demo_ends is null or demo_ends>$2)'
      : 'demo_ends is null';
  let dsn = config.dsn?.trim();
  if (dsn && !validDsn(dsn)) {
    console.error('SENTRY_DSN is not a valid Sentry address. Analyses run without Sentry until it is corrected.');
    dsn = undefined;
  }
  const run = async (req: Input): Promise<Result> => {
    const [raw = '', args] = req.path.split('?'),
      query = new URLSearchParams(args);
    const parts = raw.split('/'),
      [, prefix, area, key, verb, ref] = parts;
    const get = req.method === 'GET',
      post = req.method === 'POST',
      del = req.method === 'DELETE';
    requireThat(
      prefix === 'api' &&
        (get || post || del) &&
        parts.length <= 6 &&
        parts.slice(2).every((s) => id.safeParse(s).success),
      'unknown_operation',
      404,
    );
    const body = req.body ?? {},
      bearer = req.bearer ?? '';
    if (get && raw === '/api/health') return success({ ok: true });
    const example = showcase(req.method, req.path);
    if (example) return example;
    if (config.publicDemo) {
      requireThat(publicOperation(req.method, raw) && !Object.hasOwn(body,'excerpts'), 'demo_operation_unavailable', 404);
      requireThat(Buffer.byteLength(JSON.stringify(body)) <= 8192, 'select_less', 413);
    }
    if (config.rateLimit || config.publicDemo)
      requireThat(await admit(db, auth, req.address ?? 'unknown', raw), 'retry_later', 429);
    if (config.login && post && (raw === '/api/auth/start' || raw === '/api/auth/confirm')) {
      const v = z.strictObject({ email, code: digits.optional() }).parse(body);
      const owner = auth.digest('account', v.email),
        tries = auth.tries(owner, req.address);
      await db.transaction((sql) => auth.guard(sql, tries));
      if (key === 'start') {
        await config.login.start(v.email);
        return success({ mode: 'email', destination: v.email[0] + '***@' + v.email.split('@')[1] });
      }
      if (!v.code || !(await config.login.confirm(v.email, v.code))) {
        await db.transaction((sql) => auth.miss(sql, tries));
        throw new Problem(403, 'invalid_or_expired_code');
      }
      return success({ token: await db.transaction((sql) => auth.signIn(sql, owner)) });
    }
    let delivery: Delivery | undefined;
    let background: (() => Promise<unknown>) | undefined;
    const result = await db.transaction(async (sql) => {
      if (post && (raw === '/api/auth/start' || raw === '/api/auth/confirm')) {
        const v = z.strictObject({ email, code: digits.optional() }).parse(body);
        const owner = auth.digest('account', v.email),
          login = { binding: auth.digest('login', owner), tries: auth.tries(owner, req.address), login: true };
        if (key === 'start') {
          const mail = await auth.start(sql, login, v.email, null, false);
          delivery = mail.delivery;
          return success(mail.result);
        }
        if (!v.code || !(await auth.confirm(sql, login, v.code)))
          return { status: 403, data: { error: 'invalid_or_expired_code' } };
        return success({ token: await auth.signIn(sql, owner) });
      }
      if (post && raw === '/api/demos') {
        empty.parse(body);
        const guest = samplesEnd ? auth.digest('visitor', visitor(req.address)) + '.' : '',
          owner = guest + token(),
          plan = goa(token());
        const ends = guest ? await reserveDemo(sql, auth.now(), guest) : undefined;
        await insert(sql, owner, plan, ends);
        const session = await auth.issue(sql, owner, null, null, null, ends ? demoLifetime : undefined);
        return success({ id: plan.id, token: session, demo: true, ...(ends ? { expires: ends } : {}) });
      }
      const session = await auth.identify(sql, bearer);
      await auth.extend(sql, session);
      const { owner, person, scope, digest } = session;
      const actor = person ?? 'organizer';
      const operation = () => id.parse(req.operation);
      const signature = () => auth.digest('request', req.method, req.path, body);
      const replay = async (principal: string) => {
        const old = await sql.one<{ signature: string; result: Record<string, unknown> }>(
          'select signature,result from whos.requests where principal=$1 and operation=$2',
          [principal, operation()],
        );
        if (!old) return;
        requireThat(old.signature === signature(), 'operation_reused', 409);
        return old.result;
      };
      const record = async (principal: string, planId: string, data: unknown) => {
        await sql.rows(
          'insert into whos.requests(principal,operation,signature,result,plan_id) values($1,$2,$3,$4::jsonb,$5)',
          [principal, operation(), signature(), JSON.stringify(data), planId],
        );
      };
      if (post && raw === '/api/logout') {
        await sql.rows('delete from whos.sessions where digest=$1', [digest]);
        // The visitor cannot open this trip again. Free its place for somebody else.
        if (owner && samplesEnd) await sql.rows('delete from whos.plans where owner_id=$1 and demo', [owner]);
        return success({ closed: true });
      }
      if (raw === '/api/plans' && owner) {
        if (get)
          return success(
            await sql.rows(
              "select id,p.revision,demo,state->>'title' as title from whos.plans p " +
                'left join whos.decisions d on d.plan_id=p.id and d.revision=p.revision where owner_id=$1 and ' +
                readable +
                ' order by recorded desc nulls last,id',
              samplesEnd ? [owner, auth.now()] : [owner],
            ),
          );
        requireThat(post, 'unknown_operation', 404);
        requireThat(
          config.localSandbox || !(await sql.one('select id from whos.plans where owner_id=$1 and demo', [owner])),
          'sign_in_required',
          403,
        );
        await sql.rows('select pg_advisory_xact_lock(hashtext($1))', [owner]);
        const old = await replay(owner);
        if (old) return success(old);
        const plan = makePlan(auth.digest('plan', owner, operation()), body, config.localSandbox);
        await insert(sql, owner, plan);
        const data = { id: plan.id, revision: 1 };
        await record(owner, plan.id, data);
        return success(data);
      }
      if (raw === '/api/local-ocr' && post && owner && config.localOcr && config.localSandbox) {
        background = () => config.localOcr!(body);
        return success({});
      }
      if (raw === '/api/vision' && post && owner) {
        requireThat(
          !(await sql.one('select id from whos.plans where owner_id=$1 and demo', [owner])),
          'sign_in_required',
          403,
        );
        background = () => readCrop(body, config.vision, dsn);
        return success({});
      }
      const planId = owner ? (area === 'plans' ? key : query.get('plan')) : session.plan;
      requireThat(planId, 'plan_unavailable', 404);
      if (owner && post && verb === 'reset' && area === 'plans') {
        const repeated = await replay(owner);
        if (repeated) return success(repeated);
      }
      const row = await sql.one<{ state: Plan; owner_id: string; demo_ends: string | null }>(
        'select state,owner_id,demo_ends from whos.plans where id=$1 and ' +
          readable +
          (get ? '' : ' for update'),
        samplesEnd ? [planId, auth.now()] : [planId],
      );
      requireThat(row && (!owner || row.owner_id === owner), 'plan_unavailable', 404);
      const plan = row.state;
      if (!get) await auth.identify(sql, bearer);
      if (person) requireThat(plan.participants[person] && area !== 'plans', 'not_permitted', 403);
      const admin = owner && area === 'plans';
      if (get) {
        if (person && raw === '/api/participant') return success(personal(plan, person, scope!));
        requireThat(admin && !ref, 'not_permitted', 403);
        if (!verb)
          return success(await read(sql, plan, query, (to) => auth.digest('account', to) === owner));
        if (verb === 'history') {
          return success(await history(sql, plan, query));
        }
        if (verb === 'runs')
          return success(
            await sql.rows(
              'select id,revision,created,summary from whos.runs where plan_id=$1 order by created',
              [plan.id],
            ),
          );
        throw new Problem(404, 'unknown_operation');
      }
      if (post && admin && !ref) {
        if (verb === 'ask')
          return success(
            ask(
              plan,
              z.strictObject({ question: z.string().trim().min(1).max(500) }).parse(body).question,
              Object.fromEntries(
                (
                  await sql.rows<{ ref: string; body: string }>(
                    'select ref,body from whos.excerpts where plan_id=$1',
                    [plan.id],
                  )
                ).map((r) => [r.ref, r.body]),
              ),
            ),
          );
        if (verb === 'simulate') return success(simulate(plan, simulation.parse(body)));
        if (verb === 'analyze') {
          const provider = config.provider;
          requireThat(provider && (!plan.demo || provider.name === 'ollama'), 'agent_unavailable', 503);
          if (config.daily) {
            const used = await sql.one<{ own: string; all: string }>(
              `select count(*) as all, count(*) filter (where p.owner_id=$1) as own
              from whos.runs r join whos.plans p on p.id=r.plan_id where r.created>now()-interval '24 hours'`,
              [owner],
            );
            requireThat(
              used && Number(used.own) < config.daily.own && Number(used.all) < config.daily.all,
              'daily_analyses_used',
              429,
            );
          }
          background = async () => {
            const run = token(),
              start = auth.now();
            const persist = (summary: unknown) =>
              db.transaction((s) =>
                s.rows('insert into whos.runs(plan_id,id,revision,summary) values ($1,$2,$3,$4::jsonb)', [
                  plan.id,
                  run,
                  plan.revision,
                  JSON.stringify(summary),
                ]),
              );
            try {
              const out = await analyze(plan, body, provider, dsn, req.signal);
              await persist({
                ...runReceipt(out.trace),
                usage: out.usage,
                model: out.model,
                elapsed: auth.now() - start,
                status: 'review',
              });
              return { run, ...out };
            } catch (error) {
              if (error instanceof AnalysisFailure)
                await persist({
                  ...error.report,
                  ...(req.signal?.aborted ? { reason: 'stopped' } : {}),
                  status: 'failed',
                  elapsed: auth.now() - start,
                });
              throw error;
            }
          };
          return success({});
        }
      }
      const finance = person && scope !== 'routine';
      const binding = (target: z.infer<typeof verify>) => auth.digest('verify', digest, plan.id, target);
      if (post && area === 'verification' && finance && !verb && (key === 'start' || key === 'confirm')) {
        const { code, ...target } = z.object({ code: digits.optional() }).passthrough().parse(body);
        const v = verify.parse(target),
          approval = { binding: binding(v), tries: auth.tries(plan.id + ':' + person, req.address) };
        if ('proposal' in v) {
          const p = openProposal(plan, v.proposal, v.version, person, v.amount);
          requireThat(requiresVerification(p.item), 'not_financial');
        } else receipt(plan, v.payment, person, v.amount);
        if (key === 'confirm') {
          if (!code || !(await auth.confirm(sql, approval, code)))
            return { status: 403, data: { error: 'invalid_or_expired_code' } };
          return success({ verified: true, decided: false });
        }
        const contact = await sql.one<{ email: string }>(
          'select email from whos.contacts where plan_id=$1 and person=$2',
          [plan.id, person],
        );
        const sent = await auth.start(sql, approval, contact?.email, plan.id, plan.demo);
        delivery = sent.delivery;
        return success(sent.result);
      }
      const principal = owner ?? digest;
      const old = await replay(principal);
      const linkRaw = () => auth.digest('link', principal, operation(), plan.id);
      const withLink = (r: Record<string, unknown>) => ({
        ...r,
        token: linkRaw(),
        href: '/api/participant#' + linkRaw(),
      });
      if (old) return success(old.link ? withLink(old) : old);
      let data: Record<string, unknown> = {},
        action = verb ?? area!;
      if (post && area === 'proposals' && verb === 'decisions' && !ref && key) {
        const v = vote.parse(body),
          p = openProposal(plan, key, v.version, actor, v.amount);
        const needsCode = requiresVerification(p.item);
        requireThat(needsCode ? finance : scope !== 'finance', 'not_permitted', 403);
        const verified = needsCode
          ? await auth.consume(sql, binding({ proposal: key, version: v.version, amount: v.amount! }))
          : undefined;
        data = {
          state: decide(
            plan,
            key,
            v.version,
            actor,
            v.accept,
            new Date(auth.now()).toISOString(),
            v.amount,
            verified,
            v.resolve,
          ),
        };
        action = 'decision_' + p.item.kind;
      } else if (post && area === 'payments' && verb === 'receipt' && !ref && key && finance) {
        const { amount } = z.strictObject({ amount: z.int().positive() }).parse(body);
        const p = receipt(plan, key, person, amount);
        await auth.consume(sql, binding({ payment: key, amount }));
        p.status = 'confirmed';
        data = { status: p.status };
      } else if (post && raw === '/api/participant/response' && person && scope !== 'finance') {
        reply(plan, person, body, new Date(auth.now()).toISOString());
      } else {
        requireThat(admin && verb, 'not_permitted', 403);
        if (post && verb === 'links' && !ref) {
          const v = link.parse(body);
          requireThat(plan.participants[v.person], 'unknown_person');
          await auth.issue(sql, null, plan.id, v.person, v.scope, v.hours * 3600000, linkRaw());
          data = { link: true };
        } else if (del && verb === 'links' && ref) {
          await sql.rows('delete from whos.sessions where plan_id=$1 and person=$2', [plan.id, ref]);
          action = 'revoke';
        } else if (post && verb === 'contacts' && !ref) {
          const v = z
            .strictObject({ person: id, email, confirmed: z.literal(true), revision: version })
            .parse(body);
          requireThat(
            !plan.demo && plan.participants[v.person] && v.revision === plan.revision,
            'contact_unavailable',
            409,
          );
          // One mailbox must not be able to approve for two people.
          requireThat(
            !(await sql.one('select person from whos.contacts where plan_id=$1 and email=$2 and person<>$3', [
              plan.id,
              v.email,
              v.person,
            ])),
            'contact_in_use',
            409,
          );
          await sql.rows(
            'insert into whos.contacts(plan_id,person,email) values($1,$2,$3) on conflict(plan_id,person) do update set email=excluded.email',
            [plan.id, v.person, v.email],
          );
          await sql.rows('delete from whos.sessions where plan_id=$1 and person=$2', [plan.id, v.person]);
        } else if (del && verb === 'excerpts' && ref) {
          requireThat(revision.parse(body).revision === plan.revision, 'refresh_plan', 409);
          await sql.rows('delete from whos.excerpts where plan_id=$1 and ref=$2', [plan.id, ref]);
          action = 'remove_excerpt';
        } else if (del && verb === 'payments' && ref) {
          requireThat(revision.parse(body).revision === plan.revision, 'refresh_plan', 409);
          withdrawPayment(plan, ref);
          action = 'withdraw_payment';
        } else if (post && verb === 'reset' && plan.demo && !ref) {
          requireThat(revision.parse(body).revision === plan.revision, 'refresh_plan', 409);
          await sql.rows('delete from whos.plans where id=$1', [plan.id]);
          const fresh = goa(token());
          await insert(sql, owner, fresh, row.demo_ends ? Number(row.demo_ends) : undefined);
          const reset = { id: fresh.id, revision: 1 };
          await record(owner, fresh.id, reset);
          return success(reset);
        } else {
          requireThat(post && !ref, 'unknown_operation', 404);
          data = await organizer(sql, plan, verb, body);
        }
      }
      if (config.publicDemo || row.demo_ends)
        requireThat(
          plan.revision < 48 && Buffer.byteLength(JSON.stringify(plan)) <= 16384,
          'reset_demo',
          409,
        );
      await save(sql, plan, actor, action);
      if (owner) data.revision = plan.revision;
      await record(principal, plan.id, data);
      return success(data.link ? withLink(data) : data);
    });
    if (delivery) {
      const d = delivery;
      try {
        await auth.sender!(d.to, d.code);
      } catch {
        // An earlier mail with the same code may have arrived. Do not cancel that one.
        if (!d.again)
          await db.transaction((s) =>
            s.rows('delete from whos.challenges where binding=$1 and verifier=$2', [d.binding, d.verifier]),
          );
        throw new Problem(503, 'delivery_unavailable');
      }
    }
    if (background) return success(await background());
    return result;
  };
  return async (req: Input): Promise<Result> => {
    try {
      return await run(req);
    } catch (e) {
      if (e instanceof Problem) return { status: e.status, data: { error: e.code } };
      // PostgreSQL cannot store a zero character or half an emoji.
      if (['22021', '22P02', '22P05'].includes((e as { code?: string }).code ?? ''))
        return { status: 400, data: { error: 'invalid_input' } };
      if (e instanceof z.ZodError)
        return {
          status: 400,
          data: {
            error: 'invalid_input',
            field: e.issues[0]?.path.filter((k) => typeof k === 'string' && k.length < 24).slice(0, 1)[0],
          },
        };
      return { status: 500, data: { error: 'operation_failed' } };
    }
  };
}
async function insert(sql: SQL, owner: string, plan: Plan, ends?: number) {
  const state = JSON.stringify(plan);
  await sql.rows(
    'insert into whos.plans(id,owner_id,demo,revision,state,demo_ends) values ($1,$2,$3,1,$4::jsonb,$5)',
    [plan.id, owner, plan.demo, state, ends ?? null],
  );
  await sql.rows(
    "insert into whos.decisions(plan_id,revision,actor,action,snapshot) values ($1,1,'organizer','create',$2::jsonb)",
    [plan.id, state],
  );
}

// Compare the activity's records, including votes which do not change its roster.
function slice(plan: Plan, k: string) {
  const expenses = Object.values(plan.expenses).filter((e) => e.activity === k);
  return {
    activity: plan.activities[k],
    tasks: Object.values(plan.tasks).filter((t) => t.activity === k),
    expenses,
    left: expenses.map((e) => plan.left?.[e.id]),
    proposals: plan.proposals.filter((p) => p.item.activity === k),
    payments: plan.payments
      .filter((p) => expenses.some((e) => e.id === p.expense))
      .map((p) => [p, plan.paymentSources[p.id]]),
  };
}
async function history(sql: SQL, plan: Plan, query: URLSearchParams) {
  const { activity, from, to } = z
    .strictObject({
      activity: id.optional(),
      from: z.iso.datetime({ offset: true }).optional(),
      to: z.iso.datetime({ offset: true }).optional(),
    })
    .parse(Object.fromEntries(query));
  if (activity) requireThat(plan.activities[activity], 'unknown_activity');
  if (from && to) requireThat(Date.parse(from) <= Date.parse(to), 'invalid_range');
  const rows = await sql.rows<{
    revision: number;
    actor: string;
    action: string;
    recorded: Date;
    snapshot?: Plan;
  }>(
    'select revision,actor,action,recorded' +
      (activity ? ',snapshot' : '') +
      ' from whos.decisions where plan_id=$1 order by revision',
    [plan.id],
  );
  let before: ReturnType<typeof slice> | undefined;
  return rows.flatMap(({ snapshot, ...entry }) => {
    const time = new Date(entry.recorded).valueOf();
    if (activity && snapshot) {
      const next = slice(snapshot, activity),
        changed = !isDeepStrictEqual(next, before);
      before = next;
      if (!changed || !next.activity) return [];
    }
    return (from && time < Date.parse(from)) || (to && time > Date.parse(to)) ? [] : [entry];
  });
}
