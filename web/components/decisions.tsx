import { useRef,useState } from 'react';
import { attention } from '../../src/domain/attention.js';
import { sameSubject } from '../../src/domain/subject.js';
import { ArrowRight,ArrowUpRight,Check } from 'lucide-react';
import { appLabel,describe,inNameOrder,money,pending,planURL,RequestError,required,statusLabel,waitsForOthers,who,type Change,type Item,type Plan,type Proposal,type Reference,type Simulation } from '../api.js';
import { askAgain,cut,overruled,recorded,sharesAgain } from '../rules.js';
import { useUnsaved } from '../layer.js';
import { Avatar,Button,Caption,DialogTitle,ErrorLine,Loading,Message,Tag,useAction,usePlan,useResource } from '../ui.js';
import { Invite } from './manage.js';

function SplitTable({item,plan}:{item:Extract<Item,{kind:'split'}>;plan:Plan}){
  const people=inNameOrder(plan,new Set([...Object.keys(item.before),...Object.keys(item.after)]));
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
  // After a new date the old "going" is saved as a maybe that needs a fresh answer.
  const open=item.kind==='attendance'&&plan.activities[item.activity]?.attendance[item.person]?.reconfirm;
  if(item.kind==='attendance')return <div className="inline">
    <Avatar name={who(plan,item.person)} size="sm"/>
    <s>{open?'Must confirm again':item.before?statusLabel[item.before]:'No reply'}</s><ArrowRight size={15}/>
    <b>{statusLabel[item.after]}</b></div>;
  if(item.kind==='task')return <div className="inline"><s>{who(plan,item.before)}</s><ArrowRight size={15}/><b>{who(plan,item.after)}</b></div>;
  return <><SplitTable plan={plan} item={item}/>
    <Caption>{item.previousTotal!==undefined?'Bill changes from '+money(item.previousTotal,item.currency)+' to '+money(item.total,item.currency)+'.':'Bill total '+money(item.total,item.currency)+'.'} Paid by {who(plan,item.payer)}.</Caption></>;
}
function approvalRule(plan:Plan,item:Item){
  if(item.kind==='attendance')return who(plan,item.person)+' or the organizer can confirm.';
  if(item.kind==='task')return who(plan,item.after)+' must accept this responsibility.';
  if(item.required.includes('organizer'))return 'No one pays more. The organizer can approve the reduction.';
  return 'Each increase needs approval from the person paying it. Waiting for '+inNameOrder(plan,item.required).map(id=>who(plan,id)).join(', ')+'.';
}
/**
 * Changes that the page of the change cannot show: a bill with an amount for each person, a job on its own, or several
 * plans at once. Replies to one plan have that page.
 */
