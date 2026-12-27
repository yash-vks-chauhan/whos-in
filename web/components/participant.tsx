import { useCallback,useEffect,useId,useRef,useState,type FormEvent,type MouseEvent,type ReactNode } from 'react';
import { ArrowLeft,ArrowRight,CalendarDays,Check,ChevronRight,CircleCheck,Clock3,HandCoins,KeyRound,LockKeyhole,MapPin,ReceiptText,RefreshCw,ShieldCheck,UserRoundCheck } from 'lucide-react';
import { codeDigits,codeOver,codeWait,displayDate,displayTime,errorText,InputError,labels,money,pastRequest,request,RequestError,sameDetails,save,statusLabel,type ChargeVote,type Guest,type GuestProposal,type SentCode,type WebMode } from '../api.js';
import { useLayer } from '../layer.js';
import { Avatar,Brand,Button,Caption,DialogTitle,ErrorLine,IconButton,Loading,Message,PanelTitle,Tag,Toast,useAction,useKeptFocus } from '../ui.js';
import { useDialogs } from '../windows.js';

type VerifyTarget={proposal:string;version:number;amount:number}|{payment:string;amount:number};
type Challenge={target:VerifyTarget;accept:boolean;summary:ReactNode};
type Send=<T>(path:string,body:unknown)=>Promise<T>;
/** Saves a response. When it came too late, `again` can return one that still fits the page as it is now. */
type Act=(path:string,body:unknown,again?:(now:Guest)=>unknown)=>Promise<void>;
type Reply=NonNullable<Guest['activities']>[number];
type GuestQuestion=NonNullable<Guest['questions']>[number];
type GuestPayment=NonNullable<Guest['payments']>[number];
const refused=(e:unknown,...codes:string[]):e is RequestError=>e instanceof RequestError&&codes.includes(e.code);
const wholeBill=(bill:{total:number;currency:string;payer:string;sharing:number})=>
  money(bill.total,bill.currency)+' in total for '+bill.sharing+(bill.sharing===1?' person':' people')+', paid by '+bill.payer;
/** "from Neha" or "refund to Rahul". Without the name, two equal amounts look the same. */
const transfer=(p:GuestPayment)=>({payment:'',refund:'refund ',adjustment:'correction '})[p.kind]+(p.incoming?'from ':'to ')+p.person;

