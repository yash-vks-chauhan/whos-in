import { useEffect,useRef,useState,type FormEvent,type ReactNode } from 'react';
import { activityLabel } from '../../src/domain/attention.js';
import { starters } from '../../src/domain/starters.js';
import { appLabel,displayDate,displayTime,errorText,money,people,planURL,required,schedule,waitsForOthers,who,type Activity,type Answer,type Change,type Plan,type Proposal,type Simulation } from '../api.js';
import { bring,topicPath } from '../cases.js';
import { Review } from '../components/decisions.js';
import WhosIn,{ type AskKind,type AskTag,type BarTrip,type Stage } from '../look/index.js';
import { still } from '../route.js';
import { listed,toned } from '../trip.js';
import { usePlan } from '../ui.js';
import { Screen,Skip } from './screen.js';
import { Wait } from '../wait.js';
import { Spoken } from '../waits.js';

/** What came back for a question. Everything it shows is read from the plan again when the plan changes. */
type Found=
  |{type:'try';activity:string;away:string[];preview:Simulation;changes:Change[];revision:number}
  |{type:'asked'}|{type:'owes'}|{type:'task';task:string}|{type:'coming';activity?:string}
  |{type:'text';answer:Answer}|{type:'unclear';text:string}|{type:'failed';text:string};
type Source={name:string;text:string;href:string};
type View={
  kind:AskKind|'plain';text:string;out?:string[];share?:number[];base?:number[];was?:string[];bal?:number[];doer?:number;
  tags?:AskTag[];rows?:AskTag[];sources:Source[];
};
type Split=Extract<Proposal['item'],{kind:'split'}>;

