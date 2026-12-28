import { lazy,Suspense,useEffect,useRef,useState } from 'react';
import { Activity,ArrowRight,ArrowUpFromLine,Bell,CalendarDays,ChevronDown,ChevronRight,CircleCheck,CircleX,ClipboardCheck,Clock3,Coins,History,LayoutGrid,MapPin,MessageCircle,MessagesSquare,ShieldCheck,Sparkles,UserPlus,Users,Wallet,type LucideIcon } from 'lucide-react';
import { dates,money,pending,people,planURL,schedule,statuses,todo,type Simulation,type Todo } from '../api.js';
import { Avatar,AvatarGroup,Button,Caption,DialogTitle,Empty,ErrorLine,IconButton,Loading,Message,PanelTitle,RowLink,Tag,sections,useKeptFocus,usePlan,useResource } from '../ui.js';
import { Account,AddPerson,Invite,Plans } from './manage.js';
import { DecisionDetails,DecisionList,Review } from './decisions.js';
import { BillDetails,ExpenseSummary,Ledger } from './expenses.js';
import { ActivityDetails,Assign,Attendance,Itinerary,Member,People,Tasks } from './itinerary.js';
import { PlanHistory,Planner } from './assistant.js';
import { Spans } from './traces.js';

const ImportFlow=lazy(()=>import('./imports.js'));
const hotelChanges=[{kind:'attendance' as const,person:'aman',activity:'fri',after:'cancelled' as const}];
function reviewHotel(text:string){
  return <Review changes={hotelChanges} reason="Aman will join on Saturday instead of Friday." sourceText={'Aman · “'+text+'”'} hotel proof={[{app:'whatsapp',ref:'sample_goa_r3',batch:'sample_goa'}]}/>;
}

export function HotelSource(){
  const {hotel,show,canReviewSample}=usePlan();
  const [debug,setDebug]=useState(false);
  if(!hotel)return <DialogTitle>No example available</DialogTitle>;
  const pivot=hotel.messages.find(m=>m.id==='r3')!;
  return <div className="col">
    <DialogTitle lead="Five fictional messages from the Goa group. The saved Claude response is checked against the planning rules each time.">Source conversation</DialogTitle>
    <div className="messages">{hotel.messages.map(m=><div className={'bubble'+(m.id===pivot.id?' pivot':'')} key={m.id}>
      <div className="inline"><Avatar name={m.author} size="xs"/><b>{m.author}</b>{m.id===pivot.id&&<Tag tone="green">Change of plan</Tag>}</div>
      {m.replyTo&&<small>↳ {hotel.messages.find(parent=>parent.id===m.replyTo)?.text}</small>}
      <p>{m.text}</p></div>)}</div>
    <Button size="sm" onClick={()=>setDebug(!debug)}><Activity size={16}/>{debug?'Hide':'Inspect'} recorded Sentry trace <ChevronDown size={16}/></Button>
    {debug&&<Spans recording={hotel.recording}/>}
    {canReviewSample&&<Button tone="primary" onClick={()=>show(reviewHotel(pivot.text),{wide:true,stack:true})}>Review changes <ArrowRight size={15}/></Button>}
  </div>;
}
function Updates(){
  const {plan,show,hotel,dismissSample,query}=usePlan();
  const {data,error,retry}=useResource(String(plan.revision),s=>
    query<Simulation>(planURL(plan.id,'simulate'),{revision:plan.revision,changes:hotelChanges},s));
  const text=hotel?.messages.find(m=>m.id==='r3')?.text;
  const split=data?.items.map(row=>row.item).find(item=>item.kind==='split'&&item.expense==='room');
  const before=statuses(plan.activities.fri!);
  const after=before-1;
  const amounts=split&&split.kind==='split'?Object.values(split.after):[];
  const totals=split&&split.kind==='split'?Object.values(split.before):[];
  const each=amounts.length>0&&new Set(amounts).size===1&&new Set(totals).size===1&&amounts[0]!>totals[0]!;
  return <section className="card col updates">
    <PanelTitle title={<><span className="spark-icon"><Sparkles size={20}/></span>Needs review <span className="counter">1</span></>}
      end={<Button size="sm" tone="plain" onClick={()=>show(<HotelSource/>,{drawer:true})}><MessageCircle size={15}/>View chat <ChevronRight size={14}/></Button>}/>
    <div className="story">
      <div className="chat-meta"><Avatar name="Aman" size="md"/>
        <div className="grow"><div className="inline"><b>Aman</b><span className="source-app">WhatsApp</span></div><p>“{text}”</p></div></div>
      <h3>Aman will join on Saturday instead of Friday</h3>
      {data&&<p className="impact-copy">{each?'With one fewer guest, the Friday hotel share would go up by '+money(amounts[0]!-totals[0]!,plan.expenses.room!.currency)+' per person.':'Only the Friday stay changes. Review the impact before updating the plan.'}</p>}
      <ErrorLine message={error} retry={retry}/>
      {data&&<div className="impact">
        <div><span><Users size={16}/>Friday guests</span><b><s>{before}</s><ArrowRight size={16}/>{after}</b></div>
        {each&&split?.kind==='split'?<div><span><Wallet size={16}/>Per person</span><b><s>{money(totals[0]!,split.currency)}</s><ArrowRight size={16}/>{money(amounts[0]!,split.currency)}</b></div>:
        <div><span><Coins size={16}/>Expense changes</span><b>{data.items.filter(i=>i.item.kind==='split').length}</b></div>}
        <div><span><ShieldCheck size={16}/>Cost approvals</span><b>{split?.required.length??0}<span>needed</span></b></div>
      </div>}
      {!data&&!error&&<Loading label="Checking costs…"/>}
      <div className="story-actions"><Button tone="primary" disabled={!text||!data} onClick={()=>show(reviewHotel(text!),{wide:true})}>Review changes <ArrowRight size={17}/></Button>
        <Button tone="plain" onClick={dismissSample}>Dismiss</Button></div>
    </div>
  </section>;
}

