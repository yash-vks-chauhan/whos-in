import { useMemo,useState } from 'react';
import { sameSubject } from '../../src/domain/subject.js';
import { ArrowRight,ArrowUpRight,CalendarCheck2,Check,ChevronRight,CircleCheck,Clock3,History,ListChecks,ReceiptText,ShieldCheck,Users,UserRoundCheck } from 'lucide-react';
import { cents,describe,money,pending,planURL,readableWarning,required,statusLabel,waitsForOthers,who,type Change,type Item,type Plan,type Proposal,type Reference,type Simulation } from '../api.js';
import { Avatar,AvatarGroup,Button,Caption,DialogTitle,Empty,ErrorLine,Loading,Message,PanelTitle,Tag,useAction,usePlan,useResource } from '../ui.js';
import { Invite } from './manage.js';

export function SplitTable({item,plan}:{item:Extract<Item,{kind:'split'}>;plan:Plan}){
  const people=Array.from(new Set([...Object.keys(item.before),...Object.keys(item.after)]));
  return <div className="split-table">
    <table><thead><tr><th>Person</th><th>Now</th><th>Proposed</th><th>Change</th></tr></thead><tbody>
      {people.map(id=>{
        const a=item.before[id]??0,b=item.after[id]??0,delta=b-a;
        return <tr key={id}><th scope="row">{who(plan,id)}</th><td>{money(a,item.currency)}</td><td><strong>{money(b,item.currency)}</strong></td>
          <td className={delta>0?'higher':delta<0?'lower':''}>{delta? (delta>0?'+':'−')+money(Math.abs(delta),item.currency):'—'}</td></tr>;
      })}
    </tbody></table>
  </div>;
}
function ItemBody({item}:{item:Item}){
  const {plan}=usePlan();
  if(item.kind==='attendance')return <div className="inline">
    <Avatar name={who(plan,item.person)} size="sm"/>
    <s>{item.before?statusLabel[item.before]:'No reply'}</s><ArrowRight size={15}/>
    <b>{statusLabel[item.after]}</b></div>;
  if(item.kind==='task')return <div className="inline"><s>{who(plan,item.before)}</s><ArrowRight size={15}/><b>{who(plan,item.after)}</b></div>;
  return <><SplitTable plan={plan} item={item}/>
    <Caption>{item.previousTotal!==undefined?'Bill changes from '+money(item.previousTotal,item.currency)+' to '+money(item.total,item.currency)+'.':'Bill total '+money(item.total,item.currency)+'.'} Paid by {who(plan,item.payer)}.</Caption></>;
}
function approvalRule(plan:Plan,item:Item){
  if(item.kind==='attendance')return who(plan,item.person)+' or the organizer can confirm.';
  if(item.kind==='task')return who(plan,item.after)+' must accept this responsibility.';
  if(item.required.includes('organizer'))return 'No one pays more. The organizer can approve the reduction.';
  return 'Each increase needs approval from the person paying it. Waiting for '+item.required.map(id=>who(plan,id)).join(', ')+'.';
}
export type ReviewProps={
  changes:Change[];reason:string;proof?:Reference[];byChange?:Reference[][];
  sourceText?:string;hotel?:boolean;revision?:number;maskedText?:Record<string,string>;
};
export function Review({changes,reason,proof,byChange,sourceText,hotel=false,revision,maskedText}:ReviewProps){
  const {plan,query,write,notify,visit,close,config}=usePlan();
  const [approved,setApproved]=useState<string[]>([]);
  const [acceptedReplacement,setAcceptedReplacement]=useState(false);
  const [memo,setMemo]=useState(reason.slice(0,120));
  const [room,setRoom]=useState(String((plan.expenses.room?.total??0)/100));
  const [handoff,setHandoff]=useState('');
  const [selected,setSelected]=useState<number[]|null>(null);
  const action=useAction();
  const snapshot=revision??plan.revision;
  const input=useMemo(()=>{
    const next=[...changes];
    if(hotel&&handoff)next.push({kind:'task',task:'checkin',after:handoff});
    if(hotel&&room&&/^\d{1,7}(?:\.\d{1,2})?$/.test(room)&&cents(room)>0)next.push({kind:'split',expense:'room',newTotal:cents(room)});
    return {revision:snapshot,changes:next};
  },[changes,handoff,room,snapshot,hotel]);
  const roomOK=!hotel||(/^\d{1,7}(?:\.\d{1,2})?$/.test(room)&&Number(room)>0);
  const preview=useResource<Simulation>(JSON.stringify(input),signal=>query(planURL(plan.id,'simulate'),input,signal));
  const result=preview.data;
  const picks=selected??result?.items.map(i=>i.index)??[];
  const refs=new Map((proof??[]).map(r=>[r.ref,r]));
    for(const row of result?.items??[]){
      if(!picks.includes(row.index)||!byChange)continue;
      const x=row.item;
      const index=changes.findIndex(c=>sameSubject(c,x));
      byChange[index]?.forEach(r=>refs.set(r.ref,r));
    }
  const options=config.mode==='public'?[]:[...refs.values()].flatMap(({ref,app})=>{
    const text=maskedText?.[ref]?.trim();
    return text&&text.length<=1200&&!plan.evidence[ref]?[{ref,app,text}]:[];
  });
  const excerpts=options.filter(r=>approved.includes(r.ref)).map(({ref,text})=>({ref,text,approved:true}));
  const previous=pending(plan).filter(p=>result?.items.some(row=>picks.includes(row.index)&&sameSubject(p.item,row.item)));
  const ready=!!result&&roomOK&&picks.length>0&&!!memo.trim()&&refs.size<=30&&(!previous.length||acceptedReplacement);
  const submit=()=>action.run(async()=>{
    if(!ready)return;
    const saved=await write<{proposals:{id:string}[]}>(planURL(plan.id,'proposals'),{
      ...input,select:picks,reason:memo.trim(),...(refs.size?{proof:[...refs.values()]}:{}),
      ...(excerpts.length?{excerpts}:{}),
    });
    visit('Decisions');
    notify(saved.proposals.length===1?'Proposal created. Review it below.':'Proposals created. No amounts have changed.');
  });
  const toggle=(i:number,checked:boolean)=>{
    if(!result)return;
    setApproved([]);
    setAcceptedReplacement(false);
    const wanted=new Set(picks);
    if(checked){
      wanted.add(i);
      for(const id of result.items[i]!.dependsOn)wanted.add(id);
    }else{
      wanted.delete(i);
      for(const row of result.items)if(row.dependsOn.includes(i))wanted.delete(row.index);
    }
    setSelected([...wanted].sort((a,b)=>a-b));
  };
  return <div className="col">
    <DialogTitle lead="Choose which changes to propose. Everyone keeps their current share until all required approvals are in.">Review changes</DialogTitle>
    {sourceText&&<blockquote>{sourceText}</blockquote>}
    {hotel&&<div className="form-grid">
      <label>Friday room total (₹)<input inputMode="decimal" value={room} maxLength={10} onChange={e=>{setRoom(e.target.value);setSelected(null);setAcceptedReplacement(false)}}/></label>
      {plan.tasks.checkin?.owner==='aman'&&<label>Check-in owner<select value={handoff} onChange={e=>{setHandoff(e.target.value);setSelected(null);setAcceptedReplacement(false)}}>
        <option value="">Keep Aman for now</option>
        {Object.values(plan.participants).filter(p=>p.id!=='aman'&&plan.activities.fri?.attendance[p.id]?.status==='confirmed'&&!p.host).map(p=><option key={p.id} value={p.id}>Ask {p.name}</option>)}
      </select></label>}
    </div>}
    <ErrorLine message={!roomOK?'Enter a positive room total with up to two decimal places.':preview.error} retry={roomOK?preview.retry:undefined}/>
    {!result&&!preview.error&&roomOK&&<Loading label="Calculating the impact…"/>}
    {result&&roomOK&&<>
      {result.warnings.map(w=><Message key={w} warning>{readableWarning(plan,w)}</Message>)}
      {result.items.length===0&&<Message>There’s no difference from the current agreement.</Message>}
      {result.items.map(({item,index,dependsOn})=><div key={index} className={'review-item'+(picks.includes(index)?' checked':'')}>
        <label className="checkline"><input type="checkbox" checked={picks.includes(index)} onChange={e=>toggle(index,e.target.checked)}/><b>{describe(plan,item)}</b>
          <Tag>{item.kind==='attendance'?'RSVP':item.kind==='task'?'Task':'Expense'}</Tag></label>
        <ItemBody item={item}/>
        <Caption>{dependsOn.length>0?'After the attendance change. ':''}{approvalRule(plan,item)}</Caption>
      </div>)}
      {result.items.length>0&&<label>Reason visible to participants<input value={memo} onChange={e=>setMemo(e.target.value)} maxLength={120} required/></label>}
      {refs.size>30&&<Message warning>Choose fewer changes. A proposal batch can include up to 30 message references.</Message>}
      {previous.length>0&&<>
        <Message warning>Creating these changes will replace pending requests for {previous.map(p=>describe(plan,p.item)).join(', ')}. Their votes expire and related requests may need fresh approval.</Message>
        <label className="checkline"><input type="checkbox" checked={acceptedReplacement} onChange={e=>setAcceptedReplacement(e.target.checked)}/>Replace the pending requests and ask for fresh approvals.</label>
      </>}
      {options.length>0&&refs.size<=30?<fieldset className="consent-box">
        <legend>Save masked excerpts (optional)</legend>
        <Caption>Only checked messages will be saved to your organizer history{config.mode==='local'?' on this device':' across devices'}. Participants see the reason above. You can remove saved text from History.</Caption>
        {options.map(({ref,text,app})=><label className="checkline" key={ref}>
          <input type="checkbox" checked={approved.includes(ref)} onChange={e=>setApproved(e.target.checked?[...approved,ref]:approved.filter(r=>r!==ref))}/>
          <span><b>{app==='whatsapp'?'WhatsApp':app}</b> · {text}</span>
        </label>)}
        <Caption>{excerpts.length?excerpts.length+' selected for storage.':'References only. No message text will be saved.'}</Caption>
      </fieldset>:(byChange||proof)&&<Caption>Only source references are attached. The message text stays out of the shared proposal.</Caption>}
    </>}
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={close}>Cancel</Button><Button tone="primary" disabled={!ready} busy={action.busy} onClick={submit}>Create {picks.length||''} proposal{picks.length===1?'':'s'} <ArrowRight size={16}/></Button></div>
  </div>;
}

