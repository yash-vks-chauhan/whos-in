import { useContext,useState } from 'react';
import { ArrowRight,Check,ChevronRight,Copy,Eye,History,Link2,Link2Off,LockKeyhole,LogOut,Mail,Plus,RefreshCw,ShieldCheck,UserPlus } from 'lucide-react';
import { InputError,RequestError,dates,inviteUrl,money,onlyThisComputer,people,planURL,repeated,save,schedule,splitNames,statuses,uuid,waitingCosts,who,type HistoryRow,type Session,type Snapshot,type Trip } from '../api.js';
import { useLayer } from '../layer.js';
import { Avatar,Button,Caption,Context,DialogTitle,Empty,ErrorLine,Loading,Message,RowLink,Tag,useAction,usePlan,useResource } from '../ui.js';

/** For a window whose record left the plan while it was open. */
export const Gone=({what}:{what:string})=><DialogTitle lead="The plan changed while this window was open.">This {what} is no longer in the plan</DialogTitle>;

export function CreatePlan({standaloneSession,finish}:{standaloneSession?:Session;finish?:(id:string)=>void}){
  const workspace=useContext(Context);
  const session=standaloneSession??workspace!.session;
  const layer=useLayer();
  const action=useAction();
  const [title,setTitle]=useState('');
  const [names,setNames]=useState('');
  const [first,setFirst]=useState('');
  const [where,setWhere]=useState('');
  const [date,setDate]=useState('');
  const [zone,setZone]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata');
  const found=splitNames(names);
  const submit=async()=>{
    if(found.length>200||found.some(n=>n.length>120))throw new InputError('Add up to 200 people with names of 120 characters or less.');
    const twice=repeated(found);
    if(twice.length)throw new InputError('Listed twice: '+twice.join(', ')+'. Give people with the same name distinct labels.');
    const body={title:title.trim(),zone,participants:found.map(name=>({id:uuid(),name})),
      activities:first.trim()?[{id:uuid(),title:first.trim(),date:date||undefined,destination:where.trim()||undefined}]:[]};
    const saved=await save<{id:string}>('/api/plans',{bearer:session.token,body});
    // The window was closed while the plan was saved. What is open now stays.
    if(layer&&!layer.open())workspace!.notify(title.trim()+' was created. Open it from My plans.');
    else (finish??workspace!.changePlan)(saved.id);
  };
  return <form className="col" onSubmit={e=>action.run(submit,e)}>
    <DialogTitle lead="Start with a few details. You can add more once the group replies.">New plan</DialogTitle>
    {workspace?.config.mode==='local'&&<Message>This sandbox is temporary. Use sample details. Closing the tab can end access, and stopping the server clears the plans.</Message>}
    <label>Plan name<input data-focus required placeholder="Sunday brunch" maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>People <span className="hint">One per line or separated by commas. Include yourself if you are coming.</span><textarea rows={3} aria-describedby={found.length?'people-found':undefined} value={names} onChange={e=>setNames(e.target.value)} placeholder="Alex, Sam, Mia"/></label>
    {found.length>0&&<p className="caption" id="people-found">{found.length} {found.length===1?'person':'people'}: {found.join(', ')}</p>}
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
      <RowLink icon={LogOut} title={plan.demo?'End session':'Sign out'} onClick={()=>show(<div className="col"><DialogTitle lead={!plan.demo?'You can sign in again with a fresh email code.':config.mode==='public'?'This deletes the example and its personal links.':'You will lose organizer access to this temporary example. Existing personal links remain active until revoked or expired.'}>End this session?</DialogTitle><Button tone="ink" onClick={logout}>End session</Button></div>)}/>
    </div>
  </div>;
}
function Reset(){
  const {write,plan,close}=usePlan();
  // The old plan ends with the reset, so the new one opens even if this window was closed.
  const {changePlan}=useContext(Context)!;
  const action=useAction();
  return <div className="col"><DialogTitle lead="This permanently clears the current demo, its votes, links and approved excerpts. Other plans are untouched.">Start Goa weekend again?</DialogTitle>
    <ErrorLine message={action.error}/>
    <div className="actions"><Button onClick={close}>Cancel</Button><Button tone="danger" busy={action.busy} onClick={()=>action.run(async()=>{
      const next=await write<{id:string}>(planURL(plan.id,'reset'),{revision:plan.revision});
      changePlan(next.id);
    })}>Reset example</Button></div></div>;
}

