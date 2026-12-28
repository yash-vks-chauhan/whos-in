import { useEffect,useRef,useState,type FormEvent } from 'react';
import { answerOf,asked,caseOf,cases,cap,count,each,evenly,everyOf,naming,payers,requestPath,stageOfCase,topicPath,upTo,type Split } from '../cases.js';
import { inNameOrder,money,people as everyone,planURL,schedule,uuid,who,type Change,type Plan,type Simulation } from '../api.js';
import type { Charge } from '../../src/domain/plan.js';
import { BillDetails,BillEditor,Report,Withdraw } from '../components/expenses.js';
import { Invite } from '../components/manage.js';
import WhosIn from '../look/index.js';
import { sharing,typed as minor } from '../rules.js';
import { isGoa } from '../trip.js';
import { useAction,usePlan } from '../ui.js';
import { amountText,friends,Marble,readAmount,signOf } from './parts.js';
import { storyStage } from './plan.js';
import { WaitButton } from '../waits.js';

type Line=Pick<Charge,'id'|'title'|'payer'|'currency'|'total'|'shares'>;
type Sum={paid:number;share:number;parts:number[];settled:number;bal:number;bills:string[];with:string[]};
/** What each person paid, their share, and what they settled already. All sums are whole cents. */
function sums(plan:Plan,bills:Line[],currency:string){
  const out=new Map<string,Sum>(everyone(plan).map(p=>[p.id,{paid:0,share:0,parts:[],settled:0,bal:0,bills:[],with:[]}]));
  for(const b of bills){
    const payer=out.get(b.payer);
    if(payer){payer.paid+=b.total;payer.bills.push(b.title)}
    for(const [id,row] of out){const n=b.shares[id]??0;row.share+=n;row.parts.push(n)}
  }
  for(const row of out.values())if(!row.share)row.parts=[];
  for(const p of plan.payments)if(p.status==='confirmed'&&plan.expenses[p.expense]?.currency===currency){
    const a=out.get(p.from),b=out.get(p.to);
    if(a){a.settled+=p.amount;a.with.push('to '+who(plan,p.to))}
    if(b){b.settled-=p.amount;b.with.push('from '+who(plan,p.from))}
  }
  for(const row of out.values())row.bal=row.paid-row.share+row.settled;
  return out;
}
const noun=(title:string)=>title.split(' ').at(-1)!.toLowerCase();