const plain=(q:string)=>q.normalize('NFKC').toLowerCase().replace(/['’]/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const count=['no','one','two','three','four','five','six','seven','eight','nine','ten'];
const number=(n:number)=>count[n]??String(n);
const capital=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1);
const weekday=(a:Activity)=>a.date&&/^\d{4}-\d\d-\d\d$/.test(a.date)?new Date(a.date).toLocaleDateString('en-GB',{weekday:'long',timeZone:'UTC'}):'';
const when=(a:Activity)=>[displayDate(a.date)?.replace(',',''),displayTime(a.time)].filter(Boolean).join(', ');
/** An amount without its small change, for the words below a marble. */
const whole=(minor:number,currency:string)=>{const text=money(minor,currency);return /\.\d\d$/.test(text)?money(Math.round(minor/100)*100,currency):text};
/** "Friday" when only one thing happens that day, and the title otherwise. */
function dayWord(plan:Plan,a:Activity){
  const day=weekday(a);
  return day&&!Object.values(plan.activities).some(x=>x.id!==a.id&&weekday(x)===day)?day:activityLabel(plan,a.id);
}
const reply={confirmed:'Going',tentative:'Maybe',cancelled:'Not going'};
/** What a person answered to one plan. */
const replied=(r?:Activity['attendance'][string])=>!r?'No reply yet':r.disputed?'Two different replies':r.reconfirm?'Has to confirm again':reply[r.status];
const isIn=(a:Activity|undefined,id:string)=>{const r=a?.attendance[id];return r?.status==='confirmed'&&!r.disputed&&!r.reconfirm};
/** The first thing on the plan that a cost depends on, or else the first that people go to. */
function firstShared(plan:Plan){
  const all=schedule(plan).filter(a=>Object.keys(a.attendance).filter(id=>isIn(a,id)).length>1);
  return all.find(a=>Object.values(plan.expenses).some(e=>e.activity===a.id))??all[0];
}
/** The server writes "INR 1500.00" and "2027-01-15". The page writes them as everywhere else. */
const tidy=(text:string)=>text
  .replace(/\b([A-Z]{3}) (\d+(?:\.\d+)?)(?!\d)/g,(_,currency:string,amount:string)=>money(Number(amount.replace('.','')),currency))
  .replace(/\b\d{4}-\d\d-\d\d\b/g,date=>displayDate(date)??date).replace(/ — /g,': ');

function billSource(plan:Plan,id:string):Source{
  const e=plan.expenses[id]!,parts=Object.values(e.shares).filter(Boolean),low=Math.min(...parts),high=Math.max(...parts);
  const n=number(parts.length)+(parts.length===1?' person':' people');
  return {name:e.title,href:'/costs',text:money(e.total,e.currency)+', paid by '+who(plan,e.payer)+'. '+(high-low>1?'Shared by '+n+', with their own amounts.':(high>low?'About ':'')+money(low,e.currency)+' each for '+n+'.')};
}
const activitySource=(plan:Plan,a:Activity):Source=>({name:activityLabel(plan,a.id),href:'/plan',text:[when(a),a.venue??a.destination].filter(Boolean).join(', ')+(when(a)||a.venue||a.destination?'.':'No date or place yet.')});
function taskSource(plan:Plan,id:string):Source{
  const t=plan.tasks[id]!,a=plan.activities[t.activity];
  return {name:t.title,href:'/plan',text:[t.owner?who(plan,t.owner):'Nobody yet',a&&activityLabel(plan,a.id),a?.venue].filter(Boolean).join(', ')+'.'};
}
function paymentSource(plan:Plan,p:Plan['payments'][number]):Source{
  const e=plan.expenses[p.expense]!;
  return {name:'Payment to '+who(plan,p.to),href:'/costs',text:money(p.amount,e.currency)+' from '+who(plan,p.from)+', for the '+e.title+'.'};
}
/** The saved records behind an answer of the server. */
function sourcesOf(plan:Plan,refs:string[],excerpts:Record<string,string|null>){
  const rows=refs.flatMap((ref):Source[]=>{
    const payment=plan.payments.find(p=>p.source===ref),decision=plan.proposals.find(p=>p.id===ref);
    if(plan.expenses[ref])return [billSource(plan,ref)];
    if(payment)return [paymentSource(plan,payment)];
    if(plan.tasks[ref])return [taskSource(plan,ref)];
    if(plan.activities[ref])return [activitySource(plan,plan.activities[ref])];
    if(decision)return [{name:'A decision',href:'/decisions',text:decision.reason}];
    if(plan.participants[ref])return [{name:who(plan,ref),href:'/plan#people',text:plan.participants[ref].preference??'On this trip.'}];
    if(plan.evidence[ref])return [{name:appLabel(plan.evidence[ref].app),href:'/plan',text:excerpts[ref]?'“'+excerpts[ref]+'”':'The message itself is not stored.'}];
    return [];
  });
  return rows.filter((r,i)=>rows.findIndex(x=>x.name===r.name&&x.text===r.text)===i);
}

/** The new shares of one bill, in words and as marbles. */
function sharesView(plan:Plan,a:Activity,away:string[],split:Split|undefined,saved:'would'|'now',note?:string):View{
  const cast=people(plan),word=dayWord(plan,a),bill=Object.values(plan.expenses).find(e=>e.activity===a.id);
  const later=(id:string)=>{
    const entry=a.attendance[id];
    // A maybe, or no answer at all, is not a no.
    if(!away.includes(id)&&entry?.status!=='cancelled')return replied(entry);
    const next=schedule(plan).find(x=>x.id!==a.id&&isIn(x,id)&&(x.date??'')>(a.date??''));
    return next&&weekday(next)?'Joins on '+weekday(next):'Not going';
  };
  const onlyLate=plan.demo&&a.id==='fri'&&away.length===1&&away[0]==='aman';
  if(!split){
    const rest=cast.filter(p=>!away.includes(p.id)&&(bill?!!bill.shares[p.id]:isIn(a,p.id)));
    const same=!!bill&&rest.length>0&&!note;
    const at=(id:string)=>bill&&!away.includes(id)?bill.shares[id]??0:0;
    return {kind:'whatif',out:cast.filter(p=>!rest.includes(p)).map(p=>p.name),share:cast.map(p=>rest.includes(p)?1:0),base:cast.map(()=>1),
      was:cast.map(p=>bill?money(bill.shares[p.id]??0,bill.currency):isIn(a,p.id)?'Going':'Not going'),
      text:!rest.length?'Then nobody is left '+(bill?'to share the '+bill.title:'for the '+activityLabel(plan,a.id))+'.':note??(same?'Nobody would pay more.':listed(rest.map(p=>p.name))+' would still go.'),
      tags:cast.map(p=>away.includes(p.id)?{name:p.name,small:'Skips '+word}:rest.includes(p)?{name:p.name,...(same?{big:whole(at(p.id),bill.currency),small:'the same'}:{small:'Going'})}:{name:p.name,small:isIn(a,p.id)?'Going':later(p.id)}),
      sources:[bill?billSource(plan,bill.id):activitySource(plan,a)]};
  }
  const {before,after,currency}=split,to=(id:string)=>after[id]??0,from=(id:string)=>before[id]??0;
  const rest=cast.filter(p=>to(p.id)>0),rises=rest.map(p=>to(p.id)-from(p.id)),first=rises[0]??0;
  const even=rises.every(r=>Math.abs(r-first)<=1),names=listed(rest.map(p=>p.name)),amount=(d:number)=>money(Math.abs(d),currency)+(d>0?' more':' less');
  const text=!rest.length?'Then nobody is left to share the '+split.title+'.':
    rises.every(r=>r===0)?saved==='now'?'Nobody pays more.':'Nobody would pay more.':
    even?names+(rest.length<2?saved==='now'?' pays ':' would pay ':saved==='now'?' each pay ':' would each pay ')+(rises.some(r=>r!==first)?'about ':'')+amount(first)+'.':
    rest.length<4?rest.map((p,i)=>p.name+(rises[i]?(i?' ':' would pay ')+amount(rises[i]!):' the same')).join(', ')+'.':
    'The others would pay '+amount(rises.reduce((n,r)=>n+r,0))+' in all.';
  return {kind:'whatif',text,out:cast.filter(p=>!rest.includes(p)).map(p=>p.name),share:cast.map(p=>to(p.id)),base:cast.map(p=>from(p.id)),was:cast.map(p=>money(from(p.id),currency)),
    tags:cast.map(p=>rest.includes(p)?{name:p.name,big:whole(to(p.id),currency),small:to(p.id)===from(p.id)?'the same':'was '+money(from(p.id),currency)}:
      {name:p.name,big:money(0,currency),small:away.includes(p.id)&&!onlyLate?'Skips '+word:later(p.id)}),
    sources:[plan.expenses[split.expense]?billSource(plan,split.expense):activitySource(plan,a)]};
}

function owesView(plan:Plan,balances:Record<string,Record<string,number>>):View{
  const cast=people(plan),[currency,group={}]=Object.entries(balances)[0]!,bal=cast.map(p=>group[p.id]??0);
  const owing=cast.filter((_,i)=>bal[i]!<0),due=cast.filter((_,i)=>bal[i]!>0),sum=-bal.filter(b=>b<0).reduce((n,b)=>n+b,0);
  const part=(id:string)=>Object.values(plan.expenses).filter(e=>e.currency===currency).reduce((n,e)=>n+(e.shares[id]??0),0);
  return {kind:'owes',bal,
    text:owing.length?listed(owing.map(p=>p.name))+(owing.length>1?' owe ':' owes ')+(due.length===1?due[0]!.name+' ':'')+money(sum,currency)+(due.length===1?'.':' in all.'):'Nobody owes anything.',
    tags:cast.map((p,i)=>({name:p.name,big:money(Math.abs(bal[i]!),currency),small:bal[i]!>0?'Gets back':bal[i]!<0?'Paid '+money(part(p.id)+bal[i]!,currency)+' of '+money(part(p.id),currency):'All settled'})),
    sources:[...Object.keys(plan.expenses).map(id=>billSource(plan,id)),...plan.payments.filter(p=>p.status==='confirmed').map(p=>paymentSource(plan,p))]};
}
function taskView(plan:Plan,id:string):View{
  const cast=people(plan),t=plan.tasks[id]!,a=plan.activities[t.activity]!,sources=[taskSource(plan,id)];
  const next=plan.proposals.find(p=>p.state==='pending'&&p.item.kind==='task'&&p.item.task===id)?.item;
  const wanted=next?.kind==='task'?who(plan,next.after):'',owner=t.owner?who(plan,t.owner):'';
  if(!owner)return {kind:'plain',text:wanted?wanted+' was asked, but has not said yes.':'Nobody has it yet.',sources};
  const word=dayWord(plan,a),gone=a.attendance[t.owner!]?.status==='cancelled';
  return {kind:'checkin',doer:cast.findIndex(p=>p.id===t.owner),sources,
    text:wanted?owner+' has it until '+wanted+' says yes.':gone?owner+' has it, but is not going'+(word===weekday(a)?' on ':' to ')+word+'. Nobody has taken over yet.':owner+' has it.',
    tags:cast.map(p=>p.id===t.owner?{name:p.name,big:when(a)||t.title,small:[activityLabel(plan,a.id),a.venue].filter(Boolean).join(', ')}:null)};
}
function comingView(plan:Plan,only?:string):View{
  const cast=people(plan),all=schedule(plan).filter(a=>!only||a.id===only),days=new Set(all.map(weekday));
  const byDay=days.size===all.length&&!days.has('');
  const sources=all.map(a=>activitySource(plan,a));
  if(only){
    const a=all[0]!,going=cast.filter(p=>isIn(a,p.id)),title=activityLabel(plan,a.id);
    return {kind:'coming',sources,text:going.length===cast.length?'Everyone is going to the '+title+'.':(going.length?capital(number(going.length))+' of '+number(cast.length)+(going.length>1?' are':' is'):'Nobody is')+' going to the '+title+(going.length?'.':' yet.'),
      tags:cast.map(p=>({name:p.name,small:replied(a.attendance[p.id])}))};
  }
  const missing=cast.map(p=>({p,out:all.filter(a=>!isIn(a,p.id))})).filter(x=>x.out.length);
  const skips=missing.every(({p,out})=>out.every(a=>a.attendance[p.id]?.status==='cancelled'));
  const [one]=missing;
  return {kind:'coming',sources,
    text:!missing.length?'Everyone is going.':missing.length===1&&skips&&one!.out.length===1&&cast.length>1?one!.p.name+' skips '+dayWord(plan,one!.out[0]!)+'. Everyone else is going.':
      cast.length===missing.length?'Nobody has said yes to everything yet.':capital(number(cast.length-missing.length))+' of '+number(cast.length)+(cast.length-missing.length===1?' is':' are')+' going to everything.',
    tags:cast.map(p=>{
      const mine=all.filter(a=>isIn(a,p.id)),said=[...new Set(all.map(a=>replied(a.attendance[p.id])))];
      return {name:p.name,small:mine.length===all.length?all.length===1?'Going':byDay?'All '+number(all.length)+' days':'Everything':
        mine.length?byDay&&mine.length<4?listed(mine.map(weekday)):capital(number(mine.length))+' of '+number(all.length)+' things':said.length===1?said[0]:'Nothing confirmed yet'};
    })};
}

const Arrow=()=><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9h12M10.5 4.5L15 9l-4.5 4.5"/></svg>;
function useSlim(){
  const query='(max-width:760px)',[slim,setSlim]=useState(()=>matchMedia(query).matches);
  useEffect(()=>{const m=matchMedia(query),on=()=>setSlim(m.matches);m.addEventListener('change',on);return()=>m.removeEventListener('change',on)},[]);
  return slim;
}
const nothing='I can answer who is coming, what it costs and who does what.';

export function Ask({trip,stage,blank,after}:{trip:BarTrip;stage?:Stage;blank?:boolean;after?:ReactNode}){
  const {plan,data,hotel,query,refresh,show}=usePlan();
  const [state,setState]=useState<{q:string;found?:Found;busy:boolean;fresh:boolean}>({q:'',busy:false,fresh:false});
  const [typed,setTyped]=useState('');
  const field=useRef<HTMLInputElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const turn=useRef(0),lead=useRef(false),stop=useRef<AbortController>(undefined),focusing=useRef<ReturnType<typeof setTimeout>>(undefined);
  const again=useRef<(signal:AbortSignal)=>Promise<Found>>(undefined);
  const now=useRef(plan);now.current=plan;
  const slim=useSlim();
  const cast=people(plan),names=cast.map(p=>p.name),tones=toned(names).map(t=>t.tone);
  const {q,found,busy,fresh}=state,asked=!!q;

  useEffect(()=>()=>{turn.current=-1;stop.current?.abort();clearTimeout(focusing.current)},[]);
  useEffect(()=>{if(lead.current&&heading.current){lead.current=false;heading.current.focus({preventScroll:true})}});

  const run=async(q:string,find:(signal:AbortSignal)=>Promise<Found>,quick=false)=>{
    const mine=++turn.current,start=performance.now(),ctrl=new AbortController();
    stop.current?.abort();stop.current=ctrl;again.current=find;
    const wait=()=>setState({q,busy:true,fresh:true});
    // A marble that was pressed answers at once. Only a slow connection shows the wait.
    const slow=quick?setTimeout(()=>{if(mine===turn.current)wait()},260):undefined;
    if(!quick){wait();setTyped('')}
    const found=await find(ctrl.signal).catch((e:unknown):Found=>({type:'failed',text:errorText(e)}));
    clearTimeout(slow);
    if(!quick&&!still()&&found.type!=='unclear'&&found.type!=='failed')await new Promise(done=>setTimeout(done,950-(performance.now()-start)));
    if(mine===turn.current)setState({q,found,busy:false,fresh:true});
  };
  // The answer follows a plan that somebody else changed.
  const seen=useRef(plan.revision);
  useEffect(()=>{
    if(seen.current===plan.revision)return;
    seen.current=plan.revision;
    if(!busy&&again.current&&(found?.type==='try'||found?.type==='text'))void run(q,again.current,true);
  },[plan.revision]);

  const amanAsked=!!hotel&&(stage==='waiting'||stage==='agreed'||stage==='declined');
  const first=firstShared(plan);
  const gone=!!hotel&&plan.activities.fri?.attendance.aman?.status==='cancelled';

  const find=(text:string)=>async(signal:AbortSignal):Promise<Found>=>{
    const plan=now.current,words=' '+plain(text)+' ',named=cast.filter(p=>words.includes(' '+plain(p.name)+' ')||words.includes(' '+plain(p.name).split(' ')[0]+' '));
    if(amanAsked&&/ (what if|skips?|without) /.test(words)&&named.length===1&&named[0]!.id==='aman'&&/ (friday|saturday) /.test(words)&&!/ (sunday|cab) /.test(words))return {type:'asked'};
    const answer=await query<Answer>(planURL(plan.id,'ask'),{question:text},signal);
    const {changes,preview,revision}=answer;
    if(changes&&preview){
      const [one]=changes,splits=preview.items.filter(i=>i.item.kind==='split');
      if(one?.kind==='attendance'&&splits.length<2&&changes.every(c=>c.kind==='attendance'&&c.after==='cancelled'&&c.activity===one.activity))
        return {type:'try',activity:one.activity,away:changes.flatMap(c=>c.kind==='attendance'?[c.person]:[]),preview,changes,revision:revision??plan.revision};
      return {type:'text',answer};
    }
    if(answer.clarification)return {type:'unclear',text:answer.answer.startsWith('Are you asking about attendance')?nothing:tidy(answer.answer)};
    const core=words.trim().replace(new RegExp(' (?:on|to|for|in) (?:the |this |our )?(?:trip|weekend|plan|'+plain(plan.title)+')$'),'');
    if(/^who (?:still )?owes(?: what| who| whom| money)?$|^(?:the )?balances?$/.test(core)&&Object.keys(data.balances).length===1)return {type:'owes'};
    const task=Object.values(plan.tasks).filter(t=>answer.sources.length&&answer.sources.every(s=>s===t.id||t.sources.includes(s)));
    if(task.length===1&&/^who /.test(core))return {type:'task',task:task[0]!.id};
    if(/^who (?:all )?(?:(?:is|s|are) )?(?:all )?(?:coming|going|in)$/.test(core)&&schedule(plan).length)return {type:'coming'};
    const to=/^who (?:all )?(?:is|s|are) (?:coming|going) (?:to|for) (?:the )?(.+)$/.exec(core)?.[1],place=to&&schedule(plan).filter(a=>plain(activityLabel(plan,a.id))===to);
    if(place&&place.length===1)return {type:'coming',activity:place[0]!.id};
    return {type:'text',answer};
  };
  const ask=(text:string)=>{lead.current=true;void run(text.charAt(0).toUpperCase()+text.slice(1),find(text))};
  const clear=()=>{
    ++turn.current;stop.current?.abort();again.current=undefined;
    setState({q:'',busy:false,fresh:true});setTyped('');
    clearTimeout(focusing.current);focusing.current=setTimeout(()=>field.current?.focus({preventScroll:true}),30);
  };
  const activity=found?.type==='try'?plan.activities[found.activity]:first;
  const flip=(name:string)=>{
    const person=cast.find(p=>p.name===name);
    if(!activity||!person||!isIn(activity,person.id))return;
    const was=found?.type==='try'&&!busy?found.away:[],away=cast.filter(p=>was.includes(p.id)!==(p===person));
    if(!away.length){clear();return}
    if(away.length>=cast.filter(p=>isIn(activity,p.id)).length)return;
    const changes:Change[]=away.map(p=>({kind:'attendance',activity:activity.id,person:p.id,after:'cancelled'}));
    void run('What if '+listed(away.map(p=>p.name))+(away.length>1?' skip ':' skips ')+dayWord(plan,activity)+'?',async signal=>{
      const revision=now.current.revision;
      const preview=await query<Simulation>(planURL(plan.id,'simulate'),{revision,changes},signal);
      return {type:'try',activity:activity.id,away:away.map(p=>p.id),preview,changes,revision};
    },true);
  };

  const view=():View|undefined=>{
    if(!found)return;
    if(found.type==='try'){
      const a=plan.activities[found.activity];
      const split=found.preview.items.map(i=>i.item).find((i):i is Split=>i.kind==='split');
      const custom=!split&&found.preview.warnings.find(w=>/custom shares|guest is going/.test(w));
      return a&&sharesView(plan,a,found.away,split,'would',custom||undefined);
    }
    if(found.type==='asked'){
      const p=plan.proposals.findLast(p=>p.state!=='stale'&&p.item.kind==='split'&&p.item.expense==='room');
      return sharesView(plan,plan.activities.fri!,['aman'],p?.item as Split|undefined,p?.state==='applied'?'now':'would');
    }
    if(found.type==='owes'&&Object.keys(data.balances).length)return owesView(plan,data.balances);
    if(found.type==='task'&&plan.tasks[found.task])return taskView(plan,found.task);
    if(found.type==='coming')return comingView(plan,found.activity);
    if(found.type==='text')return {kind:'plain',text:tidy(found.answer.answer),sources:sourcesOf(plan,found.answer.sources,data.excerpts)};
    if(found.type==='unclear'||found.type==='failed')return {kind:'unclear',text:found.text,sources:[]};
  };
  let shown=busy?undefined:view();
  // More people than the table can hold stand in a list.
  if(shown?.tags&&cast.length>(slim?4:6))shown={...shown,kind:'plain',rows:shown.tags.filter(Boolean)};
  const told=!!shown,kind=shown?.kind??'start',mode=busy?'busy':kind;
  const word=activity?dayWord(plan,activity):'',onDay=!!activity&&word===weekday(activity);
  const playable=!!activity&&!gone&&cast.length<=8;

  const review=found?.type==='try'?found:found?.type==='text'&&found.answer.changes&&found.answer.preview?{changes:found.answer.changes,revision:found.answer.revision??plan.revision}:undefined;
  const late=found?.type==='asked'||found?.type==='try'&&!!hotel&&found.activity==='fri'&&found.away.join()==='aman';
  const note=()=>{
    if(found?.type!=='asked')return 'Only a try. Nothing is saved.';
    const p=plan.proposals.findLast(p=>p.state!=='stale'&&p.item.kind==='split'&&p.item.expense==='room');
    const no=p?.votes.find(v=>!v.accept);
    if(p?.state==='applied')return 'This is already in the plan.';
    if(no)return who(plan,no.person)+' said no to this. The old shares stay.';
    return !p||waitsForOthers(plan,p)?'Already asked. Aman’s reply is not confirmed yet.':'Already asked. Waiting for '+listed(required(p).map(id=>who(plan,id)))+'.';
  };
  // Replies to one plan have the page of the change. Anything else opens in a window.
  const replies=review?.changes.flatMap(c=>c.kind==='attendance'?[c]:[])??[],[one]=replies,together=!!one&&replies.length===review!.changes.length&&replies.every(r=>r.activity===one.activity);
  const openReview=()=>review&&show(<Review changes={review.changes} revision={review.revision} reason="Group planning scenario"/>,{wide:true});
  const reviewing=(name:string)=>together?<a className={name} href={topicPath(replies.length>1?{found:true}:{reply:one})} onClick={()=>bring({plan:plan.id,replies})}>Review the change</a>:
    <button type="button" className={name} onClick={openReview}>Review the change</button>;
  const absent=found?.type==='try'?listed(found.away.map(id=>who(plan,id))):'',putBack='Put '+(absent.length>24?'them':absent)+' back';

  const examples=starters(plan);
  const checkin=Object.values(plan.tasks)[0];
  if(hotel&&(amanAsked||isIn(plan.activities.fri,'aman')))examples[0]='What if Aman comes Saturday?';
  if(hotel&&checkin)examples[2]='Who is handling check-in?';
  const tries=[...new Set([...examples,'Who is coming?'])].map(text=>({key:text,text,go:()=>ask(text)}));
  const send=(e:FormEvent)=>{e.preventDefault();const text=typed.trim();if(!text){field.current?.focus();return}ask(text)};

  return <Screen className="page ask" mode={mode}><Skip/>
    <header className="wi-top stick app-top"><div className="wrap"><WhosIn.AppBar page="Ask" stage={stage} trip={trip}/></div></header>
    <main id="content" tabIndex={-1} className="ask-main"><Wait kind="ask" blank={blank}/>
      {cast.length>0&&<WhosIn.AskGlass key={names.join()} kind={kind==='plain'?'start':kind} busy={busy} names={names.slice(0,8)} tones={tones}
        out={shown?.out} share={shown?.share} base={shown?.base??names.map(()=>1)} was={shown?.was} bal={shown?.bal} doer={shown?.doer} tags={shown?.kind==='plain'?[]:shown?.tags}
        playable={playable} here={onDay?'is in on '+word:'is in for '+word} gone={'skips '+word} onPull={flip} onFlip={flip}/>}
      <div className="wrap ask-lay">
        <div className="ask-words">{!asked&&<div className={fresh?'came':''}><h1 className="ask-title">Ask the trip <span>anything.</span></h1>
          {playable?<p className="ask-lede"><span className="is-more">The answer comes from your plan. Or pull</span><span className="is-less">Type, tap, or pull</span> someone out of the glass<span className="is-more"> to see {word} without them</span>.</p>:<p className="ask-lede">The answer comes from your plan.</p>}</div>}
          {asked&&<div className={fresh?'came':''}><h1 className="ask-q" tabIndex={-1} ref={heading}>{q}</h1>
            <div aria-live="polite">{busy&&<p className="ask-a is-busy">Checking the plan</p>}{shown&&(fresh?<Spoken key={q+shown.text} text={shown.text}/>:<p className={'ask-a'+(shown.text.length>90?' is-long':'')}>{shown.text}</p>)}</div>
            {shown?.rows&&<ul className="rows ask-rows came">{shown.rows.map((r,i)=><li className="row" key={i}><WhosIn.Ball who={toned(names)[names.indexOf(r!.name)]?.tone} size={32}/><b>{r!.name}</b><span className="push">{r!.big&&<b className="num">{r!.big}</b>}<small>{r!.small}</small></span></li>)}</ul>}</div>}</div>
        <div className="ask-scene" data-scene/>
        <div className="ask-foot">{told&&(kind==='whatif'||!!review)&&<section className="came ask-next" aria-label="What to do next">
            {late?<a className="btn" href="/change">{found?.type==='try'?'Review the change':'Open the change'}</a>:
              found?.type==='try'?<><button type="button" className="btn" onClick={clear}>{putBack}</button>{reviewing('btn plain')}</>:
              review&&reviewing('btn')}
            <p className="tiny">{note()}</p></section>}
          {found?.type==='failed'&&!busy&&<section className="came ask-next" aria-label="What to do next"><button type="button" className="btn" onClick={()=>{void refresh();if(again.current)void run(q,again.current)}}>Try again</button></section>}
          {shown&&shown.sources.length>0&&<details className="ask-from came" key={kind+q}><summary><span>From the plan</span><svg className="wi-chev" width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg></summary>
            <ul>{shown.sources.slice(0,12).map((s,i)=><li key={i}><a href={s.href}><b>{s.name}</b><span>{s.text}</span></a></li>)}</ul></details>}</div>
        {(!asked||told&&kind==='unclear')&&<ul className="ask-try" aria-label="Questions to try">{tries.slice(0,3).map(t=><li key={t.key}><button type="button" onClick={t.go}>{t.text}<Arrow/></button></li>)}</ul>}
      </div></main>
    <WhosIn.AskBar value={typed} onType={e=>setTyped(e.target.value)} onSend={send} hint={asked?'Ask something else':'Type a question'} field={field} name={plan.title} limit={500}
      tries={tries.filter(t=>t.text!==q).slice(0,3)}/>
    {after}</Screen>;
}
