import './plain-errors.js';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseSource, prepare } from '../src/client/imports/index.js';
import { ocrSource } from '../src/client/imports/sources.js';
import { buildRequest } from '../src/client/imports/request.js';
import { database } from '../src/server/db.js';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { ollamaProvider } from '../src/providers.js';
import type { Provider } from '../src/contracts.js';

export async function importCases(
  provider: Provider,
  dsn?: string,
  print: (line: string) => void = () => {},
) {
  assert.equal(provider.name, 'ollama');
  const db = await database();
  try {
    const api = createApi(db, { secret: token(), provider, dsn });
    async function send(path: string, bearer?: string, body?: unknown, expected = 200, operation = token()) {
      const r = await api({ path: '/api/' + path, method: body ? 'POST' : 'GET', bearer, body, operation });
      assert.equal(
        r.status,
        expected,
        path.split('/')[0] + ' ' + JSON.stringify(r.status === 200 ? 'ok' : r.data),
      );
      return r.data as any;
    }
    const { id, token: owner } = await send('demos', undefined, {});
    const path = 'plans/' + id;
    const read = () => send(path, owner);
    const post = (verb: string, body: unknown, status = 200, operation?: string) =>
      send(path + '/' + verb, owner, body, status, operation);
    const trace = (name: string, out: any) => {
      const root = out.trace.spans[0];
      print(
        name +
          '   ' +
          out.trace.mode +
          '   ' +
          out.trace.traceId +
          '   ' +
          root.durationMs +
          ' ms   ' +
          out.usage.input +
          ' in   ' +
          out.usage.output +
          ' out',
      );
      assert(out.trace.flushed);
    };
    await post('participants', { revision: 1, participant: { id: 'aman2', name: 'Aman' } });
    const before = await read();
    const draft = prepare([
      parseSource(
        JSON.stringify({
          messages: [{ sender_name: '@aman7', content: 'Only staying Saturday night now.' }],
        }),
        { format: 'instagram' },
      ),
    ]);
    const unmatched = buildRequest(draft, before, { batch: 'sampleig', approve: true });
    assert.equal(unmatched.local.review[0]?.reason, 'unlinked');
    assert(!JSON.stringify(unmatched.request).includes('@aman7'));
    const unknown = await post('analyze', unmatched.request);
    trace('D. Unlinked account', unknown);
    assert.deepEqual(unknown.changes, []);
    assert.deepEqual(unknown.review, ['m001']);
    assert.deepEqual(await read(), before);
    const chosen = buildRequest(draft, before, {
      batch: 'sampleig',
      approved: { u1: 'aman' },
      approve: true,
    });
    const matched = await post('analyze', chosen.request);
    trace('D. Confirmed match', matched);
    assert.deepEqual(matched.changes, [
      { kind: 'attendance', person: 'aman', activity: 'fri', after: 'cancelled' },
    ]);
    assert.deepEqual(await read(), before);
    const proof = matched.citations[0].proof;
    assert.equal(proof[0].app, 'instagram');
    const {
      proposals: [decision],
    } = await post('proposals', {
      revision: 2,
      changes: matched.changes,
      select: [0],
      proof,
      reason: 'Saturday arrival',
    });
    const pending = await read();
    assert.equal(pending.plan.activities.fri.attendance.aman.status, 'confirmed');
    await send('proposals/' + decision.id + '/decisions?plan=' + id, owner, {
      version: decision.version,
      accept: true,
    });
    const after = await read();
    assert.equal(after.plan.activities.fri.attendance.aman.status, 'cancelled');
    assert.deepEqual(after.plan.activities.fri.attendance.aman.sources, ['sampleig_r1']);
    assert.deepEqual(before.plan.activities.sat, after.plan.activities.sat);
    assert.deepEqual(before.plan.expenses, after.plan.expenses);
    assert.equal(after.excerpts.sampleig_r1, null);
    print('D. No match, no change. Explicit confirmation removed Friday only. No quote synced.');
    const paid = prepare([
      parseSource('24/12/2026, 16:15 - Priya: I paid ₹1,200', { format: 'whatsapp', dateOrder: 'dmy' }),
      ocrSource([{ text: 'Priya: I paid ₹1,200', confidence: 0.99 }]),
    ]);
    paid.aliasesReviewed = true;
    const row = paid.messages.find((m) => m.reason === 'verify-ocr')!;
    assert(row && row.sender);
    row.status = 'include';
    const source = paid.participants.find((p) => p.id === row.sender)!;
    source.aliasOf = 'u1';
    const approved = buildRequest(paid, after, {
      batch: 'samplepay',
      approve: true,
      approved: { u1: 'priya' },
    });
    const result = await post('analyze', approved.request);
    trace('E. Overlap', result);
    assert.equal(result.claims.length, 1);
    const claim = result.claims[0];
    assert.equal(claim.from, 'priya');
    assert.equal(claim.currency, 'INR');
    assert.equal(claim.amount, 120000);
    assert.equal(claim.review, false);
    assert.equal(claim.proof.length, 2);
    assert.deepEqual(await read(), after);
    const report = {
      revision: after.plan.revision,
      id: 'reported',
      expense: 'room',
      from: claim.from,
      to: 'rahul',
      reviewed: true,
      proof: claim.proof,
      amount: claim.amount,
      currency: claim.currency,
    };
    const op = token();
    await post('import-payment', report, 200, op);
    await post('import-payment', report, 200, op);
    const final = await read();
    await post(
      'import-payment',
      { ...report, id: 'again', revision: final.plan.revision, distinct: true },
      409,
    );
    const reports = final.plan.payments.filter((p: any) => p.status === 'reported');
    assert.equal(reports.length, 1);
    assert.equal(reports[0].source, 'samplepay_r1');
    assert.deepEqual(final.plan.paymentSources.reported, ['samplepay_r2']);
    assert.deepEqual(final.balances, before.balances);
    assert(!JSON.stringify(final).includes('I paid'));
    assert.deepEqual(await read(), final);
    print('E. Two sources, one pending INR 1,200 report. No confirmed receipt. Balances unchanged.');
  } finally {
    await db.close();
  }
}
if (process.argv[1]?.endsWith('/import-cases.ts')) {
  const { values } = parseArgs({ options: { 'hosted-trace': { type: 'boolean' } } });
  if (values['hosted-trace'] && existsSync('.env')) process.loadEnvFile();
  const dsn = values['hosted-trace'] ? process.env.SENTRY_DSN : undefined;
  if (values['hosted-trace']) assert(dsn);
  await importCases(ollamaProvider('qwen3.5:4b'), dsn, console.log);
}
