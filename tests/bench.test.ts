import { test, expect } from 'vitest';
import { assess, observe, suite, type Scenario } from '../bench/cases.js';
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