function ReplyButton({row,act}:{row:Reply;act:Act}){
  const action=useAction();
  // In a conflict this is the person's own answer. After a change there is none yet.
  const said=row.reconfirm?undefined:row.disputed?row.answer:row.status;
  const answer=(status:NonNullable<Reply['status']>)=>action.run(()=>{
    const body=({id,version,rosterVersion}:Reply)=>({kind:'attendance',items:[{activity:id,version,rosterVersion,status}]});
    return act('/api/participant/response',body(row),now=>{
      const next=now.activities?.find(a=>a.id===row.id);
      return next&&sameDetails(row,next)?body(next):undefined;
    });
  });
  return <div className="reply-row">
    <div className="row"><b>{row.title}</b>{row.disputed?<Tag tone="amber">Organizer review</Tag>:row.reconfirm?<Tag tone="amber">Confirm again</Tag>:row.status&&<Tag tone={row.status==='confirmed'?'green':'grey'}>{statusLabel[row.status]}</Tag>}</div>
    <Caption>{[displayDate(row.date),displayTime(row.time),row.venue??row.destination].filter(Boolean).join(' · ')||'Details to follow'}</Caption>
    {row.disputed?<Message warning>The organizer recorded something else and will check it with you. You can still change your answer.</Message>:
      row.reconfirm&&<Message warning>The details changed. Please confirm again.</Message>}
    <div className="segmented" role="group" aria-label={'RSVP for '+row.title}>
      {(['confirmed','tentative','cancelled'] as const).map(s=><button type="button" key={s} aria-pressed={said===s} aria-disabled={action.busy||undefined} onClick={()=>{if(said!==s)void answer(s)}}>{statusLabel[s]}</button>)}
    </div>
    <ErrorLine message={action.error}/>
  </div>;
}
function ReplyText({question,preference='',act}:{question?:GuestQuestion;preference?:string;act:Act}){
  const [typed,setTyped]=useState<string>();
  const action=useAction();
  const text=typed??preference,value=text.trim();
  // Typed text stays until this same text is saved.
  useEffect(()=>setTyped(now=>now?.trim()===preference?undefined:now),[preference]);
  if(question?.answer)return <div className="reply-row"><b>{question.question}</b><Caption>{question.answer}</Caption><ErrorLine message={action.error}/></div>;
  return <form className="col" onSubmit={e=>action.run(()=>act('/api/participant/response',question?{kind:'answer',id:question.id,answer:value}:{kind:'preference',value}),e)}>
    <label>{question?.question??'Anything the organizer should know?'}
      <input value={text} placeholder={question?'Your answer':'e.g. Window seat if possible'} maxLength={120} pattern=".*\S.*" title="Write a few words" required onChange={e=>setTyped(e.target.value)}/></label>
    <Button size="sm" type="submit" busy={action.busy}>{question?'Send answer':'Save preference'}</Button>
    <ErrorLine message={action.error}/>
  </form>;
}
function ProposalVote({p,act,verify}:{p:GuestProposal;act:Act;verify:(c:Challenge)=>void}){
  const action=useAction();
  const [accepting,setAccepting]=useState(true);
  const cost=p.kind==='split'?p as ChargeVote:undefined;
  const vote=(e:MouseEvent,accept:boolean)=>{
    // The next request moves up after an answer. A double click must not answer that one too.
    if(e.detail>1)return;
    if(cost)verify({target:{proposal:p.id,version:p.version,amount:cost.amount},accept,
      summary:<><span className="grow"><b>{cost.title}</b><small>{wholeBill(cost)}</small></span><strong>{money(cost.amount,cost.currency)}</strong></>});
    else void action.run(()=>{
      setAccepting(accept);
      return act('/api/proposals/'+p.id+'/decisions',{version:p.version,accept});
    });
  };
  return <div className="col response">
    <div className="row"><b>{p.activity}</b><Tag tone={p.responded?'green':'amber'}>{p.responded?'Responded':p.waiting?'On hold':'Your decision'}</Tag></div>
    {cost?<><p>{cost.title!==p.activity?cost.title+' · ':''}Your proposed share</p>
      <div className="cost-change"><s>{money(cost.was,cost.currency)}</s><ArrowRight size={21}/><b>{money(cost.amount,cost.currency)}</b></div>
      <Caption>{wholeBill(cost)}. Increase of {money(cost.increase,cost.currency)}. The new share applies once everyone paying more approves.</Caption></>:
      'task' in p&&p.task?<p>Take responsibility for <strong>{p.task}</strong>{p.due?' by '+displayDate(p.due):''}?</p>:
      'after' in p&&p.after?<p>Change your RSVP to <b>{statusLabel[p.after]}</b>?</p>:null}
    <blockquote>{p.reason}</blockquote>
    {p.waiting?<Caption>Waiting for the related attendance decision.</Caption>:p.responded?<Caption>Your response is saved. Others may still need to respond.</Caption>:
      <div className="actions"><Button busy={action.busy&&!accepting} disabled={action.busy&&accepting} onClick={e=>vote(e,false)}>Decline</Button>
        <Button tone="primary" busy={action.busy&&accepting} disabled={action.busy&&!accepting} onClick={e=>vote(e,true)}>{p.kind==='split'?'Review increase':p.kind==='task'?'Accept task':'Confirm RSVP'}</Button></div>}
    <ErrorLine message={action.error}/>
  </div>;
}