export function Review({changes,reason,proof,revision}:{changes:Change[];reason:string;proof?:Reference[];revision?:number}){
  const {plan:latest,query,write,refresh,notify,visit,back}=usePlan();
  const action=useAction();
  // While the proposals are saved, this window keeps the plan that they were made for.
  const kept=useRef(latest);
  if(!action.busy)kept.current=latest;
  const plan=kept.current;
  const [acceptedReplacement,setAcceptedReplacement]=useState(false);
  const [memo,setMemo]=useState(()=>cut(reason));
  /** Changes that were unticked. They stay unticked when the plan changes and the list is loaded again. */
  const [skipped,setSkipped]=useState<Item[]>([]);
  const checkAgain=()=>setAcceptedReplacement(false);
  const [opened]=useState(revision??plan.revision);
  const [seen,setSeen]=useState(plan.revision);
  // The plan changed, so the list of items can be different now.
  if(seen!==plan.revision){setSeen(plan.revision);checkAgain()}
  useUnsaved(memo!==cut(reason)&&'Close this window and lose what you typed?');

  const done=changes.filter(c=>recorded(plan,c));
  const next=changes.filter(c=>!done.includes(c));
  const input={revision:plan.revision,changes:next};
  const reloads=useRef(0);
  const preview=useResource<Simulation>(JSON.stringify(input),async signal=>{
    if(!next.length)return {revision:plan.revision,warnings:[],items:[]};
    try{
      const value=await query<Simulation>(planURL(plan.id,'simulate'),input,signal);
      reloads.current=0;
      return value;
    }catch(e){
      // A newer plan starts a new preview on its own. After three in a row the person decides.
      if(e instanceof RequestError&&e.code==='refresh_preview'&&reloads.current++<3)await refresh();
      throw e;
    }
  });
  const retry=()=>{reloads.current=0;preview.retry()};
  const result=preview.data;
  const off=new Set<number>();
  for(const row of result?.items??[])if(skipped.some(x=>sameSubject(x,row.item))||row.dependsOn.some(id=>off.has(id)))off.add(row.index);
  const picks=(result?.items??[]).map(row=>row.index).filter(id=>!off.has(id));
  const previous=pending(plan).filter(p=>result?.items.some(row=>picks.includes(row.index)&&sameSubject(p.item,row.item)));
  const ready=!!result&&picks.length>0&&!!memo.trim()&&(!previous.length||acceptedReplacement);
  const submit=()=>action.run(async()=>{
    if(!ready)return;
    const saved=await write<{proposals:{id:string}[]}>(planURL(plan.id,'proposals'),{...input,select:picks,reason:memo.trim(),...(proof?.length?{proof}:{})});
    visit('Decisions');
    notify(saved.proposals.length===1?'Proposal created. Review it below.':'Proposals created. No amounts have changed.');
  });
  const toggle=(i:number,checked:boolean)=>{
    if(!result)return;
    checkAgain();
    // A cost needs the attendance change that it depends on.
    const wanted=new Set(picks);
    if(checked)for(const id of [i,...result.items[i]!.dependsOn])wanted.add(id);
    else for(const row of result.items)if(row.index===i||row.dependsOn.includes(i))wanted.delete(row.index);
    setSkipped(result.items.filter(row=>!wanted.has(row.index)).map(row=>row.item));
  };
  return <div className="col">
    <DialogTitle lead="Choose which changes to propose. Everyone keeps their current share until all required approvals are in.">Review changes</DialogTitle>
    <ErrorLine message={preview.error} retry={retry}/>
    {!result&&!preview.error&&<Loading label="Calculating the impact…"/>}
    {result&&<>
      {opened!==plan.revision&&<Message>The plan changed in the meantime. These numbers are for the current plan.</Message>}
      {done.length>0&&<Message>Already in the plan: {done.map(c=>describe(plan,c as Item)).join(', ')}.</Message>}
      {result.warnings.map(w=><Message key={w} warning>{w}</Message>)}
      {result.items.length===0&&<Message>There’s no difference from the current agreement.</Message>}
      {result.items.map(({item,index,dependsOn})=><div key={index} className={'review-item'+(picks.includes(index)?' checked':'')}>
        <label className="checkline"><input type="checkbox" checked={picks.includes(index)} onChange={e=>toggle(index,e.target.checked)}/><b>{describe(plan,item)}</b>
          <Tag>{item.kind==='attendance'?'RSVP':item.kind==='task'?'Task':'Expense'}</Tag></label>
        <ItemBody item={item}/>
        <Caption>{dependsOn.length>0?'After the attendance change. ':''}{approvalRule(plan,item)}</Caption>
      </div>)}
      {result.items.length>0&&<label>Reason visible to participants<input value={memo} onChange={e=>setMemo(e.target.value)} maxLength={120} required/></label>}
      {previous.length>0&&<>
        <Message warning>Creating these changes will replace pending requests for {previous.map(p=>describe(plan,p.item)).join(', ')}. Their votes expire and related requests may need fresh approval.</Message>
        <label className="checkline"><input type="checkbox" checked={acceptedReplacement} onChange={e=>setAcceptedReplacement(e.target.checked)}/>Replace the pending requests and ask for fresh approvals.</label>
      </>}
      {proof&&<Caption>Only source references are attached. The message text stays out of the shared proposal.</Caption>}
    </>}
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={back}>Cancel</Button><Button tone="primary" disabled={!ready} busy={action.busy} onClick={submit}>Create {picks.length||''} proposal{picks.length===1?'':'s'} <ArrowRight size={16}/></Button></div>
  </div>;
}

