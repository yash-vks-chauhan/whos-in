import { useState } from 'react';
import { ArrowRight,BedDouble,CalendarDays,CarFront,Check,ChevronRight,ClipboardCheck,Clock3,MapPin,MessageCircle,MoreHorizontal,Pencil,Plus,Search,Send,UserPlus,Users,Utensils } from 'lucide-react';
import { displayDate,displayTime,planURL,schedule,statuses,statusLabel,uuid,who,type Activity,type Person } from '../api.js';
import type { RSVP,Task } from '../../src/domain/plan.js';
import { Avatar,AvatarGroup,Button,Caption,DialogTitle,Empty,ErrorLine,IconButton,Message,PanelTitle,RowLink,Tag,useAction,usePlan } from '../ui.js';
import { AddPerson,Contact,Invite } from './manage.js';
import { Review } from './decisions.js';

export function EditActivity({activity:a}:{activity?:Activity}){
  const {plan,write,close,notify}=usePlan();
  const [title,setTitle]=useState(a?.title??'');
  const [date,setDate]=useState(a?.date??'');
  const [time,setTime]=useState(a?.time??'');
  const [venue,setVenue]=useState(a?.venue??'');
  const [place,setPlace]=useState(a?.destination??'');
  const action=useAction();
  const values={title:title.trim(),date:date||undefined,time:time||undefined,venue:venue.trim()||undefined,destination:place.trim()||undefined};
  const changed=Object.entries(values).filter(([k,v])=>v!==a?.[k as keyof Activity]);
  const removed=changed.some(([,v])=>!v);
  const update=Object.fromEntries(changed);
  const submit=async()=>{
    await write(planURL(plan.id,a?'schedule':'activities'),{revision:plan.revision,...(a?{activity:a.id,update}:{activity:{id:uuid(),...values}})});
    close();notify(a?'Activity updated.':'Activity added.');
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead={'Times use '+plan.zone.replaceAll('_',' ')+'.'}>{a?'Edit activity':'Add an activity'}</DialogTitle>
    <label>Activity name<input data-focus value={title} required maxLength={120} placeholder="Sunset dinner" onChange={e=>setTitle(e.target.value)}/></label>
    <div className="form-grid"><label>Date<input type={a?.date&&!/^\d{4}-\d\d-\d\d$/.test(a.date)?'text':'date'} value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label>Time<input type={a?.time&&!/^\d\d:\d\d$/.test(a.time)?'text':'time'} value={time} onChange={e=>setTime(e.target.value)}/></label></div>
    <label>Venue<input value={venue} maxLength={120} placeholder="Meeting point or address" onChange={e=>setVenue(e.target.value)}/></label>
    <label>Destination<input value={place} maxLength={120} placeholder="City or region" onChange={e=>setPlace(e.target.value)}/></label>
    {a&&changed.some(([k])=>k!=='title')&&<Message warning>Existing confirmations will move to “Maybe” until each person confirms the new details. Related pending requests will expire.</Message>}
    <ErrorLine message={removed?'Replace existing details with a new value such as “To decide”.':action.error}/>
    <Button busy={action.busy} disabled={!title.trim()||removed||!changed.length} tone="primary" type="submit">{a?'Save changes':'Add activity'}</Button>
  </form>;
}

export function Attendance({aid,person}:{aid:string;person:string}){
  const {plan,write,close,notify,show,config}=usePlan();
  const a=plan.activities[aid]!;
  const entry=a.attendance[person];
  const [status,setStatus]=useState<RSVP|''>(entry?.disputed??(entry?.reconfirm?'':entry?.status)??'');
  const action=useAction();
  const direct=async()=>{
    await write(planURL(plan.id,'attendance'),{revision:plan.revision,activity:a.id,person,status,...(entry?.disputed?{resolve:true}:{})});
    close();notify(entry?.disputed?'Attendance resolved.':'Reply recorded.');
  };
  const changed=!!status&&(status!==entry?.status||!!entry?.disputed||entry?.reconfirm);
  return <div className="col">
    <DialogTitle mark={<Avatar name={who(plan,person)} size="lg"/>} lead={a.title+' · '+([displayDate(a.date),displayTime(a.time)].filter(Boolean).join(', ')||'No date yet')}>{who(plan,person)}</DialogTitle>
    {entry?.disputed&&<Message warning>Two replies conflict. {who(plan,entry.actor)} recorded “{statusLabel[entry.status]}”. The other reply was “{statusLabel[entry.disputed]}”. Check with the participant before resolving this.</Message>}
    {entry?.reconfirm&&<Message warning>The schedule changed. Get fresh confirmation.</Message>}
    <div className="segmented" role="group" aria-label="Attendance">
      {(['confirmed','tentative','cancelled'] as const).map(s=><button key={s} aria-pressed={s===status} onClick={()=>setStatus(s)}>{statusLabel[s]}</button>)}
    </div>
    {!entry?.disputed&&<Caption>Preview a reply to see any new cost split. Saving an RSVP directly leaves agreed expenses untouched.</Caption>}
    <ErrorLine message={action.error}/>
    {config.mode!=='public'&&<Button busy={action.busy} disabled={!changed} tone={entry?.disputed?'primary':'outline'} onClick={()=>action.run(direct)}>{entry?.disputed?'Resolve conflicting replies':'Save RSVP only'}</Button>}
    {!entry?.disputed&&<Button disabled={!changed||status===entry?.status} tone="primary" onClick={()=>status&&show(<Review changes={[{kind:'attendance',person,activity:aid,after:status}]} reason={'Attendance update for '+a.title}/>,{wide:true})}>Preview impact <ArrowRight size={17}/></Button>}
    <Button tone="plain" onClick={()=>show(<Invite initial={person}/>)}>Create a private link</Button>
  </div>;
}
function Member({p}:{p:Person}){
  const {plan,show,config}=usePlan();
  return <div className="col">
    <DialogTitle mark={<Avatar name={p.name} size="lg"/>} lead={p.host?'Guest of '+who(plan,p.host):p.preference??'Choose an activity to review or change this person’s reply.'}>{p.name}</DialogTitle>
    <div className="rows">{schedule(plan).map(a=><RowLink key={a.id} title={a.title} detail={displayDate(a.date)} onClick={()=>show(<Attendance aid={a.id} person={p.id}/>)}><RsvpTag a={a} id={p.id}/></RowLink>)}</div>
    {plan.questions.filter(q=>q.person===p.id).map(q=><div className="reply-row" key={q.id}><b>{q.question}</b><Caption>{q.answer??'Waiting for a reply'}</Caption></div>)}
    <Button tone="primary" onClick={()=>show(<Invite initial={p.id}/>)}>Personal link</Button>
    {config.mode!=='public'&&<Button onClick={()=>show(<AskPerson person={p.id}/>)}>Ask a question</Button>}
    {p.host&&<Button onClick={()=>show(<AddPerson guest={p.id}/>)}>Name this guest</Button>}
    {!plan.demo&&<Button onClick={()=>show(<Contact person={p.id}/>)}>Verification email</Button>}
  </div>;
}
function AskPerson({person}:{person:string}){
  const {plan,write,notify,show}=usePlan();
  const [question,setQuestion]=useState('');
  const action=useAction();
  return <form className="col" onSubmit={e=>action.run(async()=>{
    await write(planURL(plan.id,'questions'),{revision:plan.revision,person,id:uuid(),question});
    show(<Invite initial={person} initialScope="routine"/>);notify('Question saved for their personal page.');
  },e)}><DialogTitle lead="This will appear on their personal page. No message will be sent.">Ask {who(plan,person)}</DialogTitle>
    <label>Your question<textarea data-focus maxLength={120} rows={3} required value={question} onChange={e=>setQuestion(e.target.value)}/></label>
    <ErrorLine message={action.error}/><Button type="submit" tone="primary" busy={action.busy} disabled={!question.trim()}>Save question</Button></form>;
}
function RsvpTag({a,id}:{a:Activity;id:string}){
  const row=a.attendance[id];
  if(!row)return <Tag>No reply</Tag>;
  if(row.disputed)return <Tag tone="coral">Conflict</Tag>;
  if(row.reconfirm)return <Tag tone="amber">Reconfirm</Tag>;
  return <Tag tone={row.status==='confirmed'?'green':row.status==='cancelled'?'grey':'amber'}>{row.status==='confirmed'&&<Check size={12}/>}{statusLabel[row.status]}</Tag>;
}
export function People({compact=false}:{compact?:boolean}){
  const {plan,show,config,visit}=usePlan();
  const activities=schedule(plan);
  const [aid,setAid]=useState(activities[0]?.id??'');
  const a=plan.activities[aid];
  const [search,setSearch]=useState('');
  const people=Object.values(plan.participants).filter(p=>p.name.toLowerCase().includes(search.toLowerCase()));
  const all=Object.values(plan.participants);
  return <section className={'card col people'+(compact?' compact':'')}>
    <PanelTitle title={compact?'Who’s in?':'People'} end={compact?<Button tone="plain" size="sm" onClick={()=>visit('People')}>View all <ChevronRight size={14}/></Button>:
      <div className="actions">{config.mode!=='public'&&<Button size="sm" onClick={()=>show(<AddPerson/>)}><Plus size={15}/>Add person</Button>}
      {all.length>0&&<Button size="sm" tone="ink" onClick={()=>show(<Invite/>)}><UserPlus size={16}/>Invite</Button>}</div>}/>
    {all.length>0?<><div className="row roster-tools">
      {!!activities.length&&<select className="compact-select" value={aid} aria-label="Activity for attendance" onChange={e=>setAid(e.target.value)}>
        {activities.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select>}
      {a&&<span className="count-label">{statuses(a)} of {all.length} going</span>}
      {!compact&&<label className="search"><Search size={17}/><input type="search" aria-label="Find a person" placeholder="Find someone" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
    </div>
    <div className="rows">{people.slice(0,compact?5:undefined).map(p=><div key={p.id} className="person">
      <button className="inline grow" onClick={()=>show(<Member p={p}/>)}><Avatar name={p.name}/><span>
        <b>{p.name}</b>{!compact&&(p.preference||p.host)&&<small>{p.host?'Guest of '+who(plan,p.host):p.preference}</small>}</span></button>
      {a&&<button onClick={()=>show(<Attendance aid={a.id} person={p.id}/>)}><RsvpTag id={p.id} a={a}/><span className="visually-hidden"> · Review {p.name} for {a.title}</span></button>}
      {!compact&&<IconButton label={'Manage '+p.name} icon={MoreHorizontal} onClick={()=>show(<Member p={p}/>)}/>}
    </div>)}</div>
    {!people.length&&<Caption>No names match your search.</Caption>}
    {compact&&all.length>5&&<Button size="sm" onClick={()=>visit('People')}>See all {all.length} people</Button>}
    </>:<Empty icon={Users} title="Who’s coming?" action={<Button onClick={()=>show(<AddPerson/>)}>Add a person</Button>}>Add people before you collect replies.</Empty>}
  </section>;
}
function NewTask({aid}:{aid?:string}){
  const {plan,write,notify,close}=usePlan();
  const [activity,setActivity]=useState(aid??schedule(plan)[0]!.id);
  const [title,setTitle]=useState('');
  const [due,setDue]=useState('');
  const action=useAction();
  return <form className="col" onSubmit={e=>action.run(async()=>{
    await write(planURL(plan.id,'tasks'),{revision:plan.revision,id:uuid(),title,due:due||undefined,activity});
    close();notify('Task created. Choose a person to take it on.');
  },e)}><DialogTitle lead="The person you ask must accept the task before it changes hands.">Add a task</DialogTitle>
    <label>Task<input required data-focus placeholder="Reserve a table" value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></label>
    <label>Activity<select value={activity} onChange={e=>setActivity(e.target.value)}>{schedule(plan).map(a=><option value={a.id} key={a.id}>{a.title}</option>)}</select></label>
    <label>Due date<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
    <ErrorLine message={action.error}/><Button tone="primary" busy={action.busy} type="submit" disabled={!title.trim()}>Add task</Button>
  </form>;
}
function Assign({task}:{task:Task}){
  const {plan,show}=usePlan();
  const [next,setNext]=useState('');
  const a=plan.activities[task.activity]!;
  return <div className="col"><DialogTitle lead={a.title+' · '+(task.owner?'Assigned to '+who(plan,task.owner):'Unassigned')}>{task.title}</DialogTitle>
    <label>Ask someone to take it on<select value={next} onChange={e=>setNext(e.target.value)}><option value="">Choose a person</option>
      {Object.values(plan.participants).filter(p=>!p.host&&p.id!==task.owner).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {next&&a.attendance[next]?.status!=='confirmed'&&<Message warning>{who(plan,next)} has not confirmed this activity.</Message>}
    <Button tone="primary" disabled={!next} onClick={()=>show(<Review changes={[{kind:'task',task:task.id,after:next}]} reason={'New owner for '+task.title}/>,{wide:true})}>Preview task request</Button>
  </div>;
}
export function Tasks(){
  const {plan,config,show}=usePlan();
  const tasks=Object.values(plan.tasks);
  return <section className="card col"><PanelTitle title="Tasks" end={config.mode!=='public'&&<Button size="sm" onClick={()=>show(<NewTask/>)}><Plus size={15}/>Add task</Button>}/>
    {tasks.length?<div className="rows">{tasks.map(t=><RowLink key={t.id} title={t.title} icon={ClipboardCheck} detail={[plan.activities[t.activity]?.title,who(plan,t.owner),displayDate(t.due)].filter(Boolean).join(' · ')} onClick={()=>show(<Assign task={t}/>)}>
      {t.owner&&<Avatar name={who(plan,t.owner)} size="sm"/>}</RowLink>)}</div>:<Caption>No tasks yet. Add one to ask for a volunteer.</Caption>}</section>;
}
function ActivityDetails({a}:{a:Activity}){
  const {plan,config,show}=usePlan();
  return <div className="col">
    <DialogTitle lead={[displayDate(a.date),displayTime(a.time),a.venue,a.destination].filter(Boolean).join(' · ')||'Details to follow'}>{a.title}</DialogTitle>
    <div className="row"><b>Replies</b><Caption>{statuses(a)} going</Caption></div>
    <div className="rows">{Object.values(plan.participants).map(p=><RowLink key={p.id} onClick={()=>show(<Attendance aid={a.id} person={p.id}/>)} title={p.name}><RsvpTag a={a} id={p.id}/></RowLink>)}</div>
    {!Object.keys(plan.participants).length&&<Button onClick={()=>show(<AddPerson/>)}>Add people</Button>}
    {config.mode!=='public'&&<div className="actions"><Button onClick={()=>show(<NewTask aid={a.id}/>)}><Plus size={15}/>Add task</Button><Button tone="primary" onClick={()=>show(<EditActivity activity={a}/>)}><Pencil size={15}/>Edit activity</Button></div>}
  </div>;
}
export function Itinerary({compact=false}:{compact?:boolean}){
  const {plan,config,show,visit}=usePlan();
  const activities=schedule(plan);
  return <section className="card col itinerary">
    <PanelTitle title="Itinerary" end={compact&&activities.length?<Button tone="plain" size="sm" onClick={()=>visit('Itinerary')}>View all <ChevronRight size={15}/></Button>:config.mode!=='public'&&<Button size="sm" onClick={()=>show(<EditActivity/>)}><Plus size={16}/>Add activity</Button>}/>
    {!activities.length&&<Empty icon={CalendarDays} title="Set a time and place">Add your first activity to collect replies and share costs.</Empty>}
    <div className="rows">{activities.slice(0,compact?3:undefined).map(a=>{
      const Icon=/cab|ride|taxi|car\b/i.test(a.title)?CarFront:/hotel|stay|room|check.in/i.test(a.title)?BedDouble:/dinner|lunch|breakfast|brunch/i.test(a.title)?Utensils:CalendarDays;
      const going=Object.values(plan.participants).filter(p=>a.attendance[p.id]?.status==='confirmed'&&!a.attendance[p.id]?.disputed);
      return <button key={a.id} className="row-link event-row" onClick={()=>show(<ActivityDetails a={a}/>)}>
        <span className={'tile '+(Icon===CarFront?'blue':Icon===BedDouble?'peach':'green')}><Icon size={22}/></span>
        <span className="grow"><b>{a.title}</b><small>{[displayDate(a.date),displayTime(a.time),a.venue??a.destination].filter(Boolean).join(' · ')||'Details to follow'}</small></span>
        <span className="attendance-total">{going.length} going</span><ChevronRight size={17}/>
      </button>;
    })}</div>
  </section>;
}
