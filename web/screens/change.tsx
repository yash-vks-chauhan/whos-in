import { useEffect,useLayoutEffect,useRef,useState,type ChangeEvent } from 'react';
import { answerOf,asked,broughtTo,caseOf,caseText,cases,cap,each,evenly,everyOf,billText,naming,payers,readTopic,replyText,says,stageOfCase,storyOf,the,topicPath,upTo,type Case,type CaseStage,type Reply,type Split,type Topic } from '../cases.js';
import { InputError,inNameOrder,inviteUrl,money,onlyThisComputer,planURL,request,save as send,statusLabel,tasksInOrder,todo,who,type Change as Edit,type Plan,type Reference,type Simulation } from '../api.js';
import { BillEditor } from '../components/expenses.js';
import { DecisionDetails } from '../components/decisions.js';
import { Contact } from '../components/manage.js';
import WhosIn from '../look/index.js';
import { still } from '../route.js';
import { askAgain,cut,overruled,recorded,sharing,typed as minor } from '../rules.js';
import { isGoa } from '../trip.js';
import { useAction,usePlan,useResource } from '../ui.js';
import { saysDone,WaitButton } from '../waits.js';
import { Arrow,friends,Marble,readAmount,signOf,StartAgain,useNarrow,whenShort,whole,type Friend } from './parts.js';
import { refusedBy } from './plan.js';

/** A bill as the page shows it: how it is, and how it would be. */
type Bill=Pick<Split,'expense'|'title'|'payer'|'currency'|'before'|'after'|'total'|'required'>&{was:number;fresh:boolean};
/** A change that nobody was asked about yet. */
type Draft={
  activity:string;replies:{activity:string;person:string;after:Reply['after']}[];
  /** The bill that is split again, or a new one. Without it the bills follow from the replies. */
  bill?:{expense:string;create?:Extract<Edit,{kind:'split'}>['create'];people:string[]};
  /** Everything that a chat or a question brought here. `replies` holds what is still ticked. */
  found?:{activity:string;person:string;after:Reply['after']}[];
  reason:string;story?:boolean;
};
const billFrom=(i:Split):Bill=>({...i,was:i.previousTotal??(i.expenseVersion?i.total:0),fresh:!i.expenseVersion});

function needed(before:Record<string,number>,after:Record<string,number>,was:number,total:number){
  const more=Object.keys(after).filter(id=>after[id]!>(before[id]??0));
  return more.length?more:total<was?['organizer']:[];
}
const storyReason='Aman will not stay on Friday night.';
/** What the address asks for, when the plan still allows it. */
function draftOf(plan:Plan,topic:Topic|undefined,canReview:boolean,left:string[]):Draft|undefined{
  if(!topic)return canReview&&isGoa(plan)?{activity:'fri',replies:[{activity:'fri',person:'aman',after:'cancelled'}],reason:storyReason,story:true}:undefined;
  const isStory=({activity,person,after}:Draft['replies'][number])=>canReview&&isGoa(plan)&&activity==='fri'&&person==='aman'&&after==='cancelled';
  if('found' in topic){
    const all=broughtTo(plan)?.replies.filter(r=>plan.activities[r.activity]&&plan.participants[r.person]&&!recorded(plan,r))??[],[first]=all;
    if(!first)return;
    const found=all.filter(r=>r.activity===first.activity),replies=found.filter(r=>!left.includes(r.person)),story=found.length===1&&isStory(first);
    return {activity:first.activity,replies,found,reason:story?storyReason:cut(replyText(plan,replies.length?replies:found)),story};
  }
  if('reply' in topic){
    const {activity,person,after}=topic.reply;
    if(!plan.activities[activity]||!plan.participants[person]||recorded(plan,{kind:'attendance',...topic.reply}))return;
    const story=isStory(topic.reply);
    return {activity,replies:[topic.reply],reason:story?storyReason:who(plan,person)+(after==='cancelled'?' is not going to ':after==='confirmed'?' is going to ':' may come to ')+plan.activities[activity]!.title+'.',story};
  }
  if('split' in topic){
    const bill=plan.expenses[topic.split];
    if(!bill)return;
    const story=isGoa(plan)&&topic.split==='room'&&!!storyOf(plan)&&stageOfCase(storyOf(plan)!)==='declined',{going}=sharing(plan,bill.activity);
    return {activity:bill.activity,replies:[],bill:{expense:bill.id,people:going.length?going:payers(bill.shares)},reason:story?storyReason:'New split for '+bill.title+'.',story};
  }
  if('again' in topic){
    const p=plan.proposals.find(x=>x.id===topic.again),change=p&&askAgain(plan,p);
    if(!p||!change||change.kind==='task')return;
    if(change.kind==='attendance')return {activity:change.activity,replies:[change],reason:p.reason};
    const people=change.shares?payers(change.shares):sharing(plan,p.item.activity).going;
    return people.length?{activity:p.item.activity,replies:[],bill:{expense:change.expense,create:change.create,people},reason:p.reason}:undefined;
  }
}
/** Shows at once what the server is about to confirm. */
function estimate(plan:Plan,draft:Draft,totals:Record<string,number>,chosen?:string[]):Bill[]{
  if(draft.bill){
    const {expense,create,people}=draft.bill,old=plan.expenses[expense],e=old??create;
    if(!e)return [];
    const total=totals[expense]??e.total,before={...old?.shares},after=evenly(total,chosen??people),was=old?.total??0;
    return [{expense,title:e.title,payer:e.payer,currency:e.currency,before,after,total,was,fresh:!old,required:needed(before,after,was,total)}];
  }
  return Object.values(plan.expenses).filter(e=>e.activity===draft.activity&&each(e.shares)).flatMap(e=>{
    const paying=payers(e.shares),next=new Set(paying),total=totals[e.id]??e.total;
    for(const r of draft.replies)if(r.after==='confirmed')next.add(r.person);else next.delete(r.person);
    if(!next.size)return [];
    const after=evenly(total,[...next]);
    return next.size===paying.length&&total===e.total&&paying.every(id=>next.has(id))?[]:
      [{expense:e.id,title:e.title,payer:e.payer,currency:e.currency,before:{...e.shares},after,total,was:e.total,fresh:false,required:needed(e.shares,after,e.total,total)}];
  });
}