/** One code by mail: asking for it, asking again and checking it, with a clear reason when it stops working. */
export function useCode(known?:SentCode,keep?:(sent?:SentCode)=>void,demo=false){
  // After five minutes there is nothing left to use or to explain.
  const [sent,setSent]=useState(()=>known&&Date.now()<known.at+300000?known:undefined);
  const [code,setCode]=useState('');
  const save=(next?:SentCode)=>{setSent(next);keep?.(next)};
  const ask=async(start:()=>Promise<Partial<SentCode>>)=>{
    try{
      // The server checks this too. At sign-in it can answer without sending another mail.
      if(sent&&Date.now()<sent.at+30000)throw new RequestError('wait_before_resend',429);
      save({...await start(),at:Date.now(),tries:0,again:!!sent});
      setCode('');
    }catch(e){
      if(refused(e,'delivery_unavailable'))save();
      if(!refused(e,'wait_before_resend'))throw e;
      // The page was opened again since the last code. The example cannot show that one any more.
      const last=sent??{at:Date.now(),tries:0,over:demo?'Request a new code to continue.':undefined};
      save(last);
      throw new InputError(codeWait(last,Date.now()));
    }
  };
  const check=async(confirm:()=>Promise<void>)=>{
    try{await confirm()}
    catch(e){
      if(!sent||!refused(e,'invalid_or_expired_code'))throw e;
      const tries=sent.tries+1,over=codeOver(tries,Date.now()-sent.at);
      save({...sent,tries,over});
      if(!over)throw e;
      setCode('');
    }
  };
  return {sent,live:sent?.over?undefined:sent,save,code,setCode,ask,check};
}
/** Where the code went, and the field for it. */
export function CodeField({label,sent,code,setCode,autoFocus}:{label:string;sent:SentCode;code:string;setCode:(code:string)=>void;autoFocus?:boolean}){
  const id=useId();
  return <>{sent.code?<div className="simulated" id={id}><span><b>Simulated inbox</b><small>{sent.again&&'A new code arrived. '}No email was sent.</small></span>
      <Button size="sm" data-focus onClick={()=>setCode(sent.code!)}>Use demo code</Button></div>:
      <p className="caption" role="status" id={id}>We sent {sent.again?'another':'a'} code to {sent.destination??'your email address'}.{sent.again&&' Use the newest one.'}{sent.expires&&' It works for five minutes.'}</p>}
    <label>{label}<input data-focus autoFocus={autoFocus} aria-describedby={id} inputMode="numeric" pattern="[0-9]{6}" title="Enter all six digits" autoComplete="one-time-code" value={code} onChange={e=>setCode(codeDigits(e.target.value))} required/></label></>;
}
/** This button appears where "Verify code" was. A press that was meant for the other one must not decide. */
function Decide({tone,busy,decide,children}:{tone:'primary'|'danger';busy:boolean;decide:()=>void;children:ReactNode}){
  const [ready,setReady]=useState(false);
  useEffect(()=>{const id=setTimeout(()=>setReady(true),500);return()=>clearTimeout(id)},[]);
  return <Button tone={tone} busy={busy} disabled={!ready} onClick={decide}>{children}</Button>;
}
function Verify({challenge,send,act,codes,demo}:{challenge:Challenge;send:Send;act:Act;codes:Map<string,SentCode|undefined>;demo:boolean}){
  const {target,accept,summary}=challenge;
  const {close}=useLayer()!;
  // The window can be closed and opened again while the last code still works.
  const key=JSON.stringify(target);
  const entry=useCode(codes.get(key),next=>{codes.set(key,next)},demo);
  const {sent,live,save,code,setCode}=entry;
  const [closed,setClosed]=useState('');
  const [fresh,setFresh]=useState(false);
  const action=useAction();
  const receipt='payment' in target;
  const decision=receipt?'Confirm receipt':accept?'Approve increase':'Decline increase';
  const run=(job:()=>Promise<void>,event?:FormEvent)=>action.run(async()=>{
    try{await job()}
    catch(e){
      // The request changed or was answered in the meantime. Nothing in this window can decide it now.
      if(!(e instanceof RequestError&&e.status===409))throw e;
      setClosed(e.message);
    }finally{setFresh(false)}
  },event);
  const ask=()=>entry.ask(()=>send('/api/verification/start',target));
  const check=()=>entry.check(async()=>{
    await send('/api/verification/confirm',{...target,code});
    save({...live!,verified:true});setCode('');
  });
  const decide=()=>run(async()=>{
    try{
      if('proposal' in target)await act('/api/proposals/'+target.proposal+'/decisions',{version:target.version,amount:target.amount,accept});
      else await act('/api/payments/'+target.payment+'/receipt',{amount:target.amount});
      close();
    }catch(e){
      if(!refused(e,'verification_required','verification_expired'))throw e;
      save({...live!,verified:false,over:labels.verification_expired});
    }
  });
  // The second press of a double click does nothing in this window. It could decide, or use up a try.
  return <form className="col" data-free onSubmit={e=>run(live?check:ask,e)} onClickCapture={e=>{if(e.detail>1){e.preventDefault();e.stopPropagation()}}}>
    <DialogTitle mark={<span className="tile"><ShieldCheck size={25}/></span>} lead={receipt?'Only confirm this report if you already received the payment.':'Verification checks this exact amount. You make the decision separately.'}>{decision}</DialogTitle>
    <div className="safe-box">{summary}</div>
    {closed?null:live?.verified?<Message>Verified. No decision has been saved yet.</Message>:live?<>
      <CodeField label="One-time code" sent={live} code={code} setCode={setCode}/>
      <Button tone="plain" size="sm" busy={fresh} onClick={()=>run(()=>{setFresh(true);return ask()})}>Request a fresh code</Button></>:
      <Message>{demo?'This example uses a simulated inbox. No email will be sent.':'Send a code to your verified address to continue.'}</Message>}
    <ErrorLine message={closed||action.error||sent?.over}/>
    <div className="actions">{closed?<Button onClick={close}>Close</Button>:<>
      <Button onClick={close} disabled={action.busy}>Cancel</Button>
      {live?.verified?<Decide tone={accept?'primary':'danger'} busy={action.busy} decide={decide}>{decision}</Decide>:
        <Button key={live?'check':'ask'} tone="primary" type="submit" busy={action.busy&&!fresh}>{live?'Verify code':demo?'Get demo code':'Email a code'}</Button>}</>}</div>
  </form>;
}

