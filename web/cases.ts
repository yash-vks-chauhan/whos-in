import { sameSubject } from '../src/domain/subject.js';
import { list } from '../src/domain/wording.js';
import { inNameOrder,money,statusLabel,who,type Change,type Item,type Plan,type Proposal,type Reference } from './api.js';

// The screens of version 2 speak about one change: a reply, the bills that follow from it, and a job
// that somebody else takes over. The server keeps a request for each part. This puts them together again.

export type Split=Extract<Item,{kind:'split'}>;
export type Reply=Extract<Item,{kind:'attendance'}>;
export type Job=Extract<Item,{kind:'task'}>;
type Of<T>=Proposal&{item:T};
export type Case={
  /** The first request of the change. It names the change in an address. */
  id:string;activity:string;reason:string;chat:boolean;
  replies:Of<Reply>[];splits:Of<Split>[];jobs:Of<Job>[];
};
export type CaseStage='asked'|'waiting'|'agreed'|'declined'|'expired';

const open=(p:Proposal)=>p.state==='pending';
const over=(p:Proposal)=>p.state==='declined'||p.state==='stale';
const parts=(c:Case):Proposal[]=>[...c.replies,...c.splits,...c.jobs];

/** Every change that was asked for, oldest first. */
export function cases(plan:Plan):Case[]{
  const batches:Proposal[][]=[];
  for(const p of plan.proposals){
    const last=batches.at(-1),first=last?.[0];
    if(last&&first&&first.reason===p.reason&&first.sources.join()===p.sources.join()&&!last.some(x=>sameSubject(x.item,p.item)))last.push(p);
    else batches.push([p]);
  }
  const all=batches.flatMap(batch=>[...new Set(batch.map(p=>p.item.activity))].map((activity):Case=>{
    const mine=batch.filter(p=>p.item.activity===activity),of=<T,>(kind:Item['kind'])=>mine.filter(p=>p.item.kind===kind) as Of<T>[];
    return {id:mine[0]!.id,activity,reason:mine[0]!.reason,chat:mine[0]!.sources.length>0,replies:of<Reply>('attendance'),splits:of<Split>('split'),jobs:of<Job>('task')};
  }));
  // Asking again continues the same change. What was refused or ran out before makes room for it.
  for(const [i,c] of all.entries())for(const old of all.slice(0,i)){
    const again=(p:Proposal)=>over(p)&&parts(c).some(x=>sameSubject(x.item,p.item));
    if(!parts(old).some(again))continue;
    const bill=old.splits.some(again);
    old.replies=old.replies.filter(p=>!again(p));old.splits=old.splits.filter(p=>!again(p));old.jobs=old.jobs.filter(p=>!again(p));
    if(!bill||old.splits.length||old.activity!==c.activity)continue;
    c.replies.unshift(...old.replies);c.jobs.unshift(...old.jobs.filter(p=>!c.jobs.some(x=>x.item.task===p.item.task)));
    old.replies=[];old.jobs=[];
  }
  return all.filter(c=>parts(c).length);
}
export function stageOfCase(c:Case):CaseStage{
  if(c.replies.some(open))return 'asked';
  if(c.splits.some(p=>p.state==='declined')||!c.splits.length&&parts(c).every(p=>p.state==='declined'))return 'declined';
  if(c.splits.some(open)||!c.splits.length&&!c.replies.length&&c.jobs.some(open))return 'waiting';
  if(c.splits.some(p=>p.state==='stale')||parts(c).every(over))return 'expired';
  return 'agreed';
}
export const caseOf=(plan:Plan,proposal:string)=>cases(plan).find(c=>parts(c).some(p=>p.id===proposal));
/** Aman's change, which the design tells its story with. */
export const storyOf=(plan:Plan)=>cases(plan).findLast(c=>c.replies.some(({item,state,votes})=>item.person==='aman'&&item.activity==='fri'&&item.after==='cancelled'&&
  state!=='stale'&&!votes.some(v=>!v.accept&&v.person==='organizer')));

/** Everyone who has to say yes to a cost, by name. */
export const asked=(plan:Plan,splits:{required:string[]}[])=>inNameOrder(plan,new Set(splits.flatMap(s=>s.required).filter(id=>id!=='organizer')));
/** What a person said to the bills of a change. Nothing until all of them have an answer. */
export function answerOf(c:Case,person:string){
  const mine=c.splits.filter(p=>p.item.required.includes(person)).map(p=>p.votes.find(v=>v.person===person)?.accept);
  return mine.includes(false)?false:mine.length&&!mine.includes(undefined)?true:undefined;
}

/** The same cents for everyone. The first saved IDs carry what is left over, as on the server. */
export function evenly(total:number,people:string[]):Record<string,number>{
  const all=[...people].sort((a,b)=>a<b?-1:a>b?1:0),one=Math.floor(total/(all.length||1)),odd=total-one*all.length;
  return Object.fromEntries(all.map((id,i)=>[id,one+Number(i<odd)]));
}
export const payers=(shares:Record<string,number>)=>Object.keys(shares).filter(id=>shares[id]);
/** The share of each person when all of them pay the same. */
export function each(shares:Record<string,number>){
  const all=Object.values(shares).filter(Boolean),low=Math.min(...all),high=Math.max(...all);
  return all.length&&high-low<=1?{low,high}:undefined;
}
/** "₹2,000", or "up to ₹1,500.34" when the last cent does not divide. */
export const upTo=(shares:Record<string,number>,currency:string)=>{
  const s=each(shares);
  return s?(s.high>s.low?'up to ':'')+money(s.high,currency):'';
};