const memory='whos-in:answers';
/** Answers that this tab has shown before. New ones arrive one at a time. */
const known=()=>{try{return JSON.parse(sessionStorage.getItem(memory)??'[]') as string[]}catch{return []}};
const remember=(ids:string[])=>{try{sessionStorage.setItem(memory,JSON.stringify([...new Set([...known(),...ids])].slice(-400)))}catch{ /* they arrive again */ }};
const answersIn=(c?:Case)=>c?.splits.flatMap(p=>p.votes.filter(v=>v.person!=='organizer').map(v=>({id:p.id+':'+v.person,person:v.person})))??[];

type View='none'|'review'|CaseStage;
export function Change({at,about}:{at:string;about:(title:string)=>void}){
  const w=usePlan(),laid=!!w.laid,{data,show,query,write,refresh,say,asGuest,config}=w;
  const action=useAction(),link=useAction();
  // While a change is saved in several steps, the page keeps the plan that it was made for.
  const saved=useRef(w);
  if(!action.busy)saved.current=w;
  const {plan,canReviewSample:canReview}=saved.current,goa=isGoa(plan),live=!still();
  const [topic,setTopic]=useState(()=>readTopic(at));
  // Of what a chat brought: the people whose reply is left out, and the messages whose words are kept.
  const [without,setWithout]=useState<string[]>([]),[words,setWords]=useState<string[]>([]);
  const draft=topic&&'request' in topic?undefined:draftOf(plan,topic,canReview,without);
  const newest=()=>{
    const all=cases(plan),active=(c:Case)=>['asked','waiting'].includes(stageOfCase(c)),tale=goa?all.find(c=>c.id===storyOf(plan)?.id):undefined;
    return tale&&active(tale)?tale:all.findLast(active)??tale??all.at(-1);
  };
  const c=draft?undefined:topic&&'request' in topic?caseOf(plan,topic.request):topic&&('reply' in topic||'found' in topic)?undefined:newest();
  const real:View=draft?'review':c?stageOfCase(c):'none';

  // First how it is, then what would change. Answers given since the last visit arrive one at a time.
  const [late,setLate]=useState<string[]>(()=>live?answersIn(c).filter(v=>!known().includes(v.id)).map(v=>v.person):[]);
  const [held,setHeld]=useState<View>(late.length?'waiting':real);
  const [face,setFace]=useState<'now'|'then'>('then');
  const [text,setText]=useState<Record<string,string>>({}),[totals,setTotals]=useState<Record<string,number>>({});
  const [jobs,setJobs]=useState<Record<string,string>>({}),[reason,setReason]=useState<string>(),[chosen,setChosen]=useState<string[]>();
  const [open,setOpen]=useState<string>(),[fresh,setFresh]=useState(false),[made,setMade]=useState<Record<string,string>>({});
  const [copied,setCopied]=useState<''|'yes'|'no'>(''),[shows,setShows]=useState('all'),[lasts,setLasts]=useState('7');
  const title=useRef<HTMLHeadingElement>(null),head=useRef<HTMLHeadingElement>(null),stage=useRef<HTMLDivElement>(null),from=useRef<HTMLElement>(null);
  const timers=useRef<ReturnType<typeof setTimeout>[]>([]),soon=useRef<ReturnType<typeof setTimeout>>(undefined),touched=useRef(false),quiet=useRef(false),waited=useRef(laid),toMade=useRef(false);
  const later=(ms:number,f:()=>void)=>{timers.current.push(setTimeout(f,ms))};
  const goTo=(top:number)=>window.scrollTo({top:Math.max(0,top),behavior:live?'smooth':'auto'});
  // The old button is gone after a step: move on to the new heading, and bring it into view if it is not there.
  const settle=()=>later(60,()=>{
    const h=head.current;
    if(!h)return;
    h.focus({preventScroll:true});
    const r=h.getBoundingClientRect();
    if(r.top<90||r.bottom>window.innerHeight-160)goTo(window.scrollY+r.top-170);
  });
  const fromTop=()=>later(60,()=>{title.current?.focus({preventScroll:true});goTo(0)});
  // As in the design, the price rolls back and the marble returns at once. Both leave again after a moment.
  useLayoutEffect(()=>{if(live&&real==='review')setFace('now')},[]);
  useEffect(()=>{
    if(laid)return;
    if(live&&real==='review')later(2600,()=>{if(!touched.current)setFace('then')});
    late.forEach((person,i)=>later(1700+i*800,()=>setLate(all=>all.filter(id=>id!==person))));
    return()=>{timers.current.forEach(clearTimeout);timers.current=[];clearTimeout(soon.current)};
  },[laid]);
  const marks=answersIn(c).map(v=>v.id).join();
  useEffect(()=>{if(marks)remember(marks.split(','))},[marks]);
  // The page follows the change. After the last yes it waits until that marble has landed.
  useEffect(()=>{
    if(laid)return;
    // The trip has just come. It stands as it is, and nothing moves to it.
    if(waited.current){waited.current=false;if(held!==real)setHeld(real);return}
    if(held===real||late.length||action.busy)return;
    if(held==='waiting'&&real==='agreed'){
      const box=stage.current?.getBoundingClientRect();
      if(box&&(box.top<0||box.bottom>window.innerHeight))goTo(window.scrollY+box.top-90);
      const id=setTimeout(()=>{setHeld(real);setOpen(undefined);settle()},live?1100:0);
      return()=>clearTimeout(id);
    }
    setHeld(real);setOpen(undefined);
    if(quiet.current)quiet.current=false;else settle();
  },[held,real,late.length,action.busy,laid]);
  const g:View=held!==real&&held==='waiting'&&(real==='agreed'||late.length>0)?'waiting':real;
  const review=g==='review',place=(t:Topic|undefined)=>{setTopic(t);history.replaceState(history.state,'',t?topicPath(t):'/change')};
  const drop=()=>{setText({});setTotals({});setJobs({});setReason(undefined);setChosen(undefined);setOpen(undefined);setFresh(false);setMade({});setCopied('');setWithout([]);setWords([])};

  // What the page asks the server to work out.
  const guess=draft?estimate(plan,draft,totals,chosen):[];
  const same=(a:string[],b:string[])=>a.length===b.length&&a.every(id=>b.includes(id));
  const changes:Edit[]=draft?[
    ...draft.replies.map(r=>({kind:'attendance' as const,...r})),
    ...(draft.bill?guess.map((b):Edit=>{
      const {expense,create,people}=draft.bill!,mix=chosen??people,{going,guests}=sharing(plan,draft.activity),equal=!create&&!guests.length&&same(mix,going);
      return {kind:'split',expense,...(create?{create:{...create,total:b.total}}:b.total===b.was?{}:{newTotal:b.total}),...(equal?{}:{shares:b.after})};
    }):Object.values(plan.expenses).filter(e=>e.activity===draft.activity&&totals[e.id]!==undefined&&totals[e.id]!==e.total).map((e):Edit=>({kind:'split',expense:e.id,newTotal:totals[e.id]!}))),
    ...Object.entries(jobs).filter(([,after])=>after).map(([task,after])=>({kind:'task' as const,task,after})),
  ]:[];
  const input=JSON.stringify(changes);
  const check=useResource<Simulation|null>((laid?'laid':'')+plan.revision+input,signal=>changes.length?query<Simulation>(planURL(plan.id,'simulate'),{revision:plan.revision,changes},signal):Promise.resolve(null));
  const certain=check.data?.items.flatMap(({item})=>item.kind==='split'?[billFrom(item)]:[]);
  const bills:Bill[]=c?c.splits.map(p=>billFrom(p.item)):certain?[...guess.flatMap(b=>certain.find(x=>x.expense===b.expense)??(draft?.bill||totals[b.expense]!==undefined?[{...b,required:[]}]:[])),
    ...certain.filter(b=>!guess.some(x=>x.expense===b.expense))]:guess;
  const main=bills[0],activity=plan.activities[draft?.activity??c?.activity??''];
  useLayoutEffect(()=>about(activity?.title??'The change'),[activity?.title]);
  const replies=draft?.replies??c?.replies.map(p=>p.item)??[],story=goa&&(draft?.story||!!c&&storyOf(plan)?.id===c.id);
  const all=friends(plan),toneOf=(id:string)=>all.find(p=>p.id===id)?.tone??'Aman',narrow=useNarrow(),limit=narrow?6:8;
  const askers=asked(plan,bills),votes:Record<string,boolean|undefined>=Object.fromEntries(askers.map(id=>[id,c&&!late.includes(id)?answerOf(c,id):undefined]));
  const left=askers.filter(id=>votes[id]===undefined),every=everyOf(plan,askers),said=askers.length?cap(every)+' said yes.':'You approved it.';
  const names=naming(plan,askers),refused=c?refusedBy(plan,c):'';

  // The glass shows who shares the first bill, or who is going when there is none.
  const going=activity?all.filter(p=>['confirmed','tentative'].includes(activity.attendance[p.id]?.status??'')).map(p=>p.id):[];
  const moved=c?c.replies.filter(p=>p.state==='applied').map(p=>p.item):[];
  const nowIn=main?payers(main.before):going.filter(id=>!moved.some(r=>r.person===id&&r.after==='confirmed')).concat(moved.filter(r=>r.after!=='confirmed'&&!going.includes(r.person)).map(r=>r.person));
  const thenIn=main?payers(main.after):going.filter(id=>!replies.some(r=>r.person===id&&r.after==='cancelled')).concat(replies.filter(r=>r.after!=='cancelled'&&!going.includes(r.person)).map(r=>r.person));
  const pool=new Set([...nowIn,...thenIn,...replies.map(r=>r.person)]),seats=all.filter(p=>pool.has(p.id)||!!draft?.bill&&all.length<=limit);
  const then=review?face==='then':g==='asked'?false:g==='declined'||g==='expired'?moved.length>0:true,inn=then?thenIn:nowIn;
  const shares=main&&(g==='agreed'||review&&then?main.after:main.before),part=shares&&each(shares);
  const billed=!!activity&&Object.values(plan.expenses).some(e=>e.activity===activity.id);
  const price=!main?billed?'Same shares':'No bill yet':part?whole(g==='agreed'||review&&then?part.low:part.high,main.currency)+' each':shares&&payers(shares).length?'Different shares':'No bill yet';
  // The small board has room for "₹2,000 each", but not for millions and a word.
  const onBoard=price.length>14?price.replace(/ each$/,''):price;
  const carry=(p:number[])=>{
    touched.current=true;
    if(draft?.bill){
      const next=seats.filter((_,i)=>p[i]).map(s=>s.id);
      if(next.length)setChosen(next);
      setFace('then');
      return;
    }
    const mine=seats.findIndex(s=>s.id===replies[0]?.person);
    if(mine>=0)setFace(!!p[mine]===nowIn.includes(seats[mine]!.id)?'now':'then');
  };
  const showFace=(f:'now'|'then')=>{touched.current=true;setFace(f)};

  // Words of the preview.
  const wrong=bills.map(b=>{const t=text[b.expense];if(t===undefined)return '';const n=minor(t.replace(/[^0-9.]/g,''),b.currency)??0;return !n?'none':goa&&n>25000000?'big':''}).find(Boolean)??'';
  const errors=check.error||action.error,warnings=(check.data?.warnings??[]).filter(text=>!/ is responsible for .+\. Choose a new owner/.test(text));
  const replaces=!!draft&&plan.proposals.some(p=>p.state==='pending'&&(p.item.kind==='split'?bills.some(b=>p.item.kind==='split'&&b.expense===p.item.expense):p.item.kind==='attendance'&&replies.some(r=>p.item.kind==='attendance'&&r.person===p.item.person&&r.activity===p.item.activity)));
  const nothing=!!draft&&(!changes.length||!!check.data&&!check.data.items.length),stuck=!!wrong||!!check.error||nothing;
  const jobText=Object.entries(jobs).filter(([,id])=>id).map(([task,id])=>who(plan,id)+(askers.length?' is also asked to do ':' is asked to do ')+(plan.tasks[task]?.title.toLowerCase()??'a job')+'.').join(' ');
  const rate=(b:Bill)=>{const s=each(b.after),old=payers(b.after).every(id=>b.after[id]===b.before[id]);return naming(plan,inNameOrder(plan,payers(b.after)))+(old?' still pay ':' each pay less.')+(old&&s?money(s.high,b.currency)+' each.':old?'the same.':'')};
  const ask=askers.length?{title:'Ask '+names+'?',text:(askers.length>1?'Each gets a private link with their own amount. ':who(plan,askers[0])+' gets a private link with the amount. ')+(jobText?jobText+' ':'')+'Nothing changes until '+every+' '+says(askers)+' yes.',button:'Create the change'}:
    {title:nothing?'Nothing would change.':'Nobody pays more.',text:nothing?draft.found&&!draft.replies.length?'Choose a reply first.':'Change the total or who shares it first.':'You can approve this yourself. '+(main?rate(main):'')+(jobText?' '+jobText:''),button:'Approve it'};
  // The messages behind the replies. Their words are kept only where somebody ticks them.
  const chat=draft?.found?broughtTo(plan):undefined,sources=(r:object)=>chat?.proof?.[chat.replies.findIndex(x=>x===r)]??[];
  const proof:Reference[]=chat?[...new Map(draft!.replies.flatMap(sources).map(r=>[r.ref,r])).values()]:draft?.story&&!draft.bill?[{app:'whatsapp',ref:'sample_goa_r3',batch:'sample_goa'}]:[];
  const texts=config.mode==='public'?[]:proof.flatMap(({ref})=>{const text=chat?.texts?.[ref]?.trim();return text&&text.length<=1200&&!plan.evidence[ref]?[{ref,text}]:[]});
  const decide=(p:{id:string;version:number},accept:boolean,resolve=false)=>write<{state:string}>('/api/proposals/'+p.id+'/decisions?plan='+plan.id,{version:p.version,accept,...(resolve?{resolve:true}:{})});
  const [sent,setSent]=useState(false);
  const create=()=>action.run(async()=>{
    if(!draft||stuck)return;
    const began=performance.now();
    const ready=await query<Simulation>(planURL(plan.id,'simulate'),{revision:plan.revision,changes});
    if(!ready.items.length)throw new InputError('Nothing would change.');
    const memo=cut((reason??draft.reason).trim()||draft.reason),excerpts=texts.filter(t=>words.includes(t.ref)).map(t=>({...t,approved:true}));
    const {proposals}=await write<{proposals:{id:string;version:number}[]}>(planURL(plan.id,'proposals'),{revision:plan.revision,changes,select:ready.items.map(i=>i.index),reason:memo,
      ...(proof.length?{proof}:{}),...(excerpts.length?{excerpts}:{})});
    const rows=ready.items.map(({item},i)=>({item,p:proposals[i]!}));
    // Nobody pays more, so nobody has to be asked. An answer that a person gave stays theirs to change.
    if(rows.every(({item})=>item.kind==='split'?item.required.every(id=>id==='organizer'):item.kind==='task'||!overruled(plan,item)))
      for(const step of ['attendance','split'])for(const {item,p} of rows)if(item.kind===step)await decide(p,true);
    setSent(true);await saysDone(began);setSent(false);
    setText({});setOpen(undefined);setFresh(false);setMade({});touched.current=true;
    place(draft.story?undefined:{request:proposals[0]!.id});
  });
  const waitingReply=c?.replies.find(p=>p.state==='pending'),own=waitingReply&&overruled(plan,waitingReply.item);
  const [chose,setChose]=useState<'yes'|'no'>();
  const confirm=()=>action.run(async()=>{setChose('yes');if(waitingReply)await decide(waitingReply,true,!!own)});
  const refuse=()=>action.run(async()=>{
    setChose('no');
    if(!waitingReply||!c)return;
    const {item}=waitingReply,came=broughtTo(plan)?.replies.some(r=>r.activity===item.activity&&r.person===item.person&&r.after===item.after);
    const back:Topic=came?{found:true}:{reply:{activity:item.activity,person:item.person,after:item.after}};
    await decide(waitingReply,false);
    // Another reply of the same change still has to be confirmed.
    if(c.replies.some(p=>p!==waitingReply&&p.state==='pending'))return;
    // The page goes back to the preview, with what was typed before.
    touched.current=true;quiet.current=true;
    setTotals(Object.fromEntries(bills.map(b=>[b.expense,b.total])));setText({});setReason(c.reason);setJobs(Object.fromEntries(c.jobs.map(p=>[p.item.task,p.item.after])));setFace('now');
    place(story&&!came?undefined:back);
    say(who(plan,item.person)+(item.before==='confirmed'?' is still going'+(story?' on Friday':''):': the answer stays as it was'),'Nobody was asked. The shares stay the same.');
    fromTop();
  });
  const resplit=()=>{
    if(!c)return;
    const last=c.splits.find(p=>p.state==='declined'||p.state==='stale')??c.replies.find(p=>p.state!=='applied');
    if(!last)return;
    touched.current=true;drop();setFace('then');
    const item=last.item,bill=item.kind==='split'?plan.expenses[item.expense]:undefined;
    if(item.kind==='split'&&bill&&item.total!==bill.total)setTotals({[item.expense]:item.total});
    setReason(c.reason);
    place(item.kind==='split'&&bill?{split:item.expense}:{again:last.id});
  };
  const mine=c&&g==='waiting'&&!askers.length?c.splits.filter(p=>p.state==='pending'&&p.item.required.includes('organizer')):[];
  const answerSelf=(accept:boolean)=>action.run(async()=>{for(const p of mine)await decide(p,accept)});
  const setPrice=(b:Bill)=>(e:ChangeEvent<HTMLInputElement>)=>{
    const {raw,text:next}=readAmount(e.target,b.currency,signOf(b.currency),goa?7:9),n=minor(raw,b.currency)??0;
    touched.current=true;setText(t=>({...t,[b.expense]:next}));
    clearTimeout(soon.current);
    soon.current=setTimeout(()=>{if(n>0&&!(goa&&n>25000000)){setTotals(t=>({...t,[b.expense]:n}));setFace('then')}},live?260:0);
  };

  // A private link for each person who has to answer.
  const make=(id:string)=>link.run(async()=>{
    const {token}=await write<{token:string}>(planURL(plan.id,'links'),{person:id,scope:shows==='all'?'all':'routine',hours:Number(lasts)*24});
    toMade.current=true;setMade(m=>({...m,[id]:token}));setFresh(true);setCopied('');
  });
  const copy=async(id:string)=>{
    try{await navigator.clipboard.writeText(inviteUrl(made[id]!));setCopied('yes');later(2200,()=>setCopied(''))}catch{setCopied('no')}
  };
  /** Gives the answer of a friend in the sample the way the friend would: with a link and a code of their own. */
  const answerFor=(person:string,accept:boolean)=>action.run(async()=>{
    for(const p of c?.splits.filter(p=>p.state==='pending'&&p.item.required.includes(person)&&!p.votes.some(v=>v.person===person))??[]){
      const {token}=await send<{token:string}>(planURL(plan.id,'links'),{bearer:w.session.token,body:{person,scope:'finance',hours:1}});
      const target={proposal:p.id,version:p.version,amount:p.item.after[person]!};
      const {code}=await request<{code?:string}>('/api/verification/start',{bearer:token,body:target});
      if(!code)throw new InputError('This answer needs the code that '+who(plan,person)+' receives.');
      await request('/api/verification/confirm',{bearer:token,body:{...target,code}});
      await send('/api/proposals/'+p.id+'/decisions',{bearer:token,body:{version:p.version,amount:target.amount,accept}});
    }
    await refresh();
  });

  const back=<a className="quiet back" href="/plan"><Arrow back/>{plan.title}</a>;
  if(g==='none'||!activity)return <><div className="chg-head">{back}<h1 className="h1 chg-h1" tabIndex={-1} ref={title}>{topic?'This change is not open any more.':todo(plan).length?'No change is waiting.':'Nothing is waiting.'}</h1></div>
    <p className="sub1" style={{paddingTop:24}}>{topic&&!('request' in topic)?'The plan already says this, or something changed since.':'When a message would change the plan, it shows up here.'}</p>
    {topic&&'found' in topic&&<div className="acts" style={{paddingTop:20}}><a className="btn line" href="/import">Add a chat</a><a className="btn line" href="/ask">Ask a question</a></div>}</>;
  const topText=story?'Aman will join on Saturday, not Friday.':draft?replyText(plan,draft.replies.length?draft.replies:draft.found??[])||(main?billText(plan,main):''):caseText(plan,c!);
  const first=replies[0],firstText=first?(story?'First, is Aman not going on Friday?':'First, is '+who(plan,first.person)+(first.after==='cancelled'?' not going to ':first.after==='confirmed'?' going to ':' only maybe coming to ')+the(plan,activity.title)+'?'):'';
  const pendingText=waitingReply&&!story?'First, is '+who(plan,waitingReply.item.person)+(waitingReply.item.after==='cancelled'?' not going to ':waitingReply.item.after==='confirmed'?' going to ':' only maybe coming to ')+the(plan,activity.title)+'?':firstText;
  const yesWord=statusLabel[waitingReply?.item.after??'cancelled'],noWord=waitingReply?.item.before==='confirmed'?'Still going':'No change';
  const goneReply=moved.find(r=>r.after==='cancelled'),stillPays=goneReply&&bills.map(b=>[plan.expenses[b.expense]?.shares[goneReply.person]??0,b.currency] as const).find(([n])=>n);
  const seatsNow=seats.map(s=>inn.includes(s.id)?1:0),oneCol=g==='agreed'?'Before':'Now',twoCol=g==='agreed'?'Now':g==='declined'||g==='expired'?'Not agreed':'If agreed';
  const toneNow=g==='agreed'?'mute':g==='declined'||g==='expired'?'strong':'',toneThen=g==='declined'||g==='expired'?'mute':'strong';
  const answer=(b:Bill,id:string):[string,string]=>{
    if(!b.required.includes(id))return ['mute','Not needed'];
    if(votes[id]!==undefined)return ['strong',votes[id]?'Yes':'No'];
    return review||g==='asked'?['','Must say yes']:g==='waiting'?['mute','Waiting']:['mute','Not needed'];
  };
  const diff=(n:number,currency:string)=>n?(n>0?'+':'−')+money(Math.abs(n),currency):'Same';
  const priceNote=(b:Bill)=>{
    const t=text[b.expense],n=t===undefined?1:minor(t.replace(/[^0-9.]/g,''),b.currency)??0;
    if(!review)return '';
    if(!n)return 'Enter the total first.';
    if(goa&&n>25000000)return 'Enter ₹2,50,000 or less.';
    const paying=payers(b.after),level=Math.min(...paying.map(id=>b.before[id]??0))*paying.length;
    return 'You can change the total.'+(level>0?' At '+money(level,b.currency)+' or less, nobody pays more.':'');
  };
  const tasks=draft?tasksInOrder(plan).filter(t=>t.activity===draft.activity&&t.owner&&(draft.replies.some(r=>r.person===t.owner&&r.after==='cancelled')||activity.attendance[t.owner]?.status==='cancelled')):
    tasksInOrder(plan).filter(t=>c!.jobs.some(p=>p.item.task===t.id)||t.activity===activity.id&&t.owner&&replies.some(r=>r.person===t.owner&&r.after==='cancelled'));
  const helpers=all.filter(p=>!plan.participants[p.id]?.host&&activity.attendance[p.id]?.status==='confirmed'&&!replies.some(r=>r.person===p.id&&r.after==='cancelled'));
  const jobCard=(t:(typeof tasks)[number])=>{
    const p=c?.jobs.find(x=>x.item.task===t.id),next=draft?jobs[t.id]??'':p?.item.after??'',owner=p?.state==='applied'?p.item.before:t.owner,keeper=owner?who(plan,owner):'Nobody';
    const words=p?.state==='applied'?who(plan,next):!next||p?.state==='declined'||p?.state==='stale'?keeper+', for now':who(plan,next)+' is asked';
    const note=!next?keeper+' will not be there'+(story?' on Friday':'')+'.':p?.state==='applied'?who(plan,next)+' said yes to this.':p?.state==='declined'?who(plan,next)+' said no. '+keeper+' keeps it for now.':
      who(plan,next)+(g==='agreed'||g==='declined'?' has not answered yet.':askers.length?' must say yes to this too.':' must say yes to this.');
    return <div key={t.id}><p className="more-label">Who does {t.title.toLowerCase()}?</p>
      {review?<WhosIn.Pick big label={'Who does '+t.title.toLowerCase()} value={next} onChange={id=>setJobs(j=>({...j,[t.id]:id}))}
        options={[{value:'',label:'Keep '+keeper+' for now',who:toneOf(owner??'')},...helpers.filter(h=>h.id!==owner).map(h=>({value:h.id,label:'Ask '+h.name,who:h.tone}))]}/>:<p className="h2">{words}</p>}
      <p className="tiny">{note}</p></div>;
  };
  const ownJobs=c&&!askers.length&&!mine.length?c.jobs.filter(p=>p.state==='pending'):[];
  const row=(id:string,amount:string)=>{
    const vote=votes[id],name=who(plan,id),isOpen=open===id&&vote===undefined,isMade=isOpen&&fresh&&!!made[id],noAddress=!plan.demo&&!!data.contacts&&!data.contacts.includes(id);
    return <li key={id} onKeyDown={e=>{if(e.key==='Escape'&&isOpen&&!e.defaultPrevented){setOpen(undefined);from.current?.focus()}}}><div className="row"><Marble tone={toneOf(id)} state={vote===undefined?'asked':vote?'in':'out'} size={34}/><span><b>{name}</b><br/><span className="tiny num">{amount}</span></span>
      <span className="push">{vote===undefined?<button type="button" className="quiet" aria-expanded={isOpen} aria-label={(isOpen?'Close the link for ':'Make a link for ')+name}
        onClick={e=>{from.current=e.currentTarget;link.clear();setOpen(isOpen?undefined:id);setFresh(false);setCopied('')}}>{isOpen?'Close':made[id]?'New link':'Make a link'}</button>:<b>{vote?'Yes':'No'}</b>}</span></div>
      {isOpen&&!isMade&&<div className="link-make came"><div className="link-opt"><span aria-hidden="true">Shows</span><WhosIn.Pick options={[{value:'all',label:'Plan and amounts'},{value:'plan',label:'Plan only'}]} value={shows} onChange={setShows} label="What the link shows" align="right"/></div>
        <div className="link-opt"><span aria-hidden="true">Lasts</span><WhosIn.Pick options={[{value:'1',label:'1 day'},{value:'7',label:'7 days'}]} value={lasts} onChange={setLasts} label="How long the link lasts" align="right"/></div>
        {shows==='plan'&&<p className="tiny">{name} will not see the amounts, so they cannot say yes to the cost.</p>}
        {noAddress&&shows==='all'&&<p className="tiny">No email address is saved for {name}, so the code for a yes cannot reach them. <button type="button" className="quiet" onClick={()=>show(<Contact person={id}/>)}>Save an address</button></p>}
        {link.error&&<p className="tiny is-miss" role="alert">{link.error}</p>}
        <WaitButton busy={link.busy} onClick={()=>make(id)}>Make {name}’s link</WaitButton></div>}
      {isMade&&<div className="link-make came"><p className="link-once" tabIndex={-1} ref={el=>{if(el&&toMade.current){toMade.current=false;el.focus({preventScroll:true})}}}>Share this only with {name}. You will not see it again, and nothing has been sent.{onlyThisComputer(location.hostname)?' It opens only on this computer.':''}</p>
        {copied==='no'&&<><input className="box" type="text" readOnly value={inviteUrl(made[id]!)} aria-label={'Address of '+name+'’s link'} ref={el=>{el?.select()}}/><p className="tiny">Copying is blocked here. Copy the address yourself.</p></>}
        <div className="acts"><button type="button" className="btn" onClick={()=>void copy(id)}>{copied==='yes'?'Copied':'Copy the link'}</button>
          {plan.demo&&shows==='all'&&<button type="button" className="quiet" onClick={()=>asGuest(made[id]!)}>See what {name} sees</button>}</div></div>}</li>;
  };
  const amountsOf=(id:string)=>bills.filter(b=>b.required.includes(id)).map(b=>money(b.after[id]??0,b.currency)+(bills.length>1?' for '+b.title:'')).join(', ');
  const problem=errors&&<p className="tiny is-miss" role="alert">{errors}</p>;
  const total=(b:Bill,wide:boolean,i:number)=>{
    const id='price-'+(wide?'wide':'slim')+(i?'-'+i:'');
    return review?<input id={id} className="box price num" type="text" inputMode="decimal" autoComplete="off" value={text[b.expense]??money(b.total,b.currency)} onChange={setPrice(b)} aria-describedby={'price-note'+(i?'-'+i:'')}/>:money(b.total,b.currency);
  };
  return <>
    <div className="chg-head">{back}
      <h1 className="h1 chg-h1" tabIndex={-1} ref={title}>{topText}</h1>
      <div className="chg-track"><WhosIn.Track at={{review:1,asked:2,waiting:2,agreed:3,declined:3,expired:3}[g]} titles={['Preview','Asked',g==='declined'||g==='expired'?'Stopped':'Agreed']} ended={g==='declined'||g==='expired'} who={toneOf(first?.person??main?.payer??askers[0]??'')} label="How far this change has got"/></div></div>
    <div className="chg-grid"><div className={'chg-stage'+(seats.length>limit||seats.length<2?' is-crowd':'')} ref={stage}>
      {seats.length>limit||seats.length<2?<Crowd seats={seats} inn={seatsNow} title={activity.title} when={whenShort(activity)} price={price} onFlip={review?i=>carry(seatsNow.map((v,k)=>k===i?v?0:1:v)):undefined}/>:
        <WhosIn.Board key={seats.map(s=>s.id).join()} solo plan={seatsNow} onPlan={carry} names={seats.map(s=>s.name)} tones={seats.map(s=>s.tone)} rows={[[main?.fresh?main.title:activity.title,whenShort(activity)]]} prices={[onBoard]}
          marks={g==='waiting'||g==='declined'?seats.map(s=>!askers.includes(s.id)?'':votes[s.id]===undefined?g==='waiting'?'Waiting':'':votes[s.id]?'Yes':'No'):[]} cheer={seats.flatMap((s,i)=>votes[s.id]?[i]:[])} interactive={review} label={'Who is in for '+the(plan,activity.title)}/>}
      {review&&<div className="seg chg-seg" role="group" aria-label="Show the split" style={{'--at':then?1:0} as object}><button type="button" aria-pressed={!then} onClick={()=>showFace('now')}>Now</button><button type="button" aria-pressed={then} onClick={()=>showFace('then')}>If agreed</button></div>}</div>
    <div className="chg-side">
      {review&&<section className="do" aria-labelledby="do"><h2 id="do" className="h2" tabIndex={-1} ref={head}>{ask.title}</h2><p className="sub1">{ask.text}</p>
        {warnings.map(x=><p className="tiny" key={x}>{x}</p>)}{replaces&&<p className="tiny">This replaces the request that is still open. Its answers are lost.</p>}{problem}
        <WaitButton className="btn not-slim" onClick={create} disabled={stuck} busy={action.busy} ready={sent} done={askers.length?'Links are ready':'Approved'}>{ask.button}</WaitButton></section>}
      {g==='asked'&&<section className="do" aria-labelledby="do"><h2 id="do" className="h2" tabIndex={-1} ref={head}>{pendingText}</h2>
        <p className="sub1">{who(plan,waitingReply!.item.person)} or you can confirm this. {askers.length?'The old shares stay until '+every+' '+says(askers)+' yes.':'Nothing else changes.'}</p>
        {own&&<p className="tiny">{who(plan,waitingReply!.item.person)} answered “{statusLabel[own]}”. Check with {who(plan,waitingReply!.item.person)} before you change that.</p>}{problem}
        <div className="acts not-slim"><WaitButton busy={action.busy&&chose==='yes'} onClick={confirm}>{yesWord}</WaitButton><WaitButton className="btn line" busy={action.busy&&chose==='no'} onClick={refuse}>{noWord}</WaitButton></div></section>}
      {g==='waiting'&&<section className="do" aria-labelledby="do"><h2 id="do" className="h2" tabIndex={-1} ref={head} aria-live="polite">{mine.length?'Nobody pays more.':left.length?'Waiting for '+left.length+(left.length===1?' answer':' answers'):ownJobs.length?'Waiting for '+who(plan,ownJobs[0]!.item.after):said}</h2>
        {mine.length>0?<><p className="sub1">You can approve this yourself.</p>{problem}<div className="acts"><button type="button" className="btn" onClick={()=>answerSelf(true)}>Approve it</button><button type="button" className="btn line" onClick={()=>answerSelf(false)}>Keep the old total</button></div></>:
          <ul className="rows">{askers.map(id=>row(id,amountsOf(id)))}{ownJobs.map(p=>row(p.item.after,plan.tasks[p.item.task]?.title??'A job'))}</ul>}</section>}
      {(g==='declined'||g==='expired')&&<section className="do" aria-labelledby="do"><h2 id="do" className="h2" tabIndex={-1} ref={head}>{g==='expired'?'The plan changed, so this request ended.':refused+' said no.'}{main?main.fresh?' The bill is not agreed yet.':' The old shares stay.':''}</h2>
        {goneReply&&stillPays&&<p className="sub1">{story?'Aman is not going on Friday':who(plan,goneReply.person)+' is not going to '+the(plan,activity.title)}, and still has a {money(...stillPays)} share.</p>}
        {(main||g==='expired')&&<button type="button" className="btn" onClick={resplit}>{main&&!main.fresh?'Change the split':'Ask again'}</button>}</section>}
      {g==='agreed'&&<section className="chg-done came" aria-labelledby="do"><h2 id="do" className="h2" tabIndex={-1} ref={head}>{said} The plan is up to date.</h2><p className="sub1">{doneText(plan,c!,bills,askers)}</p>
        <div className="acts"><a className="btn" href="/costs">See the costs</a><a className="quiet" href="/plan">Back to the plan</a></div></section>}
      {g==='waiting'&&goa&&(left.length>0||real==='agreed')&&<section className="sample" aria-label="Sample only"><p className="tiny"><b>This is a sample.</b> Answer for your friends to see what happens.</p>{problem}{left.map(id=>
        <div className="sample-one" role="group" aria-label={'Answer for '+who(plan,id)} key={id}><span>{who(plan,id)}</span><button type="button" className="btn line small-btn" onClick={()=>answerFor(id,true)}>Yes</button><button type="button" className="btn line small-btn" onClick={()=>answerFor(id,false)}>No</button></div>)}</section>}
    </div></div>
    {bills.map((b,i)=>{
      const rows=all.filter(p=>b.before[p.id]||b.after[p.id]),tail=i?'-'+i:'',long=money(b.total,b.currency).length>10?' is-long':'';
      return <section className="sect" key={b.expense} aria-labelledby={'pays'+tail} style={{paddingTop:'clamp(40px, 5vw, 72px)'}}><h2 id={'pays'+tail} className="h2" style={{marginBottom:14}}>{bills.length>1?'What each person pays for '+b.title:'What each person pays'}</h2>
        <div className="only-wide"><table className="grid"><thead><tr><th scope="col" style={{width:'26%'}}>Person</th><th scope="col" style={{width:'18%'}}>{oneCol}</th><th scope="col" style={{width:'20%'}}>{twoCol}</th><th scope="col" style={{width:'16%'}}>Change</th><th scope="col" className="end" style={{width:'20%'}}>Answer</th></tr></thead><tbody>
          {rows.map(p=>{const [tone,word]=answer(b,p.id),x=b.before[p.id]??0,y=b.after[p.id]??0;return <tr key={p.id}><th scope="row"><span className="who"><Marble tone={p.tone} size={30}/>{p.name}</span></th><td className={'num '+toneNow}>{money(x,b.currency)}</td><td className={'num '+toneThen}>{money(y,b.currency)}</td><td className="num mute">{diff(y-x,b.currency)}</td><td className={'end '+tone}>{word}</td></tr>})}
        </tbody><tfoot><tr><th scope="row">{review?<label htmlFor={'price-wide'+tail}>{b.title}, total</label>:b.title+', total'}</th><td className={'num '+toneNow}>{b.fresh?'No bill':money(b.was,b.currency)}</td><td className={'num '+toneThen}>{total(b,true,i)}</td><td className="num mute">{b.fresh?'New':diff(b.total-b.was,b.currency)}</td><td className="end mute">Paid by {who(plan,b.payer)}</td></tr></tfoot></table></div>
        <ul className="rows only-slimx"><li className="row pay-row tiny" aria-hidden="true"><span/><span>{oneCol}</span><span>{twoCol}</span></li>
          {rows.map(p=>{const [tone,word]=answer(b,p.id);return <li className={'row pay-row'+long} key={p.id}><span className="who"><Marble tone={p.tone} size={32}/><span><b>{p.name}</b><br/><small className={tone}>{word}</small></span></span><span className={'num '+toneNow}><span className="sr">{oneCol}: </span>{money(b.before[p.id]??0,b.currency)}</span><span className={'num '+toneThen}><span className="sr">{twoCol}: </span>{money(b.after[p.id]??0,b.currency)}</span></li>})}
          <li className={'row pay-row'+long}>{review?<label htmlFor={'price-slim'+tail}><b>{goa&&b.expense==='room'?'Hotel':b.title}, total</b></label>:<b>{goa&&b.expense==='room'?'Hotel':b.title}, total</b>}<span className={'num '+toneNow}>{b.fresh?'None':money(b.was,b.currency)}</span><span className={'num '+toneThen}>{total(b,false,i)}</span></li></ul>
        <p id={'price-note'+tail} className="tiny" aria-live="polite" style={{paddingTop:14}}>{priceNote(b)}</p>
        {review&&!story&&!b.fresh&&<button type="button" className="quiet" onClick={()=>show(<BillEditor charge={plan.expenses[b.expense]}/>)}>Set each amount yourself</button>}</section>;
    })}
    <section className="chg-more" aria-label="The details">{tasks.map(jobCard)}{draft?.found&&<div className="chg-from"><p className="more-label">{chat?.proof?'What the chat says':'Who this is about'}</p>
        {draft.found.map(r=><label className="tick" key={r.person}><input type="checkbox" checked={!without.includes(r.person)} onChange={e=>{setWithout(e.target.checked?without.filter(id=>id!==r.person):[...without,r.person]);setWords([]);touched.current=true;setFace('then')}}/>{who(plan,r.person)}: {statusLabel[r.after]}</label>)}
        {texts.length>0&&<><p className="more-label">Words to keep in the history</p>{texts.map(t=><label className="tick" key={t.ref}><input type="checkbox" checked={words.includes(t.ref)} onChange={e=>setWords(e.target.checked?[...words,t.ref]:words.filter(ref=>ref!==t.ref))}/><span>{t.text}</span></label>)}</>}
        {chat?.proof&&<p className="tiny" aria-live="polite">{words.length?(words.length===1?'This message is':words.length+' messages are')+' kept as you see '+(words.length===1?'it':'them')+' here. You can remove '+(words.length===1?'it':'them')+' in the history.':'The plan only notes where this comes from. It keeps no words.'}</p>}</div>}
      <div>{review?<><label className="more-label" htmlFor="reason">Reason your friends will see</label><textarea id="reason" className="box" rows={2} maxLength={120} value={reason??draft!.reason} onChange={e=>setReason(cut(e.target.value.replace(/\s*\n\s*/g,' ')))} aria-describedby="reason-note"/></>:
        <><p className="more-label">{g==='agreed'||g==='declined'||g==='expired'?'Reason your friends saw':'Reason your friends will see'}</p><p className="h2">{c!.reason}</p></>}
        <p id="reason-note" className="tiny">{story||c?.chat?'They do not see the chat message.':''}</p></div></section>
    {!review&&<div className="acts chg-end" style={{paddingTop:40}}>{goa&&g!=='waiting'&&<StartAgain after={()=>{touched.current=true;quiet.current=true;drop();setFace('then');place(undefined);fromTop()}}/>}
      <button type="button" className="quiet" onClick={()=>show(<DecisionDetails id={(c!.splits[0]??c!.replies[0]??c!.jobs[0])!.id}/>)}>Votes and sources</button></div>}
    {review&&<div className="dock"><p><b className="num">{main?money(each(main.after)?.low??main.total,main.currency):billed?'Same shares':'No bill'}</b><small>{main&&each(main.after)?'each, if agreed':main?'in all, if agreed':billed?'as now':'yet'}</small></p><WaitButton onClick={create} disabled={stuck} busy={action.busy} ready={sent} done={askers.length?'Links are ready':'Approved'}>{ask.button}</WaitButton></div>}
    {g==='asked'&&<div className="dock is-two"><WaitButton className="btn plain" busy={action.busy&&chose==='no'} onClick={refuse}>{noWord}</WaitButton><WaitButton busy={action.busy&&chose==='yes'} onClick={confirm}>{yesWord}</WaitButton></div>}
  </>;
}
function doneText(plan:Plan,c:Case,bills:Bill[],askers:string[]){
  const out=c.replies.filter(p=>p.state==='applied').map(p=>p.item),title=the(plan,plan.activities[c.activity]!.title);
  const lead=(['cancelled','confirmed','tentative'] as const).flatMap(after=>{const ids=out.filter(r=>r.after===after).map(r=>r.person);return ids.length?[naming(plan,ids)+(ids.length>1?' are ':' is ')+(after==='cancelled'?'out of ':after==='confirmed'?'in for ':'a maybe for ')+title]:[]}).join('. ');
  if(!askers.length)return lead?lead+', and nobody pays more.':bills.length?'Nobody pays more.':'The plan says so now.';
  const pay=bills.map(b=>{
    const ids=inNameOrder(plan,payers(b.after)),sum=upTo(b.after,b.currency);
    return naming(plan,ids)+(ids.length>1?' now pay ':' now pays ')+(sum?sum+(ids.length>1?' each':''):'their new shares')+(bills.length>1||b.fresh?' for '+b.title:'')+'.';
  }).join(' ');
  return (lead?lead+'. ':'')+pay;
}
/** Many people do not fit on one tray. They stand in rows instead. */
function Crowd({seats,inn,title,when,price,onFlip}:{seats:Friend[];inn:number[];title:string;when:string;price:string;onFlip?:(i:number)=>void}){
  return <div className="crowd"><p className="crowd-top"><b>{title}</b><span className="mute">{when}</span><b className="num">{price}</b></p>
    <ul>{seats.map((s,i)=>{
      const ball=<Marble tone={s.tone} state={inn[i]?'in':'out'} size={52}/>;
      return <li key={s.id}>{onFlip?<button type="button" className="cell" role="switch" aria-checked={!!inn[i]} aria-label={s.name+' shares this'} onClick={()=>onFlip(i)}>{ball}</button>:<span className="cell">{ball}</span>}<span className={inn[i]?'':'mute'}>{s.name}</span></li>;
    })}</ul></div>;
}