export function Costs(){
  const w=usePlan(),{plan,show,query,write,say,config}=w;
  const all=friends(plan),goa=isGoa(plan),{stage}=storyStage(w),edit=config.mode!=='public';
  const [view,setView]=useState<'now'|'if'>('now');
  const [adding,setAdding]=useState(false),[what,setWhat]=useState(''),[amount,setAmount]=useState(''),[by,setBy]=useState(''),[share,setShare]=useState<string[]>([]),[picked,setPicked]=useState('');
  const [miss,setMiss]=useState(''),[added,setAdded]=useState('');
  const action=useAction();
  const add=useRef<HTMLButtonElement>(null),title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(adding)title.current?.focus({preventScroll:true})},[adding]);

  const bills=Object.values(plan.expenses),room=goa?plan.expenses.room:undefined;
  const pending=cases(plan).filter(c=>['asked','waiting'].includes(stageOfCase(c))).flatMap(c=>c.splits.filter(p=>p.state==='pending').map(p=>({p,c})));
  // What the bills are if everyone says yes. In the sample that is known before anybody is asked.
  const wanted=new Map<string,Pick<Split,'title'|'payer'|'currency'|'total'|'after'>>(pending.map(({p})=>[p.item.expense,p.item]));
  if(room&&(stage==='review')&&!wanted.has('room'))wanted.set('room',{...room,after:evenly(room.total,payers(room.shares).filter(id=>id!=='aman'))});
  const open=wanted.size>0,would=open&&view==='if';
  const then:Line[]=[...bills.map((b):Line=>{const x=wanted.get(b.id);return x?{...b,total:x.total,shares:x.after}:b}),...[...wanted].filter(([id])=>!plan.expenses[id]).map(([id,x])=>({...x,id,shares:x.after}))];
  const shown=would?then:bills;
  const currencies=[...new Set((bills.length?[...bills,...then]:then).map(b=>b.currency))];
  const totals=currencies.map(code=>[code,bills.filter(b=>b.currency===code).reduce((n,b)=>n+b.total,0)] as const).filter(([,n])=>n);
  const paidFor=inNameOrder(plan,new Set(bills.map(b=>b.payer))).map(id=>({id,titles:bills.filter(b=>b.payer===id).map(b=>goa&&['room','taxi'].includes(b.id)?'the '+noun(b.title):b.title)}));
  // The sample names the dearest bill first, as the design does.
  const order=[...paidFor].sort((a,b)=>Math.max(...bills.filter(x=>x.payer===b.id).map(x=>x.total))-Math.max(...bills.filter(x=>x.payer===a.id).map(x=>x.total)));
  const sentence=!bills.length?pending.length?cap(count(pending.length))+(pending.length>1?' bills wait for answers.':' bill waits for answers.'):'Add the first bill to see who owes what.':order.length>3||bills.length>5?bills.length+' bills, paid by '+naming(plan,order.map(x=>x.id))+'.':
    order.map(({id,titles},i)=>who(plan,id)+(i?' ':' paid ')+'for '+(titles.length>1?titles.slice(0,-1).join(', ')+' and '+titles.at(-1):titles[0])).join(', ')+'.';

  const block=(code:string)=>{
    const now=sums(plan,bills.filter(b=>b.currency===code),code),after=sums(plan,then.filter(b=>b.currency===code),code),use=would?after:now;
    const signed=(n:number)=>n===0?money(0,code):(n<0?'−':'+')+money(Math.abs(n),code),total=shown.filter(b=>b.currency===code).reduce((n,b)=>n+b.total,0);
    const ids=all.filter(p=>[now,after].some(m=>{const r=m.get(p.id)!;return r.paid||r.share||r.settled}));
    const owe=ids.filter(p=>use.get(p.id)!.bal<0).sort((a,b)=>use.get(a.id)!.bal-use.get(b.id)!.bal),back=ids.filter(p=>use.get(p.id)!.bal>0).sort((a,b)=>use.get(b.id)!.bal-use.get(a.id)!.bal),sum=owe.reduce((n,p)=>n-use.get(p.id)!.bal,0);
    // Every bead stays on its wire, whatever the bill. A bill that only waits does not move the sample.
    const ends=(goa?[use]:[now,after]).flatMap(m=>[...m.values()].map(r=>r.bal)),far=Math.max(1,...ends.map(Math.abs));
    const lo=Math.min(goa?-253000:-far*.1,Math.min(...ends)*1.1),hi=Math.max(goa?430000:far*.1,Math.max(...ends)*1.1);
    const few=(names:string[])=>[...new Set(names)].length>2?[...new Set(names)].length+' people':[...new Set(names)].join(', ');
    const rows=ids.map(p=>{
      const r=use.get(p.id)!,parts=r.parts.length<2?'':r.parts.length<4?r.parts.map(n=>money(n,code)).join(' + '):r.parts.length+' bills',forWhat=r.bills.length>2?r.bills.length+' bills':r.bills.join(', ');
      const word=r.bal<0?'Owes':r.bal>0?'Gets back':'Even';
      return {p,r,parts,forWhat,word,lines:[{l:'Paid'+(forWhat?', '+forWhat:''),v:money(r.paid,code)},{l:'Share'+(parts?', '+parts:''),v:signed(-r.share)},
        {l:r.settled>0?'Settled with '+few(r.with).replace(/^to /,''):r.settled<0?'Received '+few(r.with):'Settled',v:signed(r.settled)}]};
    });
    const names=(list:typeof ids)=>naming(plan,list.map(p=>p.id));
    return {code,ids,lo,hi,total,rows,signed,few,
      line:!owe.length?'Nobody owes anything'+(would?' then.':'.'):names(owe)+(would?' would owe ':owe.length>1?' owe ':' owes ')+money(sum,code)+' in all. '+names(back)+(would?' would get it back.':back.length>1?' get it back.':' gets it back.')};
  };
  const blocks=currencies.map(block);

  // The new bill.
  const activities=schedule(plan),currency=bills.at(-1)?.currency??'INR',free=activities.find(a=>!bills.some(b=>b.activity===a.id)&&!pending.some(({p})=>p.item.activity===a.id));
  const match=activities.find(a=>a.title.trim().toLowerCase()===what.trim().toLowerCase()),place=match?.id??(plan.activities[picked]?picked:activities[0]?.id??'');
  const cents=minor(amount,currency)??0,parts=evenly(cents,share),inOrder=inNameOrder(plan,share);
  const line=(()=>{
    if(!share.length)return 'Nobody shares it yet.';
    if(!cents)return 'Type the amount to see each share.';
    if(share.length===1)return money(cents,currency)+' for '+who(plan,share[0])+'.';
    const high=Math.max(...Object.values(parts)),low=Math.min(...Object.values(parts));
    if(high===low)return money(low,currency)+' each for '+share.length+' people.';
    const a=inOrder.filter(id=>parts[id]===high),b=inOrder.filter(id=>parts[id]===low);
    return money(high,currency)+(a.length>1?' each':'')+' for '+naming(plan,a)+', '+money(low,currency)+(b.length>1?' each':'')+' for '+naming(plan,b)+'.';
  })();
  const shut=()=>{setAdding(false);setTimeout(()=>add.current?.focus({preventScroll:true}),0)};
  const start=()=>{
    if(adding)return shut();
    // Without people or plans there is nothing to split yet. That window says what comes first.
    if(!activities.length||!all.length){show(<BillEditor/>);return}
    const going=free?sharing(plan,free.id).going:[];
    setWhat(free?.title??'');setAmount('');setBy('');setMiss('');setPicked('');setShare(going.length?going:all.map(p=>p.id));action.clear();setAdding(true);
  };
  const ask=(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const wrong=!what.trim()?'what':!cents?'amount':!by?'by':!share.length?'who':'';
    if(wrong){
      setMiss(wrong);
      e.currentTarget.querySelector<HTMLElement>({what:'#cost-what',amount:'#cost-amount',by:'.payers input',who:'.wi-tray button'}[wrong]!)?.focus();
      return;
    }
    void action.run(async()=>{
      const expense=uuid(),name=what.trim(),changes:Change[]=[{kind:'split',expense,create:{activity:place,payer:by,currency,title:name,total:cents},shares:parts}];
      const ready=await query<Simulation>(planURL(plan.id,'simulate'),{revision:plan.revision,changes});
      await write(planURL(plan.id,'proposals'),{revision:plan.revision,changes,select:ready.items.map(i=>i.index),reason:'New bill: '+name});
      setAdded(expense);
      say('Asked '+(share.length===1?who(plan,share[0]):share.length+' people'),'Nothing has changed yet.');
      shut();
    });
  };
  const small=all.length<=5;
  const billRow=(b:Line&{activity:string},waiting:(typeof pending)[number]|undefined,agreed:boolean)=>{
    const ids=payers(b.shares),same=each(b.shares),old=goa&&b.id==='room',dots=all.length<=8?all:all.filter(p=>ids.includes(p.id)).slice(0,8);
    const last=cases(plan).findLast(c=>c.splits.some(p=>p.item.expense===b.id)),lastStage=last&&stageOfCase(last),people=last?asked(plan,last.splits.map(p=>p.item)):[],yes=last?people.filter(id=>answerOf(last,id)===true).length:0;
    const next=wanted.get(b.id),about=next?(s=>s?(s.high>s.low?'About ':'')+money(s.low,b.currency)+' each if all agree':'New shares if all agree')(each(next.after)):'';
    const note=!agreed?'':lastStage==='waiting'&&yes?yes+' of '+people.length+' said yes':next?about:(lastStage==='agreed'||!lastStage)&&same&&same.high>same.low?naming(plan,inNameOrder(plan,ids.filter(id=>b.shares[id]===same.high)))+(ids.filter(id=>b.shares[id]===same.high).length>1?' pay':' pays')+' a little more':lastStage==='agreed'?people.length?'Agreed by '+everyOf(plan,people):'Nobody pays more':lastStage==='declined'||lastStage==='expired'?'The old shares stay':'';
    // The sample leads to its story. Every other bill opens the change that waits, or a new one.
    const href=waiting?requestPath(waiting.p.id):old&&stage&&stage!=='agreed'?'/change':topicPath({split:b.id});
    const plain=goa&&b.id==='taxi'&&!waiting;
    return <li className={'bill'+(b.id===added?' came':'')} key={b.id}><span>{agreed?<button type="button" className="bill-name bill-open" onClick={()=>show(<BillDetails bill={plan.expenses[b.id]!}/>)}>{b.title}</button>:<b className="bill-name">{b.title}</b>}<small>{who(plan,b.payer)} paid</small></span><span className="num bill-sum">{money(b.total,b.currency)}</span>
      <span className="bill-who" role="img" aria-label={agreed?ids.length===all.length&&all.length>1?'Shared by all '+count(all.length):'Shared by '+naming(plan,inNameOrder(plan,ids)):'Waiting for '+naming(plan,inNameOrder(plan,ids))}>{dots.map(p=><Marble key={p.id} tone={p.tone} state={ids.includes(p.id)?agreed?'in':'asked':'out'} size={30}/>)}{dots.length<ids.length&&all.length>8&&<span className="tiny">+{ids.length-dots.length}</span>}</span>
      <span className="num bill-split"><span>{ids.length===1?'All for '+who(plan,ids[0]):same?same.high>same.low&&!agreed?'About '+money(same.low,b.currency)+' each':ids.length+' × '+money(same.low,b.currency):'Different shares'}</span><small>{note}</small></span>
      <span className="bill-act">{agreed?plain?null:<a className="quiet" href={href}>{waiting?'Open the change':'Change the split'}</a>:waiting&&<a className="quiet" href={requestPath(waiting.p.id)}>Waiting</a>}</span></li>;
  };
  const payments=[...plan.payments].reverse(),verb={payment:' paid ',refund:' gave back to ',adjustment:' corrected to '};
  return <>
    <div className="page-head"><div><h1 className="h1" tabIndex={-1}>{totals.length?totals.map(([code,n])=>money(n,code)).join(' + ')+' agreed':pending.length?'Nothing agreed yet':'No bills yet'}</h1><p className="sub1">{sentence}</p></div>
      {open&&<div className="seg" role="group" aria-label="Show what everyone owes" style={{'--at':view==='if'?1:0} as object}><button type="button" aria-pressed={view==='now'} onClick={()=>setView('now')}>Now</button><button type="button" aria-pressed={view==='if'} onClick={()=>setView('if')}>If agreed</button></div>}</div>
    {blocks.map(b=><section key={b.code} aria-label={'Who owes what'+(blocks.length>1?' in '+b.code:'')}>{blocks.length>1&&<h2 className="h2 code-name">In {b.code}</h2>}<div className="wire-ends" aria-hidden="true"><span/><span><span>Owes</span><span>Gets back</span></span><span/></div>
      <WhosIn.Wires lo={b.lo} hi={b.hi} people={b.rows.map(({p,r,lines})=>({key:b.code+p.id,name:p.name,tone:p.tone,bal:r.bal,word:r.bal<0?would?'would owe':'owes':r.bal>0?would?'would get back':'gets back':would?'would be even':'is even',sum:money(Math.abs(r.bal),b.code),lines}))}/>
      <p className="sum-line num" aria-live="polite">{b.line}</p></section>)}
    {blocks.map((b,i)=><section key={b.code} className="sect only-wide" aria-labelledby={'how'+i}><h2 id={'how'+i} className="h2" style={{marginBottom:14}}>{would?'How it would add up':'How it adds up'}{blocks.length>1?' in '+b.code:''}</h2>
      <div className="only-wide"><table className="grid"><thead><tr><th scope="col" style={{width:'22%'}}>Person</th><th scope="col" style={{width:'19%'}}>Paid</th><th scope="col" style={{width:'23%'}}>Their share</th><th scope="col" style={{width:'18%'}}>Settled</th><th scope="col" className="end" style={{width:'18%'}}>Balance</th></tr></thead><tbody>
        {b.rows.map(({p,r,parts,forWhat,word})=><tr key={p.id}><th scope="row"><span className="who"><Marble tone={p.tone} size={30}/>{p.name}</span></th><td className="num">{money(r.paid,b.code)}<small>{forWhat}</small></td><td className="num">{b.signed(-r.share)}<small>{parts}</small></td><td className="num">{b.signed(r.settled)}<small>{b.few(r.with)}</small></td><td className="num end"><b>{money(Math.abs(r.bal),b.code)}</b><small>{word}</small></td></tr>)}
      </tbody><tfoot><tr><th scope="row">Total</th><td className="num">{money(b.total,b.code)}</td><td className="num">{b.signed(-b.total)}</td><td className="num">{money(0,b.code)}</td><td className="num end">{money(0,b.code)}</td></tr></tfoot></table></div></section>)}
    <section className="sect" aria-labelledby="bills"><div className="bill-head"><h2 id="bills" className="h2">Bills</h2><div className="bill-add" onKeyDown={e=>{if(e.key==='Escape'&&adding&&!e.defaultPrevented){e.preventDefault();shut()}}}><button type="button" className="btn" aria-expanded={adding} onClick={start} ref={add}>Add a bill</button>
      {adding&&<><button type="button" className="shade" tabIndex={-1} aria-label="Close" onClick={shut}/><form className="wi-pop is-card is-bill" aria-labelledby="add" onSubmit={ask} noValidate><h3 id="add" tabIndex={-1} ref={title}>Add a bill</h3>
        <div className="bill-two"><label className="lab">What for<input id="cost-what" className="box" type="text" value={what} onChange={e=>{setWhat(e.target.value);setMiss('')}} autoComplete="off" maxLength={40} aria-invalid={miss==='what'}/>{miss==='what'&&<span className="tiny is-miss" role="alert">Say what it is for.</span>}</label>
          <label className="lab">Amount<span className="money"><span aria-hidden="true">{signOf(currency).trim()}</span><input id="cost-amount" className="box num" type="text" inputMode="decimal" value={amountText(amount,currency)} onChange={e=>{setAmount(readAmount(e.target,currency,'',goa?7:9).raw);setMiss('')}} autoComplete="off" placeholder="0" aria-invalid={miss==='amount'} style={signOf(currency).trim().length>1?{paddingLeft:64}:undefined}/></span>{miss==='amount'&&<span className="tiny is-miss" role="alert">Type the amount.</span>}</label></div>
        {!match&&!!what.trim()&&activities.length>1&&<div className="bill-set bill-part"><p className="set-name">Part of</p><WhosIn.Pick value={place} label="The plan this bill belongs to" options={activities.map(a=>({value:a.id,label:a.title}))} onChange={id=>{setPicked(id);const next=sharing(plan,id).going;if(next.length)setShare(next)}}/></div>}
        <fieldset className="bill-set"><legend>Who paid</legend><div className={'payers'+(all.length===4?'':' is-many')}>{all.map(p=><label className="choice" key={p.id}><input type="radio" name="payer" checked={by===p.id} onChange={()=>{setBy(p.id);setMiss('')}}/><Marble tone={p.tone} size={34}/><span>{p.name}</span></label>)}</div>{miss==='by'&&<span className="tiny is-miss" role="alert">Choose who paid.</span>}</fieldset>
        <div className="bill-set"><p className="set-name">Who shares it</p>{small?<WhosIn.Tray people={all.map(p=>p.name)} tones={all.map(p=>p.tone)} inn={all.map(p=>share.includes(p.id)?1:0)} size={all.length>4?38:46} onFlip={i=>setShare(s=>{const id=all[i]!.id;return s.includes(id)?s.filter(x=>x!==id):[...s,id]})} label="Who shares it"/>:
          <div className="payers is-many wi-tray-many">{all.map(p=><label className="choice" key={p.id}><input type="checkbox" checked={share.includes(p.id)} onChange={()=>setShare(s=>s.includes(p.id)?s.filter(x=>x!==p.id):[...s,p.id])}/><Marble tone={p.tone} state={share.includes(p.id)?'in':'out'} size={34}/><span>{p.name}</span></label>)}</div>}</div>
        <p className="pop-say" aria-live="polite"><b className="num"><span>{line}</span></b><span>Everyone given a share must say yes first.</span></p>
        {action.error&&<p className="tiny is-miss" role="alert">{action.error}</p>}
        <WaitButton type="submit" style={{width:'100%'}} busy={action.busy}>Ask them</WaitButton>
        <button type="button" className="quiet bill-more" onClick={()=>{setAdding(false);show(<BillEditor/>)}}>Another currency or different shares</button></form></>}</div></div>
      {bills.length||pending.length?<ul className="rows">{bills.map(b=>billRow(b,pending.find(({p})=>p.item.expense===b.id),true))}{pending.filter(({p})=>!plan.expenses[p.item.expense]).map(x=>billRow({...x.p.item,id:x.p.item.expense,shares:x.p.item.after},x,false))}</ul>:<p className="sub1">Nothing to split yet.</p>}</section>
    <section className="sect" aria-labelledby="pays"><h2 id="pays" className="h2" style={{marginBottom:22}}>Payments</h2>
      {payments.length?<ul className="rows">{payments.map(p=>{const bill=plan.expenses[p.expense],tone=(id:string)=>all.find(x=>x.id===id)?.tone??'Aman';return <li className="row paid" key={p.id}><span className="paid-by" aria-hidden="true"><Marble tone={tone(p.from)} size={34}/><i/><Marble tone={tone(p.to)} size={34}/></span><span><b className="bill-name">{who(plan,p.from)}{verb[p.kind]}{who(plan,p.to)} {money(p.amount,bill?.currency)}</b><br/><span className="tiny">For {goa?'the ':''}{bill?.title}</span></span>
        <span className="push">{p.status==='confirmed'?'Received':<><span>{who(plan,p.to)} has not confirmed it</span><span className="acts"><button type="button" className="quiet" onClick={()=>show(<Invite initial={p.to} initialScope="finance"/>)}>Link for {who(plan,p.to)}</button>{edit&&<button type="button" className="quiet" onClick={()=>show(<Withdraw id={p.id}/>)}>Withdraw</button>}</span></>}</span></li>})}</ul>:<p className="sub1">No payments yet.</p>}
      <p className="tiny" style={{paddingTop:16}}>This is a record. No money moves here.</p>
      {edit&&bills.length>0&&all.length>1&&<div className="acts pay-acts">{bills.length===1?<button type="button" className="quiet" onClick={()=>show(<Report expense={bills[0]!}/>)}>Record a payment</button>:<WhosIn.Pick value="" label="Record a payment for" options={[{value:'',label:'Record a payment'},...bills.map(b=>({value:b.id,label:b.title}))]} onChange={id=>{const bill=plan.expenses[id];if(bill)show(<Report expense={bill}/>)}}/>}</div>}</section>
  </>;
}
