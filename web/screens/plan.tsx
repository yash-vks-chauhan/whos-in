import { useEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode } from 'react';
import { answerOf,asked,caseOf,caseText,cases,cap,each,evenly,everyOf,naming,payers,replyText,requestPath,says,stageOfCase,storyOf,the,topicPath,upTo,type Case,type CaseStage } from '../cases.js';
import { inNameOrder,money,planURL,RequestError,schedule,tasksInOrder,todo,who,type Activity,type Plan as PlanData,type Todo } from '../api.js';
import { PlanHistory } from '../components/assistant.js';
import { AddPerson,Account,Invite,Plans } from '../components/manage.js';
import { ActivityDetails,Assign,Attendance,EditActivity,Member,People,Tasks } from '../components/itinerary.js';
import { SampleChat } from '../components/traces.js';
import WhosIn,{ type Stage } from '../look/index.js';
import { barTrip,isGoa } from '../trip.js';
import { DialogTitle,useAction,usePlan } from '../ui.js';
import { Ring } from '../waits.js';
import { Chevron,friends,Marble,NeedRow,StartAgain,toTop,useNarrow,whenShort,whenText,whole,type Friend,type MarbleState } from './parts.js';

const answers={in:'confirmed',maybe:'tentative',out:'cancelled'} as const;
type Answer=keyof typeof answers;
const answerIn=(a:Activity,person:string):Answer|undefined=>{
  const status=a.attendance[person]?.status;
  return status==='confirmed'?'in':status==='tentative'?'maybe':status==='cancelled'?'out':undefined;
};
/** The bills of one plan of the trip. The board can count with one bill in equal shares. */
function billsOf(plan:PlanData,a:Activity){
  const all=Object.values(plan.expenses).filter(e=>e.activity===a.id),one=all.length===1?all[0]:undefined;
  return {all,one,same:one&&each(one.shares)};
}
/** Where the story of the sample stands. */
export function storyStage(w:{plan:PlanData;sample:boolean;canReviewSample:boolean}):{stage?:Stage;story?:Case}{
  if(!isGoa(w.plan))return {};
  if(w.canReviewSample)return {stage:w.sample?'review':'dismissed'};
  const story=storyOf(w.plan),stage=story&&stageOfCase(story);
  return {story,stage:stage==='expired'?undefined:stage};
}
/** Who said no: a friend, or the organizer. */
export const refusedBy=(plan:PlanData,c:Case)=>{
  const id=[...c.splits,...c.replies,...c.jobs].flatMap(p=>p.votes).find(v=>!v.accept)?.person;
  return id==='organizer'?'You':id?who(plan,id):'Somebody';
};
/** Title and line of a change that waits, was refused or ran out. The words are those of the design. */
export function needText(plan:PlanData,c:Case,stage:CaseStage):[string,string]{
  const people=asked(plan,c.splits.map(p=>p.item)),left=people.filter(id=>answerOf(c,id)===undefined),all=everyOf(plan,people);
  const first=c.replies.find(p=>p.state==='pending')?.item,goa=isGoa(plan)&&first?.person==='aman'&&first.activity==='fri';
  const gone=c.replies.find(p=>p.state==='applied'&&p.item.after==='cancelled')?.item;
  const bill=c.splits.map(p=>plan.expenses[p.item.expense]).find(b=>b&&gone&&b.shares[gone.person]);
  const absent=gone&&bill?(isGoa(plan)&&gone.person==='aman'?'Aman is not going on Friday':who(plan,gone.person)+' is not going to '+the(plan,plan.activities[gone.activity]!.title))+', and still has a '+money(bill.shares[gone.person]!,bill.currency)+' share.':caseText(plan,c);
  if(stage==='asked')return [goa?'First, confirm that Aman is not going on Friday.':'First, confirm that '+replyText(plan,first?[first]:[]),people.length?'Nobody is asked about the cost until you do.':'Nothing else changes until you do.'];
  if(stage==='waiting'&&!people.length)return c.splits.length?[caseText(plan,c),'Nobody pays more. You can approve this yourself.']:['Waiting for '+who(plan,c.jobs[0]?.item.after)+'.',caseText(plan,c)];
  if(stage==='waiting')return ['Waiting for '+naming(plan,left)+'.',(isGoa(plan)?'':caseText(plan,c)+' ')+'Everyone keeps their current share until '+all+' '+says(people)+' yes.'];
  if(stage==='expired')return ['The plan changed, so this request ended.',caseText(plan,c)+(c.splits.length?' The old shares stay.':'')];
  return [refusedBy(plan,c)+' said no.'+(c.splits.length?c.splits.some(p=>!p.item.expenseVersion)?' The bill is not agreed yet.':' The old shares stay.':''),absent];
}
/** The way to an open point of the plan. */
export function useWay(){
  const {plan,show}=usePlan();
  return (x:Todo):ReactNode=>{
    const button=(label:string,node:ReactNode)=><button type="button" className="quiet" onClick={()=>show(node)}>{label}</button>,person=x.people[0]!;
    if(x.kind==='payment')return <a className="quiet" href="/costs">See the payment</a>;
    if(x.kind==='question')return button('See the question',<Member p={plan.participants[person]!}/>);
    if(x.kind==='owner')return button('Choose someone',<Assign task={plan.tasks[x.task!]!}/>);
    if(x.kind==='share')return <a className="quiet" href={topicPath({split:x.expense!})}>Change the split</a>;
    if(x.proposal)return <a className="quiet" href={requestPath(x.proposal)}>Open the change</a>;
    if(x.people.length>1&&x.kind!=='guest')return button('See who',<ActivityDetails a={plan.activities[x.activity!]!}/>);
    return button('See the reply',<Attendance person={person} aid={x.activity!}/>);
  };
}
/** Everything that is open besides the change that has a block of its own. */
export function openPoints(plan:PlanData,story?:Case,settled=false){
  const mine=(x:Todo)=>!!story&&(x.proposal?[...story.replies,...story.splits,...(settled?[]:story.jobs)].some(p=>p.id===x.proposal):
    // Somebody else who drops out later is not part of the story.
    x.kind==='share'?!settled&&story.splits.some(p=>p.item.expense===x.expense)&&x.people.every(id=>story.replies.some(p=>p.item.person===id)):x.kind==='owner'&&!settled&&x.activity===story.activity);
  const seen=new Set<string>();
  return todo(plan).filter(x=>{
    if(mine(x))return false;
    const id=x.proposal&&caseOf(plan,x.proposal)?.id;
    if(!id)return true;
    if(seen.has(id))return false;
    seen.add(id);
    return true;
  });
}
const PeopleWindow=()=><div className="col"><DialogTitle>People</DialogTitle><People/></div>;
const JobsWindow=()=><div className="col"><DialogTitle>Jobs</DialogTitle><Tasks/></div>;

