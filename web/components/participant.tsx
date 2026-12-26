import { useCallback,useEffect,useState } from 'react';
import { ArrowLeft,ArrowRight,CalendarDays,Check,ChevronRight,CircleCheck,Clock3,HandCoins,KeyRound,LockKeyhole,MapPin,ReceiptText,RefreshCw,ShieldCheck,UserRoundCheck } from 'lucide-react';
import { displayDate,displayTime,errorText,money,request,RequestError,statusLabel,uuid,type Guest,type GuestProposal,type WebMode } from '../api.js';
import { Avatar,Brand,Button,Caption,Dialog,DialogTitle,ErrorLine,IconButton,Loading,Message,PanelTitle,Tag,Toast,useAction } from '../ui.js';

type VerifyTarget={proposal:string;version:number;amount:number}|{payment:string;amount:number};
type Challenge={target:VerifyTarget;title:string;currency:string;accept:boolean};
type Act=(path:string,body:unknown)=>Promise<void>;
type Reply=NonNullable<Guest['activities']>[number];
type GuestQuestion=NonNullable<Guest['questions']>[number];
function ReplyButton({row,act}:{row:Reply;act:Act}){
  const action=useAction();
  return <div className="reply-row">
    <div className="row"><b>{row.title}</b>{row.disputed?<Tag tone="amber">Organizer review</Tag>:row.status&&<Tag tone={row.status==='confirmed'?'green':'grey'}>{statusLabel[row.status]}</Tag>}</div>
    <Caption>{[displayDate(row.date),displayTime(row.time),row.venue??row.destination].filter(Boolean).join(' · ')||'Details to follow'}</Caption>
    {row.disputed?<Message warning>Your reply conflicts with the organizer’s record. They need to check it with you.</Message>:
      <div className="segmented" role="group" aria-label={'RSVP for '+row.title}>
        {(['confirmed','tentative','cancelled'] as const).map(s=><button key={s} disabled={action.busy||row.status===s} aria-pressed={row.status===s} onClick={()=>action.run(()=>act('/api/participant/response',{kind:'attendance',items:[{activity:row.id,version:row.version,rosterVersion:row.rosterVersion,status:s}]}))}>{statusLabel[s]}</button>)}
      </div>}
    <ErrorLine message={action.error}/>
  </div>;
}
function ReplyText({question,preference,act}:{question?:GuestQuestion;preference?:string;act:Act}){
  const [text,setText]=useState(preference??'');
  const action=useAction();
  if(question?.answer)return <div className="reply-row"><b>{question.question}</b><Caption>{question.answer}</Caption></div>;
  return <form className="col" onSubmit={e=>action.run(()=>act('/api/participant/response',question?{kind:'answer',id:question.id,answer:text.trim()}:{kind:'preference',value:text.trim()}),e)}>
    <label>{question?.question??'Anything the organizer should know?'}
      <input value={text} placeholder={question?'Your answer':'e.g. Window seat if possible'} maxLength={120} required onChange={e=>setText(e.target.value)}/></label>
    <Button size="sm" type="submit" busy={action.busy} disabled={!text.trim()||text.trim()===preference}>{question?'Send answer':'Save preference'}</Button>
    <ErrorLine message={action.error}/>
  </form>;
}
function ProposalVote({p,act,verify}:{p:GuestProposal;act:Act;verify:(c:Challenge)=>void}){
  const action=useAction();
  const vote=(accept:boolean)=>action.run(async()=>{
    if('amount' in p&&p.amount!==undefined&&p.currency){
      verify({target:{proposal:p.id,version:p.version,amount:p.amount},title:p.title,currency:p.currency,accept});
      return;
    }
    await act('/api/proposals/'+p.id+'/decisions',{version:p.version,accept});
  });
  return <div className="col response">
    <div className="row"><b>{p.activity}</b><Tag tone={p.responded?'green':'amber'}>{p.responded?'Responded':p.waiting?'On hold':'Your decision'}</Tag></div>
    {'amount' in p&&p.amount!==undefined&&p.currency?<><p>{p.title!==p.activity?p.title+' · ':''}Your proposed share</p>
      <div className="cost-change"><s>{money(p.was!,p.currency)}</s><ArrowRight size={21}/><b>{money(p.amount,p.currency)}</b></div>
      <Caption>Increase of {money(p.increase!,p.currency)}. The new share applies once everyone paying more approves.</Caption></>:
      'task' in p&&p.task?<p>Take responsibility for <strong>{p.task}</strong>{p.due?' by '+p.due:''}?</p>:
      'after' in p&&p.after?<p>Change your RSVP to <b>{statusLabel[p.after]}</b>?</p>:null}
    <blockquote>{p.reason}</blockquote>
    {p.waiting?<Caption>Waiting for the related attendance decision.</Caption>:p.responded?<Caption>Your response is saved. Others may still need to respond.</Caption>:
      <div className="actions"><Button disabled={action.busy} onClick={()=>vote(false)}>Decline</Button><Button tone="primary" busy={action.busy} onClick={()=>vote(true)}>{p.kind==='split'?'Review increase':p.kind==='task'?'Accept task':'Confirm RSVP'}</Button></div>}
    <ErrorLine message={action.error}/>
  </div>;
}
function Verify({challenge,token,act,dismiss,demo}:{challenge:Challenge;token:string;act:Act;dismiss:()=>void;demo:boolean}){
  const {target,title,currency,accept}=challenge;
  const [info,setInfo]=useState<{destination?:string;code?:string}>();
  const [code,setCode]=useState('');
  const [verified,setVerified]=useState(false);
  const action=useAction();
  const receipt='payment' in target;
  const decision=receipt?'Confirm receipt':accept?'Approve increase':'Decline increase';
  const go=async()=>{
    if(!info){
      const next=await request<{code?:string;destination?:string}>('/api/verification/start',{body:target,bearer:token});
      setInfo(next);
      return;
    }
    if(!verified){
      await request('/api/verification/confirm',{body:{...target,code},bearer:token});
      setCode('');setVerified(true);
      return;
    }
    if('proposal' in target)await act('/api/proposals/'+target.proposal+'/decisions',{version:target.version,amount:target.amount,accept});
    else await act('/api/payments/'+target.payment+'/receipt',{amount:target.amount});
    dismiss();
  };
  return <form className="col" onSubmit={e=>action.run(go,e)}>
    <DialogTitle mark={<span className="tile"><ShieldCheck size={25}/></span>} lead={receipt?'Only confirm this report if you already received the payment.':'Verification checks this exact amount. You make the decision separately.'}>{decision}</DialogTitle>
    <div className="safe-box"><b className="grow">{title}</b><strong>{money(target.amount,currency)}</strong></div>
    {verified?<Message>Verified. No decision has been saved yet.</Message>:info?<>{demo&&info.code?
      <div className="simulated"><span><b>Simulated inbox</b><small>No email was sent.</small></span>
        <Button size="sm" onClick={()=>setCode(info.code!)}>Use demo code</Button></div>:
      <Caption>Check {info.destination??'your verified email'} for a code. It expires in five minutes.</Caption>}
      <label>One-time code<input inputMode="numeric" maxLength={6} pattern="[0-9]{6}" type="password" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} required/></label>
      <Button tone="plain" size="sm" disabled={action.busy} onClick={()=>{setInfo(undefined);setCode('');action.clear()}}>Request a fresh code</Button></>:
      <Message>{demo?'This example uses a simulated inbox. No email will be sent.':'Send a code to your verified address to continue.'}</Message>}
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={dismiss} disabled={action.busy}>Cancel</Button>
      <Button tone={verified&&!accept?'danger':'primary'} type="submit" busy={action.busy}>{verified?decision:info?'Verify code':demo?'Get demo code':'Email a code'}</Button></div>
  </form>;
}