function status(p:Proposal){
  const map={applied:['green','Applied'],pending:['amber','Pending'],stale:['grey','Out of date'],declined:['coral','Declined']} as const;
  const [tone,text]=map[p.state];return <Tag tone={tone}>{text}</Tag>;
}
/** Closed requests that the organizer still has to look at, with what happened. */
const unseen=(plan:Plan)=>new Map(attention(plan,money).flatMap(x=>x.kind==='closed'&&x.proposal?[[x.proposal,x.text] as const]:[]));
export function DecisionDetails({id}:{id:string}){
  const {plan,write,show,back,notify}=usePlan();
  const p=plan.proposals.find(x=>x.id===id);
  const action=useAction();
  const [answer,setAnswer]=useState<boolean>();
  const [checked,setChecked]=useState(false);
  if(!p)return <div className="col"><DialogTitle lead="It is no longer in this plan.">Request unavailable</DialogTitle><Button onClick={back}>Done</Button></div>;
  const {item}=p;
  const ours=item.kind==='attendance'||item.required.includes('organizer');
  const waiting=waitsForOthers(plan,p);
  const own=p.state==='pending'&&!waiting?overruled(plan,item):undefined;
  const name=item.kind==='attendance'?who(plan,item.person):'';
  const ended=unseen(plan).get(id);
  const replaced=plan.proposals.some(x=>x.version>p.version&&sameSubject(x.item,item));
  const again=ended||(item.kind!=='split'&&!replaced&&(p.state==='stale'||p.state==='declined'))?askAgain(plan,p):undefined;
  const proof=p.sources.flatMap(ref=>{const saved=plan.evidence[ref];return saved?[{...saved,ref,app:saved.app as Reference['app']}]:[]});
  const decide=(accept:boolean)=>{
    if(action.busy)return;
    setAnswer(accept);
    void action.run(async()=>{
      const next=await write<{state:string}>('/api/proposals/'+id+'/decisions?plan='+plan.id,{version:p.version,accept,...(accept&&own?{resolve:true}:{})});
      back();notify(next.state==='applied'?'Change confirmed. The plan is up to date.':'Proposal declined. Earlier agreements stay in place.');
    });
  };
  const dismiss=()=>action.run(async()=>{
    await write(planURL(plan.id,'dismiss'),{revision:plan.revision,proposal:id});
    back();notify('Request dismissed. Nothing else changed.');
  });
  return <div className="col">
    <DialogTitle lead={p.reason} mark={status(p)}>{describe(plan,item)}</DialogTitle>
    {ended?<Message warning>{ended}</Message>:p.state==='stale'&&<Message>{replaced?'A newer request replaced this one.':'The plan changed after this request was sent.'}</Message>}
    <ItemBody item={item}/>
    {p.sources.length>0&&<div className="source-list"><b>Source{p.sources.length===1?'':'s'}</b>{p.sources.map(ref=><span key={ref}>{plan.evidence[ref]?appLabel(plan.evidence[ref].app):'Imported'} · {ref}</span>)}</div>}
    {waiting&&p.state==='pending'&&<Message warning>Confirm the related attendance request first. The expense will stay unchanged until then.</Message>}
    {p.votes.map(v=><div key={v.person} className="row vote">
      <Avatar name={who(plan,v.person)} size="sm"/><b>{who(plan,v.person)}</b>
      <span className="grow">{v.accept?'Approved':'Declined'}{v.amount!==undefined?' '+money(v.amount,item.kind==='split'?item.currency:'INR'):''}</span>
      <Tag tone={v.accept?'green':'coral'}>{v.verification==='simulated'?'Demo verified':v.verifiedAt?'Verified':'Recorded'}</Tag></div>)}
    {p.state==='pending'?<>
      <Caption>{ours?approvalRule(plan,item):'Use a private link for each person below. Creating a link does not send a message.'}</Caption>
      {!ours&&!waiting&&inNameOrder(plan,required(p)).map(person=><div className="row" key={person}><Avatar name={who(plan,person)} size="sm"/><b className="grow">{who(plan,person)}</b>
        <Button size="sm" onClick={()=>show(<Invite initial={person} initialScope={item.kind==='split'?'finance':'routine'}/>,{stack:true})}>Personal link <ArrowUpRight size={14}/></Button></div>)}
      {own&&<><Message warning>{name} answered “{statusLabel[own]}” directly. Check with {name} before you replace this answer.</Message>
        <label className="checkline"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>I checked with {name}. Replace the answer.</label></>}
      <ErrorLine message={action.error}/>
      {ours&&!waiting&&<div className="actions"><Button busy={action.busy&&!answer} onClick={()=>decide(false)}>Decline</Button>
        <Button tone="primary" busy={action.busy&&answer} disabled={!!own&&!checked} onClick={()=>decide(true)}><Check size={16}/>{item.kind==='attendance'?'Confirm RSVP':'Approve lower bill'}</Button></div>}
    </>:<>
      {again?.kind==='split'&&<Caption>{sharesAgain(plan,item.activity,again.shares)}</Caption>}
      <ErrorLine message={action.error}/>
      <div className="actions">{ended?<Button busy={action.busy} onClick={dismiss}>Dismiss</Button>:<Button onClick={back}>Done</Button>}
        {again&&<Button tone="primary" onClick={()=>show(<Review changes={[again]} reason={p.reason} proof={proof.length?proof:undefined}/>,{wide:true,stack:true})}>Ask again</Button>}</div>
    </>}
  </div>;
}
