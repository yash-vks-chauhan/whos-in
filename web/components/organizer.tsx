import { lazy,Suspense,useState } from 'react';
import { Activity,ArrowRight,ArrowUpFromLine,Bell,CalendarDays,Check,ChevronDown,ChevronRight,CircleCheck,Clock3,Coins,FlaskConical,FolderOpen,History,Inbox,LayoutGrid,Link2,MapPin,MessageCircle,MessagesSquare,Plus,RefreshCw,Settings,ShieldCheck,Sparkles,Upload,UserPlus,Users,Wallet } from 'lucide-react';
import { dates,money,pending,planURL,schedule,statuses,who,type Simulation } from '../api.js';
import { Avatar,AvatarGroup,Brand,Button,Caption,DialogTitle,Empty,ErrorLine,IconButton,Loading,Message,PanelTitle,RowLink,Tag,sections,usePlan,useResource } from '../ui.js';
import { Account,AddPerson,Invite,Plans } from './manage.js';
import { DecisionList,Review } from './decisions.js';
import { ExpenseSummary,Ledger } from './expenses.js';
import { Attendance,Itinerary,People,Tasks } from './itinerary.js';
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
    {canReviewSample&&<Button tone="primary" onClick={()=>show(reviewHotel(pivot.text),{wide:true})}>Review changes <ArrowRight size={15}/></Button>}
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

function Notifications(){
  const {plan,visit,sample,show}=usePlan();
  const open=pending(plan);
  const conflicts=schedule(plan).flatMap(a=>Object.entries(a.attendance).filter(([,r])=>r.disputed||r.reconfirm).map(([id])=>({a,id})));
  return <div className="col"><DialogTitle>Updates</DialogTitle>
    {!sample&&!open.length&&!conflicts.length&&<Empty icon={CircleCheck} title="You’re up to date">New requests and conflicting replies will show up here.</Empty>}
    <div className="rows">
      {sample&&<RowLink icon={MessagesSquare} title="Aman changed his plans" detail="Review the Friday hotel split" onClick={()=>visit('Overview')}/>}
      {open.length>0&&<RowLink icon={ShieldCheck} title={open.length+' pending decision'+(open.length===1?'':'s')} onClick={()=>visit('Decisions')}/>}
      {conflicts.map(({a,id})=><RowLink key={a.id+id} icon={Users} title={who(plan,id)+' · '+a.title} detail={a.attendance[id]?.disputed?'Resolve replies':'Needs confirmation'} onClick={()=>show(<Attendance person={id} aid={a.id}/>)}/>)}
    </div>
    <Button onClick={()=>show(<PlanHistory/>,{drawer:true})}><History size={16}/>Plan history</Button>
  </div>;
}
function Ready(){
  const {show,plan,config,hotel}=usePlan();
  const conflicts=schedule(plan).flatMap(a=>Object.entries(a.attendance).filter(([,r])=>r.disputed||r.reconfirm).map(([id])=>({a,id})));
  return <section className="card col">
    {conflicts.length?<><PanelTitle title="Replies to check" end={<Tag tone="amber">{conflicts.length}</Tag>}/>
      <div className="rows">{conflicts.map(({a,id})=><RowLink key={a.id+id} icon={Users} title={who(plan,id)+' · '+a.title} detail={a.attendance[id]?.disputed?'Conflicting replies':'Needs a fresh confirmation'} onClick={()=>show(<Attendance person={id} aid={a.id}/>)}/>)}</div></>:
      <><PanelTitle title={<><CircleCheck size={21}/>Up to date</>}/><p>There are no pending decisions. Ask about the plan or preview a change.</p>
      <div className="actions left"><Button onClick={()=>show(<Planner full/>)}><Sparkles size={16}/>Try a what-if</Button>
      {hotel&&<Button onClick={()=>show(<HotelSource/>,{drawer:true})}>View chat</Button>}</div></>}
  </section>;
}
export function Organizer(){
  const {plan,section,visit,show,config,sample,trace,hotel}=usePlan();
  const people=Object.values(plan.participants);
  const activities=schedule(plan);
  const place=activities.find(a=>a.destination)?.destination;
  const count=pending(plan).length;
  const alert=sample||count>0||activities.some(a=>Object.values(a.attendance).some(r=>r.disputed||r.reconfirm));
  const openHistory=()=>show(<PlanHistory/>,{drawer:true});
  const openImport=()=>config.mode==='public'?show(<HotelSource/>,{drawer:true}):
    show(<Suspense fallback={<Loading label="Opening the importer…"/>}><ImportFlow/></Suspense>,{wide:true});
  return <>
    <a className="skip" href="#content">Skip to plan</a>
    <header className="topbar"><div className="nav-inner">
      <Brand onClick={()=>visit('Overview')}/>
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
    </div></header>
    <main id="content" className="shell">
      <div className={'cover'+(hotel||plan.activities.fri?.destination==='Goa'?'':' custom')}>
        <div className="cover-copy">
          <h1><button onClick={()=>show(<Plans/>,{wide:false})} title="Switch plans">{plan.title}<ChevronDown size={22}/></button></h1>
          <div className="details">
            <span><CalendarDays size={17}/>{dates(plan)}</span>
            {place&&<span><MapPin size={17}/>{place==='Goa'?'Goa, India':place}</span>}
          </div>
          <div className="cover-actions">
            {!!people.length&&<button className="inline" onClick={()=>visit('People')}>
              <AvatarGroup names={people.map(p=>p.name)} limit={4}/>
              <b>{people.length} {people.length===1?'person':'people'}</b>
            </button>}
            <Button size="sm" onClick={()=>show(people.length?<Invite/>:<AddPerson/>)}><UserPlus size={15}/>{people.length?'Invite':'Add people'}</Button>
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
      <section className="dashboard" aria-label={section}>
        {section==='Overview'?<>
          <div className="stack primary-stack">
            {sample&&<Updates/>}
            {count>0&&<DecisionList compact/>}
            {!sample&&!count&&activities.length>0&&people.length>0&&<Ready/>}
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
    </main>
  </>;
}
