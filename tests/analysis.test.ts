import { test, expect, vi } from 'vitest';
import * as Sentry from '@sentry/node';
import { crc32 } from 'node:zlib';
import { PNG } from 'pngjs';
import { analyze, readCrop, runReceipt, AnalysisFailure } from '../src/server/analysis.js';
import { goa } from '../src/domain/plan.js';
import type { Provider } from '../src/contracts.js';

const make = () => ({
  revision: 1,
  reviewed: true,
  allowCloud: true,
  chat: { messages: [{ id: 'm001', author: 'P1', text: 'Who needs dinner?' }] },
});
test('declined cloud use and suspect identifying data stop before any requests', () => {
  const model: Provider = { name: 'anthropic', model: 'fixture', complete: vi.fn() };
  const plan = goa('goa');
  expect(() => analyze(plan, { ...make(), allowCloud: undefined }, model)).toThrow('approve_cloud_text');
  expect(() => analyze(plan, { ...make(), revision: 0 }, model)).toThrow('refresh_plan');
  for (const input of [
    { text: 'a@example.com' },
    { text: '+1 456 123 4567' },
    { author: 'Real Name' },
    { id: 'mobile123' },
    { author: 'P2' },
  ]) {
    const body = make();
    Object.assign(body.chat.messages[0]!, input);
    expect(() => analyze(plan, body, model)).toThrow('review_redactions');
  }
  expect(model.complete).not.toHaveBeenCalled();
});
test('failure releases the runner, redacts error text and never changes the plan', async () => {
  const plan = goa('goa'),
    snapshot = structuredClone(plan);
  const model: Provider = {
    name: 'anthropic',
    model: 'fixture',
    complete: vi.fn(async () => {
      throw Error('private text');
    }),
  };
  // Dates, times and amounts are no phone numbers, so both texts reach the model.
  for (const text of ['Dinner on 2026-12-25 10:00?', 'Rooms are ₹12000-15000 for 3 nights']){
    const body=make();
    body.chat.messages[0]!.text=text;
    const failure=await analyze(plan,body,model).catch(e=>e);
    expect(failure).toBeInstanceOf(AnalysisFailure);
    expect(failure.message).toBe('analysis_failed_retry');
    expect(failure.report).toMatchObject({calls:1,reason:'unknown',mode:'local',trace:expect.stringMatching(/^[0-9a-f]{32}$/)});
    expect(failure.report.spans).toEqual(expect.arrayContaining([expect.objectContaining({op:'gen_ai.chat',status:'error'})]));
    expect(JSON.stringify(failure)).not.toMatch(/private text|dinner/);
  }
  expect(plan).toEqual(snapshot);
  expect(model.complete).toHaveBeenCalledTimes(2);
});
test('stopping an analysis reaches the running model',async()=>{
  const stop=new AbortController(),seen:unknown[]=[];
  const model:Provider={name:'ollama',model:'fixture',complete:async req=>{seen.push(req.signal);throw Error('stopped')}};
  await analyze(goa('goa'),make(),model,undefined,stop.signal).catch(()=>{});
  expect(seen).toEqual([stop.signal]);
});
test('stored trace summaries exclude provider details, unreviewed names, checks and other operations',()=>{
  const span={durationMs:21,status:'error' as const,spanId:'123',name:'Private marker',checks:{why:'Private marker'}};
  const receipt=runReceipt({mode:'local',traceId:'t',flushed:true,spans:[
    {...span,op:'gen_ai.chat',usage:{input:14,output:10}},
    {...span,op:'gen_ai.execute_tool',name:'execute_tool Private marker'},
    {...span,op:'gen_ai.execute_tool',name:'execute_tool retrieve_evidence'},
    {...span,op:'private'},
  ]});
  expect(JSON.stringify(receipt)).not.toMatch(/private|marker|checks/i);
  expect(receipt.spans.map(s=>s.name)).toEqual(['Model call','Planning tool','retrieve_evidence']);
  expect(receipt.calls).toBe(1);
});
test('only an approved crop reaches vision. No image, OCR content or metadata appears in spans', async () => {
  const bytes = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  const data = Buffer.from('tEXtComment\0hidden-metadata');
  const size = Buffer.alloc(4),
    checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length - 4);
  checksum.writeUInt32BE(crc32(data));
  const png = Buffer.concat([bytes.subarray(0, 33), size, data, checksum, bytes.subarray(33)]).toString(
    'base64',
  );
  const malformed = Buffer.concat([bytes, Buffer.from('trailing-data')]).toString('base64');
  let delivered = '';
  const envelopes: unknown[] = [];
  const provider = vi.fn(async (image: string) => {
    delivered = image;
    Sentry.getClient()!.on('beforeEnvelope', (e) => envelopes.push(e));
    return { model: 'fixture', text: 'private-quote\n[?]', usage: { input: 15, output: 3 } };
  });
  expect(() => readCrop({ png }, provider)).toThrow();
  expect(() => readCrop({ approvedCrop: true, png: 'YWJj' }, provider)).toThrow('review_png_crop');
  expect(() => readCrop({ approvedCrop: true, png: malformed }, provider)).toThrow('review_png_crop');
  expect(provider).not.toHaveBeenCalled();
  const result = await readCrop({ approvedCrop: true, png }, provider);
  expect(result.reviewRequired).toBe(true);
  expect(result.lines).toEqual(['private-quote', '[?]']);
  expect(PNG.sync.read(Buffer.from(delivered, 'base64')).width).toBe(2);
  expect(Buffer.from(delivered, 'base64').toString()).not.toContain('hidden-metadata');
  const event = JSON.stringify(envelopes);
  expect(event).toContain('gen_ai.chat');
  expect(event).not.toContain('private-quote');
  expect(event).not.toContain(delivered);
});
