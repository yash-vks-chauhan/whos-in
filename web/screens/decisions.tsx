import { useLayoutEffect,useRef,useState } from 'react';
import { answerOf,asked,cap,caseText,cases,count,each,evenly,everyOf,payers,replyWord,requestPath,stageOfCase,storyOf,type Case,type CaseStage,type Split } from '../cases.js';
import { money,statusLabel,todo,who } from '../api.js';
import WhosIn from '../look/index.js';
import { still } from '../route.js';
import { barTrip,isGoa } from '../trip.js';
import { usePlan } from '../ui.js';
import { Arrow,friends,Marble } from './parts.js';
import { needText,storyStage } from './plan.js';

type Show='all'|'waiting'|'settled';
type Row={what:string;from:string;to:string;state:string;tone?:'kept'};
type Card={
  id:string;href:string;stage:'review'|CaseStage;askers:string[];votes:Record<string,boolean|undefined>;rows:Row[];job?:string;
  rule:[string,string];need?:{title:string;text:string;action:string;talk?:boolean};title?:string;
};

export function Decisions(){
  const w=usePlan(),{plan}=w,all=friends(plan),goa=isGoa(plan),{stage,story}=storyStage(w);
  const [show,setShow]=useState<Show>('all'),[seen,setSeen]=useState<number|null>(null),head=useRef<HTMLDivElement>(null);
  // The marbles hop to the rim, and each yes drops into its hollow again.
  useLayoutEffect(()=>{
    if(still())return;
    // The browser has to know where they lie now. Otherwise they are on the rim without a hop.
    void head.current?.offsetWidth;
    setSeen(0);
    const timers=[0,1,2].map(i=>setTimeout(()=>setSeen(i+1),520+i*240)).concat(setTimeout(()=>setSeen(null),1300));
    return()=>timers.forEach(clearTimeout);
  },[]);
  const card=(c:Case):Card=>{
    const g=stageOfCase(c),askers=asked(plan,c.splits.map(p=>p.item)),votes=Object.fromEntries(askers.map(id=>[id,answerOf(c,id)])),yes=askers.filter(id=>votes[id]).length,every=everyOf(plan,askers);
    const over=g==='declined'||g==='expired',bill=c.splits[0]?.item,shares=bill&&each(bill.after),before=bill&&each(bill.before);
    const to=(i:Split)=>{const s=each(i.after);return s?money(s.high,i.currency)+(s.high>s.low?' at most':''):'New shares'},from=(i:Split)=>{const s=each(i.before);return s?money(s.high,i.currency):payers(i.before).length?'The old shares':'No bill'};
    const target=bill?shares?to(bill)+' each':'the new shares':'';
    const rule:[string,string]=!bill?c.replies.length?['Nobody pays more,','so nobody had to be asked.']:[who(plan,c.jobs[0]?.item.after)+' has to say yes.','']:!askers.length?['Nobody pays more,','so nobody had to be asked.']:g==='agreed'?[cap(every)+' said yes.',shares&&shares.high===shares.low?money(shares.high,bill.currency)+' each now.':'The shares have changed.']:
      g==='expired'?['The plan changed.','The old shares stay.']:g==='declined'?['One no is enough.',before?'Still '+money(before.high,bill.currency)+' each.':'The bill is not agreed.']:
      [(askers.length===1?'One yes: ':cap(times(askers.length))+' yes: ')+(shares&&shares.high>shares.low?'the new shares.':target+'.'),bill.expenseVersion?'One no: the old shares stay.':'One no: no bill.'];
    const [title,text]=needText(plan,c,g),need=g==='waiting'&&(askers.length||!bill)||g==='agreed'?undefined:{title:goa&&g==='asked'&&story?.id===c.id?'Confirm that Aman is not going on Friday.':title,text,action:'Open the change'};
    const helper=c.jobs.find(p=>p.state==='pending')?.item.after;
    return {id:c.id,href:story?.id===c.id?'/change':requestPath(c.id),stage:g,job:helper&&who(plan,helper),askers,votes,rule,need,title:story?.id===c.id?undefined:caseText(plan,c),rows:[
      ...c.replies.map(p=>({what:who(plan,p.item.person)+', '+(plan.activities[p.item.activity]?.title??''),from:replyWord(plan,p.item),to:statusLabel[p.item.after],state:p.state==='pending'?'Waiting for you':p.state==='applied'?'Confirmed':p.state==='declined'?'Not changed':'Out of date',...(p.state==='declined'||p.state==='stale'?{tone:'kept' as const}:{})})),
      ...c.splits.map(p=>({what:p.item.title+(shares?', each':''),from:from(p.item),to:to(p.item),...(over?{tone:'kept' as const}:{}),
        state:g==='asked'?'Nobody asked yet':g==='waiting'?!askers.length?'Waiting for you':yes?yes+' of '+askers.length+' said yes':'No answers yet':g==='agreed'?askers.length?'Agreed by '+every:'Approved by you':'The old shares stay'})),
      ...c.jobs.map(p=>({what:plan.tasks[p.item.task]?.title??'Job',from:p.item.before?who(plan,p.item.before):'Nobody',to:who(plan,p.item.after),state:p.state==='pending'?'Waiting for '+who(plan,p.item.after):p.state==='applied'?'Accepted':p.state==='declined'?'Declined':'Out of date',...(p.state==='declined'||p.state==='stale'?{tone:'kept' as const}:{})})),
    ]};
  };
  const room=goa?plan.expenses.room:undefined;
  const draft=():Card=>{
    const after=evenly(room!.total,payers(room!.shares).filter(id=>id!=='aman')),askers=all.filter(p=>after[p.id]).map(p=>p.id),a=each(after)!,b=each(room!.shares),to=money(a.high,room!.currency)+(a.high>a.low?' at most':'');
    return {id:'story',href:'/change',stage:'review',askers,votes:{},rule:[cap(times(askers.length))+' yes: '+(a.high>a.low?'the new shares.':to+' each.'),'One no: the old shares stay.'],
      need:{title:'Aman will join on Saturday, not Friday.',text:'Look at what it changes, then ask the others.',action:'Review the change',talk:true},
      rows:[{what:'Aman, Friday hotel',from:'Going',to:'Not going',state:'Not confirmed yet'},{what:'Friday hotel, each',from:b?money(b.high,room!.currency):'The old shares',to,state:'Nobody asked yet'}]};
  };
  const tale=goa?storyOf(plan)?.id:undefined;
  // While the sample can be reviewed again, the same change is not also listed as refused.
  const list=cases(plan).filter(c=>!(w.canReviewSample&&c.replies.some(p=>p.state==='declined'&&p.item.person==='aman'&&p.item.activity==='fri'&&p.item.after==='cancelled'))).reverse().sort((a,b)=>Number(b.id===tale)-Number(a.id===tale)).map(card);
  const cards=stage==='review'?[draft(),...list]:list,waits=(x:Card)=>['review','asked','waiting'].includes(x.stage);
  const open=cards.filter(waits),done=cards.filter(x=>!waits(x)),shown=show==='waiting'?open:show==='settled'?done:[...open,...done];
  const one=open.length===1?open[0]!:undefined,left=one?one.askers.filter(id=>one.votes[id]===undefined).length:0,number=cap(count(open.length));
  // The page is about changes. What else is open on the plan is never called done here.
  const others=open.length?0:todo(plan).length,more=others?'The plan has '+count(others)+(others===1?' other thing':' other things')+' to look at.':'',quiet=others?'No change is waiting.':'Nothing is waiting.';
  const lead=one?one.stage==='review'?'One change from the chat is waiting for you.':one.stage==='asked'||!!one.need?'One change is waiting for you.':'One change is waiting for '+(left?count(left)+(left===1?' answer.':' answers.'):'an answer.'):
    open.length?number+' changes are waiting.':stage==='dismissed'&&!done.length?'The change is dismissed. The plan stays as it was.':done.some(x=>x.job)?'The cost is decided. '+done.find(x=>x.job)!.job+' still has to answer about a job.':done.length===1?done[0]!.stage==='declined'?'One change ended with a no.':done[0]!.stage==='expired'?'One change ended because the plan changed.':others?'One change is decided. '+more:'Nothing is waiting. One change is decided.':done.length?others?cap(count(done.length))+' changes are decided. '+more:'Nothing is waiting. '+cap(count(done.length))+' changes are decided.':others?quiet+' '+more:quiet;
  const {trip}=barTrip(plan,w.hotel,w.canReviewSample,!w.sample);
  const inRim=(i:number)=>seen!==null&&i>=seen;
  return <>
    <div className="page-head" ref={head}><div><h1 className="h1">Decisions</h1><p className="sub1" aria-live="polite">{lead}</p></div>
      <div className="seg" role="group" aria-label="Show" style={{'--n':3,'--at':{all:0,waiting:1,settled:2}[show]} as object}>{([['all','All'],['waiting','Waiting'],['settled','Decided']] as const).map(([k,label])=>
        <button type="button" key={k} aria-pressed={show===k} onClick={()=>setShow(k)}>{label}</button>)}</div></div>
    {shown.map((x,n)=>{
      const g=x.stage,people=x.askers.map(id=>all.find(p=>p.id===id)!).filter(Boolean),mark:Record<string,string>={};
      people.forEach((p,i)=>{const v=x.votes[p.id];mark[p.name]=inRim(i)?'':v?'Yes':v===false?'No':g==='waiting'?'Waiting':g==='declined'||g==='expired'?'Not needed':'Not asked yet'});
      const cause=x.title??(g==='agreed'?'What everyone agreed to':g==='declined'||g==='expired'?'What was asked':'What it would change'),few=people.length>0&&people.length<=4;
      return <div key={x.id} className={n?'dec-next':undefined}>{x.need&&<section className="do" aria-label="Needs you"><div className="do-row"><div className="do-words">{x.need.talk&&<WhosIn.SayDrop stage="review" talk={trip.talk??undefined}/>}<h2 className="h2">{x.need.title}</h2><p className="sub1">{x.need.text}</p></div><a className="btn" href={x.href}>{x.need.action}</a></div></section>}
        <section className="dec came" aria-labelledby={'cause'+n}><div className="dec-head"><h2 id={'cause'+n} className="h2">{cause}</h2><a className={'quiet'+(x.need||!x.title?'':' is-way')} href={x.href}>{g==='agreed'||g==='declined'||g==='expired'?'See the change':'Open the change'}</a></div>
          <div className="dec-grid">{people.length?<div className="dec-vote">{few?<WhosIn.Tray people={people.map(p=>p.name)} tones={people.map(p=>p.tone)} inn={people.map((p,i)=>x.votes[p.id]&&!inRim(i)?1:0)} mark={mark} size={people.length>3?50:72} label="Who has said yes"/>:
            <ul className="dec-many">{people.map(p=><li key={p.id}><Marble tone={p.tone} state={x.votes[p.id]?'in':x.votes[p.id]===false?'out':'asked'} size={34}/><b>{p.name}</b><span className="tiny">{mark[p.name]}</span></li>)}</ul>}<p className="num">{x.rule[0]}<br/><span className="mute">{x.rule[1]}</span></p></div>:<p className="h2">{x.rule.join(' ')}</p>}
            <ul className="rows dec-list">{x.rows.map((r,i)=><li key={i}><span className="tiny">{r.what}</span><span className="dec-shift num"><s className={r.tone?'is-kept':undefined}>{r.from}</s><Arrow/><span className="sr">to</span><b className={r.tone?'is-gone':undefined}>{r.to}</b></span><span className="tiny dec-state">{r.state}</span></li>)}</ul></div></section></div>;
    })}
    {!shown.length&&<section className="dec-empty came"><span aria-hidden="true"><WhosIn.Tray people={['Neha','Priya','Rahul']} tones={['Neha','Priya','Rahul']} inn={[0,0,0]} size={44}/></span><h2 className="h2">{show==='settled'?'Nothing is decided yet.':quiet}</h2><p className="sub1">{show==='settled'?goa?'A change moves here when all three say yes, or when one says no.':'A change moves here when everyone who was asked says yes, or when one says no.':'When a message would change the plan, it shows up here.'}</p>
      {show!=='settled'&&<a className="btn line" href="/ask">Ask what would happen if</a>}</section>}  </>;
}
const times=(n:number)=>n===1?'one':n===2?'two times':n===3?'three times':count(n)+' times';
