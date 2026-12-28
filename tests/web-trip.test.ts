import { expect,test } from 'vitest';
import { token } from '../src/server/auth.js';
import { split } from '../src/domain/money.js';
import { goa,makePlan,type Plan } from '../src/domain/plan.js';
import { prepare } from '../src/domain/proposals.js';
import { answerOf,asked,caseOf,cases,caseText,each,evenly,readTopic,replyText,stageOfCase,storyOf,topicPath,upTo } from '../web/cases.js';

const friday=(plan:Plan)=>prepare(plan,{revision:plan.revision,select:[0,1],reason:'Aman will not stay on Friday night.',sources:[],changes:[
  {kind:'attendance',person:'aman',activity:'fri',after:'cancelled'},{kind:'split',expense:'room',shares:split(600000,['neha','priya','rahul'])}]},token);

test('the equal shares on the screen are the shares that the server makes',()=>{
  for(const total of [1,2,99,100,1000000,600001,833333])for(const n of [1,2,3,4,7,12]){
    const people=Array.from({length:n},(_,i)=>'p'+(n-i));
    expect(evenly(total,people)).toEqual(split(total,people));
  }
  expect(evenly(500,[])).toEqual({});
  expect(each({a:334,b:333,c:333,d:0})).toEqual({low:333,high:334});
  expect(each({a:400,b:200})).toBeUndefined();
  expect(upTo({a:334,b:333},'INR')).toBe('up to ₹3.34');
  expect(upTo({a:200000,b:200000},'INR')).toBe('₹2,000');
});
test('the requests of one change stand together, and the change says how far it has got',()=>{
  const plan=goa('case');
  expect(cases(plan)).toEqual([]);
  friday(plan);
  const [c]=cases(plan),[reply,cost]=[c!.replies[0]!,c!.splits[0]!];
  expect(cases(plan)).toHaveLength(1);
  expect(caseOf(plan,cost.id)?.id).toBe(c!.id);
  expect(storyOf(plan)?.id).toBe(c!.id);
  expect(caseText(plan,c!)).toBe('Aman will join on Saturday, not Friday.');
  expect(asked(plan,[cost.item])).toEqual(['neha','priya','rahul']);
  expect(stageOfCase(c!)).toBe('asked');
  reply.state='applied';
  expect(stageOfCase(c!)).toBe('waiting');
  cost.votes.push({person:'neha',accept:true,at:'2027-01-01T00:00:00Z'});
  expect([answerOf(c!,'neha'),answerOf(c!,'priya')]).toEqual([true,undefined]);
  expect(stageOfCase(c!)).toBe('waiting');
  cost.state='applied';
  expect(stageOfCase(c!)).toBe('agreed');
  cost.state='declined';
  expect(stageOfCase(c!)).toBe('declined');
  cost.state='stale';
  expect(stageOfCase(c!)).toBe('expired');
});
test('asking again after a no continues the same change',()=>{
  const plan=goa('again');
  friday(plan);
  const [reply,cost]=plan.proposals;
  reply!.state='applied';cost!.state='declined';
  plan.activities.fri!.attendance.aman!.status='cancelled';
  prepare(plan,{revision:plan.revision,select:[0],reason:'A lower price.',sources:[],changes:[{kind:'split',expense:'room',newTotal:480000,shares:split(480000,['neha','priya','rahul'])}]},token);
  const all=cases(plan);
  expect(all).toHaveLength(1);
  expect(all[0]!.replies.map(p=>p.id)).toEqual([reply!.id]);
  expect(all[0]!.splits).toHaveLength(1);
  expect(all[0]!.splits[0]!.item.total).toBe(480000);
  expect(stageOfCase(all[0]!)).toBe('waiting');
});
test('other trips get plain words about their own data',()=>{
  const plan=makePlan('trip',{title:'Lake',participants:[{id:'a',name:'Ana'},{id:'b',name:'Ben'}],activities:[{id:'boat',title:'Boat trip'}]});
  const reply=(person:string,after:'cancelled'|'confirmed'|'tentative')=>({person,activity:'boat',after});
  expect(replyText(plan,[reply('a','cancelled')])).toBe('Ana is not going to Boat trip.');
  expect(replyText(plan,[reply('a','confirmed'),reply('b','confirmed')])).toBe('Ana and Ben are going to Boat trip.');
  expect(replyText(plan,[reply('b','tentative')])).toBe('Ben may come to Boat trip.');
  expect(storyOf(plan)).toBeUndefined();
});
test('the address of a change can be read back, and a broken one opens nothing',()=>{
  for(const t of [{reply:{activity:'fri',person:'aman',after:'cancelled' as const}},{split:'room'},{again:'x1'},{request:'x2'}])expect(readTopic(topicPath(t))).toEqual(t);
  for(const bad of ['/change','/change#','/change#reply.fri.aman','/change#reply.fri.aman.maybe','/change#other.x','/change#split'])expect(readTopic(bad)).toBeUndefined();
});
