import { useState } from 'react';
import { ArrowRight,ArrowUpRight,BedDouble,CarFront,Check,ChevronRight,Coins,Landmark,Plus,ReceiptText,Wallet } from 'lucide-react';
import { InputError,cents,money,planURL,schedule,statuses,uuid,who,type Plan,type Change } from '../api.js';
import type { Charge } from '../../src/domain/plan.js';
import { Avatar,Button,Caption,DialogTitle,Empty,ErrorLine,Message,PanelTitle,Tag,useAction,usePlan } from '../ui.js';
import { Review } from './decisions.js';
import { EditActivity } from './itinerary.js';
import { AddPerson,Invite } from './manage.js';

function currencies(plan:Plan){
  const groups=new Map<string,Charge[]>();
  for(const bill of Object.values(plan.expenses))groups.set(bill.currency,[...(groups.get(bill.currency)??[]),bill]);
  return [...groups];
}
export function BillEditor({charge:bill}:{charge?:Charge}){
  const {plan,show}=usePlan();
  const [title,setTitle]=useState(bill?.title??'');
  const [activity,setActivity]=useState(bill?.activity??schedule(plan)[0]?.id??'');
  const [cost,setCost]=useState(bill?String(bill.total/100):'');
  const [payer,setPayer]=useState(bill?.payer??Object.keys(plan.participants)[0]??'');
  const [currency,setCurrency]=useState(bill?.currency??'INR');
  const [custom,setCustom]=useState(false);
  const [shares,setShares]=useState<Record<string,string>>(()=>Object.fromEntries(Object.entries(bill?.shares??{}).map(([p,v])=>[p,String(v/100)])));
  const action=useAction();
  if(!activity||!payer)return <div className="col"><DialogTitle lead="Add at least one activity and one participant so the split has a payer and an attendance list.">Before the first bill</DialogTitle>
    <Button tone="primary" onClick={()=>show(!activity?<EditActivity/>:<AddPerson/>)}>{!activity?'Add activity':'Add person'}</Button></div>;
  const count=statuses(plan.activities[activity]!);
  const preview=async()=>{
    const total=cents(cost);
    if(!total)throw new InputError('Enter an amount greater than zero.');
    const amounts=custom?Object.fromEntries(Object.entries(shares).filter(([,v])=>!!v.trim()).map(([id,v])=>[id,cents(v)])):undefined;
    if(amounts){
      const sum=Object.values(amounts).reduce((n,value)=>n+value,0);
      if(sum!==total)throw new InputError('Shares add up to '+money(sum,currency)+'. The bill is '+money(total,currency)+'.');
    }
    const change:Change=bill?{kind:'split',expense:bill.id,newTotal:total,shares:amounts}:
      {kind:'split',expense:uuid(),create:{title:title.trim(),currency,payer,activity,total},shares:amounts};
    show(<Review changes={[change]} reason={(bill?'Updated split for ':'New expense for ')+title}/>,{wide:true});
  };
  return <form className="col" onSubmit={e=>action.run(preview,e)}>
    <DialogTitle lead="Review every person’s new share before requesting approval.">{bill?'Change the split':'Add an expense'}</DialogTitle>
    <label>Expense<input value={title} required data-focus={!bill||undefined} disabled={!!bill} maxLength={120} placeholder="Dinner" onChange={e=>setTitle(e.target.value)}/></label>
    <div className="form-grid"><label>Activity<select disabled={!!bill} value={activity} onChange={e=>setActivity(e.target.value)}>
      {schedule(plan).map(a=><option value={a.id} key={a.id}>{a.title}</option>)}</select></label>
      <label>Paid by<select disabled={!!bill} value={payer} onChange={e=>setPayer(e.target.value)}>{Object.values(plan.participants).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Bill total<input data-focus={!!bill||undefined} value={cost} required inputMode="decimal" placeholder="0.00" onChange={e=>setCost(e.target.value)}/></label>
      <label>Currency<select disabled={!!bill} value={currency} onChange={e=>setCurrency(e.target.value)}>
        {[...new Set(['INR','USD','EUR','GBP','AUD','CAD','SGD','AED',currency])].map(c=><option key={c}>{c}</option>)}</select></label>
    </div>
    <div className="segmented" role="group" aria-label="Split method">
      <button type="button" aria-pressed={!custom} onClick={()=>setCustom(false)}>Equally</button><button type="button" aria-pressed={custom} onClick={()=>setCustom(true)}>Custom amounts</button>
    </div>
    {custom?<><Caption>Leave a share blank to exclude someone. The total must match the bill exactly.</Caption>
      {Object.values(plan.participants).map(p=><label className="share-input" key={p.id}>{p.name}<input inputMode="decimal" placeholder="0" value={shares[p.id]??''} onChange={e=>setShares({...shares,[p.id]:e.target.value})}/></label>)}</>:
      <Message warning={!count}>{!count?'No confirmed people yet. Choose custom amounts or collect RSVPs first.':'The full bill will be divided among '+count+' confirmed '+(count===1?'person':'people')+'.'}</Message>}
    <ErrorLine message={action.error}/>
    <Button type="submit" tone="primary" disabled={!title.trim()||!cost||(!custom&&!count)} busy={action.busy}>Preview split <ArrowRight size={16}/></Button>
  </form>;
}
export function Report({expense}:{expense:Charge}){
  const {plan,write,show,close,notify}=usePlan();
  const [member,setMember]=useState(Object.keys(expense.shares).find(id=>id!==expense.payer)??'');
  const [refund,setRefund]=useState(false);
  const [raw,setRaw]=useState('');
  const [distinct,setDistinct]=useState(false);
  const action=useAction();
  const from=refund?expense.payer:member,to=refund?member:expense.payer;
  const duplicate=plan.payments.some(p=>p.expense===expense.id&&p.from===from&&p.to===to&&p.amount===Math.round(Number(raw)*100));
  const submit=async()=>{
    const amount=cents(raw);
    if(!amount)throw new InputError('Enter a positive payment.');
    await write(planURL(plan.id,'payments'),{revision:plan.revision,id:uuid(),expense:expense.id,kind:refund?'refund':'payment',from,to,amount,source:uuid(),distinct:duplicate&&distinct});
    show(<Invite initial={to} initialScope="finance"/>);
    notify('Payment recorded. The recipient must confirm receipt.');
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead="Only record a transfer that already happened. The recipient must verify it before the balance changes.">Report a payment</DialogTitle>
    <label>Type<select value={refund?'refund':'payment'} onChange={e=>{setRefund(e.target.value==='refund');setDistinct(false)}}><option value="payment">Payment to {who(plan,expense.payer)}</option><option value="refund">Refund from {who(plan,expense.payer)}</option></select></label>
    <label>{refund?'Recipient':'Paid by'}<select value={member} onChange={e=>{setMember(e.target.value);setDistinct(false)}} required><option value="">Select person</option>{Object.values(plan.participants).filter(p=>p.id!==expense.payer).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Amount ({expense.currency})<input required inputMode="decimal" placeholder="0.00" value={raw} onChange={e=>{setRaw(e.target.value);setDistinct(false)}}/></label>
    {duplicate&&<><Message warning>A payment of this amount between these people is already recorded.</Message><label className="checkline"><input type="checkbox" checked={distinct} onChange={e=>setDistinct(e.target.checked)}/>I checked and this is a separate transfer.</label></>}
    <ErrorLine message={action.error}/><Button type="submit" tone="primary" busy={action.busy} disabled={!member||(duplicate&&!distinct)}>Record and request receipt</Button>
  </form>;
}
function BillDetails({bill}:{bill:Charge}){
  const {plan,show,config}=usePlan();
  return <div className="col"><DialogTitle lead={plan.activities[bill.activity]?.title+' · Paid by '+who(plan,bill.payer)}>{bill.title}</DialogTitle>
    <div className="row"><b>Agreed total</b><strong className="sum">{money(bill.total,bill.currency)}</strong></div>
    {Object.entries(bill.shares).map(([id,v])=><div className="row" key={id}><Avatar size="sm" name={who(plan,id)}/><span className="grow">{who(plan,id)}</span><b>{money(v,bill.currency)}</b></div>)}
    <Message>A changed split requires approval from everyone whose share increases. A pure reduction only needs the organizer.</Message>
    <div className="actions">{config.mode!=='public'&&Object.keys(plan.participants).length>1&&<Button onClick={()=>show(<Report expense={bill}/>)}>Report a payment</Button>}
      <Button tone="primary" onClick={()=>show(<BillEditor charge={bill}/>)}>Change split</Button></div>
  </div>;
}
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
          <span className="grow"><b>{b.title}</b>{!compact&&<small>{Object.keys(b.shares).length} shares · Paid by {who(plan,b.payer)}</small>}</span>
          <b>{money(b.total,b.currency)}</b>{!compact&&<ChevronRight size={16}/>}</button>)}</div>
      </div>;
    }):<Empty icon={Wallet} title="No bills yet" action={<Button onClick={()=>show(<BillEditor/>)}>Add a bill</Button>}>See the split and collect approval for each increase.</Empty>}
  </section>;
}
const colors=['#207d71','#ffac45','#a789c9','#e96e49','#47759f'];
export function Ledger(){
  const {plan,data,show}=usePlan();
  return <div className="stack">
    <section className="card col"><PanelTitle title="Balances"/><Caption>Agreed shares and confirmed payments only. Currencies stay separate.</Caption>
      {Object.keys(data.balances).length?Object.entries(data.balances).map(([code,group])=><div className="rows" key={code}>
        {Object.entries(group).map(([id,value])=><div className="row balance" key={id}><Avatar name={who(plan,id)} size="sm"/>
          <div className="grow"><b>{who(plan,id)}</b><small>{value>0?'Gets back':value<0?'Owes':'Settled'}</small></div><b className={value>0?'lower':value<0?'higher':''}>{money(Math.abs(value),code)}</b></div>)}</div>):<p>No balances yet.</p>}
    </section>
    <section className="card col"><PanelTitle title="Payment history"/>
      {!plan.payments.length&&<p>Open a bill to record a payment or refund.</p>}
      {[...plan.payments].reverse().map(p=><div className="reply-row" key={p.id}>
        <div className="row"><b>{who(plan,p.from)} → {who(plan,p.to)}</b><b>{money(p.amount,plan.expenses[p.expense]?.currency)}</b></div>
        <div className="row"><Caption>{plan.expenses[p.expense]?.title} · {p.kind}</Caption><Tag tone={p.status==='confirmed'?'green':'amber'}>{p.status==='confirmed'?'Received':'Reported'}</Tag></div>
        {p.status==='reported'&&<Button size="sm" onClick={()=>show(<Invite initial={p.to} initialScope="finance"/>)}>Link for {who(plan,p.to)}</Button>}</div>)}
    </section>
  </div>;
}
