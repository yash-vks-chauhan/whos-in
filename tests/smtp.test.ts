import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { generate } from 'selfsigned';
import { SMTPServer } from 'smtp-server';
import { expect, test } from 'vitest';
import { createApi } from '../src/server/api.js';
import { smtp, token } from '../src/server/auth.js';
import { database } from '../src/server/db.js';

test('verified STARTTLS delivers login and expense codes locally, with a separate vote', async () => {
  const host = '127.0.0.1';
  const from = 'sender@example.invalid',
    owner = 'owner@example.invalid',
    guest = 'guest@example.invalid';
  const user = token(),
    password = token();
  const tls = await generate([{ name: 'commonName', value: 'localhost' }], {
    keyType: 'ec',
    notAfterDate: new Date(Date.now() + 3_600_000),
    extensions: [
      {
        name: 'subjectAltName',
        altNames: [
          { type: 7, ip: host },
          { type: 2, value: 'localhost' },
        ],
      },
    ],
  });
  const inbox: { to: string; body: string }[] = [];
  let logins = 0;
  const server = new SMTPServer({
    name: 'localhost',
    secure: false, // upgrade with STARTTLS on an ephemeral port
    cert: tls.cert,
    key: tls.private,
    disableReverseLookup: true,
    onAuth(auth, session, done) {
      if (
        !session.secure ||
        session.remoteAddress !== host ||
        auth.username !== user ||
        auth.password !== password
      )
        return done(Error('Expected authenticated TLS on loopback'));
      logins++;
      done(null, { user });
    },
    onData(stream, session, done) {
      const { mailFrom, rcptTo } = session.envelope;
      const to = rcptTo[0]?.address;
      if (
        !session.secure ||
        session.user !== user ||
        !mailFrom ||
        mailFrom.address !== from ||
        rcptTo.length !== 1 ||
        (to !== owner && to !== guest)
      ) {
        stream.resume();
        return done(Error('Unexpected envelope'));
      }
      text(stream).then((body) => {
        inbox.push({ to, body: body.replace(/=\r?\n/g, '') });
        done();
      }, done);
    },
  });
  const db = await database();
  try {
    server.listen(0, host);
    await once(server.server, 'listening');
    const address = server.server.address();
    if (!address || typeof address === 'string' || address.address !== host) throw Error('Expected loopback');
    const env = {
      SMTP_HOST: host,
      SMTP_PORT: String(address.port),
      SMTP_USER: user,
      SMTP_PASSWORD: password,
      SMTP_FROM: from,
    };
    const secret = token();
    const pinned = { ...env, API_TEST_INBOX: owner };
    expect(smtp({ env: pinned })).toBeUndefined();
    const guarded = smtp({ env: { ...pinned, SMTP_FROM: owner, SMTP_USER: owner } });
    expect(guarded).toBeDefined();
    await expect(guarded!(guest, '123456')).rejects.toThrow('delivery_unavailable');
    await expect(guarded!(owner + ', ' + guest, '123456')).rejects.toThrow('delivery_unavailable');
    expect(logins).toBe(0);
    const untrusted = createApi(db, { secret, sender: smtp({ env }) });
    expect(await untrusted({ method: 'POST', path: '/api/auth/start', body: { email: owner } })).toEqual({
      status: 503,
      data: { error: 'delivery_unavailable' },
    });
    expect(logins).toBe(0);
    expect(inbox).toHaveLength(0);

    const api = createApi(db, { secret, sender: smtp({ env, ca: Buffer.from(tls.cert) }) });
    const call = async (path: string, bearer: string, body?: object, status = 200) => {
      const result = await api({
        method: body ? 'POST' : 'GET',
        path: '/api/' + path,
        bearer,
        body,
        operation: token(),
      });
      expect(result.status).toBe(status);
      return result.data as any;
    };
    const delivered = (result: object, to: string) => {
      expect(result).toMatchObject({ mode: 'email' });
      expect(result).not.toHaveProperty('code');
      const message = inbox.shift();
      expect(message?.to).toBe(to);
      const code = message?.body.match(/^Your code is (\d{6})\./m)?.[1];
      expect(code).toBeDefined();
      return code;
    };
    const login = delivered(await call('auth/start', '', { email: owner }), owner);
    const { token: organizer } = await call('auth/confirm', '', { email: owner, code: login });
    const { id } = await call('plans', organizer, {
      title: 'Club outing',
      participants: [
        { id: 'host', name: 'Host' },
        { id: 'guest', name: 'Guest' },
      ],
      activities: [{ id: 'rail', title: 'Train' }],
    });
    const plan = 'plans/' + id;
    await call(plan + '/contacts', organizer, {
      revision: 1,
      person: 'guest',
      email: guest,
      confirmed: true,
    });
    const { token: participant } = await call(plan + '/links', organizer, {
      person: 'guest',
      scope: 'finance',
    });
    const amount = 1201;
    const {
      proposals: [proposal],
    } = await call(plan + '/proposals', organizer, {
      revision: 3,
      reason: 'Ticket advanced by host',
      select: [0],
      changes: [
        {
          kind: 'split',
          expense: 'ticket',
          shares: { guest: amount },
          create: { payer: 'host', activity: 'rail', total: amount, currency: 'INR', title: 'Train ticket' },
        },
      ],
    });
    const target = { proposal: proposal.id, version: 1, amount };
    const vote = 'proposals/' + proposal.id + '/decisions';
    const accept = { version: 1, amount, accept: true };
    const code = delivered(await call('verification/start', participant, target), guest);
    expect(await call(vote, participant, accept, 403)).toEqual({ error: 'verification_required' });
    expect(await call('verification/confirm', participant, { ...target, code })).toEqual({
      verified: true,
      decided: false,
    });
    const before = (await call(plan, organizer)).plan;
    expect(before.proposals[0]).toMatchObject({ state: 'pending', votes: [] });
    expect(before.expenses).toEqual({});
    expect(await call(vote, participant, { ...accept, amount: amount + 1 }, 409)).toEqual({
      error: 'changed_amount',
    });
    expect(await call(vote, participant, accept)).toMatchObject({ state: 'applied' });
    const after = (await call(plan, organizer)).plan;
    expect(after.proposals[0].votes).toMatchObject([
      { person: 'guest', amount, accept: true, verification: 'email' },
    ]);
    expect(after.expenses.ticket.shares).toEqual({ guest: amount });
    expect(logins).toBe(2);
    expect(inbox).toHaveLength(0);
  } finally {
    await new Promise<void>((resolve) => server.close(resolve));
    await db.close();
  }
}, 30_000);