const kinds:Record<Todo['kind'],[string,LucideIcon]>={
  conflict:['Conflicting replies',Users],reconfirm:['Needs a fresh confirmation',CalendarDays],approval:['Waiting for a decision',ShieldCheck],
  closed:['Not agreed',CircleX],share:['Share to review',Wallet],guest:['Guest to check',Users],owner:['Needs an owner',ClipboardCheck],
  question:['Waiting for an answer',MessageCircle],payment:['Waiting for a receipt',Coins],reply:['Waiting for replies',Clock3],
};
/** Each open point leads to the place where it can be settled. */
function TodoRows({items}:{items:Todo[]}){
  const {plan,show,visit}=usePlan();
  const open=(x:Todo)=>{
    const person=x.people[0]!;
    if(x.kind==='payment')visit('Expenses');
    else if(x.kind==='question')show(<Member p={plan.participants[person]!}/>);
    else if(x.kind==='owner')show(<Assign task={plan.tasks[x.task!]!}/>);
    else if(x.kind==='share')show(<BillDetails bill={plan.expenses[x.expense!]!}/>);
    else if(x.proposal)show(<DecisionDetails id={x.proposal}/>);
    else if(x.people.length>1&&x.kind!=='guest')show(<ActivityDetails a={plan.activities[x.activity!]!}/>);
    else show(<Attendance person={person} aid={x.activity!}/>);
  };
  return <div className="rows">{items.map((x,i)=>{
    const [title,Icon]=kinds[x.kind];
    return <RowLink key={i} icon={Icon} title={title} detail={x.text} onClick={()=>open(x)}/>;
  })}</div>;
}
function Notifications(){
  const {plan,visit,sample,canReviewSample,show}=usePlan();
  const items=todo(plan);
  return <div className="col"><DialogTitle>Updates</DialogTitle>
    {!sample&&!items.length&&<Empty icon={CircleCheck} title="You’re up to date">New requests, missing answers and conflicting replies will show up here.</Empty>}
    {sample&&<div className="rows"><RowLink icon={MessagesSquare} title="Aman changed his plans" detail="Review the Friday hotel split" onClick={()=>visit('Overview')}/></div>}
    {canReviewSample&&!sample&&<div className="rows"><RowLink icon={MessagesSquare} title="Aman changed his plans" detail="Dismissed. Open the chat to review it" onClick={()=>show(<HotelSource/>,{drawer:true})}/></div>}
    <TodoRows items={items}/>
    <Button onClick={()=>show(<PlanHistory/>,{drawer:true})}><History size={16}/>Plan history</Button>
  </div>;
}
function Ready({items,total}:{items:Todo[];total:number}){
  const {show,hotel}=usePlan();
  if(items.length)return <section className="card col">
    <PanelTitle title={items.every(x=>x.kind==='reply')?'Waiting for replies':'To check'} end={items.length>4?
      <Button tone="plain" size="sm" onClick={()=>show(<Notifications/>,{drawer:true})}>View all {total} <ChevronRight size={14}/></Button>:<Tag tone="amber">{items.length}</Tag>}/>
    <TodoRows items={items.slice(0,4)}/>
  </section>;
  return <section className="card col"><PanelTitle title={<><CircleCheck size={21}/>Up to date</>}/><p>There are no pending decisions. Ask about the plan or preview a change.</p>
    <div className="actions left"><Button onClick={()=>show(<Planner full/>)}><Sparkles size={16}/>Try a what-if</Button>
    {hotel&&<Button onClick={()=>show(<HotelSource/>,{drawer:true})}>View chat</Button>}</div></section>;
}
let visited=false;
export function Organizer(){
  const page=useRef<HTMLElement>(null);
  const keep=useKeptFocus(page);
  useEffect(()=>{
    // Another plan replaces the whole page, also the button that opened it.
    if(visited&&document.activeElement===document.body)page.current?.focus({preventScroll:true});
    visited=true;
  },[]);
  const {plan,section,visit,show,config,sample,canReviewSample,trace,hotel,intent,settled}=usePlan();
  const everyone=people(plan);
  const activities=schedule(plan);
  const place=activities.find(a=>a.destination)?.destination;
  const count=pending(plan).length;
  const items=todo(plan);
  // Missing replies are normal while the group answers. They are listed, but do not raise the bell.
  const alert=sample||items.some(x=>x.kind!=='reply');
  // Pending decisions have a list of their own next to these.
  const open=items.filter(x=>x.kind!=='approval');
  const openHistory=()=>show(<PlanHistory/>,{drawer:true});
  const openImport=()=>config.mode==='public'?show(<HotelSource/>,{drawer:true}):
    show(<Suspense fallback={<Loading label="Opening the importer…"/>}><ImportFlow/></Suspense>,{wide:true});
  // A link such as "Add a chat" leads here and opens its window.
  useEffect(()=>{
    if(!intent)return;
    settled();
    if(intent==='import')openImport();
    else if(canReviewSample&&hotel)show(reviewHotel(hotel.messages.find(m=>m.id==='r3')!.text),{wide:true});
    else visit('Decisions');
  },[intent]);
  return <>
    <div className="topbar tools"><div className="nav-inner">
      <nav aria-label="Workspace" className="workspace-nav">
        <button aria-current="page" onClick={()=>show(<Plans/>)}><LayoutGrid size={17}/>My plans</button>
        <button onClick={openHistory}><History size={18}/>History</button>
        <button onClick={trace}><Activity size={18}/>Trace lab</button>
      </nav>
      <div className="nav-actions">
        <button className="mode" onClick={()=>show(<Account/>)}><span/>{config.mode==='local'?'Local demo':plan.demo?'Demo':'Connected'}</button>
        <IconButton className={alert?'bell active':'bell'} label={alert?'Updates available':'Updates'} icon={Bell} onClick={()=>show(<Notifications/>,{drawer:true})}/>
        <button className="profile" aria-label="Workspace settings" onClick={()=>show(<Account/>)}><Avatar name="Organizer"/><ChevronDown size={15}/></button>
      </div>
    </div></div>
    <div className="shell" onFocus={keep}>
      <div className={'cover'+(hotel||plan.activities.fri?.destination==='Goa'?'':' custom')}>
        <div className="cover-copy">
          <h1><button onClick={()=>show(<Plans/>,{wide:false})} title="Switch plans">{plan.title}<ChevronDown size={22}/></button></h1>
          <div className="details">
            <span><CalendarDays size={17}/>{dates(plan)}</span>
            {place&&<span><MapPin size={17}/>{place==='Goa'?'Goa, India':place}</span>}
          </div>
          <div className="cover-actions">
            {!!everyone.length&&<button className="inline" onClick={()=>visit('People')}>
              <AvatarGroup names={everyone.map(p=>p.name)} limit={4}/>
              <b>{everyone.length} {everyone.length===1?'person':'people'}</b>
            </button>}
            <Button size="sm" onClick={()=>show(everyone.length?<Invite/>:<AddPerson/>)}><UserPlus size={15}/>{everyone.length?'Invite':'Add people'}</Button>
          </div>
        </div>
      </div>
      <div className="plan-nav">
        <nav aria-label="Plan sections">
          {sections.map(s=><button key={s} aria-current={section===s?'page':undefined} onClick={()=>visit(s)}>{s}{s==='Decisions'&&count>0&&<span className="counter">{count}</span>}</button>)}
        </nav>
        <div className="actions">
          <Button className="compact-ask" onClick={()=>show(<Planner full/>)}><Sparkles size={16}/>Ask planner</Button>
          <Button className="import" tone="ink" disabled={config.mode==='public'&&!hotel} onClick={openImport}>
            {config.mode==='public'?<><MessageCircle size={16}/>Sample chat</>:<><ArrowUpFromLine size={17}/>Import chat</>}</Button>
        </div>
      </div>
      <section className="dashboard" aria-label={section} ref={page} tabIndex={-1}>
        {section==='Overview'?<>
          <div className="stack primary-stack">
            {sample&&<Updates/>}
            {count>0&&<DecisionList compact/>}
            {(open.length>0||!sample&&!count&&activities.length>0&&everyone.length>0)&&<Ready items={open} total={items.length+Number(sample)}/>}
            <Itinerary compact/>
            {activities.length>0&&<Tasks/>}
          </div>
          <aside className="stack"><People compact/><ExpenseSummary compact/><Planner/></aside>
        </>:section==='Itinerary'?<><div className="stack"><Itinerary/>{activities.length>0&&<Tasks/>}</div><aside className="stack"><Planner/><People compact/></aside></>:
          section==='People'?<><People/><aside className="stack"><Planner/>{count>0&&<DecisionList compact/>}</aside></>:
          section==='Expenses'?<><div className="stack"><ExpenseSummary/>{count>0&&<DecisionList compact/>}<Planner/></div><Ledger/></>:
          <><DecisionList/><aside className="stack"><Planner/><ExpenseSummary compact/></aside></>}
      </section>
      <footer><button onClick={openHistory}><History size={15}/>Version {plan.revision} · Plan history</button><button onClick={trace}><Activity size={15}/>Explore Sentry traces <ArrowRight size={14}/></button></footer>
    </div>
  </>;
}