type Pop={kind:'reply'|'plan';a:string;person:string;left:number;top:number};
export function Plan(){
  const w=usePlan();
  const {plan,data,show,write,say,section,config,hotel,sample,canReviewSample,dismissSample}=w;
  const narrow=useNarrow(),way=useWay();
  const all=friends(plan),activities=schedule(plan),goa=isGoa(plan);
  const {stage,story}=storyStage(w),gone=stage==='waiting'||stage==='agreed'||stage==='declined';
  const fits=all.length>1&&all.length<=(narrow?6:8)&&activities.length>0;
  const [view,setView]=useState<'board'|'list'>(section==='Itinerary'?'list':'board');
  const [pop,setPop]=useState<Pop>(),[reply,setReply]=useState<Answer>();
  const [tried,setTried]=useState<{key:string;plan:number[]}>();
  const save=useAction();
  /** A reply that is being saved. The plan shows it at once, with a line around the marble until it is stored. */
  const [saving,setSaving]=useState<{a:string;person:string;value:Answer;state:'going'|'done'|'failed';why?:string}>();
  const title=useRef<HTMLHeadingElement>(null),spot=useRef<HTMLDivElement>(null),from=useRef<HTMLElement>(null);
  const toTitle=()=>setTimeout(()=>title.current?.focus({preventScroll:true}),0);
  const edit=config.mode!=='public';

  // Older links and windows lead to these parts of the plan.
  useEffect(()=>{if(section==='People')show(<PeopleWindow/>);else if(section==='Itinerary')setView('list')},[section]);

  // What the change makes of the hotel, from the request once there is one.
  const room=goa?plan.expenses.room:undefined;
  const after=story?.splits[0]?.item.after??(room&&(stage==='review'||stage==='dismissed')?evenly(room.total,payers(room.shares).filter(id=>id!=='aman')):undefined);
  const most=room&&after?upTo(after,room.currency):'',askers=story?asked(plan,story.splits.map(p=>p.item)):[];
  const yes=story?askers.filter(id=>answerOf(story,id)===true).length:0;
  const block:[string,string]|undefined=stage==='review'?['Aman will join on Saturday, not Friday.',`If everyone agrees, the Friday hotel goes from ${upTo(room!.shares,room!.currency)} to ${most} each.`]:
    story&&stage&&stage!=='agreed'&&stage!=='dismissed'?needText(plan,story,stage):undefined;
  const points=openPoints(plan,story,stage==='agreed'),news=points.filter(x=>x.kind!=='reply'),quiet=points.filter(x=>x.kind==='reply');
  const lead=block||stage==='agreed'?undefined:news[0],leadCase=lead?.proposal?caseOf(plan,lead.proposal):undefined;
  const rest=[...(lead?news.slice(1):news),...quiet];
  const calm=!activities.length||!all.length?undefined:rest.length?rest.every(x=>x.kind==='reply')?'Nothing needs you. Some answers are still missing.':'The change is agreed.':
    stage==='dismissed'?'Nothing needs you. The plan stays as it was.':'Everything is agreed. Nothing needs you.';

  // The board counts a maybe as in, as the split does.
  const base=activities.flatMap(a=>all.map(p=>['in','maybe'].includes(answerIn(a,p.id)??'')?1:0));
  const key=plan.id+activities.map(a=>a.id).join()+all.map(p=>p.id).join()+base.join('');
  const now=tried?.key===key?tried.plan:base,still=now.every((v,i)=>v===base[i]);
  const cost=activities.map((a,r)=>{
    const {all:bills,one,same}=billsOf(plan,a),mine=now.slice(r*all.length,(r+1)*all.length),was=base.slice(r*all.length,(r+1)*all.length),left=mine.filter(Boolean).length;
    const changed=mine.some((v,i)=>v!==was[i]);
    const name=goa&&a.title==='Airport cab'?'airport cab':a.title;
    const price=!bills.length?'No bill yet':!changed?same?whole(same.low,one!.currency,Math.floor)+' each':bills.length>1?bills.length+' bills':'Different shares':
      !left?'Nobody is in':same?money(Math.round(one!.total/left),one!.currency)+' each':'Shares set by hand';
    let line='';
    if(changed){
      const out=all.filter((_,i)=>was[i]&&!mine[i]).map(p=>p.id),back=all.filter((_,i)=>!was[i]&&mine[i]).map(p=>p.id);
      const start=[out.length?'Without '+naming(plan,out):'',back.length?(out.length?'with ':'With ')+naming(plan,back)+(back.every(id=>answerIn(a,id)==='out')?' back':''):''].filter(Boolean).join(' and ');
      const next=same?one!.total/left:0,old=same?one!.total/payers(one!.shares).length:0,say=(n:number)=>money(Math.round(n),one!.currency);
      line=!left?'Nobody is in for '+the(plan,name)+'.':!bills.length?start+', '+the(plan,name)+' costs nobody more. It has no bill yet.':
        !same?start+', the shares of '+the(plan,name)+' have to be set by hand.':
        Math.abs(next-old)<1?start+', '+the(plan,name)+' stays '+say(next)+' each.':start+', '+the(plan,name)+' is '+say(next)+' each, not '+say(old)+'.';
    }
    return {price,line};
  });
  const lines=cost.map(c=>c.line).filter(Boolean);
  // One board holds 16 marbles. A longer trip continues on the next one.
  const size=Math.max(1,Math.floor(16/Math.max(1,all.length))),boards=Array.from({length:Math.ceil(activities.length/size)},(_,i)=>i*size);
  const shown=fits?view:'list';

  const open=(kind:Pop['kind'],a:string,person:string,first:Answer|undefined,e:MouseEvent<HTMLButtonElement>)=>{
    from.current=e.currentTarget;save.clear();
    const box=spot.current!.getBoundingClientRect(),b=e.currentTarget.getBoundingClientRect(),width=Math.min(388,box.width);
    const left=Math.max(0,Math.min(box.width-width,kind==='plan'?b.left-box.left:b.left-box.left+b.width/2-width/2));
    setPop({kind,a,person,left,top:b.bottom-box.top+8});setReply(first);
  };
  /** A window takes the place of the small card. Afterwards the keyboard is back where the card was opened. */
  const instead=(node:ReactNode)=>{setPop(undefined);from.current?.focus({preventScroll:true});show(node)};
  const shut=()=>{setPop(undefined);setTimeout(()=>from.current?.focus({preventScroll:true}),0)};
  const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&pop){e.preventDefault();shut()}};

  /** The marble of one person in the list, and what a screen reader says about it. */
  const cell=(a:Activity,p:Friend,size:number)=>{
    const mine=saving?.a===a.id&&saving.person===p.id&&saving.state!=='failed'?saving:undefined;
    const entry=a.attendance[p.id],value=mine?.value??answerIn(a,p.id),is=pop?.kind==='reply'&&pop.a===a.id&&pop.person===p.id;
    const waits=goa&&a.id==='fri'&&p.id==='aman'&&value==='in'&&(stage==='review'||stage==='asked')||
      plan.proposals.some(x=>x.state==='pending'&&x.item.kind==='attendance'&&x.item.person===p.id&&x.item.activity===a.id)||!!entry?.disputed||!!entry?.reconfirm;
    const state:MarbleState=waits&&value!=='out'?'asked':value??'none';
    const words=entry?.disputed?'two different answers':entry?.reconfirm?'has to answer again':value==='out'?'not going':value==='maybe'?'maybe':value?waits?'going, with a change waiting':'going':'no answer yet';
    return <button type="button" className={'cell'+(is?' is-open':'')} aria-label={p.name+', '+a.title+': '+words} aria-haspopup="dialog" aria-expanded={is}
      onClick={e=>open('reply',a.id,p.id,waits&&goa&&a.id==='fri'&&p.id==='aman'?'out':value,e)}><Marble tone={p.tone} state={state} size={size}/>{mine&&<Ring key={mine.value} done={mine.state==='done'}/>}</button>;
  };
  const planButton=(a:Activity)=>{
    const is=pop?.kind==='plan'&&pop.a===a.id;
    return <button type="button" className="name-btn" aria-haspopup="dialog" aria-expanded={is} onClick={e=>open('plan',a.id,'',undefined,e)}><b>{a.title}<Chevron/></b><small>{whenText(a)}</small></button>;
  };
  /** The share of each person, and the line below it. */
  const eachOf=(a:Activity):[string,string]=>{
    const {all:bills,one,same}=billsOf(plan,a);
    const open=cases(plan).findLast(c=>c.activity===a.id&&c.splits.length&&['asked','waiting'].includes(stageOfCase(c)));
    const total=[...new Set(bills.map(b=>b.currency))].map(c=>money(bills.filter(b=>b.currency===c).reduce((n,b)=>n+b.total,0),c)).join(' + ');
    let note=total?total+' in all':'No bill yet';
    if(a.id==='fri'&&stage&&stage!=='dismissed'&&room){
      if(stage==='review'||stage==='asked'||stage==='waiting'&&!yes)note=cap(most)+' if all agree';
      else if(stage==='waiting')note=yes+' of '+askers.length+' said yes';
      else if(stage==='declined')note='The old shares stay';
      else if(story?.splits.length)note=askers.length?'Agreed by '+everyOf(plan,askers):'Approved by you';
    }else if(open){
      const people=asked(plan,open.splits.map(p=>p.item)),done=people.filter(id=>answerOf(open,id)===true).length;
      note=done?done+' of '+people.length+' said yes':cap(upTo(open.splits[0]!.item.after,open.splits[0]!.item.currency)||'New shares')+' if all agree';
    }
    return [!bills.length?'Nothing':same?cap(upTo(one!.shares,one!.currency)):bills.length>1?bills.length+' bills':'By hand',note];
  };

  const store=(a:string,person:string,value:Answer)=>void save.run(async()=>{
    const mine={a,person,value};
    setSaving({...mine,state:'going'});
    try{
      await write(planURL(plan.id,'attendance'),{revision:plan.revision,activity:a,person,status:answers[value]});
      setSaving({...mine,state:'done'});
      say(who(plan,person)+(value==='maybe'?' may come':value==='out'?' is not going':' is going'),'The agreed shares stay the same.');
      setTimeout(()=>setSaving(now=>now?.state==='done'?undefined:now),1100);
    }catch(e){setSaving({...mine,state:'failed',why:e instanceof RequestError&&e.code!=='network'?e.message:''})}
  });
  const card=pop&&plan.activities[pop.a],person=pop&&all.find(p=>p.id===pop.person);
  const popStyle=pop?{left:pop.left,top:pop.top,right:'auto'}:undefined;
  const heading=(text:string)=><h3 tabIndex={-1} ref={el=>{if(el&&from.current&&!el.dataset.seen){el.dataset.seen='1';el.focus({preventScroll:true})}}}>{text}</h3>;
  const replyCard=()=>{
    if(!card||!person)return null;
    const entry=card.attendance[person.id],value=answerIn(card,person.id),isKey=goa&&card.id==='fri'&&person.id==='aman'&&!!stage,locked=isKey&&gone;
    const {all:bills,one,same}=billsOf(plan,card),others=payers(one?.shares??{}).filter(id=>id!==person.id);
    const shares=!!bills.length&&bills.some(b=>b.shares[person.id]);
    const total=isKey&&after&&room?room.total:one?.total??0,next=same&&others.length?evenly(total,others):{};
    const more=isKey&&after&&room?Math.max(...Object.keys(after).filter(id=>after[id]).map(id=>after[id]!-(room.shares[id]??0))):same?Math.max(0,...others.map(id=>next[id]!-one!.shares[id]!)):0;
    const odd=isKey&&after?!!upTo(after,'INR').startsWith('up'):!!upTo(next,'INR').startsWith('up');
    // The planner never replaces a person's own answer without a second look.
    const own=!locked&&(!!entry?.disputed||!!entry?.reconfirm||entry?.actor===person.id&&!!reply&&reply!==value);
    const sayMore=(ids:string[])=>naming(plan,ids)+(ids.length>1?' would each pay ':' would pay ')+(odd?'up to ':'')+money(more,one?.currency??'INR')+' more.';
    const line=isKey&&stage==='agreed'?askers.length?naming(plan,askers)+' now pay '+most+(askers.length>1?' each.':'.'):'Nobody pays more.':isKey&&stage==='declined'?'The old shares stay.':
      reply!=='out'||!goa&&!bills.length?'Nobody’s share changes.':!bills.length?'Nobody pays more. There is no bill yet.':!shares?'Nobody would pay more.':bills.length>1||!same?'The shares have to be set again.':more<1?'Nobody would pay more.':sayMore(inNameOrder(plan,others));
    const note=isKey&&stage==='agreed'?askers.length?cap(everyOf(plan,askers))+' said yes.':'You approved this yourself.':isKey&&stage==='declined'?needText(plan,story!,'declined')[0].split('.')[0]+'. Aman still has a '+money(room!.shares.aman??0,room!.currency)+' share.':
      locked?'Not going is confirmed. The old shares stay until all three say yes.':!goa&&!bills.length?'There is no bill yet.':reply==='out'&&shares?'They must say yes first. Until then, the old shares stay.':reply==='maybe'?'A maybe still counts in the split.':'The split stays as agreed.';
    const saveReply=()=>{
      if(!reply)return;
      setTried(undefined);shut();
      if(reply===value)say(person.name+(reply==='maybe'?' may come':reply==='out'?' is not going':' is going'),'The agreed shares stay the same.');
      else store(card.id,person.id,reply);
    };
    const effect=!isKey&&!own&&!!reply&&reply!==value&&bills.length>0&&(reply==='in'?bills.some(b=>!b.shares[person.id]):shares);
    return <div className="wi-pop is-card" role="dialog" aria-label={person.name+', '+card.title} style={popStyle}>{heading(person.name+', '+card.title)}<p className="tiny">{whenText(card)}{card.venue||card.destination?', '+(card.venue??card.destination):''}</p>
      {!locked&&<fieldset className="choices"><legend className="sr">Is {person.name} going?</legend>{([['in','Going'],['maybe','Maybe'],['out','Not going']] as const).map(([k,label])=>
        <label className="choice" key={k}><input type="radio" name="reply" checked={reply===k} onChange={()=>setReply(k)}/><Marble tone={person.tone} state={k} size={38}/>{label}</label>)}</fieldset>}
      <p className="pop-say" aria-live="polite">{own?<><b>{entry?.disputed?person.name+' has two different answers.':entry?.reconfirm?'The plan changed after '+person.name+' answered.':person.name+' gave this answer.'}</b><span>Check with {person.name} before you change it.</span></>:<><b><span>{line}</span></b><span>{note}</span></>}</p>
      {isKey&&<a className="btn" style={{width:'100%'}} href="/change">{gone?'Open the change':'See what it changes'}</a>}
      {!locked&&(own?<button type="button" className="btn" style={{width:'100%',marginTop:8}} onClick={()=>instead(<Attendance aid={card.id} person={person.id}/>)}>Settle the answer</button>:
        <button type="button" className={isKey?'btn line':'btn'} style={{width:'100%',marginTop:8}} disabled={!reply||save.busy} onClick={saveReply}>{isKey?'Save the reply only':'Save the reply'}</button>)}
      <div className="acts pop-more">{effect&&<a className="quiet" href={topicPath({reply:{activity:card.id,person:person.id,after:answers[reply!]}})}>See what it changes</a>}
        <button type="button" className="quiet" onClick={()=>instead(<Member p={plan.participants[person.id]!}/>)}>More about {person.name}</button></div></div>;
  };
  const planCard=()=>{
    if(!card)return null;
    const {all:bills,one}=billsOf(plan,card),going=all.filter(p=>['in','maybe'].includes(answerIn(card,p.id)??''));
    const jobs=tasksInOrder(plan).filter(t=>t.activity===card.id).map(t=>{
      const next=plan.proposals.find(p=>p.state==='pending'&&p.item.kind==='task'&&p.item.task===t.id)?.item;
      const until=next?.kind==='task'?next.after:'',owner=t.owner?who(plan,t.owner):'';
      return t.title+': '+(owner?owner+(until?', until '+who(plan,until)+' says yes':card.attendance[t.owner!]?.status==='cancelled'?', who is not going':''):until?who(plan,until)+' is asked':'nobody yet');
    });
    const active=card.id==='fri'&&stage?'/change':(c=>c&&requestPath(c.id))(cases(plan).findLast(c=>c.activity===card.id&&['asked','waiting'].includes(stageOfCase(c))));
    const [href,action]=active?[active,'Open the change']:bills.length?['/costs','See the costs']:['/costs','Add the bill'];
    const rows=[['Where',[card.venue,card.destination].filter((v,i)=>v&&(i===0||!card.venue)).join('')||'Not set yet'],['Bill',one?money(one.total,one.currency)+', paid by '+who(plan,one.payer):bills.length?bills.length+' bills':'No bill yet'],
      ['Each',bills.length?eachOf(card)[0]:'Nothing yet'],['Going',naming(plan,going.map(p=>p.id))||'Nobody'],['Job',jobs.join('. ')||'None']] as const;
    return <div className="wi-pop is-card" role="dialog" aria-label={card.title} style={popStyle}>{heading(card.title)}<p className="tiny">{whenText(card)}</p>
      <dl>{rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd className={k==='Bill'||k==='Each'?'num':undefined}>{v}</dd></div>)}</dl>
      <a className="btn" style={{width:'100%',marginTop:8}} href={href}>{action}</a>
      <div className="acts pop-more"><button type="button" className="quiet" onClick={()=>instead(<ActivityDetails a={card}/>)}>{edit?'Change the details':'All replies'}</button></div></div>;
  };

  const money4=Object.entries(data.balances).flatMap(([code,group])=>all.filter(p=>group[p.id]!==undefined).map(p=>({p,code,value:group[p.id]!})));
  const {trip}=barTrip(plan,hotel,canReviewSample,!sample);
  const dates=longDates(plan);
  const subtitle=[dates,all.length?all.length===1?'one person':all.length<=10?'the '+(['','','two','three','four','five','six','seven','eight','nine','ten'][all.length])+' of you':all.length+' people':''].filter(Boolean).join(', ');
  const first=!all.length?['Who is coming?','Add the people first. Then add the plans they can join.','Add a person',<AddPerson/>] as const:!activities.length?['What is the first plan?','A dinner, a hotel or a ride. Everyone can answer it on their own.','Add a plan',<EditActivity/>] as const:undefined;
  return <>
    <div className="wrap page-head"><div><h1 className="h1" tabIndex={-1} ref={title}>{plan.title}</h1><p className="sub1">{subtitle?cap(subtitle)+'.':'No dates yet.'}</p></div>
      {fits&&<div className="seg" role="group" aria-label="Show the plan as" style={{'--at':shown==='list'?1:0} as object}>
        <button type="button" aria-pressed={shown==='board'} onClick={()=>{setView('board');setPop(undefined)}}>Board</button><button type="button" aria-pressed={shown==='list'} onClick={()=>{setView('list');setTried(undefined)}}>List</button></div>}</div>
    <div className="wrap">
      {first&&edit&&!block&&<section className="do" aria-label="Needs you"><div className="do-row"><div className="do-words"><h2 className="h2">{first[0]}</h2><p className="sub1">{first[1]}</p></div>
        <div className="acts"><button type="button" className="btn" onClick={()=>show(first[3])}>{first[2]}</button></div></div></section>}
      {block&&<section className="do" aria-label="Needs you"><div className="do-row"><div className="do-words">{stage==='review'&&<WhosIn.SayDrop stage={stage} talk={trip.talk??undefined}/>}<h2 className="h2">{block[0]}</h2><p className="sub1">{block[1]}</p></div>
        {stage==='review'?<div className="acts"><a className="btn" href="/change">Review the change</a><button type="button" className="quiet" onClick={()=>{dismissSample();toTitle()}}>Dismiss</button></div>:
          story&&<Votes c={story} all={all} href="/change"/>}</div></section>}
      {lead&&<section className="do" aria-label="Needs you"><div className="do-row"><div className="do-words"><h2 className="h2">{leadCase?needText(plan,leadCase,stageOfCase(leadCase))[0]:lead.text}</h2>
        {leadCase&&<p className="sub1">{needText(plan,leadCase,stageOfCase(leadCase))[1]}</p>}</div>
        {leadCase?<Votes c={leadCase} all={all} href={requestPath(leadCase.id)}/>:<div className="acts">{way(lead)}</div>}</div></section>}
      {!block&&!lead&&calm&&<p className="sub1" role="status">{calm}</p>}
      {rest.length>0&&<ul className="rows needs">{rest.map((x,i)=><NeedRow key={i} text={x.text}>{way(x)}</NeedRow>)}</ul>}
    </div>
    {shown==='board'&&<section aria-label="Who is in" className="came">{boards.map(start=>{
      const some=activities.slice(start,start+size),cut=[start*all.length,(start+some.length)*all.length] as const;
      return <div key={start} className={'table-top'+(some.length===3?'':' is-rows')} style={some.length===3?undefined:{'--r':some.length} as object}><WhosIn.Board key={all.map(p=>p.id).join()+some.map(a=>a.id).join()} plan={now.slice(...cut)}
        onPlan={x=>setTried({key,plan:[...now.slice(0,cut[0]),...x,...now.slice(cut[1])]})} names={all.map(p=>p.name)} tones={all.map(p=>p.tone)} rows={some.map(a=>[a.title,whenShort(a)])}
        prices={cost.slice(start,start+size).map(c=>c.price)} label="Who is in for each plan. Press a name to try it"/></div>;
    })}
      <div className="wrap try"><p aria-live="polite">{lines.join(' ')||'Press a marble to see what it would cost everyone else. It is only a try.'}</p>
        {lines.length>0&&<button type="button" className="quiet" onClick={()=>setTried(undefined)}>{base.includes(0)?'Put it back':'Put everyone back'}</button>}
        {lines.length>0&&tryLink()}</div></section>}
    {shown==='list'&&activities.length>0&&<section className="wrap came" aria-label="Every plan" style={{paddingTop:28}}><div className="spot" ref={spot} onKeyDown={onKey}>
      {all.length<=8&&<div className="only-wide"><table className="grid"><thead><tr><th scope="col" style={{width:all.length>4?'24%':'32%'}}>Plan</th>{all.map(p=><th key={p.id} scope="col" className="mid" style={{width:(all.length>4?60:48)/Math.max(1,all.length)+'%'}}>{p.name}</th>)}<th scope="col" className="end" style={{width:all.length>4?'16%':'20%'}}>Each</th></tr></thead><tbody>
        {activities.map(a=>{const [sum,note]=eachOf(a);return <tr key={a.id}><th scope="row">{planButton(a)}</th>{all.map(p=><td key={p.id} className="mid">{cell(a,p,40)}</td>)}
          <td className="end"><span className="num" style={{fontSize:20,fontWeight:600,letterSpacing:'-.03em'}}>{sum}</span><small>{note}</small></td></tr>})}</tbody></table></div>}
      <ul className={'rows '+(all.length<=8?'only-slimx':'is-crowd')}>{activities.map(a=><li className="slim-plan" key={a.id}><div className="slim-head">{planButton(a)}<span className="num" style={{fontSize:18,fontWeight:600,textAlign:'right'}}>{eachOf(a)[0]}</span></div>
        <ul className={all.length===4?undefined:'is-many'}>{all.map(p=><li key={p.id}>{cell(a,p,44)}<span>{p.name}</span></li>)}</ul></li>)}</ul>
      {saving?.state==='failed'&&<p className="sub1 unsaved" role="alert">That did not save. {saving.why||who(plan,saving.person)+' is still '+({in:'in',maybe:'a maybe',out:'out'} as const)[answerIn(plan.activities[saving.a]!,saving.person)??'in']+'.'} <button type="button" className="quiet" onClick={()=>store(saving.a,saving.person,saving.value)}>Try again</button></p>}
      {pop&&<button type="button" className="shade" tabIndex={-1} aria-label="Close" onClick={shut}/>}
      {pop?.kind==='reply'?replyCard():pop?planCard():null}</div></section>}
    <section className="wrap sect" aria-labelledby="stand"><div style={{display:'flex',flexWrap:'wrap',alignItems:'baseline',justifyContent:'space-between',gap:'8px 24px',marginBottom:22}}><h2 className="h2" id="stand">Who owes what</h2><a className="quiet" href="/costs">See the costs</a></div>
      {money4.length?<ul className="four">{money4.map(({p,code,value})=><li key={code+p.id}><Marble tone={p.tone} size={52}/><span><small>{p.name} {value<0?'owes':value?'gets back':'is even'}</small></span><b className="num"><WhosIn.Roll value={money(Math.abs(value),code)}/></b></li>)}</ul>:
        <p className="sub1">No bills yet. Nobody owes anything.</p>}
      {goa&&(plan.revision>1||stage==='dismissed')&&<StartAgain top={28} after={()=>{setTried(undefined);setView('board');toTop();toTitle()}}/>}</section>
    <section className="wrap sect" aria-labelledby="keep"><h2 className="h2" id="keep">Change the plan</h2>
      <div className="acts plan-more">{edit&&<><button type="button" className="quiet" onClick={()=>show(<EditActivity/>)}>Add a plan</button><button type="button" className="quiet" onClick={()=>show(<AddPerson/>)}>Add a person</button></>}
        {all.length>0&&<button type="button" className="quiet" onClick={()=>show(<Invite/>)}>Invite someone</button>}
        <button type="button" className="quiet" onClick={()=>show(<PeopleWindow/>)}>People</button><button type="button" className="quiet" onClick={()=>show(<JobsWindow/>)}>Jobs</button>
        <button type="button" className="quiet" onClick={()=>show(<PlanHistory/>,{drawer:true})}>History</button><button type="button" className="quiet" onClick={()=>show(<Plans/>)}>My trips</button>
        {hotel&&<button type="button" className="quiet" onClick={()=>show(<SampleChat/>,{drawer:true})}>Sample chat</button>}
        <button type="button" className="quiet" onClick={()=>show(<Account/>)}>Settings</button></div></section>
  </>;
  /** The way from a try to the real change, when exactly one person is tried in one plan. */
  function tryLink(){
    const moved=now.flatMap((v,i)=>v===base[i]?[]:[i]);
    if(moved.length!==1)return null;
    const a=activities[Math.floor(moved[0]!/all.length)]!,p=all[moved[0]!%all.length]!,out=!now[moved[0]!];
    if(goa&&a.id==='fri'&&p.id==='aman')return !gone&&stage!=='dismissed'&&stage?<a className="quiet" href="/change">See what it changes</a>:null;
    return goa&&stage!=='agreed'&&stage!==undefined?null:<a className="quiet" href={topicPath({reply:{activity:a.id,person:p.id,after:out?'cancelled':'confirmed'}})}>See what it changes</a>;
  }
}
/** "15–17 January 2027" */
function longDates(plan:PlanData){
  const days=Object.values(plan.activities).map(a=>a.date).filter((d):d is string=>!!d&&/^\d{4}-\d\d-\d\d$/.test(d)).sort();
  if(!days.length)return '';
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).formatRange(new Date(days[0]!),new Date(days.at(-1)!)).replace(/^(\d+)\s*–\s*(?=\d+ \p{L}+ \d+$)/u,'$1–');
}
/** Who has answered, and the way to the change. */
function Votes({c,all,href}:{c:Case;all:Friend[];href:string}){
  const {plan}=usePlan(),stage=stageOfCase(c),people=asked(plan,c.splits.map(p=>p.item));
  if(!people.length||people.length>6)return <div className="acts"><a className="btn" href={href}>Open the change</a></div>;
  return <div style={{display:'grid',gridTemplateColumns:'minmax(0, 1fr)',gap:18,minWidth:'min(340px, 100%)'}}><ul className="rows">{people.map(id=>{
    const p=all.find(x=>x.id===id),vote=answerOf(c,id),bill=c.splits.find(s=>s.item.required.includes(id))!.item,was=bill.before[id]??0;
    return <li className="row" key={id}><Marble tone={p?.tone??'aman'} state={vote===undefined?'asked':vote?'in':'out'} size={34}/><b>{who(plan,id)}</b>
      <span className="push"><b>{vote===undefined?stage==='asked'?'Not asked yet':stage==='waiting'?'Waiting':'Not needed':vote?'Yes':'No'}</b><br/><span className="tiny num">{money(bill.after[id]??0,bill.currency)}{was?', not '+money(was,bill.currency):' for '+bill.title}</span></span></li>;
  })}</ul><a className="btn" href={href}>Open the change</a></div>;
}
