import { useContext,useState } from 'react';
import { ArrowRight,Check,ChevronRight,Copy,Eye,History,Link2,Link2Off,LockKeyhole,LogOut,Mail,Plus,RefreshCw,ShieldCheck,UserPlus } from 'lucide-react';
import { InputError,dates,inviteUrl,money,planURL,request,schedule,statuses,uuid,who,type HistoryRow,type Session,type Snapshot,type Trip } from '../api.js';
import { Avatar,Button,Caption,Context,DialogTitle,Empty,ErrorLine,Loading,Message,RowLink,Tag,useAction,usePlan,useResource } from '../ui.js';

export function CreatePlan({standaloneSession,finish}:{standaloneSession?:Session;finish?:(id:string)=>void}){
  const workspace=useContext(Context);
  const session=standaloneSession??workspace!.session;
  const action=useAction();
  const [title,setTitle]=useState('');
  const [names,setNames]=useState('');
  const [first,setFirst]=useState('');
  const [where,setWhere]=useState('');
  const [date,setDate]=useState('');
  const [zone,setZone]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata');
  const submit=async()=>{
    const people=names.split(/[\n,]/).map(s=>s.trim()).filter(Boolean);
    if(people.length>200||people.some(n=>n.length>120))throw new InputError('Add up to 200 people with names of 120 characters or less.');
    if(new Set(people.map(n=>n.toLowerCase())).size!==people.length)throw new InputError('Give people with the same name distinct labels.');
    const body={title:title.trim(),zone,participants:people.map(name=>({id:uuid(),name})),
      activities:first.trim()?[{id:uuid(),title:first.trim(),date:date||undefined,destination:where.trim()||undefined}]:[]};
    const saved=await request<{id:string}>('/api/plans',{bearer:session.token,key:uuid(),body});
    (finish??workspace!.changePlan)(saved.id);
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead="Start with a few details. You can add more once the group replies.">New plan</DialogTitle>
    {workspace?.config.mode==='local'&&<Message>This sandbox is temporary. Use sample details. Closing the tab can end access, and stopping the server clears the plans.</Message>}
    <label>Plan name<input data-focus required placeholder="Sunday brunch" maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>People <span className="hint">One per line or separated by commas</span><textarea rows={3} value={names} onChange={e=>setNames(e.target.value)} placeholder="Alex, Sam, Mia"/></label>
    <label>First activity <span className="hint">Optional</span><input maxLength={120} value={first} onChange={e=>setFirst(e.target.value)} placeholder="Meet for coffee"/></label>
    {first.trim()&&<div className="form-grid"><label>Date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label>Destination<input value={where} maxLength={120} onChange={e=>setWhere(e.target.value)} placeholder="Mumbai"/></label></div>}
    <details><summary>Time zone · {zone}</summary>
      <label>Plan time zone<select value={zone} onChange={e=>setZone(e.target.value)}>
        {[...new Set([zone,...Intl.supportedValuesOf('timeZone')])].map(t=><option key={t}>{t}</option>)}
      </select></label></details>
    <ErrorLine message={action.error}/>
    <Button tone="primary" type="submit" busy={action.busy} disabled={!title.trim()}>Create plan <ArrowRight size={16}/></Button>
  </form>;
}
export function Plans(){
  const {plan,query,config,changePlan,show,close}=usePlan();
  const list=useResource('plans',signal=>query<Trip[]>('/api/plans',undefined,signal));
  return <div className="col">
    <DialogTitle lead={config.mode==='local'?'These plans live in this temporary, local session.':'Switch to another plan you organize.'}>My plans</DialogTitle>
    <ErrorLine message={list.error} retry={list.retry}/>{!list.data&&!list.error&&<Loading/>}
    <div className="rows">{list.data?.map(row=><RowLink key={row.id} title={row.title} detail={row.id===plan.id?dates(plan):'Revision '+row.revision}
      onClick={()=>row.id===plan.id?close():changePlan(row.id)}>{row.id===plan.id&&<Tag tone="green">Current</Tag>}</RowLink>)}</div>
    {config.mode!=='public'&&(!plan.demo||config.mode==='local')&&<Button tone="primary" onClick={()=>show(<CreatePlan/>)}><Plus size={16}/>New plan</Button>}
  </div>;
}
export function Account(){
  const {config,session,plan,hotel,logout,show,trace}=usePlan();
  return <div className="col">
    <DialogTitle>Workspace</DialogTitle>
    <div className="row"><Avatar name="Organizer" size="lg"/><div><b>Organizer</b><Caption>{plan.title} · Revision {plan.revision}</Caption></div></div>
    <Message>{config.mode==='local'?'This local session uses a temporary database. Closing this tab can end access. Stopping the server clears all sandbox plans. Verification is simulated and no email is sent.':session.demo?'This is an isolated example. Verification codes are simulated.'+(session.expires?' Expires at '+new Date(session.expires).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'.':''):'Signed in with email verification. A personal link only shows information in its assigned scope.'}</Message>
    <div className="rows">
      <RowLink title="My plans" icon={History} onClick={()=>show(<Plans/>)}/>
      <RowLink title="Trace lab" icon={ShieldCheck} detail="Replay two recorded agent mistakes" onClick={trace}/>
      {plan.demo&&(hotel||config.mode==='public')&&<RowLink title="Reset Goa example" icon={RefreshCw} detail="This replaces the current demo and revokes its links." onClick={()=>show(<Reset/>)}/>}
      <RowLink icon={LogOut} title={plan.demo?'End session':'Sign out'} onClick={()=>show(<div className="col"><DialogTitle lead={plan.demo?'You will lose organizer access to this temporary example. Existing personal links remain active until revoked or expired.':'You can sign in again with a fresh email code.'}>End this session?</DialogTitle><Button tone="ink" onClick={logout}>End session</Button></div>)}/>
    </div>
  </div>;
}
function Reset(){
  const {write,changePlan,plan,close}=usePlan();
  const action=useAction();
  return <div className="col"><DialogTitle lead="This permanently clears the current demo, its votes, links and approved excerpts. Other plans are untouched.">Start Goa weekend again?</DialogTitle>
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={close}>Cancel</Button><Button tone="danger" busy={action.busy} onClick={()=>action.run(async()=>{
      const next=await write<{id:string}>(planURL(plan.id,'reset'),{revision:plan.revision});
      changePlan(next.id);
    })}>Reset example</Button></div></div>;
}

export function Invite({initial,initialScope='routine'}:{initial?:string;initialScope?:string}){
  const {plan,write,config,show,close,notify,asGuest}=usePlan();
  const roster=Object.values(plan.participants).sort((a,b)=>a.name.localeCompare(b.name));
  const [person,setPerson]=useState(initial??'');
  const [scope,setScope]=useState(initialScope);
  const [hours,setHours]=useState('24');
  const [token,setToken]=useState('');
  const [copied,setCopied]=useState(false);
  const [revoke,setRevoke]=useState(false);
  const [manual,setManual]=useState(false);
  const action=useAction();
  const name=who(plan,person);
  const generate=async()=>{
    const result=await write<{token:string}>(planURL(plan.id,'links'),{person,scope,hours:Number(hours)});
    setToken(result.token);
  };
  if(!roster.length)return <div className="col"><DialogTitle>Add people first</DialogTitle><Button tone="primary" onClick={()=>show(<AddPerson/>)}>Add a person</Button></div>;
  const copy=async()=>{
    try{await navigator.clipboard.writeText(inviteUrl(token));setCopied(true)}
    catch{setManual(true)}
  };
  const revokeAll=async()=>{
    await write(planURL(plan.id,'links/'+person),undefined,'DELETE');close();notify('All links for '+name+' were revoked.');
  };
  return <div className="col">
    <DialogTitle lead={token?'Only share this link with '+name+'. Anyone with it can use the access you selected.':'Give one person access to their own activities and decisions.'}>{token?'Link ready for '+name:'Invite a participant'}</DialogTitle>
    {!token?<><label>Participant<select required disabled={action.busy} value={person} onChange={e=>{setPerson(e.target.value);setRevoke(false)}}>
      <option value="" disabled>Choose a participant</option>
      {roster.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {!revoke&&<>
        <div className="form-grid">
          <label>Access<select disabled={action.busy} value={scope} onChange={e=>setScope(e.target.value)}><option value="routine">RSVPs & tasks</option><option value="finance">Expenses only</option><option value="all">RSVPs, tasks & expenses</option></select></label>
          <label>Expires after<select disabled={action.busy} value={hours} onChange={e=>setHours(e.target.value)}><option value="1">1 hour</option><option value="24">24 hours</option><option value="72">3 days</option><option value="168">7 days</option></select></label>
        </div>
        <Message>{plan.demo?'Demo codes are simulated. No email will be sent.':'Expense decisions require a verified code sent to the saved contact.'} {config.mode==='local'?'Links work on this device while the local server is running.':config.mode==='public'?'All links end when this example expires.':''}</Message>
        <Button tone="primary" busy={action.busy} disabled={!person} onClick={()=>action.run(generate)}><Link2 size={17}/>Create personal link</Button>
      </>}
    </>:<>
      <div className="safe-box"><LockKeyhole size={18}/><span className="grow">Private link · {scope==='all'?'RSVPs & expenses':scope==='finance'?'Expenses only':'RSVPs & tasks'}</span><Tag tone="green">{hours}h max</Tag></div>
      <Button tone="primary" onClick={copy}>{copied?<Check size={17}/>:<Copy size={17}/>}{copied?'Copied':'Copy personal link'}</Button>
      {manual&&<label>Copy the private address<input type="text" readOnly value={inviteUrl(token)} onFocus={e=>e.currentTarget.select()}/></label>}
      {plan.demo&&<Button onClick={()=>{close();asGuest(token)}}><Eye size={17}/>Try as {name}</Button>}
      <Button tone="plain" onClick={()=>show(<Invite/>)}><UserPlus size={17}/>Invite someone else</Button>
    </>}
    {revoke?<><Message warning>Every personal link issued to {name} for this plan will stop working.</Message>
      <div className="actions"><Button onClick={()=>setRevoke(false)}>Keep links</Button><Button tone="danger" busy={action.busy} onClick={()=>action.run(revokeAll)}>Revoke all for {name}</Button></div></>:
      person&&<Button tone="plain" size="sm" disabled={action.busy} onClick={()=>setRevoke(true)}><Link2Off size={15}/>Revoke links for {name}</Button>}
    <ErrorLine message={action.error}/>
  </div>;
}
export function AddPerson({guest}:{guest?:string}){
  const {plan,write,close,notify}=usePlan();
  const [name,setName]=useState('');
  const [host,setHost]=useState('');
  const action=useAction();
  return <form className="col" onSubmit={e=>action.run(async()=>{
    if(Object.values(plan.participants).some(p=>p.id!==guest&&p.name.toLowerCase()===name.trim().toLowerCase()))
      throw new InputError('Use a distinct name so each person has their own personal link.');
    await write(planURL(plan.id,guest?'identify':'participants'),{revision:plan.revision,...(guest?{guest,name}:{participant:{id:uuid(),name,host:host||undefined}})});
    close();notify(guest?'Guest identified.':'Person added. No message was sent.');
  },e)}>
    <DialogTitle lead={guest?'The guest keeps the same place in the plan.':'Add one person to the plan, then make a separate link when you’re ready.'}>{guest?'Name this guest':'Add a person'}</DialogTitle>
    <label>Display name<input data-focus required value={name} placeholder="Name or nickname" maxLength={120} onChange={e=>setName(e.target.value)}/></label>
    {!guest&&<label>Joining as<select value={host} onChange={e=>setHost(e.target.value)}><option value="">A participant</option>
      {Object.values(plan.participants).filter(p=>!p.host).map(p=><option key={p.id} value={p.id}>Guest of {p.name}</option>)}</select></label>}
    <ErrorLine message={action.error}/><Button tone="primary" type="submit" busy={action.busy} disabled={!name.trim()}>{guest?'Save name':'Add person'}</Button>
  </form>;
}
export function Contact({person}:{person:string}){
  const {plan,write,close,notify}=usePlan();
  const [email,setEmail]=useState('');
  const [checked,setChecked]=useState(false);
  const action=useAction();
  return <form className="col" onSubmit={e=>action.run(async()=>{
    await write(planURL(plan.id,'contacts'),{revision:plan.revision,person,email,confirmed:true});
    close();notify('Contact saved. Create a fresh personal link.');
  },e)}><DialogTitle lead="This address receives one-time verification codes. Updating it revokes the person’s previous links.">Contact for {who(plan,person)}</DialogTitle>
    <label>Confirmed email<input type="email" autoComplete="off" value={email} onChange={e=>{setEmail(e.target.value);setChecked(false)}} required/></label>
    <label className="checkline"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>I verified this address with {who(plan,person)}.</label>
    <ErrorLine message={action.error}/><Button busy={action.busy} disabled={!checked} tone="primary" type="submit">Save contact</Button></form>;
}