const words=['no','one','two','three','four','five','six','seven','eight','nine','ten'];
export const count=(n:number)=>words[n]??String(n);
export const cap=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1);
/** "Neha", "both" or "all three". */
export const everyOf=(plan:Plan,ids:string[])=>ids.length===1?who(plan,ids[0]):ids.length===2?'both':'all '+count(ids.length);
export const says=(ids:string[])=>ids.length===1?'says':'say';
/** All names, or the first few of a big group. */
export const naming=(plan:Plan,ids:string[],most=6)=>list(ids.map(id=>who(plan,id)),most);

const sample=(plan:Plan)=>plan.demo&&plan.activities.fri?.title==='Friday hotel';
/** The sample says "the Friday hotel". Titles that people type stand as they are. */
export const the=(plan:Plan,title:string)=>sample(plan)?'the '+title:title;

export function replyText(plan:Plan,replies:{person:string;activity:string;after:Reply['after']}[]){
  const one=replies[0];
  if(!one)return '';
  if(sample(plan)&&replies.length===1&&one.person==='aman'&&one.activity==='fri'&&one.after==='cancelled'&&plan.activities.sat?.attendance.aman?.status==='confirmed')
    return 'Aman will join on Saturday, not Friday.';
  const title=the(plan,plan.activities[one.activity]?.title??'this plan');
  return (['cancelled','tentative','confirmed'] as const).flatMap(after=>{
    const ids=replies.filter(r=>r.after===after).map(r=>r.person);
    if(!ids.length)return [];
    const are=ids.length>1?' are':' is';
    return [naming(plan,ids)+(after==='cancelled'?are+' not going to ':after==='confirmed'?are+' going to ':' may come to ')+title+'.'];
  }).join(' ');
}
type Bill=Pick<Split,'title'|'currency'|'payer'|'total'>&{was?:number;fresh:boolean};
export const billText=(plan:Plan,b:Bill)=>b.fresh?who(plan,b.payer)+' paid '+money(b.total,b.currency)+' for '+b.title+'.':
  b.was!==undefined&&b.was!==b.total?cap(the(plan,b.title))+' costs '+money(b.total,b.currency)+' now.':'A new split for '+the(plan,b.title)+'.';
export const billOf=({item}:{item:Split}):Bill=>({...item,was:item.previousTotal,fresh:!item.expenseVersion});
/** What a change is about, in one sentence. */
export function caseText(plan:Plan,c:Case){
  const [bill]=c.splits,[job]=c.jobs;
  return replyText(plan,c.replies.map(p=>p.item))||(bill?billText(plan,billOf(bill)):job?who(plan,job.item.after)+' is asked to do '+(plan.tasks[job.item.task]?.title??'a job')+'.':'');
}
export const replyWord=(plan:Plan,item:Reply)=>item.before?statusLabel[item.before]:'No answer yet';

/**
 * Replies to one plan that another page found, in a chat or in a question. The messages behind them do not fit
 * in an address, so they are kept here, and only in this tab.
 */
type Found=Extract<Change,{kind:'attendance'}>;
type Brought={
  plan:string;replies:Found[];
  /** The messages behind each reply, and their masked words. */
  proof?:Reference[][];texts?:Record<string,string>;
};
let brought:Brought|undefined;
export const bring=(next:Brought)=>{brought=next};
export const broughtTo=(plan:Plan)=>brought?.plan===plan.id?brought:undefined;
/** The request that already asks for this reply. */
export const requestFor=(plan:Plan,c:Found)=>plan.proposals.findLast(({item,state})=>state==='pending'&&
  item.kind==='attendance'&&item.activity===c.activity&&item.person===c.person&&item.after===c.after);

/** What the page about a change shows, as it stands in the address. */
export type Topic={reply:{activity:string;person:string;after:Reply['after']}}|{split:string}|{again:string}|{request:string}|{found:true};
const states=['confirmed','tentative','cancelled'] as const;
export function topicPath(t:Topic){
  return '/change#'+('found' in t?'found':'reply' in t?['reply',t.reply.activity,t.reply.person,t.reply.after].join('.'):Object.entries(t)[0]!.join('.'));
}
export function readTopic(path:string):Topic|undefined{
  const [kind,a,b,c]=path.split('#')[1]?.split('.')??[];
  if(kind==='found')return {found:true};
  const after=states.find(s=>s===c);
  if(kind==='reply'&&a&&b&&after)return {reply:{activity:a,person:b,after}};
  if(!a)return;
  return kind==='split'?{split:a}:kind==='again'?{again:a}:kind==='request'?{request:a}:undefined;
}
export const requestPath=(proposal:string)=>topicPath({request:proposal});
export type { Change };