export function Participant({token,embedded,config,leave}:{token:string|null;embedded:boolean;config:WebMode;leave:()=>void}){
  const [data,setData]=useState<Guest>();
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const [challenge,setChallenge]=useState<Challenge>();
  const [invalid,setInvalid]=useState(!token);
  const refresh=useCallback(async()=>{
    if(!token)return;
    try{
      const view=await request<Guest>('/api/participant',{bearer:token});
      setData(view);setError('');
    }catch(e){
      if(e instanceof RequestError&&[401,403,404].includes(e.status)){setInvalid(true);setData(undefined);setChallenge(undefined)}
      setError(errorText(e));
    }
  },[token]);
  useEffect(()=>{void refresh()},[refresh]);
  useEffect(()=>{
    if(invalid||challenge)return;
    const check=()=>{if(document.visibilityState==='visible')void refresh()};
    window.addEventListener('focus',check);const timer=setInterval(check,20000);
    return()=>{clearInterval(timer);window.removeEventListener('focus',check)};
  },[challenge,invalid,refresh]);
  const act:Act=async(path,body)=>{
    try{
      await request(path,{bearer:token!,key:uuid(),body});
      await refresh();setToast('Response recorded.');
    }catch(e){
      if(e instanceof RequestError&&[409,401].includes(e.status))await refresh();
      throw e;
    }
  };
  const requests=data?.proposals.filter(p=>p.state==='pending')??[];
  const history=data?.proposals.filter(p=>p.state!=='pending')??[];
  const stop=async()=>{
    if(!embedded&&token&&!invalid){
      try{await request('/api/logout',{bearer:token,body:{}})}
      catch(e){setError(errorText(e));return}
    }
    leave();
  };
  return <><header className="topbar"><div className="nav-inner narrow"><Brand/>
    {embedded?<Button size="sm" onClick={leave}><ArrowLeft size={15}/>Organizer</Button>:<Tag tone="green"><LockKeyhole size={13}/>Personal link</Tag>}
  </div></header>
  <main className="guest-page col">
    {invalid?<section className="card col"><h1>Link unavailable</h1><p>It may have expired or been revoked. Ask your organizer for a new personal link.</p>{embedded&&<Button onClick={leave}>Back to organizer</Button>}</section>:
    !data?(error?<ErrorLine message={error} retry={refresh}/>:<Loading/>):<>
      <section className={'guest-hero'+(data.demo&&data.title==='Goa weekend'?'':' custom')}>
        <span>{data.demo?'Sample plan':'Your invitation'}</span><h1>{data.title}</h1>
        <div className="inline"><Avatar name={data.person} size="md"/><b>Hi, {data.person}</b></div>
      </section>
      <ErrorLine message={error} retry={refresh}/>
      <div className="row"><Caption>{data.demo?'Demo · simulated verification':'Only your information is shown'}</Caption><IconButton label="Refresh invitation" icon={RefreshCw} onClick={refresh}/></div>
      {requests.length>0&&<section className="card col"><PanelTitle title="Decisions" end={<Tag tone="amber">{requests.length}</Tag>}/>{requests.map(p=><ProposalVote key={p.id} p={p} act={act} verify={setChallenge}/>)}</section>}
      {data.activities&&<section className="card col"><PanelTitle title="Your RSVPs"/><Caption>Choose one reply for each activity. Conflicting replies go to the organizer for review.</Caption>
        {data.activities.length?data.activities.map(row=><ReplyButton row={row} act={act} key={row.id}/>):<p>No activities yet.</p>}</section>}
      {data.tasks&&data.tasks.length>0&&<section className="card col"><PanelTitle title="Your tasks"/>{data.tasks.map((t,i)=><div className="row" key={i}><b>{t.title}</b><span>{t.due??'No due date'}</span></div>)}</section>}
      {data.questions&&<section className="card col"><PanelTitle title="For the organizer"/>
        {data.questions.map(q=><ReplyText key={q.id} question={q} act={act}/>)}
        <ReplyText key={data.preference} preference={data.preference} act={act}/></section>}
      {data.charges&&<section className="card col"><PanelTitle title="Your agreed shares"/>
        {data.charges.length?data.charges.map((c,i)=><div className="row" key={i}><span>{c.title}</span><b>{money(c.amount!,c.currency)}</b></div>):<p>No shares yet.</p>}
        {data.payments&&data.payments.length>0&&<><hr/><h3>Payment records</h3>{data.payments.map(p=><div className="col" key={p.id}>
          <div className="row"><div><b>{p.title}</b><Caption>{p.incoming?'Incoming':'Outgoing'} · {p.status==='confirmed'?'Confirmed':'Awaiting receipt'}</Caption></div><b>{money(p.amount,p.currency)}</b></div>
          {p.incoming&&p.status==='reported'&&<Button onClick={()=>setChallenge({target:{payment:p.id,amount:p.amount},title:p.title,currency:p.currency,accept:true})}>Review receipt</Button>}
        </div>)}</>}
        <Caption>This planner records agreements. No money moves through the app.</Caption></section>}
      {history.length>0&&<section className="card col"><PanelTitle title="Past decisions"/>{history.map(p=><div className="row" key={p.id}><span>{p.activity} · {p.kind}</span><Tag>{p.state==='stale'?'Out of date':p.state}</Tag></div>)}</section>}
      {embedded?<Button onClick={leave}>Back to organizer</Button>:<details><summary>Leave this plan</summary><p>Signing out revokes this link on all devices. Ask for a new link to return.</p><Button onClick={stop}>Sign out and revoke this link</Button></details>}
    </>}
  </main>
  {challenge&&data&&<Dialog state={{key:1,node:<Verify token={token!} demo={data.demo} challenge={challenge} act={act} dismiss={()=>setChallenge(undefined)}/>}} dismiss={()=>setChallenge(undefined)}/>}
  {toast&&<Toast message={toast} close={()=>setToast('')}/>}</>;
}