export function Invite({initial='',initialScope}:{initial?:string;initialScope?:string}){
  const {plan,data,write,config,show,back,notify,asGuest}=usePlan();
  const layer=useLayer();
  const roster=people(plan);
  const [picked,setPicked]=useState(initial);
  const [chosen,setChosen]=useState(initialScope);
  const [hours,setHours]=useState('24');
  const [token,setToken]=useState('');
  const [copied,setCopied]=useState(false);
  const [revoke,setRevoke]=useState(false);
  const [manual,setManual]=useState(false);
  const action=useAction();
  const person=plan.participants[picked]?picked:'';
  const name=who(plan,person);
  const waiting=waitingCosts(plan,person);
  const scope=chosen??(waiting.length?'all':'routine');
  const noAddress=!!person&&!plan.demo&&!!data.contacts&&!data.contacts.includes(person);
  const here=onlyThisComputer(location.hostname);
  const generate=async()=>{
    setChosen(scope);
    const result=await write<{token:string}>(planURL(plan.id,'links'),{person,scope,hours:Number(hours)});
    setToken(result.token);
  };
  if(!roster.length)return <div className="col"><DialogTitle>Add people first</DialogTitle><Button tone="primary" onClick={()=>show(<AddPerson/>)}>Add a person</Button></div>;
  const copy=async()=>{
    try{await navigator.clipboard.writeText(inviteUrl(token));setCopied(true)}
    catch{setManual(true)}
  };
  const revokeAll=async()=>{
    await write(planURL(plan.id,'links/'+person),undefined,'DELETE');back();notify('All links for '+name+' were revoked.');
  };
  return <div className="col">
    <DialogTitle lead={token?'Only share this link with '+name+'. Anyone with it can use the access you selected.':'Give one person access to their own activities and decisions.'}>{token?'Link ready for '+name:'Invite a participant'}</DialogTitle>
    {!token?<><label>Participant<select data-focus required disabled={action.busy} value={person} onChange={e=>{setPicked(e.target.value);setChosen(initialScope);setRevoke(false)}}>
      <option value="" disabled>Choose a participant</option>
      {roster.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {!revoke&&<>
        <div className="form-grid">
          <label>Access<select disabled={action.busy} value={scope} onChange={e=>setChosen(e.target.value)}><option value="routine">RSVPs & tasks</option><option value="finance">Expenses only</option><option value="all">RSVPs, tasks & expenses</option></select></label>
          <label>Expires after<select disabled={action.busy} value={hours} onChange={e=>setHours(e.target.value)}><option value="1">1 hour</option><option value="24">24 hours</option><option value="72">3 days</option><option value="168">7 days</option></select></label>
        </div>
        {waiting.length>0&&<Message warning={scope==='routine'}>{name} has {waiting.join(' and ')}{scope==='routine'?'. This link will not show that.':', so this link includes expenses.'}</Message>}
        {noAddress&&scope!=='routine'&&<><Message warning>{name} can open this link but cannot approve costs or confirm payments. No email address is saved for the codes.</Message>
          <Button onClick={()=>show(<Contact person={person}/>,{stack:true})}><Mail size={17}/>Save an email address</Button></>}
        <Message>{plan.demo?'Demo codes are simulated. No email will be sent.':'Expense decisions require a verified code sent to the saved contact.'} {config.mode==='public'&&'All links end when this example expires. '}{config.mode==='local'?'Links work on this device while the local server is running.':here&&'Links open only on this computer.'}</Message>
        <Button tone="primary" busy={action.busy} disabled={!person} onClick={()=>action.run(generate)}><Link2 size={17}/>Create personal link</Button>
      </>}
    </>:<>
      <div className="safe-box"><LockKeyhole size={18}/><span className="grow">Private link · {scope==='all'?'RSVPs & expenses':scope==='finance'?'Expenses only':'RSVPs & tasks'}</span><Tag tone="green">{hours}h max</Tag></div>
      {here&&<Message warning>This link opens only on this computer.</Message>}
      <Button tone="primary" onClick={copy}>{copied?<Check size={17}/>:<Copy size={17}/>}{copied?'Copied':'Copy personal link'}</Button>
      {manual&&<label>Copy the private address<input type="text" readOnly value={inviteUrl(token)} onFocus={e=>e.currentTarget.select()}/></label>}
      {plan.demo&&<Button onClick={()=>layer?layer.leave(()=>asGuest(token)):asGuest(token)}><Eye size={17}/>Try as {name}</Button>}
      <Button tone="plain" onClick={()=>show(<Invite/>)}><UserPlus size={17}/>Invite someone else</Button>
    </>}
    {revoke?<><Message warning>Every personal link issued to {name} for this plan will stop working.</Message>
      <div className="actions"><Button onClick={()=>setRevoke(false)}>Keep links</Button><Button tone="danger" busy={action.busy} onClick={()=>action.run(revokeAll)}>Revoke all for {name}</Button></div></>:
      person&&<Button tone="plain" size="sm" disabled={action.busy} onClick={()=>setRevoke(true)}><Link2Off size={15}/>Revoke links for {name}</Button>}
    <ErrorLine message={action.error}/>
  </div>;
}
export function AddPerson({guest}:{guest?:string}){
  const {plan,write,back,notify}=usePlan();
  const [name,setName]=useState('');
  const [host,setHost]=useState('');
  const action=useAction();
  if(guest&&!plan.participants[guest])return <Gone what="person"/>;
  return <form className="col" onSubmit={e=>action.run(async()=>{
    if(Object.values(plan.participants).some(p=>p.id!==guest&&p.name.toLowerCase()===name.trim().toLowerCase()))
      throw new InputError('Use a distinct name so each person has their own personal link.');
    await write(planURL(plan.id,guest?'identify':'participants'),{revision:plan.revision,...(guest?{guest,name}:{participant:{id:uuid(),name,host:host||undefined}})});
    back();notify(guest?'Guest identified.':'Person added. No message was sent.');
  },e)}>
    <DialogTitle lead={guest?'The guest keeps the same place in the plan.':'Add one person to the plan, then make a separate link when you’re ready.'}>{guest?'Name this guest':'Add a person'}</DialogTitle>
    <label>Display name<input data-focus required value={name} placeholder="Name or nickname" maxLength={120} onChange={e=>setName(e.target.value)}/></label>
    {!guest&&<label>Joining as<select value={host} onChange={e=>setHost(e.target.value)}><option value="">A participant</option>
      {people(plan).filter(p=>!p.host).map(p=><option key={p.id} value={p.id}>Guest of {p.name}</option>)}</select></label>}
    <ErrorLine message={action.error}/><Button tone="primary" type="submit" busy={action.busy} disabled={!name.trim()}>{guest?'Save name':'Add person'}</Button>
  </form>;
}
/** Whether codes can reach this person. An older server does not say, so nothing is shown. */
export function CodesNote({person}:{person:string}){
  const {plan,data}=usePlan();
  const name=who(plan,person);
  if(plan.demo||!data.contacts)return null;
  return <><Caption>{data.contacts.includes(person)?'An address is saved. A new one replaces it.':'No address is saved yet. Without one, '+name+' cannot approve costs or confirm payments.'}</Caption>
    {data.organizerContact===person&&<Message warning>Codes for {name} go to your own sign-in address, so you could approve costs in {name}’s name. If you are not {name}, save {name}’s own address.</Message>}</>;
}
export function Contact({person}:{person:string}){
  const {plan,write,back,notify}=usePlan();
  const [email,setEmail]=useState('');
  const [checked,setChecked]=useState(false);
  const action=useAction();
  if(!plan.participants[person])return <Gone what="person"/>;
  return <form className="col" onSubmit={e=>action.run(async()=>{
    try{await write(planURL(plan.id,'contacts'),{revision:plan.revision,person,email,confirmed:true})}
    catch(err){
      // The server has one code for every refusal. For a saved person it means that the plan changed.
      throw err instanceof RequestError&&err.code==='contact_unavailable'&&!plan.demo?new RequestError('refresh_plan',409):err;
    }
    back();notify('Contact saved. Create a fresh personal link.');
  },e)}><DialogTitle lead="This address receives one-time verification codes. Updating it revokes the person’s previous links.">Contact for {who(plan,person)}</DialogTitle>
    <CodesNote person={person}/>
    <label>Confirmed email<input data-focus type="email" autoComplete="off" value={email} onChange={e=>{setEmail(e.target.value);setChecked(false)}} required/></label>
    <label className="checkline"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>I verified this address with {who(plan,person)}.</label>
    <ErrorLine message={action.error}/><Button busy={action.busy} disabled={!checked} tone="primary" type="submit">Save contact</Button></form>;
}
