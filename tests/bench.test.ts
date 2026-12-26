import { spawnSync } from 'node:child_process';
import { test, expect } from 'vitest';
import { assess, fieldSuite, observe, stressSuite, suite, type Scenario } from '../bench/cases.js';
import { aggregate, percentile } from '../bench/metrics.js';
import type { Roster } from '../src/roster.js';

const c: Scenario = {
  name: 'ride', group: 'synthetic', focus: 'two people with one display name', split: 'development',
  messages: [
    { id:'q', author:'Host', text:'Seats?' },
    { id:'a', author:'Ali', participantId:'first', text:'Me', replyTo:'q' },
    { id:'b', author:'Ali', participantId:'second', text:'Me', replyTo:'q' },
    { id:'c', author:'Ali', participantId:'first', text:'Confirmed', replyTo:'q' },
  ],
  expected:{counts:{q:1},people:['q c confirmed'],review:[]},
};

test('CPU benchmarks require local mode and reject cloud mode before loading credentials', () => {
  for (const flags of [[], ['--live'], ['--local', '--live'], ['--local']]) {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'bench/run.ts', '--cpu', ...flags], {
      encoding:'utf8', env:{ PATH:process.env.PATH }, timeout:15_000,
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain(flags.length === 1 && flags[0] === '--local' ? '--run' : '--local');
  }
}, 65_000);

test('stress cases use fixed answer keys and retain speaker and quote IDs under a long interruption', () => {
  const cases=stressSuite();
  expect(cases).toHaveLength(36);
  const previous=new Set([...fieldSuite(),...suite(),...suite(true),...suite(false,true)].map(c=>c.name));
  expect(cases.every(c=>!previous.has(c.name))).toBe(true);
  for (const c of cases.filter(c=>c.group==='stress-long')) {
    const short=cases.find(s=>s.name===c.name.slice(0,-5))!;
    expect(c.messages.filter(m=>!m.id.startsWith('f'))).toEqual(short.messages);
    expect(c.expected).toEqual(short.expected);
    expect(c.messages.length).toBeGreaterThan(130);
  }
  expect(aggregate(cases.map(scenario => ({scenario,observed:scenario.expected})))).toMatchObject({total:36,exact:36});
});

test('field labels are complete and metric denominators include all cases', () => {
  const cases = fieldSuite();
  expect(cases.filter(x => x.split === 'development')).toHaveLength(100);
  expect(cases.filter(x => x.split === 'holdout')).toHaveLength(50);
  const score = aggregate(cases.map(scenario => ({ scenario, observed: scenario.expected })));
  expect(score).toMatchObject({ total: 150, exact: 150, counts: 150, errors: 0, falseStarts: 0 });
  for (const key of ['invitations','confirmed','cancelled','tentative','guests','reviews','evidence'] as const)
    expect(score[key]).toMatchObject({ precision: 1, recall: 1, missed: 0, extra: 0 });
  expect(percentile([8,7,6,5,4,3,2,1], .5)).toBe(4);
  expect(percentile([], .95)).toBeNull();
});

test('a correct total can hide a speaker swap, a missing run or stale evidence', () => {
  const swap = { ...c.expected, people: ['q b confirmed'] };
  const stale = { ...c.expected, people: ['q a confirmed'] };
  const score = aggregate([{ scenario:c, observed:swap }, { scenario:c, observed:stale }, {scenario:c}]);
  expect(score).toMatchObject({ total:3, errors:1, exact:0, counts:2, evidence:{hits:0},
    confirmed:{hits:1,predicted:2,reference:3},extraSeats:1,lostSeats:2 });
  expect(aggregate([{scenario:c}]).confirmed.precision).toBeNull();
  const quiet = { ...c, expected: { counts: {}, people: [], review: [] } };
  expect(aggregate([{scenario:quiet},{scenario:quiet,observed:c.expected}]))
    .toMatchObject({ exact:0, errors:1, chatter:2, falseStarts:1 });
});

test('guest precision is calculated per speaker with multiplicity, not per group', () => {
  const scenario = { ...c, expected: {counts:{q:4},people:['q c confirmed +2','q b confirmed'], review:['c guest_name']} };
  const observed = {counts:{q:4},people:['q c confirmed +1','q b confirmed +1'], review:['c guest_name','b guest_name']};
  expect(aggregate([{scenario, observed}])).toMatchObject({
    counts:1, exact:0, guests:{ hits:1, predicted:2, reference:2, precision:.5, recall:.5 }, extraSeats:1, lostSeats:1,
  });
});

test('all reference rosters reconcile to source messages and attendance totals', () => {
  const cases=suite();
  expect(cases).toHaveLength(36);
  expect(cases.filter(c=>c.split==='holdout')).toHaveLength(6);
  for (const scenario of cases) expect(assess(scenario,scenario.expected).exact).toBe(true);
});

test('the follow-up suite has separate messages and references', () => {
  const main = suite();
  const fresh = suite(true);
  expect(fresh).toHaveLength(6);
  const histories = new Set(main.map(c => JSON.stringify(c.messages)));
  for (const scenario of fresh) {
    expect(scenario.split).toBe('holdout');
    expect(histories.has(JSON.stringify(scenario.messages))).toBe(false);
    histories.add(JSON.stringify(scenario.messages));
    expect(assess(scenario, scenario.expected).exact).toBe(true);
  }
});

test('all five WhatsApp cases keep the complete source sequence and valid final evidence', () => {
  const cases=suite(false,true);
  expect(cases.map(c=>c.messages.length)).toEqual([236,317,607,280,360]);
  expect(cases.filter(c=>c.split==='holdout')).toHaveLength(1);
  for (const c of cases) expect(assess(c,c.expected).exact).toBe(true);
});

test('a phantom invitation fails the activity check even if it has no seats', () => {
  const observed = {...c.expected, counts:{q:1, old:0}};
  expect(assess(c,observed)).toMatchObject({exact:false, counts:false, extraSeats:0, lostSeats:0});
});

test('a wrong person behind the same count and display name loses one seat and adds another', () => {
  const actual={...c.expected,people:['q b confirmed']};
  expect(assess(c,actual)).toMatchObject({exact:false,counts:true,extraSeats:1,lostSeats:1});
});

test('an outdated source fails strict matching without counting an additional seat', () => {
  expect(assess(c,{...c.expected,people:['q a confirmed']}))
    .toMatchObject({exact:false,extraSeats:0,lostSeats:0});
});

test('the scorer verifies the actual participant on the cited source', () => {
  const roster: Roster = {activities:[{id:'q',label:'Seats',count:1,people:[
    {name:'Ali',participant:'P2',status:'confirmed',guests:0,evidence:['q','c']}
  ]}], questions:[]};
  expect(assess(c,observe(c,roster)).exact).toBe(true);
  roster.activities[0]!.people[0]!.participant='P3';
  expect(assess(c,observe(c,roster)).exact).toBe(false);
});

test('a repeated clarification and an extra guest are both counted', () => {
  const expected={...c.expected,review:['c guest_name'],people:['q c confirmed +1'],counts:{q:2}};
  const result=assess({...c,expected},{...expected,review:['c guest_name','c guest_name'],people:['q c confirmed +2'],counts:{q:3}});
  expect(result).toMatchObject({exact:false,extraReview:['c guest_name'],extraSeats:1,lostSeats:0});
});