export function Participant({token,embedded,config,leave}:{token:string|null;embedded:boolean;config:WebMode;leave:()=>void}){
  const [data,setData]=useState<Guest>();
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const windows=useDialogs(()=>setToast(''));
  const {show,close}=windows;
  const [invalid,setInvalid]=useState(!token);
  const serial=useRef(0);
  const codes=useRef(new Map<string,SentCode|undefined>());
  const leaving=useAction();
  const heading=useRef<HTMLHeadingElement>(null);
  const keep=useKeptFocus(heading);
  const refresh=useCallback(async()=>{
    if(!token)return;
    const ticket=++serial.current;
    try{
      const view=await request<Guest>('/api/participant',{bearer:token});
      // A slow answer must not replace a newer one.
      if(ticket===serial.current){setData(view);setError('')}
      return view;
    }catch(e){
      if(ticket!==serial.current)return;
      if(e instanceof RequestError&&[401,403,404].includes(e.status)){setInvalid(true);setData(undefined);close()}
      setError(errorText(e));
    }
  },[token,close]);
  useEffect(()=>{void refresh()},[refresh]);
  useEffect(()=>{
    if(invalid||windows.open)return;
    const check=()=>{if(document.visibilityState==='visible')void refresh()};
    window.addEventListener('focus',check);const timer=setInterval(check,20000);
    document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)};
  },[windows.open,invalid,refresh]);
  /** After these refusals the page is out of date, or the link has ended. */
  const reload=async(e:unknown)=>e instanceof RequestError&&[409,401].includes(e.status)?refresh():undefined;
  const send:Send=async(path,body)=>{
    try{return await request(path,{bearer:token!,body})}
    catch(e){await reload(e);throw e}
  };
  const act:Act=async(path,body,again)=>{
    for(let tries=1;;tries++){
      try{await save(path,{bearer:token!,body});break}
      catch(e){
        const now=await reload(e);
        const next=now&&refused(e,'review_activity')&&again?.(now);
        if(!next)throw e;
        if(tries>1)throw new InputError('Somebody else answered at the same moment. Press your answer again.');
        body=next;
      }
    }
    await refresh();setToast('Response recorded.');
  };
  const setChallenge=(challenge:Challenge)=>show(<Verify challenge={challenge} send={send} act={act} codes={codes.current} demo={!!data?.demo}/>);
  const requests=data?.proposals.filter(p=>p.state==='pending')??[];
  const history=data?.proposals.filter(p=>p.state!=='pending')??[];
  const stop=()=>leaving.run(async()=>{
    try{await request('/api/logout',{bearer:token!,body:{}})}
    catch(e){if(!(e instanceof RequestError&&e.status===401))throw e}
    leave();
  });
  const message=toast&&<Toast message={toast} close={()=>setToast('')}/>;
  return <><header className="topbar"><div className="nav-inner narrow"><Brand/>
    {embedded?<Button size="sm" onClick={leave}><ArrowLeft size={15}/>Organizer</Button>:<Tag tone="green"><LockKeyhole size={13}/>Personal link</Tag>}
  </div></header>
  <main className="guest-page col" onFocus={keep}>
    {invalid?<section className="card col"><h1>Link unavailable</h1><p>It may have expired or been revoked. Ask your organizer for a new personal link.</p>{embedded&&<Button onClick={leave}>Back to organizer</Button>}</section>:
    !data?(error?<ErrorLine message={error} retry={refresh}/>:<Loading/>):<>
      <section className={'guest-hero'+(data.demo&&data.title==='Goa weekend'?'':' custom')}>
        <span>{data.demo?'Sample plan':'Your invitation'}</span><h1 ref={heading} tabIndex={-1}>{data.title}</h1>
        <div className="inline"><Avatar name={data.person} size="md"/><b>Hi, {data.person}</b></div>
      </section>
      <ErrorLine message={error} retry={refresh}/>
      <div className="row"><Caption>{data.demo?'Demo · simulated verification':'Only your information is shown'}</Caption><IconButton label="Refresh invitation" icon={RefreshCw} onClick={refresh}/></div>
      {requests.length>0&&<section className="card col"><PanelTitle title="Decisions" end={<Tag tone="amber">{requests.length}</Tag>}/>{requests.map(p=><ProposalVote key={p.id} p={p} act={act} verify={setChallenge}/>)}</section>}
      {data.activities&&<section className="card col"><PanelTitle title="Your RSVPs"/><Caption>Choose one reply for each activity. Conflicting replies go to the organizer for review.</Caption>
        {data.activities.length?data.activities.map(row=><ReplyButton row={row} act={act} key={row.id}/>):<p>No activities yet.</p>}</section>}
      {data.tasks&&data.tasks.length>0&&<section className="card col"><PanelTitle title="Your tasks"/>{data.tasks.map((t,i)=><div className="row" key={i}><b>{t.title}</b><span>{displayDate(t.due)??'No due date'}</span></div>)}</section>}
      {data.questions&&<section className="card col"><PanelTitle title="For the organizer"/>
        {data.questions.map(q=><ReplyText key={q.id} question={q} act={act}/>)}
        <ReplyText preference={data.preference} act={act}/></section>}
      {data.charges&&<section className="card col"><PanelTitle title="Your agreed shares"/>
        {data.charges.length?data.charges.map((c,i)=><div className="row" key={i}><span>{c.title}<small>{wholeBill(c)}</small></span><b>{money(c.amount!,c.currency)}</b></div>):<p>No shares yet.</p>}
        {data.payments&&data.payments.length>0&&<><hr/><h3>Payment records</h3>{data.payments.map(p=><div className="col" key={p.id}>
          <div className="row"><div id={'payment-'+p.id}><b>{p.title}</b><Caption>{transfer(p).replace(/^./,c=>c.toUpperCase())} · {p.status==='confirmed'?'Confirmed':'Awaiting receipt'}</Caption></div><b>{money(p.amount,p.currency)}</b></div>
          {p.incoming&&p.status==='reported'&&<Button aria-describedby={'payment-'+p.id} onClick={()=>setChallenge({target:{payment:p.id,amount:p.amount},accept:true,summary:<b>{money(p.amount,p.currency)} {transfer(p)} for {p.title}</b>})}>Review receipt</Button>}
        </div>)}</>}
        <Caption>This planner records agreements. No money moves through the app.</Caption></section>}
      {history.length>0&&<section className="card col"><PanelTitle title="Past decisions"/>{history.map(p=>{
        const {title,detail,state}=pastRequest(p);
        return <div className="row" key={p.id}><span>{title}<small>{detail}</small></span><Tag>{state}</Tag></div>;
      })}</section>}
      {embedded?<Button onClick={leave}>Back to organizer</Button>:<details><summary>Leave this plan</summary><p>Signing out revokes this link on all devices. Ask for a new link to return.</p><Button busy={leaving.busy} onClick={stop}>Sign out and revoke this link</Button><ErrorLine message={leaving.error}/></details>}
    </>}
  </main>
  {windows.view(message)}
  {!windows.open&&message}</>;
}