function status(p:Proposal){
  const map={applied:['green','Applied'],pending:['amber','Pending'],stale:['grey','Out of date'],declined:['coral','Declined']} as const;
  const [tone,text]=map[p.state];return <Tag tone={tone}>{text}</Tag>;
}
function DecisionDetails({id}:{id:string}){
  const {plan,write,show,close,notify}=usePlan();
  const p=plan.proposals.find(x=>x.id===id);
  const action=useAction();
  if(!p)return <DialogTitle>Request unavailable</DialogTitle>;
  const {item}=p;
  const ours=item.kind==='attendance'||item.required.includes('organizer');
  const waiting=waitsForOthers(plan,p);
  const decide=(accept:boolean)=>action.run(async()=>{
    const next=await write<{state:string}>('/api/proposals/'+id+'/decisions?plan='+plan.id,{version:p.version,accept});
    close();notify(next.state==='applied'?'Change confirmed. The plan is up to date.':'Proposal declined. Earlier agreements stay in place.');
  });
  return <div className="col">
    <DialogTitle lead={p.reason} mark={status(p)}>{describe(plan,item)}</DialogTitle>
    <ItemBody item={item}/>
    {p.sources.length>0&&<div className="source-list"><b>Source{p.sources.length===1?'':'s'}</b>{p.sources.map(ref=><span key={ref}>{plan.evidence[ref]?.app??'Imported'} · {ref}</span>)}</div>}
    {waiting&&p.state==='pending'&&<Message warning>Confirm the related attendance request first. The expense will stay unchanged until then.</Message>}
    {p.votes.map(v=><div key={v.person} className="inline">
      <Avatar name={who(plan,v.person)} size="sm"/><b>{who(plan,v.person)}</b>
      <span className="grow">{v.accept?'Approved':'Declined'}{v.amount!==undefined?' '+money(v.amount,item.kind==='split'?item.currency:'INR'):''}</span>
      <Tag tone={v.accept?'green':'coral'}>{v.verification==='simulated'?'Demo verified':v.verifiedAt?'Verified':'Recorded'}</Tag></div>)}
    {p.state==='pending'&&<>
      <Caption>{ours?approvalRule(plan,item):'Use a private link for each person below. Creating a link does not send a message.'}</Caption>
      {!ours&&!waiting&&required(p).map(person=><div className="row" key={person}><Avatar name={who(plan,person)} size="sm"/><b className="grow">{who(plan,person)}</b>
        <Button size="sm" onClick={()=>show(<Invite initial={person} initialScope={item.kind==='split'?'finance':'routine'}/>)}>Personal link <ArrowUpRight size={14}/></Button></div>)}
      <ErrorLine message={action.error}/>
      {ours&&!waiting&&<div className="actions"><Button disabled={action.busy} onClick={()=>decide(false)}>Decline</Button>
        <Button tone="primary" busy={action.busy} onClick={()=>decide(true)}><Check size={16}/>{item.kind==='attendance'?'Confirm RSVP':'Approve lower bill'}</Button></div>}
    </>}
    {p.state==='stale'&&<Message>The plan changed after this request. Create a fresh preview before collecting new decisions.</Message>}
    {p.state!=='pending'&&<Button onClick={close}>Done</Button>}
  </div>;
}
export function DecisionList({compact=false}:{compact?:boolean}){
  const {plan,show,visit}=usePlan();
  const [filter,setFilter]=useState('All');
  const open=pending(plan);
  const closed=plan.proposals.filter(p=>p.state!=='pending').reverse();
  const list=compact?open.slice(0,3):filter==='Pending'?open:filter==='Resolved'?closed:[...open,...closed];
  return <section className="card col">
    <PanelTitle title={compact?'Pending decisions':'Decisions'} end={compact?<Button tone="plain" size="sm" onClick={()=>visit('Decisions')}>View all <ChevronRight size={15}/></Button>:
      <select aria-label="Filter decisions" className="compact-select" value={filter} onChange={e=>setFilter(e.target.value)}><option>All</option><option>Pending</option><option>Resolved</option></select>}/>
    {!list.length&&<Empty icon={CircleCheck} title="Nothing waiting here">Review a message or try a what-if to create a proposal. The outcome of each vote will appear here.</Empty>}
    <div className="rows">{list.map(p=>{
      const item=p.item,waiting=waitsForOthers(plan,p),canDecide=item.kind==='attendance'||item.required.includes('organizer');
      const Icon=item.kind==='split'?ReceiptText:item.kind==='task'?ListChecks:CalendarCheck2;
      return <button className="row-link decision" key={p.id} onClick={()=>show(<DecisionDetails id={p.id}/>)}>
        <span className={'tile '+item.kind}><Icon size={21}/></span>
        <span className="grow"><b>{describe(plan,item)}</b>
          <small>{p.state!=='pending'?p.reason:waiting?'Waiting for attendance':canDecide?'Ready for your review':required(p).map(id=>who(plan,id)).join(', ')+' to respond'}</small></span>
        {status(p)}<ChevronRight size={17}/></button>;
    })}</div>
  </section>;
}
