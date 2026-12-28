import { dates,people,planURL,request,todo,type Hotel,type Plan,type Session,type Snapshot,type Trip } from './api.js';
import type { BarTrip,Stage } from './look/index.js';

export type Ready={session:Session;data:Snapshot;hotel?:Hotel};
/** The Goa weekend with the change that the design tells its story with. */
export const isGoa=(plan:Plan)=>!!plan.demo&&plan.activities.fri?.title==='Friday hotel'&&!!plan.expenses.room;
export const loadHotel=()=>request<Hotel>('/api/replay/hotel').catch(()=>undefined);

/** Opens a trip of this session with everything its page needs, so the page arrives complete. */
export async function load(session:Session,sample=false):Promise<Ready|undefined>{
  const read=<T,>(path:string)=>request<T>(path,{bearer:session.token});
  let id=session.id;
  if(!id||sample){
    const list=await read<Trip[]>('/api/plans');
    id=(sample?list.find(t=>t.id===session.id&&t.demo)??list.find(t=>t.demo):list[0])?.id??'';
  }
  if(!id)return;
  const data=await read<Snapshot>(planURL(id));
  if(sample&&!isGoa(data.plan))return;
  return {session:{...session,id},data,hotel:isGoa(data.plan)?await loadHotel():undefined};
}

/** "15–17 Jan 2027", with the dash as close as the design sets it. */
export const shortDates=(plan:Plan)=>dates(plan).replace(/^(\d+)\s*–\s*(?=\d+ \p{L}+ \d+$)/u,'$1–');

const tones=['Aman','Neha','Priya','Rahul'] as const;
/** The four friends of the sample keep their glass. Everyone else gets one of the same four, in order. */
export function toned(names:string[]){
  let next=0;
  return names.map(name=>({name,tone:tones.find(t=>t===name)??tones[next++%tones.length]!}));
}

/** Where Aman's change stands. Nothing is said about it when the plan took another way. */
function stageOf(plan:Plan,open:boolean,dismissed:boolean):Stage|undefined{
  if(open)return dismissed?'dismissed':'review';
  const latest=plan.proposals.filter(p=>p.state!=='stale'&&(p.item.kind==='split'&&p.item.expense==='room'||
    p.item.kind==='attendance'&&p.item.person==='aman'&&p.item.activity==='fri'));
  const split=latest.findLast(p=>p.item.kind==='split');
  if(split?.state==='declined')return 'declined';
  if(split?.state==='applied')return 'agreed';
  if(latest.some(p=>p.state==='pending'))return 'waiting';
}
/** The chat with the first answer to a question directly below it. Everything else keeps its place. */
function answered(messages:Hotel['messages']){
  const rows=[...messages];
  for(const question of messages){
    const from=rows.findIndex(m=>m.replyTo===question.id);
    if(from<0)continue;
    const [answer]=rows.splice(from,1);
    rows.splice(rows.indexOf(question)+1,0,answer!);
  }
  return rows;
}
export function barTrip(plan:Plan,hotel:Hotel|undefined,open:boolean,dismissed:boolean):{trip:BarTrip;stage?:Stage}{
  const stage=hotel?stageOf(plan,open,dismissed):undefined;
  const count=todo(plan).length;
  return {stage,trip:{
    title:plan.title,dates:shortDates(plan),people:toned(people(plan).map(p=>p.name)),
    note:stage?undefined:count?count+(count===1?' thing':' things')+' to look at':'Nothing is waiting',
    talk:stage&&hotel?answered(hotel.messages).map(m=>[m.author,m.text]):null,
  }};
}
/** "Aman, Neha and Priya", or "Aman, Neha, Priya and 5 others". */
export function listed(names:string[],limit=5){
  const shown=names.length>limit?[...names.slice(0,limit-1),names.length-limit+1+' others']:names;
  return shown.length>1?shown.slice(0,-1).join(', ')+' and '+shown.at(-1):shown[0]??'';
}
