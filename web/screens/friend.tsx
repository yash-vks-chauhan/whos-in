import { Fragment,useCallback,useEffect,useRef,useState,type MouseEvent,type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { codeDigits,codeOver,codeWait,displayDate,displayTime,errorText,InputError,money,pastRequest,request,RequestError,sameDetails,save,statusLabel,type ChargeVote,type Guest,type GuestProposal,type Hotel,type SentCode } from '../api.js';
import WhosIn from '../look/index.js';
import { still } from '../route.js';
import { loadHotel,toned } from '../trip.js';
import { useAction } from '../ui.js';
import { Screen } from './screen.js';
import { failWait,helpWith,setOffline,Wait } from '../wait.js';
import { WaitButton } from '../waits.js';

/** What a code has to confirm: one exact share, or one exact payment. */
type Target={proposal:string;version:number;amount:number}|{payment:string;amount:number};
type Reply=NonNullable<Guest['activities']>[number];
type Question=NonNullable<Guest['questions']>[number];
type Payment=NonNullable<Guest['payments']>[number];
/** Saves an answer. When it came too late, `again` can return one that still fits the page as it is now. */
type Act=(path:string,body:unknown,again?:(now:Guest)=>unknown)=>Promise<Guest|undefined>;
type View='home'|'code'|'decide'|'done';
type Mark='idle'|'success'|'error';

const refused=(e:unknown,...codes:string[]):e is RequestError=>e instanceof RequestError&&codes.includes(e.code);
const wrongCode='This code is wrong or too old.';
const wholeBill=(bill:{total:number;currency:string;payer:string;sharing:number})=>
  money(bill.total,bill.currency)+' in total for '+bill.sharing+(bill.sharing===1?' person':' people')+', paid by '+bill.payer;
const when=(a:Pick<Reply,'date'|'time'>)=>[displayDate(a.date)?.replace(',',''),displayTime(a.time)].filter(Boolean).join(', ');
/** "15 Jan, 2 pm", as the board writes it. */
const short=(a?:Pick<Reply,'date'|'time'>)=>a?[displayDate(a.date)?.replace(/^\S+ /,''),displayTime(a.time)?.replace(':00','')].filter(Boolean).join(', '):'';
/** Whether everybody pays the same, down to the odd cent. */
const even=(amount:number,sharing:number,total:number)=>Math.abs(amount*sharing-total)<sharing;

/** What this person pressed. The server only says that they answered. */
const saidKey='whos-in:said';
function recall():Record<string,boolean>{try{return JSON.parse(sessionStorage.getItem(saidKey)??'{}') as Record<string,boolean>}catch{return {}}}
function remember(id:string,accept:boolean){try{sessionStorage.setItem(saidKey,JSON.stringify({...recall(),[id]:accept}))}catch{ /* only for this visit */ }}

const Arrow=()=><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9h12M10.5 4.5L15 9l-4.5 4.5"/></svg>;
const Chevron=()=><svg className="wi-chev" width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const Wrong=({text}:{text:string})=>text?<p className="tiny is-wrong fr-wrong" role="alert">{text}</p>:null;

const choices=['confirmed','tentative','cancelled'] as const;
/** One plan with the three answers. The pill glides at once, and "Saved" follows when it is saved. */
function PlanReply({row,act}:{row:Reply;act:Act}){
  const action=useAction();
  const [pressed,setPressed]=useState<typeof choices[number]>();
  const [saved,setSaved]=useState(false);
  // In a conflict this is the person's own answer. After a change there is none yet.
  const said=pressed??(row.reconfirm?undefined:row.disputed?row.answer:row.status);
  const at=said?choices.indexOf(said):-1;
  const answer=(status:typeof choices[number])=>{
    if(said===status||action.busy)return;
    setPressed(status);setSaved(false);
    void action.run(async()=>{
      const body=({id,version,rosterVersion}:Reply)=>({kind:'attendance',items:[{activity:id,version,rosterVersion,status}]});
      try{
        await act('/api/participant/response',body(row),now=>{
          const next=now.activities?.find(a=>a.id===row.id);
          return next&&sameDetails(row,next)?body(next):undefined;
        });
        setSaved(true);
      }finally{setPressed(undefined)}
    });
  };
  const note=row.disputed?'The organizer has something else and will check it with you.':row.reconfirm?'The details changed. Please answer again.':'';
  return <li><div className="fr-plan"><b>{row.title}</b><span className="tiny num">{when(row)||'No date yet'}</span></div>
    <div className={'seg'+(at<0?' is-none':'')} role="group" aria-label={'Your reply to '+row.title} style={{'--n':3,'--at':Math.max(at,0)} as object}>
      {choices.map(s=><button type="button" key={s} aria-pressed={said===s} onClick={()=>answer(s)}>{statusLabel[s]}</button>)}</div>
    <p className="tiny" aria-live="polite">{[saved&&'Saved. Your shares stay the same.',note].filter(Boolean).join(' ')}</p>
    <Wrong text={action.error}/></li>;
}

/** Another request that needs a yes or a no: a task, or a changed reply. */
function Asked({p,first,said,act,answered}:{p:GuestProposal;first:boolean;said?:boolean;act:Act;answered:(id:string,accept:boolean)=>void}){
  const action=useAction();
  const task='task' in p?p.task:undefined,after='after' in p?p.after:undefined;
  const answer=(e:MouseEvent,accept:boolean)=>{
    // The next request moves up after an answer. A double click must not answer that one too.
    if(e.detail>1||action.busy)return;
    void action.run(async()=>{await act('/api/proposals/'+p.id+'/decisions',{version:p.version,accept});answered(p.id,accept)});
  };
  const outcome=said===undefined?p.responded?'Your answer is saved.':'':said?
    p.state==='applied'?task?'You said yes. You do this now: '+task+'.':'You said yes. The plan now says “'+statusLabel[after!]+'”.':'You said yes. Others still have to answer.':
    'You said no. Nothing changes for now.';
  return <div className="fr-ask"><h2 className="h2" id={first?'asked':undefined}>{task?task+('due' in p&&p.due?', by '+displayDate(p.due):''):p.activity}</h2>
    <p className="sub1" aria-live="polite">{outcome||(/[.!?]$/.test(p.reason)?p.reason:p.reason+'.')+' '+(p.waiting?'This waits for another answer first.':task?'Can you do it?':'Change your reply to “'+statusLabel[after!]+'”?')}</p>
    {!outcome&&!p.waiting&&<div className="acts fr-two"><button type="button" className="btn line" aria-disabled={action.busy||undefined} onClick={e=>answer(e,false)}>No</button>
      <button type="button" className="btn" aria-disabled={action.busy||undefined} onClick={e=>answer(e,true)}>Yes</button></div>}
    <Wrong text={action.error}/></div>;
}

function Words({question,preference='',act}:{question?:Question;preference?:string;act:Act}){
  const [typed,setTyped]=useState<string>();
  const [saved,setSaved]=useState(false);
  const action=useAction();
  const text=typed??preference,value=text.trim();
  // Typed text stays until this same text is saved.
  useEffect(()=>setTyped(now=>now?.trim()===preference?undefined:now),[preference]);
  if(question?.answer)return <div className="fr-form"><p className="strong">{question.question}</p><p className="sub1">{question.answer}</p></div>;
  return <form className="fr-form" onSubmit={e=>action.run(async()=>{
    await act('/api/participant/response',question?{kind:'answer',id:question.id,answer:value}:{kind:'preference',value});setSaved(true);
  },e)}>
    <label className="lab">{question?.question??'Anything the organizer should know?'}
      <input className="box" value={text} placeholder={question?'Your answer':'For example, a window seat'} maxLength={120} pattern=".*\S.*" title="Write a few words" required onChange={e=>{setTyped(e.target.value);setSaved(false)}}/></label>
    <WaitButton type="submit" className="btn line" busy={action.busy}>{question?'Send the answer':'Save it'}</WaitButton>
    <p className="tiny" aria-live="polite">{saved?'Saved. The organizer can see it.':''}</p><Wrong text={action.error}/>
  </form>;
}

/** Who stands on the board. Only the sample knows all names: a real link never tells who else pays. */
function seatsOf(cost:ChargeVote,person:string,hotel?:Hotel){
  const pay=hotel?.preview.proposed??{},was=hotel?.preview.before??{},ids=[...new Set([...Object.keys(was),...Object.keys(pay)])].sort();
  const own=ids.find(id=>id===person.toLowerCase()),share=(id:string)=>pay[id]??0;
  // Somebody who pays nothing any more is only in the old shares.
  if(own&&share(own)>0&&cost.title==='Friday hotel'&&cost.was===was[own]&&/aman/i.test(cost.reason)&&ids.filter(share).length===cost.sharing){
    const names=ids.map(id=>id.charAt(0).toUpperCase()+id.slice(1));
    return {names,tones:toned(names).map(t=>t.tone),plan:ids.map(id=>share(id)?1:0),me:ids.indexOf(own),asked:ids.map(id=>share(id)>(was[id]??0))};
  }
  // The person keeps their own glass. The others stand around them without a name.
  const n=Math.min(cost.sharing,4),all=['Aman','Neha','Priya','Rahul'],mine=toned([person])[0]!.tone,me=Math.min(all.indexOf(mine),n-1),rest=all.filter(t=>t!==mine);
  const names=Array.from({length:n},(_,i)=>i===me?person:'A friend');
  if(cost.sharing>n)names[me===n-1?n-2:n-1]=cost.sharing-n+1+' others';
  return {names,tones:names.map((_,i)=>i===me?mine:rest[i<me?i:i-1]!),plan:names.map(()=>1),me,asked:names.map((_,i)=>i===me)};
}

/** The page of a friend with one question, for its lines. Nobody sees these words. */
const laid={title:'',demo:true,person:'Neha',proposals:[{id:'',version:1,kind:'split',state:'pending',reason:'Aman will join on Saturday, not Friday.',activity:'Friday hotel',waiting:false,responded:false,title:'Friday hotel',currency:'INR',amount:200000,was:150000,increase:50000,total:600000,sharing:3,payer:'Rahul'}],
  activities:['Friday hotel','Saturday hotel','Airport cab'].map((title,i)=>({id:String(i),title,version:1,rosterVersion:1,date:'2027-01-1'+(5+i),time:'14:00',status:'confirmed',disputed:false})),
  charges:[{title:'Friday hotel',currency:'INR',amount:150000,total:600000,sharing:4,payer:'Rahul'},{title:'Airport cab',currency:'INR',amount:30000,total:120000,sharing:4,payer:'Priya'}]} as unknown as Guest;

/**
 * The page behind a private link. One question at a time, as in the design. Below it stands
 * whatever else the link allows: replies, tasks, notes for the organizer and payments.
 */
export function Friend({token,embedded,leave,after}:{token:string|null;embedded:boolean;leave:()=>void;after?:ReactNode}){
  const [loaded,setData]=useState<Guest>();
  const [hotel,setHotel]=useState<Hotel>();
  const [error,setError]=useState('');
  const [invalid,setInvalid]=useState(!token);
  const [page,setPage]=useState<{view?:View;id?:string;live:boolean;problem?:string}>({live:false});
  const [target,setTarget]=useState<Target>();
  const [code,setCode]=useState(''),[mark,setMark]=useState<Mark>('idle'),[wrong,setWrong]=useState('');
  const [left,setLeft]=useState(0),[sent,setSent]=useState<SentCode>(),[sending,setSending]=useState(false);
  const [fall,setFall]=useState<''|'yes'|'no'>('');
  const [said,setSaid]=useState(recall);
  const leaving=useAction();
  const serial=useRef(0),gone=useRef(false),lead=useRef(false);
  const timers=useRef(new Set<ReturnType<typeof setTimeout>>()),check=useRef<ReturnType<typeof setTimeout>>(undefined),clock=useRef<ReturnType<typeof setInterval>>(undefined);
  const codes=useRef(new Map<string,SentCode>()),field=useRef<HTMLInputElement>(null);
  const now=useRef({code,view:page.view,target});
  now.current={code,view:page.view,target};
  const later=(ms:number,f:()=>void)=>{const id=setTimeout(()=>{timers.current.delete(id);f()},ms);timers.current.add(id)};
  useEffect(()=>{gone.current=false;return()=>{gone.current=true;timers.current.forEach(clearTimeout);clearTimeout(check.current);clearInterval(clock.current)}},[]);

  const refresh=useCallback(async()=>{
    if(!token)return;
    const ticket=++serial.current;
    try{
      const view=await request<Guest>('/api/participant',{bearer:token});
      const sample=view.demo&&view.title==='Goa weekend'?await loadHotel():undefined;
      // A slow answer must not replace a newer one.
      if(ticket===serial.current){flushSync(()=>{setData(view);setHotel(sample);setError('')});setOffline()}
      return view;
    }catch(e){
      if(ticket!==serial.current)return;
      if(e instanceof RequestError&&[401,403,404].includes(e.status)){flushSync(()=>{setInvalid(true);setData(undefined);setPage({live:true});setError(errorText(e))});return}
      if(e instanceof RequestError&&e.code==='network'){
        if(there.current){setOffline('');return}
        failWait('Nothing in the plan has changed. Check the connection, then try again.');
      }else if(!there.current)failWait(errorText(e));
      setError(errorText(e));
    }
  },[token]);
  const there=useRef(false);
  there.current=!!loaded;
  helpWith({name:'your page',retry:()=>void refresh()});
  useEffect(()=>{void refresh()},[refresh]);
  const answering=page.view==='code'||page.view==='decide';
  useEffect(()=>{
    if(invalid||answering)return;
    const look=()=>{if(document.visibilityState==='visible')void refresh()};
    window.addEventListener('focus',look);const timer=setInterval(look,20000);
    document.addEventListener('visibilitychange',look);
    return()=>{clearInterval(timer);window.removeEventListener('focus',look);document.removeEventListener('visibilitychange',look)};
  },[invalid,answering,refresh]);
  useEffect(()=>{if(page.view==='code')field.current?.focus({preventScroll:true})},[page.view]);
  const title=(el:HTMLHeadingElement|null)=>{if(el&&lead.current){lead.current=false;el.focus({preventScroll:true})}};

  /** After these refusals the page is out of date, or the link has ended. */
  const reload=async(e:unknown)=>e instanceof RequestError&&[409,401].includes(e.status)?refresh():undefined;
  const act:Act=async(path,body,again)=>{
    for(let tries=1;;tries++){
      try{await save(path,{bearer:token!,body});break}
      catch(e){
        const fresh=await reload(e);
        const next=fresh&&refused(e,'review_activity')&&again?.(fresh);
        if(!next)throw e;
        if(tries>1)throw new InputError('Somebody else answered at the same moment. Press your answer again.');
        body=next;
      }
    }
    return refresh();
  };
  const go=(view:View|undefined,more:{id?:string;problem?:string}={})=>{
    clearTimeout(check.current);clearInterval(clock.current);
    lead.current=view!=='code';
    setPage(old=>({id:old.id,problem:undefined,...more,view,live:true}));setFall('');
    if(window.scrollY>0)window.scrollTo(0,0);
  };

  const key=(t:Target)=>JSON.stringify(t);
  const tick=(at:number)=>{
    const wait=()=>Math.max(0,30-Math.floor((Date.now()-at)/1000));
    clearInterval(clock.current);setLeft(wait());
    clock.current=setInterval(()=>{const n=wait();setLeft(n);if(!n)clearInterval(clock.current)},1000);
  };
  const keep=(t:Target,next:SentCode)=>{codes.current.set(key(t),next);setSent(next)};
  /** The request changed or was answered in the meantime. Nothing here can decide it now. */
  const closed=async(e:unknown)=>{
    if(!(e instanceof RequestError&&(e.status===409||e.status===401)))return false;
    await refresh();
    if(!gone.current)go('home',{problem:e.message});
    return true;
  };
  const sendCode=async(t:Target)=>{
    setCode('');setMark('idle');setWrong('');setSending(true);
    try{
      const got=await request<Partial<SentCode>>('/api/verification/start',{bearer:token!,body:t});
      if(gone.current||now.current.target!==t)return;
      keep(t,{...got,at:Date.now(),tries:0});tick(Date.now());
    }catch(e){
      if(gone.current||now.current.target!==t)return;
      if(refused(e,'wait_before_resend')){
        // The page was opened again since the last code. The sample cannot show that one any more.
        const last={at:Date.now(),tries:0,over:data?.demo?'Ask for a new code to go on.':undefined};
        keep(t,last);tick(last.at);setWrong(codeWait(last,Date.now()));
      }else if(!await closed(e))setWrong(errorText(e));
    }finally{if(!gone.current)setSending(false)}
    field.current?.focus({preventScroll:true});
  };
  const toCode=(t:Target,id?:string)=>{
    const known=codes.current.get(key(t)),live=known&&!known.over&&Date.now()<known.at+300000?known:undefined;
    setTarget(t);now.current.target=t;
    if(live?.verified){go('decide',{id});return}
    setCode('');setMark('idle');setWrong('');setSent(live);
    go('code',{id});
    if(live)tick(live.at);else{setLeft(30);void sendCode(t)}
  };
  const judge=async(all:string)=>{
    const t=target!,known=codes.current.get(key(t));
    const refuse=(text:string)=>{
      setMark('error');setWrong(text);
      later(700,()=>{if(now.current.view==='code'&&now.current.code===all){setCode('');setMark('idle')}});
    };
    const over=known?.over??codeOver(known?.tries??0,Date.now()-(known?.at??0));
    if(!known||over){refuse(over??wrongCode);return}
    try{await request('/api/verification/confirm',{bearer:token!,body:{...t,code:all}})}
    catch(e){
      if(gone.current||now.current.target!==t||now.current.code!==all||await closed(e))return;
      if(!refused(e,'invalid_or_expired_code')){refuse(errorText(e));return}
      const tries=known.tries+1,over=codeOver(tries,Date.now()-known.at);
      keep(t,{...known,tries,over});refuse(over??wrongCode);
      return;
    }
    if(gone.current)return;
    keep(t,{...known,verified:true});
    if(now.current.view!=='code'||now.current.target!==t)return;
    setMark('success');setWrong('');
    later(still()?0:620,()=>{if(now.current.view==='code'&&now.current.target===t)go('decide')});
  };
  const put=(next:string,wait:number)=>{
    if(mark==='success')return;
    clearTimeout(check.current);setCode(next);now.current.code=next;setWrong('');setMark('idle');
    if(next.length===6)check.current=setTimeout(()=>void judge(next),wait);
  };
  /** The sample code drops in one digit after another. */
  const useSample=()=>{
    const all=sent?.code;
    if(!all)return;
    if(still()){put(all,0);return}
    [...all].forEach((_,i)=>later(i*80,()=>{if(now.current.view==='code')put(all.slice(0,i+1),420)}));
  };
  /** The marble falls to the side that was pressed, and only then is the answer saved. */
  const decide=(accept:boolean)=>{
    if(fall||!target)return;
    const t=target,id='proposal' in t?t.proposal:undefined;
    const store=async()=>{
      try{
        if('proposal' in t)await act('/api/proposals/'+t.proposal+'/decisions',{version:t.version,amount:t.amount,accept});
        else await act('/api/payments/'+t.payment+'/receipt',{amount:t.amount});
        if(gone.current)return;
        codes.current.delete(key(t));
        if(!id){go('home');return}
        remember(id,accept);setSaid(recall());go('done',{id});
      }catch(e){
        if(gone.current)return;
        setFall('');
        if(refused(e,'verification_required','verification_expired')){
          codes.current.delete(key(t));toCode(t,id);
        }else if(!await closed(e))setPage(old=>({...old,problem:errorText(e)}));
      }
    };
    setFall(accept?'yes':'no');setPage(old=>({...old,live:true,problem:undefined}));
    if(still())void store();else later(880,()=>void store());
  };
  const stop=()=>leaving.run(async()=>{
    try{await request('/api/logout',{bearer:token!,body:{}})}
    catch(e){if(!(e instanceof RequestError&&e.status===401))throw e}
    leave();
  });
  const back=embedded&&<a href="/plan" onClick={e=>{e.preventDefault();leave()}}>Back to the organizer</a>;

  const blank=!loaded&&!invalid,data=loaded??laid;
  const fresh=page.live?' came':'';
  const top=<header className="fr-top"><span className="fr-brand"><WhosIn.Mark size={24}/><b>{loaded?.title??'Who’s In?'}</b></span>
    {loaded&&<span className="fr-me"><span className={'gm gm-'+toned([loaded.person])[0]!.tone.toLowerCase()+' is-in'} style={{'--s':'24px'} as object} aria-hidden="true"/><b>{loaded.person}</b></span>}</header>;
  const frame=(content:ReactNode,below?:ReactNode,mode='wait')=><Screen className="page friend" mode={mode}>{top}<main id="content" tabIndex={-1} className="fr-main"><Wait key={blank?'blank':'page'} kind="friend" blank={blank}/><Fragment key={blank?'laid':'there'}>{content}</Fragment></main>{!blank&&below}{after}</Screen>;
  if(invalid)return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>This link has ended.</h1><p>Ask the organizer for a new one. {back}</p></div>
    <div className="fr-gone" aria-hidden="true"><span className="wi-hollow"/></div></>,undefined,'expired');
  const splits=data.proposals.filter((p):p is ChargeVote=>p.kind==='split'),others=data.proposals.filter(p=>p.kind!=='split');
  const open=splits.filter(p=>p.state==='pending'&&!p.responded),question=open.find(p=>!p.waiting)??open[0];
  const asked=others.filter(p=>p.state==='pending'&&!p.responded||said[p.id]!==undefined&&page.live&&p.state!=='stale');
  const incoming=data.payments?.filter(p=>p.incoming&&p.status==='reported')??[];
  const missing=data.activities?.some(a=>!a.status||a.reconfirm)||data.questions?.some(q=>!q.answer);
  const last=splits.findLast(p=>p.responded&&p.state!=='stale');
  const view=page.view??(question||asked.length||incoming.length||missing||!last?'home':'done');
  const cost=view==='home'?question:splits.find(p=>p.id===page.id)??(view==='done'?last:undefined);
  const payment=target&&'payment' in target?data.payments?.find(p=>p.id===target.payment):undefined;
  const shares=(id:string,again?:boolean)=>data.charges&&<section className="fr-sect" aria-labelledby={id}><h2 id={id} className="h2">Your shares now</h2>
    {data.charges.length?<dl className="rows fr-dl num">{data.charges.map((c,i)=><div key={i}><dt>{c.title}</dt><dd>{money(c.amount!,c.currency)}</dd></div>)}
      {Object.entries(data.charges.reduce<Record<string,number>>((sum,c)=>({...sum,[c.currency]:(sum[c.currency]??0)+c.amount!}),{})).map(([currency,sum],_,all)=><div key={currency}><dt>Total{all.length>1?' in '+currency:''}</dt><dd>{money(sum,currency)}</dd></div>)}</dl>:<p className="sub1">No shares yet.</p>}
    {!again&&<p className="tiny" style={{paddingTop:14}}>Only you see this page. {back}</p>}</section>;
  const replies=(first:boolean)=>data.activities&&<section className={'fr-sect'+(first?' is-first':'')} aria-labelledby="replies"><h2 id="replies" className="h2">Your replies</h2>
    {data.activities.length?<ul className="fr-replies">{data.activities.map(row=><PlanReply key={row.id} row={row} act={act}/>)}</ul>:<p className="sub1">Nothing is planned yet.</p>}
    {!data.charges&&<p className="tiny" style={{paddingTop:18}}>Only you see this page. {back}</p>}</section>;
  const requests=(first:boolean)=>(asked.length>0||incoming.length>0)&&<section className={'fr-sect'+(first?' is-first':'')} aria-labelledby="asked">
    {asked.map((p,i)=><Asked key={p.id} p={p} first={!i} said={said[p.id]} act={act} answered={(id,accept)=>{remember(id,accept);setSaid(recall());setPage(old=>({...old,view:'home',live:true}))}}/>)}
    {incoming.map((p,i)=><div className="fr-ask" key={p.id}><h2 className="h2" id={!asked.length&&!i?'asked':undefined}>Did {money(p.amount,p.currency)} arrive?</h2>
      <p className="sub1">{from(p)}, for the {p.title}. Only say yes if you have it.</p><div className="acts fr-two"><button type="button" className="btn" onClick={()=>toCode({payment:p.id,amount:p.amount})}>Answer</button></div></div>)}</section>;

  const past=data.proposals.filter(p=>p.state!=='pending');
  const done=view==='done'&&cost;
  const places=data.activities?.filter(a=>a.venue||a.destination)??[];
  const more=<div className="fr-more">
    {done&&requests(true)}{done&&replies(true)}{done&&shares('shares-more',true)}
    {data.tasks&&data.tasks.length>0&&<section className="fr-sect" aria-labelledby="tasks"><h2 id="tasks" className="h2">What you do</h2><dl className="rows fr-dl">{data.tasks.map((t,i)=><div key={i}><dt>{t.title}</dt><dd>{displayDate(t.due)??'No date'}</dd></div>)}</dl></section>}
    {data.payments&&data.payments.length>0&&<section className="fr-sect" aria-labelledby="payments"><h2 id="payments" className="h2">Payments</h2>
      <dl className="rows fr-dl">{data.payments.map(p=><div key={p.id}><dt>{p.title}<small>{from(p)}, {p.status==='confirmed'?'arrived':'not confirmed yet'}</small></dt><dd className="num">{money(p.amount,p.currency)}</dd></div>)}</dl>
      <p className="tiny">This page keeps count. No money moves through it.</p></section>}
    {data.questions&&<section className="fr-sect" aria-labelledby="notes"><h2 id="notes" className="h2">For the organizer</h2>
      {data.questions.map(q=><Words key={q.id} question={q} act={act}/>)}<Words preference={data.preference} act={act}/></section>}
    <div className="fr-sect">
      {(!!data.charges?.length||!!question)&&<details className="src"><summary><span>What the bills add up to</span><Chevron/></summary>
        {question&&<p className="tiny">{question.title}, as asked: {wholeBill(question)}.</p>}{data.charges?.map((c,i)=><p className="tiny" key={i}>{c.title}: {wholeBill(c)}.</p>)}</details>}
      {places.length>0&&<details className="src"><summary><span>Where it is</span><Chevron/></summary>{places.map(a=><p className="tiny" key={a.id}>{a.title}: {[a.venue,a.destination].filter(Boolean).join(', ')}.</p>)}</details>}
      {past.length>0&&<details className="src"><summary><span>Earlier answers</span><Chevron/></summary>{past.map(p=>{const {title,detail,state}=pastRequest(p);return <p className="tiny" key={p.id}>{title}: {state.toLowerCase()}. {detail}</p>})}</details>}
      {!embedded&&<details className="src"><summary><span>Leave this plan</span><Chevron/></summary><p className="tiny">Your link stops working on every device. Ask for a new one to come back.</p>
        <WaitButton className="btn line" busy={leaving.busy} onClick={()=>void stop()}>End this link</WaitButton><Wrong text={leaving.error}/></details>}
    </div></div>;
  const problem=page.problem||error;

  if(view==='code'&&target)return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>First, a code.</h1><p>It shows that this answer is yours.</p></div>
    <section className={'fr-code'+fresh} aria-label="The code"><label className={'codes is-'+mark}><input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>put(codeDigits(e.target.value),320)}
        onPaste={e=>{const text=codeDigits(e.clipboardData.getData('text'));if(text){e.preventDefault();put(text,320)}}} ref={field} aria-label="Six-digit code"/>
      {[0,1,2,3,4,5].map(i=><span key={i} className={'code-well'+(i===code.length?' is-next':'')} aria-hidden="true">{code[i]&&<b>{code[i]}</b>}</span>)}</label>
      <p className={'tiny'+(wrong?' is-wrong':'')} aria-live="polite">{wrong||(mark==='success'?'That is the right code.':!sent&&sending?'Sending the code…':(sent&&!sent.code?'We sent it to '+(sent.destination??'your email address')+'. ':'')+'It works for five minutes.')}</p>
      <button type="button" className="quiet" disabled={left>0||sending} onClick={()=>void sendCode(target)}>{left>0?'New code in '+left+' s':'Send a new code'}</button>
      {data.demo&&<div className="sign-mail fr-mail"><span>Sample, no email was sent.</span><b className="num" aria-live="polite">{sent?.code?sent.code.slice(0,3)+' '+sent.code.slice(3):''}</b><button type="button" className="btn" disabled={!sent?.code} onClick={useSample}>Use it</button></div>}
      <button type="button" className="quiet" onClick={()=>go('home')}>Not now</button></section></>,undefined,'code');

  if(view==='decide'&&payment)return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>Did {money(payment.amount,payment.currency)} arrive?</h1><p>{from(payment)}, for the {payment.title}. Nothing is saved until you press.</p></div>
    <section className={'fr-pick'+fresh} aria-label="Your answer"><WaitButton busy={!!fall} onClick={()=>decide(true)}>Yes, I have it</WaitButton><button type="button" className="quiet" onClick={()=>go('home')}>Not now</button><Wrong text={problem}/></section></>,undefined,'decide');
  if(view==='decide'&&cost)return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>Is {money(cost.amount,cost.currency)} fine?</h1><p>Press a side. Nothing is saved until you do.</p></div>
    <section className={'fr-pick'+fresh} aria-label="Your answer"><div className={'verdict'+(fall?' to-'+fall:'')}><span className="verdict-ball" aria-hidden="true"><span className={'gm gm-'+toned([data.person])[0]!.tone.toLowerCase()+' is-in'} style={{'--s':'92px'} as object}/></span>
      <button type="button" className="verdict-no" onClick={()=>decide(false)}><i aria-hidden="true"/><b>No</b><span>Stay at {money(cost.was,cost.currency)}</span></button>
      <button type="button" className="verdict-yes" onClick={()=>decide(true)}><i aria-hidden="true"/><b>Yes</b><span>{money(cost.amount,cost.currency)}, if all agree</span></button></div>
      <button type="button" className="quiet" onClick={()=>go('home')}>Not now</button><Wrong text={problem}/></section></>,undefined,'decide');

  if(done){
    const next=money(done.amount,done.currency),old=money(done.was,done.currency),mine=said[done.id];
    const all=done.state==='applied',no=done.state==='declined',seats=seatsOf(done,data.person,hotel);
    const [head,text]=all?['Everyone said yes.','You now pay '+next+'.']:no&&mine===false?['You said no.','The old shares stay. You pay '+old+', as before.']:
      no?['Nothing to answer.','Someone said no. The old shares stay. You pay '+old+', as before.']:done.state==='stale'?['Nothing to answer.','The plan changed, so this question has ended.']:
      ['You said yes to '+next+'.','You still pay '+old+' until everyone paying more says yes.'];
    const bill=data.charges?.find(c=>c.title===done.title);
    const each=all?even(done.amount,done.sharing,done.total):!!bill&&even(bill.amount!,bill.sharing,bill.total);
    const yes=all||!no||mine===true;
    return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>{head}</h1><p>{text}</p></div>
      <section className={'fr-done'+fresh} aria-label={done.title}>{seats.names.length>1&&<div className="fr-stage" key={seats.names.join()}><WhosIn.Board solo names={seats.names} tones={seats.tones} rows={[[done.title,short(data.activities?.find(a=>a.title===done.activity))||'Paid by '+done.payer]]} plan={seats.plan}
          prices={[(all?next:old)+(each?' each':' for you')]} marks={seats.names.map((_,i)=>i===seats.me?yes?'Yes':mine===false?'No':'':all&&seats.asked[i]?'Yes':'')} cheer={!all&&!no&&page.live?[seats.me]:[]} interactive={false} label={'The '+done.title}/></div>}
        {question&&<div className="fr-acts"><button type="button" className="btn" onClick={()=>go('home')}>{open.length>1?open.length+' more questions':'One more question'}</button></div>}
        <p className="tiny">{data.demo?'Only a sample. ':'Only you see this page. '}{back}</p><Wrong text={problem}/></section></>,more,all?'all':no?'no':'yes');
  }

  const split=!!cost;
  return frame(<><div className={'fr-head'+fresh}><h1 tabIndex={-1} ref={title}>Hi, {data.person}.</h1><p>{cost?cost.reason:asked.length||incoming.length?'Somebody needs an answer from you.':data.activities?.some(a=>!a.status||a.reconfirm)?'Say what you are in for.':missing?'The organizer has a question for you.':'Nothing is waiting for you.'}</p><Wrong text={problem}/></div>
    {cost&&<section className={'do fr-do'+fresh} aria-label="Your answer"><p className="tiny">{cost.title}, your share</p><p className="fr-sum num"><s>{money(cost.was,cost.currency)}</s><Arrow/><span className="sr">to</span><b>{money(cost.amount,cost.currency)}</b></p>
      <p className="sub1">{cost.waiting?'This waits for another answer first. You cannot answer it yet.':'It changes only if everyone paying more says yes. One no keeps the old shares.'}</p>
      {!cost.waiting&&<button type="button" className="btn" onClick={()=>toCode({proposal:cost.id,version:cost.version,amount:cost.amount},cost.id)}>Answer</button>}</section>}
    {!split&&requests(true)}{replies(!split&&!asked.length&&!incoming.length)}{split&&requests(false)}{shares('shares')}</>,more,'home');
}
/** "From Neha" or "Refund to Rahul". Without the name, two equal amounts look the same. */
function from(p:Payment){
  const words=({payment:'',refund:'refund ',adjustment:'correction '})[p.kind]+(p.incoming?'from ':'to ')+p.person;
  return words.charAt(0).toUpperCase()+words.slice(1);
}
