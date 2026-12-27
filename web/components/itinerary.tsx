import { useState,type ChangeEvent } from 'react';
import { ArrowRight,BedDouble,CalendarDays,CarFront,Check,ChevronRight,ClipboardCheck,Clock3,MapPin,MessageCircle,MoreHorizontal,Pencil,Plus,Search,Send,UserPlus,Users,Utensils } from 'lucide-react';
import { InputError,activityUpdate,displayDate,displayTime,errorText,people,planURL,replies,schedule,statuses,statusLabel,tasksInOrder,updateWarnings,uuid,who,type Activity,type Details,type Person } from '../api.js';
import { activityLabel } from '../../src/domain/attention.js';
import type { RSVP,Task } from '../../src/domain/plan.js';
import { Avatar,AvatarGroup,Button,Caption,DialogTitle,Empty,ErrorLine,IconButton,Message,PanelTitle,RowLink,Tag,useAction,usePlan } from '../ui.js';
import { AddPerson,CodesNote,Contact,Gone,Invite } from './manage.js';
import { Review } from './decisions.js';

const when=(a:Activity)=>[displayDate(a.date),displayTime(a.time)].filter(Boolean).join(', ');

export function EditActivity({activity}:{activity?:Activity}){
  const {plan,write,back,notify}=usePlan();
  const a=activity&&plan.activities[activity.id];
  const [seen]=useState(a);
  // Only what was typed here. Every other field follows the newest plan.
  const [typed,setTyped]=useState<Details>({});
  const action=useAction();
  if(activity&&!a)return <Gone what="activity"/>;
  const field=(k:keyof Details)=>({value:typed[k]??a?.[k]??'',
    onChange:({target:{value}}:ChangeEvent<HTMLInputElement>)=>setTyped(t=>({...t,[k]:value}))});
  // A saved "Saturday" does not fit into a date field.
  const type=(k:'date'|'time',digits:RegExp)=>[a?.[k],typed[k]].some(v=>v&&!digits.test(v))?'text':k;
  const update=activityUpdate(typed,a);
  const changed=Object.keys(update).length>0;
  const warnings=a?updateWarnings(plan,a,update,seen):[];
  const submit=async()=>{
    await write(planURL(plan.id,a?'schedule':'activities'),{revision:plan.revision,...(a?{activity:a.id,update}:{activity:{id:uuid(),...update}})});
    back();notify(a?'Activity updated.':'Activity added.');
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead={'Times use '+plan.zone.replaceAll('_',' ')+'.'+(a?' Clear a field to remove that detail.':'')}>{a?'Edit activity':'Add an activity'}</DialogTitle>
    <label>Activity name<input data-focus required maxLength={120} placeholder="Sunset dinner" {...field('title')}/></label>
    <div className="form-grid"><label>Date<input type={type('date',/^\d{4}-\d\d-\d\d$/)} {...field('date')}/></label>
      <label>Time<input type={type('time',/^\d\d:\d\d$/)} {...field('time')}/></label></div>
    <label>Venue<input maxLength={120} placeholder="Meeting point or address" {...field('venue')}/></label>
    <label>Destination<input maxLength={120} placeholder="City or region" {...field('destination')}/></label>
    {warnings.length>0&&<Message warning>{warnings.join(' ')}</Message>}
    <ErrorLine message={action.error&&!changed?'These details are already saved.':action.error}/>
    <Button busy={action.busy} disabled={!field('title').value.trim()||!changed} tone="primary" type="submit">{a?'Save changes':'Add activity'}</Button>
  </form>;
}

export function Attendance({aid,person}:{aid:string;person:string}){
  const {plan,write,back,notify,show}=usePlan();
  const a=plan.activities[aid];
  const entry=a?.attendance[person];
  const {own,recorded}=replies(person,entry);
  const [picked,setPicked]=useState<RSVP>();
  const [checked,setChecked]=useState('');
  const action=useAction();
  if(!a||!plan.participants[person])return <Gone what={a?'person':'activity'}/>;
  const name=who(plan,person);
  const conflict=!!entry?.disputed;
  const status=picked??(conflict?own:entry?.reconfirm?undefined:entry?.status);
  const changed=!!status&&(status!==entry?.status||conflict||!!entry.reconfirm);
  // The planner never replaces a person's own answer. It keeps both until the organizer settles them.
  const overrules=changed&&!!own&&!conflict&&!entry?.reconfirm;
  // The tick counts only for these two answers.
  const swap=own+' to '+status,replace=overrules&&checked===swap;
  const direct=async()=>{
    const save=(revision:number,resolve:boolean)=>write<{revision:number}>(planURL(plan.id,'attendance'),{revision,activity:aid,person,status,...(resolve?{resolve}:{})});
    const {revision}=await save(plan.revision,conflict);
    if(replace)try{await save(revision,true)}
      catch(err){throw new InputError('Both replies are saved, but the conflict still has to be settled. '+errorText(err))}
    back();
    notify(conflict?'Attendance resolved.':replace?name+'’s answer is now “'+statusLabel[status!]+'”.':
      overrules?'Saved as a conflict. Check with '+name+', then settle it.':'Reply recorded.');
  };
  return <div className="col">
    <DialogTitle mark={<Avatar name={name} size="lg"/>} lead={a.title+' · '+(when(a)||'No date yet')}>{name}</DialogTitle>
    {conflict&&<Message warning>Two replies conflict. {name} answered “{statusLabel[own!]}”. Your record says “{statusLabel[recorded!]}”. Check with {name} before you settle this.</Message>}
    {entry?.reconfirm&&<Message warning>The schedule changed. Get fresh confirmation.</Message>}
    <div className="segmented" role="group" aria-label="Attendance">
      {(['confirmed','tentative','cancelled'] as const).map(s=><button key={s} aria-pressed={s===status} onClick={()=>setPicked(s)}>{statusLabel[s]}</button>)}
    </div>
    {overrules&&<><Message warning>{name} answered “{statusLabel[own]}”. {replace?'Saving replaces that answer.':'Saving another answer creates a conflict that you must settle.'}</Message>
      <label className="checkline"><input type="checkbox" checked={replace} onChange={e=>setChecked(e.target.checked?swap:'')}/>I checked this with {name}. Replace the answer.</label></>}
    {!conflict&&<Caption>Preview a reply to see any new cost split. Saving an RSVP directly leaves agreed expenses untouched.</Caption>}
    <ErrorLine message={action.error}/>
    <Button busy={action.busy} disabled={!changed} tone={conflict?'primary':'outline'} onClick={()=>action.run(direct)}>{conflict?'Resolve conflicting replies':'Save RSVP only'}</Button>
    {!conflict&&<Button disabled={!changed} tone="primary" onClick={()=>status&&show(<Review changes={[{kind:'attendance',person,activity:aid,after:status}]} reason={'Attendance update for '+activityLabel(plan,aid)}/>,{wide:true})}>Preview impact <ArrowRight size={17}/></Button>}
    <Button tone="plain" onClick={()=>show(<Invite initial={person}/>)}>Create a private link</Button>
  </div>;
}
export function Member({p:{id}}:{p:Person}){
  const {plan,show,config}=usePlan();
  const p=plan.participants[id];
  if(!p)return <Gone what="person"/>;
  return <div className="col">
    <DialogTitle mark={<Avatar name={p.name} size="lg"/>} lead={p.host?'Guest of '+who(plan,p.host):'Choose an activity to review or change this person’s reply.'}>{p.name}</DialogTitle>
    {p.preference&&<div className="reply-row"><b>Note from {p.name}</b><Caption>{p.preference}</Caption></div>}
    <div className="rows">{schedule(plan).map(a=><RowLink key={a.id} title={a.title} detail={when(a)} onClick={()=>show(<Attendance aid={a.id} person={id}/>)}><RsvpTag a={a} id={id}/></RowLink>)}</div>
    {plan.questions.filter(q=>q.person===id).map(q=><div className="reply-row" key={q.id}><b>{q.question}</b><Caption>{q.answer??'Waiting for a reply'}</Caption></div>)}
    <Button tone="primary" onClick={()=>show(<Invite initial={id}/>)}>Personal link</Button>
    {config.mode!=='public'&&<Button onClick={()=>show(<AskPerson person={id}/>)}>Ask a question</Button>}
    {p.host&&<Button onClick={()=>show(<AddPerson guest={id}/>)}>Name this guest</Button>}
    {!plan.demo&&<><Button onClick={()=>show(<Contact person={id}/>)}>Verification email</Button><CodesNote person={id}/></>}
  </div>;
}
function AskPerson({person}:{person:string}){
  const {plan,write,notify,show}=usePlan();
  const [question,setQuestion]=useState('');
  const action=useAction();
  if(!plan.participants[person])return <Gone what="person"/>;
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
  const [picked,setPicked]=useState('');
  const a=plan.activities[picked]??activities[0];
  const [search,setSearch]=useState('');
  const all=people(plan);
  const found=all.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className={'card col people'+(compact?' compact':'')}>
    <PanelTitle title={compact?'Who’s in?':'People'} end={compact?<Button tone="plain" size="sm" onClick={()=>visit('People')}>View all <ChevronRight size={14}/></Button>:
      <div className="actions">{config.mode!=='public'&&<Button size="sm" onClick={()=>show(<AddPerson/>)}><Plus size={15}/>Add person</Button>}
      {all.length>0&&<Button size="sm" tone="ink" onClick={()=>show(<Invite/>)}><UserPlus size={16}/>Invite</Button>}</div>}/>
    {all.length>0?<><div className="row roster-tools">
      {a&&<select className="compact-select" value={a.id} aria-label="Activity for attendance" onChange={e=>setPicked(e.target.value)}>
        {activities.map(x=><option key={x.id} value={x.id}>{activityLabel(plan,x.id)}</option>)}</select>}
      {a&&<span className="count-label">{statuses(a)} of {all.length} going</span>}
      {!compact&&<label className="search"><Search size={17}/><input type="search" aria-label="Find a person" placeholder="Find someone" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
    </div>
    <div className="rows">{found.slice(0,compact?5:undefined).map(p=><div key={p.id} className="person">
      <button className="inline grow" onClick={()=>show(<Member p={p}/>)}><Avatar name={p.name}/><span>
        <b>{p.name}</b>{!compact&&(p.preference||p.host)&&<small>{[p.host&&'Guest of '+who(plan,p.host),p.preference].filter(Boolean).join(' · ')}</small>}</span></button>
      {a&&<button onClick={()=>show(<Attendance aid={a.id} person={p.id}/>)}><RsvpTag id={p.id} a={a}/><span className="visually-hidden"> · Review {p.name} for {activityLabel(plan,a.id)}</span></button>}
      {!compact&&<IconButton label={'Manage '+p.name} icon={MoreHorizontal} onClick={()=>show(<Member p={p}/>)}/>}
    </div>)}</div>
    {!found.length&&<Caption>No names match your search.</Caption>}
    {compact&&all.length>5&&<Button size="sm" onClick={()=>visit('People')}>See all {all.length} people</Button>}
    </>:<Empty icon={Users} title="Who’s coming?" action={<Button onClick={()=>show(<AddPerson/>)}>Add a person</Button>}>Add people before you collect replies.</Empty>}
  </section>;
}
function NewTask({aid=''}:{aid?:string}){
  const {plan,write,notify,show,back}=usePlan();
  const [picked,setPicked]=useState(aid);
  const [title,setTitle]=useState('');
  const [due,setDue]=useState('');
  const action=useAction();
  const activities=schedule(plan);
  const activity=(plan.activities[picked]??activities[0])?.id;
  if(!activity)return <div className="col"><DialogTitle lead="Every task belongs to an activity.">Add an activity first</DialogTitle><Button tone="primary" onClick={()=>show(<EditActivity/>)}>Add activity</Button></div>;
  return <form className="col" onSubmit={e=>action.run(async()=>{
    await write(planURL(plan.id,'tasks'),{revision:plan.revision,id:uuid(),title,due:due||undefined,activity});
    back();notify('Task created. Choose a person to take it on.');
  },e)}><DialogTitle lead="The person you ask must accept the task before it changes hands.">Add a task</DialogTitle>
    <label>Task<input required data-focus placeholder="Reserve a table" value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></label>
    <label>Activity<select value={activity} onChange={e=>setPicked(e.target.value)}>{activities.map(a=><option value={a.id} key={a.id}>{activityLabel(plan,a.id)}</option>)}</select></label>
    <label>Due date<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
    <ErrorLine message={action.error}/><Button tone="primary" busy={action.busy} type="submit" disabled={!title.trim()}>Add task</Button>
  </form>;
}
export function Assign({task:{id}}:{task:Task}){
  const {plan,show}=usePlan();
  const [picked,setPicked]=useState('');
  const task=plan.tasks[id],a=task&&plan.activities[task.activity];
  if(!a)return <Gone what="task"/>;
  const others=people(plan).filter(p=>!p.host&&p.id!==task.owner);
  const next=others.some(p=>p.id===picked)?picked:'';
  const reply=a.attendance[next];
  return <div className="col"><DialogTitle lead={activityLabel(plan,a.id)+' · '+(task.owner?'Assigned to '+who(plan,task.owner):'Unassigned')}>{task.title}</DialogTitle>
    <label>Ask someone to take it on<select value={next} onChange={e=>setPicked(e.target.value)}><option value="">Choose a person</option>
      {others.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {next&&(reply?.status!=='confirmed'||reply.disputed)&&<Message warning>{who(plan,next)} has not confirmed this activity.</Message>}
    <Button tone="primary" disabled={!next} onClick={()=>show(<Review changes={[{kind:'task',task:id,after:next}]} reason={'New owner for '+task.title}/>,{wide:true})}>Preview task request</Button>
  </div>;
}
export function Tasks(){
  const {plan,config,show}=usePlan();
  const tasks=tasksInOrder(plan);
  return <section className="card col"><PanelTitle title="Tasks" end={config.mode!=='public'&&<Button size="sm" onClick={()=>show(<NewTask/>)}><Plus size={15}/>Add task</Button>}/>
    {tasks.length?<div className="rows">{tasks.map(t=><RowLink key={t.id} title={t.title} icon={ClipboardCheck} detail={[plan.activities[t.activity]&&activityLabel(plan,t.activity),who(plan,t.owner),displayDate(t.due)].filter(Boolean).join(' · ')} onClick={()=>show(<Assign task={t}/>)}>
      {t.owner&&<Avatar name={who(plan,t.owner)} size="sm"/>}</RowLink>)}</div>:<Caption>No tasks yet. Add one to ask for a volunteer.</Caption>}</section>;
}
export function ActivityDetails({a:{id}}:{a:Activity}){
  const {plan,config,show}=usePlan();
  const a=plan.activities[id];
  if(!a)return <Gone what="activity"/>;
  return <div className="col">
    <DialogTitle lead={[displayDate(a.date),displayTime(a.time),a.venue,a.destination].filter(Boolean).join(' · ')||'Details to follow'}>{a.title}</DialogTitle>
    <div className="row"><b>Replies</b><Caption>{statuses(a)} going</Caption></div>
    <div className="rows">{people(plan).map(p=><RowLink key={p.id} onClick={()=>show(<Attendance aid={a.id} person={p.id}/>)} title={p.name}><RsvpTag a={a} id={p.id}/></RowLink>)}</div>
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
      return <button key={a.id} className="row-link event-row" onClick={()=>show(<ActivityDetails a={a}/>)}>
        <span className={'tile '+(Icon===CarFront?'blue':Icon===BedDouble?'peach':'green')}><Icon size={22}/></span>
        <span className="grow"><b>{a.title}</b><small>{[displayDate(a.date),displayTime(a.time),a.venue??a.destination].filter(Boolean).join(' · ')||'Details to follow'}</small></span>
        <span className="attendance-total">{statuses(a)} going</span><ChevronRight size={17}/>
      </button>;
    })}</div>
  </section>;
}
