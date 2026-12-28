import { useState,type ChangeEvent,type ReactNode } from 'react';
import { money,people,plainAmount,planURL,uuid,who,type Result } from '../api.js';
import { positive,typed } from '../rules.js';
import { Button,Caption,DialogTitle,ErrorLine,Message,useAction,usePlan } from '../ui.js';
import { usePaymentCheck } from './expenses.js';
import { Invite } from './manage.js';

/** A payment that somebody wrote about. The organizer checks who paid, how much and for which bill. */
export function Claim({claim,quote,settled:before,settle:keep}:{claim:Result['claims'][number];quote:(id:string)=>ReactNode;settled?:string;settle:(receiver:string)=>void}){
  const {plan,show,write,notify,close}=usePlan();
  const unclear=claim.review||!claim.from||!claim.to;
  // Who has to confirm the payment that was recorded here. Empty for a skipped one.
  const [settled,setSettled]=useState(before);
  const [open,setOpen]=useState(unclear);
  const [from,setFrom]=useState(claim.from??'');
  const [raw,setRaw]=useState(()=>plainAmount(claim.amount,claim.currency));
  const [picked,setPicked]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const action=useAction();
  const settle=(receiver:string)=>{setSettled(receiver);keep(receiver)};
  // The money goes to the person who paid the bill.
  const bills=Object.values(plan.expenses).filter(b=>b.currency===claim.currency&&b.payer!==from&&(open||b.payer===claim.to));
  const bill=bills.find(b=>b.id===picked);
  const amount=typed(raw,claim.currency)??0;
  const check=usePaymentCheck(bill,from,bill?.payer??'',amount);
  const edit=(set:(value:string)=>void)=>(e:ChangeEvent<HTMLInputElement|HTMLSelectElement>)=>{set(e.target.value);setReviewed(false);action.clear()};
  const save=()=>action.run(async()=>{
    if(!bill)return;
    const amount=positive(raw,claim.currency);
    try{await write(planURL(plan.id,'import-payment'),{revision:plan.revision,id:uuid(),expense:bill.id,from,to:bill.payer,amount,currency:claim.currency,proof:claim.proof,reviewed:true,...check.answers})}
    catch(e){check.refuse(e);throw e}
    settle(bill.payer);notify('Payment recorded. The recipient must confirm receipt.');
  });
  return <div className="col">
    <DialogTitle>Possible payment · {money(claim.amount,claim.currency)}</DialogTitle>
    {claim.sources.map(quote)}
    {settled?<><Message>Recorded as a report. {who(plan,settled)} must confirm the receipt before the balance changes.</Message>
      <Button size="sm" onClick={()=>show(<Invite initial={settled} initialScope="finance"/>,{stack:true})}>Link for {who(plan,settled)}</Button></>:<>
      {unclear&&<Message warning>The app is not sure who paid whom, or how much. Read the message and correct the details.</Message>}
      {open?<div className="form-grid"><label>Paid by<select value={from} onChange={edit(setFrom)}><option value="">Select person</option>{people(plan).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
          <label>Amount ({claim.currency})<input inputMode="decimal" value={raw} onChange={edit(setRaw)}/></label></div>:
        <div className="row"><b>{who(plan,claim.from)} → {who(plan,claim.to)}</b><Button size="sm" tone="plain" onClick={()=>setOpen(true)}>Correct</Button></div>}
      {bills.length?<label>Related expense<select value={bill?.id??''} onChange={edit(setPicked)}><option value="">Choose bill</option>
          {bills.map(b=><option value={b.id} key={b.id}>{b.title}{open?' · paid by '+who(plan,b.payer):''}</option>)}</select></label>:
        <Message warning>{open?'There is no bill in '+claim.currency+' for this payment.':who(plan,claim.to)+' has not paid a bill in '+claim.currency+'.'} Add the bill under Expenses. Then record the payment there.</Message>}
      {check.questions}
      {bills.length>0&&<><Caption>This is a report. Only the recipient can confirm receipt.</Caption>
        <label className="checkline"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I checked the original message and matched the amount and people.</label></>}
      <ErrorLine message={action.error}/>
      <div className="actions"><Button size="sm" onClick={()=>{settle('');close()}}>Skip</Button>
        {bills.length>0&&<Button size="sm" tone="primary" busy={action.busy} disabled={!reviewed||!bill||!from||!amount||check.blocked} onClick={save}>Request confirmation</Button>}</div>
    </>}
  </div>;
}
