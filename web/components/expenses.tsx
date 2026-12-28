import { useId,useState } from 'react';
import { ArrowRight,ArrowUpRight,BedDouble,CarFront,Check,ChevronRight,Coins,Landmark,Plus,ReceiptText,Wallet } from 'lucide-react';
import { InputError,RequestError,cents,errorText,inNameOrder,money,people,plainAmount,planURL,schedule,uuid,who,type Plan,type Change } from '../api.js';
import { activityLabel,withoutShare } from '../../src/domain/attention.js';
import type { Charge } from '../../src/domain/plan.js';
import { list } from '../../src/domain/wording.js';
import { isEqual,leftToShare,paidToward,positive,sharing,together,typed } from '../rules.js';
import { Avatar,Button,Caption,DialogTitle,Empty,ErrorLine,Message,PanelTitle,Tag,useAction,usePlan } from '../ui.js';
import { Review } from './decisions.js';
import { EditActivity } from './itinerary.js';
import { AddPerson,Invite } from './manage.js';

function currencies(plan:Plan){
  const groups=new Map<string,Charge[]>();
  for(const bill of Object.values(plan.expenses))groups.set(bill.currency,[...(groups.get(bill.currency)??[]),bill]);
  return [...groups];
}
export function BillEditor({charge}:{charge?:Charge}){
  const {plan,show}=usePlan();
  // This window can stay open below the review, so the saved bill comes from the current plan.
  const bill=charge&&(plan.expenses[charge.id]??charge);
  const [title,setTitle]=useState(bill?.title??'');
  const [picked,setPicked]=useState(bill?.activity??'');
  const [amount,setAmount]=useState<string>();
  const [payer,setPayer]=useState(bill?.payer??'');
  const [currency,setCurrency]=useState(bill?.currency??'INR');
  const [choice,setChoice]=useState<boolean>();
  const [shares,setShares]=useState<Record<string,string>>({});
  const action=useAction();
  const left=useId();
  const everyone=people(plan);
  const activity=picked||schedule(plan)[0]?.id||'';
  if(!activity||!everyone.length)return <div className="col"><DialogTitle lead="Add at least one activity and one participant so the split has a payer and an attendance list.">Before the first bill</DialogTitle>
    <Button tone="primary" onClick={()=>show(!activity?<EditActivity/>:<AddPerson/>)}>{!activity?'Add activity':'Add person'}</Button></div>;
  const {going,guests,disputed,silent,unsure}=sharing(plan,activity);
  const missing=[...silent.map(id=>who(plan,id)+' (no reply)'),...unsure.map(id=>who(plan,id)+' (maybe)')];
  const custom=choice??(guests.length>0||(!!bill&&!isEqual(plan,bill)));
  const cost=amount??(bill?plainAmount(bill.total,currency):'');
  const share=(id:string)=>shares[id]??(bill?.shares[id]?plainAmount(bill.shares[id],currency):'');
  const preview=async()=>{
    const total=positive(cost,currency);
    let amounts:Record<string,number>|undefined;
    if(custom){
      amounts={};
      for(const p of everyone)if(share(p.id).trim())
        try{amounts[p.id]=cents(share(p.id),currency)}catch(e){throw new InputError(p.name+': '+errorText(e))}
      const sum=Object.values(amounts).reduce((n,value)=>n+value,0);
      if(sum!==total)throw new InputError('Shares add up to '+money(sum,currency)+'. The bill is '+money(total,currency)+'.');
    }
    const change:Change=bill?{kind:'split',expense:bill.id,newTotal:total,shares:amounts}:
      {kind:'split',expense:uuid(),create:{title:title.trim(),currency,payer,activity,total},shares:amounts};
    show(<Review changes={[change]} reason={(bill?'Updated split for ':'New expense for ')+title.trim()}/>,{wide:true,stack:true});
  };
  return <form className="col" onSubmit={e=>action.run(preview,e)}>
    <DialogTitle lead="Review every person’s new share before requesting approval.">{bill?'Change the split':'Add an expense'}</DialogTitle>
    <label>Expense<input value={title} required data-focus={!bill||undefined} disabled={!!bill} maxLength={120} placeholder="Dinner" onChange={e=>setTitle(e.target.value)}/></label>
    <div className="form-grid"><label>Activity<select disabled={!!bill} value={activity} onChange={e=>setPicked(e.target.value)}>
      {schedule(plan).map(a=><option value={a.id} key={a.id}>{activityLabel(plan,a.id)}</option>)}</select></label>
      <label>Paid by<select disabled={!!bill} required value={payer} onChange={e=>setPayer(e.target.value)}><option value="" disabled>Choose who paid</option>{everyone.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Bill total<input data-focus={!!bill||undefined} value={cost} required inputMode="decimal" placeholder="0" onChange={e=>setAmount(e.target.value)}/></label>
      <label>Currency<select disabled={!!bill} value={currency} onChange={e=>setCurrency(e.target.value)}>
        {[...new Set(['INR','USD','EUR','GBP','AUD','CAD','SGD','AED',currency])].map(c=><option key={c}>{c}</option>)}</select></label>
    </div>
    <div className="segmented" role="group" aria-label="Split method">
      <button type="button" aria-pressed={!custom} onClick={()=>setChoice(false)}>Equally</button><button type="button" aria-pressed={custom} onClick={()=>setChoice(true)}>Custom amounts</button>
    </div>
    {disputed.length>0?<Message warning>{together(plan,disputed)} gave different replies for {activityLabel(plan,activity)}. Resolve that in People first.</Message>:
      guests.length>0?<Message warning={!custom}>{together(plan,guests)+(guests.length>1?' are coming as guests':' is coming as a guest')}, so an equal split is not possible. Choose who pays how much.</Message>:
      !custom&&<Message warning={!going.length}>{going.length?'Shared equally by '+together(plan,going)+'.':'Nobody is going to '+activityLabel(plan,activity)+' yet. Collect replies first or choose custom amounts.'}
        {missing.length>0&&going.length>0&&' Not included: '+list(missing)+'.'}</Message>}
    {custom&&<><Caption>Leave a share blank to exclude someone. The total must match the bill exactly.</Caption>
      <div className="col" role="group" aria-label="Share of each person" aria-describedby={left}>
        {everyone.map(p=><label className="share-input" key={p.id}>{p.name}<input inputMode="decimal" placeholder="0" value={share(p.id)} onChange={e=>setShares({...shares,[p.id]:e.target.value})}/></label>)}
        <p className="share-left" id={left}>{leftToShare(cost,everyone.map(p=>share(p.id)),currency)}</p></div></>}
    <ErrorLine message={action.error}/>
    <Button type="submit" tone="primary" aria-describedby={custom?left:undefined} disabled={!title.trim()||!cost||disputed.length>0||(!custom&&(!going.length||guests.length>0))} busy={action.busy}>Preview split <ArrowRight size={16}/></Button>
  </form>;
}
/** Asks before a payment is saved that is too high for its bill or that was recorded before. */
export function usePaymentCheck(bill:Charge|undefined,from:string,to:string,amount:number){
  const {plan}=usePlan();
  // A confirmation is about one exact transfer. Any change needs a new one.
  const transfer=[bill?.id,from,to,amount].join('/');
  const [state,setState]=useState({transfer,distinct:false,excess:false,refused:[] as string[]});
  const now=state.transfer===transfer?state:{transfer,distinct:false,excess:false,refused:[]};
  const refund=!!bill&&from===bill.payer,member=refund?to:from;
  const paid=bill?paidToward(plan,bill.id,member):0,share=bill?.shares[member]??0,most=refund?paid:share-paid;
  const complete=!!bill&&!!member&&amount>0;
  const duplicate=now.refused.includes('review_possible_duplicate')||(complete&&plan.payments.some(p=>p.expense===bill.id&&p.from===from&&p.to===to&&p.amount===amount));
  const tooMuch=now.refused.includes('review_overpayment')||now.refused.includes('review_refund')||(complete&&amount>most);
  return {
    paid,share,most,blocked:(duplicate&&!now.distinct)||(tooMuch&&!now.excess),
    answers:{distinct:duplicate&&now.distinct,excess:tooMuch&&now.excess},
    /** The server knows a reason to ask that this window did not see. */
    refuse:(e:unknown)=>{if(e instanceof RequestError)setState({...now,refused:[...now.refused,e.code]})},
    questions:<>
      {tooMuch&&<><Message warning>{bill&&amount>most?'This is '+money(amount-Math.max(most,0),bill.currency)+' more than '+who(plan,member)+(refund?' has paid':' still owes')+' for this bill.':'This amount does not fit the bill.'}</Message>
        <label className="checkline"><input type="checkbox" checked={now.excess} onChange={e=>setState({...now,excess:e.target.checked})}/>I checked the amount. Record it anyway.</label></>}
      {duplicate&&<><Message warning>A payment of this amount between these people is already recorded.</Message>
        <label className="checkline"><input type="checkbox" checked={now.distinct} onChange={e=>setState({...now,distinct:e.target.checked})}/>I checked and this is a separate transfer.</label></>}
    </>,
  };
}
export function Report({expense}:{expense:Charge}){
  const {plan,write,show,notify}=usePlan();
  const bill=plan.expenses[expense.id]??expense;
  const others=people(plan).filter(p=>p.id!==bill.payer);
  const [member,setMember]=useState(()=>{const owing=others.filter(p=>bill.shares[p.id]);return owing.length===1?owing[0]!.id:''});
  const [refund,setRefund]=useState(false);
  const [raw,setRaw]=useState('');
  const action=useAction();
  const from=refund?bill.payer:member,to=refund?member:bill.payer;
  const name=who(plan,member);
  const check=usePaymentCheck(bill,from,to,typed(raw,bill.currency)??0);
  const {paid,share,most}=check;
  const reported=plan.payments.some(p=>p.expense===bill.id&&p.status==='reported'&&(p.from===member||p.to===member));
  const submit=async()=>{
    const amount=positive(raw,bill.currency);
    try{await write(planURL(plan.id,'payments'),{revision:plan.revision,id:uuid(),expense:bill.id,kind:refund?'refund':'payment',from,to,amount,source:uuid(),...check.answers})}
    catch(e){check.refuse(e);throw e}
    show(<Invite initial={to} initialScope="finance"/>);
    notify('Payment recorded. The recipient must confirm receipt.');
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead="Only record a transfer that already happened. The recipient must verify it before the balance changes.">Report a payment</DialogTitle>
    <label>Type<select value={refund?'refund':'payment'} onChange={e=>{setRefund(e.target.value==='refund');action.clear()}}><option value="payment">Payment to {who(plan,bill.payer)}</option><option value="refund">Refund from {who(plan,bill.payer)}</option></select></label>
    <label>{refund?'Recipient':'Paid by'}<select data-focus value={member} onChange={e=>{setMember(e.target.value);action.clear()}} required><option value="">Select person</option>{others.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Amount ({bill.currency})<input required inputMode="decimal" placeholder="0" value={raw} onChange={e=>{setRaw(e.target.value);action.clear()}}/></label>
    {member&&<Caption>{refund?name+' has paid '+money(Math.max(paid,0),bill.currency)+' for this bill.':share?name+' still owes '+money(Math.max(most,0),bill.currency)+' of '+money(share,bill.currency)+' for this bill.':name+' has no share of this bill.'}
      {reported&&' Payments that wait for a receipt are counted.'}</Caption>}
    {check.questions}
    <ErrorLine message={action.error}/><Button type="submit" tone="primary" busy={action.busy} disabled={check.blocked}>Record and request receipt</Button>
  </form>;
}
const kinds={payment:'Payment',refund:'Refund',adjustment:'Correction'};
export function Withdraw({id}:{id:string}){
  const {plan,write,back,notify}=usePlan();
  const saved=plan.payments.find(x=>x.id===id);
  const [opened]=useState(saved);
  const action=useAction();
  // The payment leaves the plan a moment before this window closes.
  const p=action.busy?opened:saved;
  if(p?.status!=='reported')return <div className="col"><DialogTitle lead={p?who(plan,p.to)+' confirmed this payment in the meantime.':'It is no longer in the plan.'}>This payment cannot be withdrawn</DialogTitle><Button onClick={back}>Done</Button></div>;
  const withdraw=()=>action.run(async()=>{
    await write(planURL(plan.id,'payments/'+id),{revision:plan.revision},'DELETE');
    back();notify(kinds[p.kind]+' withdrawn.');
  });
  return <div className="col"><DialogTitle lead={money(p.amount,plan.expenses[p.expense]?.currency)+' from '+who(plan,p.from)+' to '+who(plan,p.to)+' for '+plan.expenses[p.expense]?.title+'.'}>Withdraw this {kinds[p.kind].toLowerCase()}?</DialogTitle>
    <Message>Use this for a report that was a mistake. It leaves the plan, and {who(plan,p.to)} is not asked to confirm it any more.</Message>
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={back}>Keep it</Button><Button tone="danger" busy={action.busy} onClick={withdraw}>Withdraw</Button></div>
  </div>;
}
export function BillDetails({bill:opened}:{bill:Charge}){
  const {plan,show,back,config,write,notify}=usePlan();
  const action=useAction();
  const bill=plan.expenses[opened.id];
  if(!bill)return <div className="col"><DialogTitle lead="It is no longer in this plan.">Bill unavailable</DialogTitle><Button onClick={back}>Done</Button></div>;
  const joined=withoutShare(plan,bill.id).filter(id=>!plan.left?.[bill.id]?.includes(id));
  const leaveOut=()=>action.run(async()=>{
    await write(planURL(plan.id,'dismiss'),{revision:plan.revision,expense:bill.id});
    back();notify('The split stays as it is.');
  });
  return <div className="col"><DialogTitle lead={activityLabel(plan,bill.activity)+' · Paid by '+who(plan,bill.payer)}>{bill.title}</DialogTitle>
    <div className="row"><b>Agreed total</b><strong className="sum">{money(bill.total,bill.currency)}</strong></div>
    {inNameOrder(plan,Object.keys(bill.shares)).map(id=><div className="row" key={id}><Avatar size="sm" name={who(plan,id)}/><span className="grow">{who(plan,id)}</span><b>{money(bill.shares[id]!,bill.currency)}</b></div>)}
    {!!joined.length&&<><Message warning>{together(plan,joined)} {joined.length>1?'are':'is'} going but {joined.length>1?'have':'has'} no share. Change the split to include {joined.length>1?'them':together(plan,joined)}.</Message>
      <Button size="sm" busy={action.busy} onClick={leaveOut}>Keep the split as it is</Button><ErrorLine message={action.error}/></>}
    <Message>A changed split requires approval from everyone whose share increases. A pure reduction only needs the organizer.</Message>
    <div className="actions">{config.mode!=='public'&&Object.keys(plan.participants).length>1&&<Button onClick={()=>show(<Report expense={bill}/>)}>Report a payment</Button>}
      <Button tone="primary" onClick={()=>show(<BillEditor charge={bill}/>)}>Change split</Button></div>
  </div>;
}
const sharers=(bill:Charge)=>{const n=Object.values(bill.shares).filter(Boolean).length;return n+(n===1?' share':' shares')};
export function ExpenseSummary({compact=false}:{compact?:boolean}){
  const {plan,show,visit}=usePlan();
  const groups=currencies(plan);
  return <section className="card col charges">
    <PanelTitle title={compact?'Expenses':'Group expenses'} end={compact?<Button size="sm" tone="plain" onClick={()=>visit('Expenses')}>View all <ChevronRight size={14}/></Button>:
      <Button size="sm" onClick={()=>show(<BillEditor/>)}><Plus size={16}/>Add expense</Button>}/>
    {groups.length?groups.map(([code,bills])=>{
      const total=bills.reduce((n,b)=>n+b.total,0);
      return <div key={code} className="amount-section">
        <div className="inline baseline"><strong className="sum">{money(total,code)}</strong><span>total agreed</span></div>
        <svg className="breakdown" role="img" aria-label={bills.map(b=>b.title+' '+money(b.total,code)).join(', ')} viewBox="0 0 300 8" preserveAspectRatio="none">
          {bills.map((b,i)=><rect key={b.id} x={300*bills.slice(0,i).reduce((n,v)=>n+v.total,0)/Math.max(1,total)} width={Math.max(0,300*b.total/Math.max(1,total)-(i===bills.length-1?0:2))} height="8" rx="3.5" fill={colors[i%colors.length]}/>)}
        </svg>
        <div className="rows">{bills.map((b,i)=><button className="row-link bill" key={b.id} onClick={()=>show(<BillDetails bill={b}/>)}>
          <svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={colors[i%colors.length]}/></svg>
          <span className="grow"><b>{b.title}</b>{!compact&&<small>{sharers(b)} · Paid by {who(plan,b.payer)}</small>}</span>
          <b>{money(b.total,b.currency)}</b>{!compact&&<ChevronRight size={16}/>}</button>)}</div>
      </div>;
    }):<Empty icon={Wallet} title="No bills yet" action={<Button onClick={()=>show(<BillEditor/>)}>Add a bill</Button>}>See the split and collect approval for each increase.</Empty>}
  </section>;
}
const colors=['#207d71','#ffac45','#a789c9','#e96e49','#47759f'];
export function Ledger(){
  const {plan,data,show,config}=usePlan();
  return <div className="stack">
    <section className="card col"><PanelTitle title="Balances"/><Caption>Agreed shares and confirmed payments only. Currencies stay separate.</Caption>
      {Object.keys(data.balances).length?Object.entries(data.balances).map(([code,group])=><div className="rows" key={code}>
        {inNameOrder(plan,Object.keys(group)).map(id=>{
          const value=group[id]!;
          return <div className="row balance" key={id}><Avatar name={who(plan,id)} size="sm"/>
            <div className="grow"><b>{who(plan,id)}</b><small>{value>0?'Gets back':value<0?'Owes':'Settled'}</small></div><b className={value>0?'lower':value<0?'higher':''}>{money(Math.abs(value),code)}</b></div>;
        })}</div>):<p>No balances yet.</p>}
    </section>
    <section className="card col"><PanelTitle title="Payment history"/>
      {!plan.payments.length&&<p>Open a bill to record a payment or refund.</p>}
      {[...plan.payments].reverse().map(p=><div className="reply-row" key={p.id}>
        <div className="row"><b>{who(plan,p.from)} → {who(plan,p.to)}</b><b>{money(p.amount,plan.expenses[p.expense]?.currency)}</b></div>
        <div className="row"><Caption>{plan.expenses[p.expense]?.title} · {kinds[p.kind]}</Caption><Tag tone={p.status==='confirmed'?'green':'amber'}>{p.status==='confirmed'?'Received':'Reported'}</Tag></div>
        {p.status==='reported'&&<div className="actions"><Button size="sm" className="grow" onClick={()=>show(<Invite initial={p.to} initialScope="finance"/>)}>Link for {who(plan,p.to)}</Button>
          {config.mode!=='public'&&<Button size="sm" onClick={()=>show(<Withdraw id={p.id}/>)}>Withdraw</Button>}</div>}</div>)}
    </section>
  </div>;
}
