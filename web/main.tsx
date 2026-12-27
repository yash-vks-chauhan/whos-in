import { useCallback,useEffect,useRef,useState,type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { dismissedExample,rememberDismissal } from './api.js';
import { ArrowLeft,ArrowRight,Check,FlaskConical,Mail,RefreshCw,ShieldCheck } from 'lucide-react';
import { request,save,errorText,InputError,RequestError,planURL,takeInvite,forgetInvite,readOrganizer,saveOrganizer,type Session,type WebMode,type Snapshot,type Hotel,type Method,type Trip } from './api.js';
import { Brand,Button,Context,DialogTitle,ErrorLine,Loading,Toast,sections,useAction,type Section,type Workspace,Message } from './ui.js';
import { Boundary,goTo,useDialogs } from './windows.js';
import { Organizer } from './components/organizer.js';
import { CodeField,Participant,useCode } from './components/participant.js';
import { TraceLab } from './components/traces.js';
import { CreatePlan } from './components/manage.js';
import './style.css';

// A reload keeps the history entry of a window that is no longer open.
if(history.state?.window||history.state?.guest)history.replaceState(null,'');
const invite=takeInvite();
const mount=document.getElementById('root')!;
const sectionFromHash=()=>sections.find(n=>'#'+n.toLowerCase()===location.hash)??'Overview';

function Start({config,enter,tryDemo,lab,error,busy}:{config:WebMode;enter:(s:Session)=>void;tryDemo:()=>void;lab:()=>void;error:string;busy:boolean}){
  const [email,setEmail]=useState('');
  const [edits,setEdits]=useState(0);
  const [again,setAgain]=useState(false);
  const {sent,live,save,code,setCode,ask,check}=useCode();
  const action=useAction();
  const address=email.trim();
  // The last code and its limits belong to one address.
  const change=(text:string)=>{setEmail(text);save();setCode('')};
  const send=async(repeat:boolean)=>{
    setAgain(repeat);
    try{await ask(()=>request('/api/auth/start',{body:{email:address}}))}
    catch(e){throw e instanceof RequestError&&e.code==='delivery_unavailable'?new InputError('The code could not be sent. Check the address and try again.'):e}
    finally{setAgain(false)}
  };
  const signIn=(e:FormEvent)=>action.run(()=>live?check(async()=>{
    const {token}=await request<{token:string}>('/api/auth/confirm',{body:{email:address,code}});
    enter({token,id:'',demo:false});
  }):send(false),e);
  return <main className="welcome"><Brand/><div className="welcome-card">
    <div className="mini-cover"/>
    <div className="col"><h1>{config.email?'Welcome back':config.mode==='connected'?'Try the sample trip':'Start a group plan'}</h1>
      {config.email&&<form className="col" onSubmit={signIn}>
        <label>Email address<input key={edits} autoFocus={edits>0} type="email" autoComplete="email" required value={email} disabled={!!live} readOnly={action.busy} onChange={e=>change(e.target.value)}/></label>
        {live&&<><CodeField label="Verification code" autoFocus sent={live} code={code} setCode={setCode}/>
          <div className="actions left"><Button size="sm" tone="plain" busy={again} onClick={()=>action.run(()=>send(true))}>Send again</Button>
            <Button size="sm" tone="plain" onClick={()=>{change(email);action.clear();setEdits(n=>n+1)}}>Use a different email</Button></div></>}
        <ErrorLine message={action.error||sent?.over}/>
        <Button key={sent?.over} autoFocus={!!sent?.over} tone="primary" busy={action.busy&&!again} type="submit">{live?<Check size={17}/>:<Mail size={17}/>}{live?'Sign in':'Send sign-in code'}</Button>
      </form>}
      {!config.email&&config.mode==='connected'&&<Message>Email is not set up on this server, so it cannot open real plans yet. The backend guide explains the settings.</Message>}
      <p>{config.mode==='public'?'Try an isolated two-hour trip. All messages, people and verification codes are fictional.':'Explore the sample trip, preview changing plans and see who needs to approve each expense.'}</p>
      <ErrorLine message={error}/>
      <Button tone={config.email?'outline':'primary'} size="lg" busy={busy} onClick={tryDemo}>Open Goa weekend <ArrowRight size={17}/></Button>
      <Button tone="plain" onClick={lab}><FlaskConical size={17}/>Explore Trace lab</Button>
    </div></div></main>;
}

function App(){
  const [config,setConfig]=useState<WebMode>();
  const [session,setSession]=useState<Session|undefined>(()=>invite===undefined?readOrganizer():undefined);
  const [guest,setGuest]=useState<string|null|undefined>(invite);
  const [lab,setLab]=useState(location.pathname==='/trace');
  const [data,setData]=useState<Snapshot>();
  const [hotel,setHotel]=useState<Hotel>();
  const [dismissed,setDismissed]=useState(dismissedExample);
  const [toast,notify]=useState('');
  const windows=useDialogs(()=>notify(''));
  const {show,close,back}=windows;
  const [section,setSection]=useState<Section>(sectionFromHash);
  const [error,setError]=useState('');
  const [loadError,setLoadError]=useState('');
  const [starting,setStarting]=useState(false);
  const [failedConfig,setFailedConfig]=useState('');
  const booted=useRef(false);
  const serial=useRef(0);
  const shown=useRef(0);
  const trying=useRef(false);
  const asGuest=(token:string)=>{
    trying.current=true;
    if(history.state?.window)history.replaceState({guest:true},'');else history.pushState({guest:true},'');
    setGuest(token);
    window.scrollTo(0,0);
  };
  const visit=(tab:Section)=>{
    close();
    setSection(tab);
    const hash=tab==='Overview'?'':'#'+tab.toLowerCase();
    if(location.hash!==hash)goTo('/'+hash);
    window.scrollTo(0,0);
  };
  const toLab=()=>{
    close();
    goTo('/trace');
    setLab(true);
    window.scrollTo(0,0);
  };
  const exitLab=()=>{
    history.replaceState(null,'','/');
    setLab(false);setSection('Overview');
    window.scrollTo(0,0);
  };
  const enter=(next?:Session)=>{
    ++serial.current;
    shown.current=0;
    saveOrganizer(next);
    setSession(next);setData(undefined);setError('');setLoadError('');setGuest(undefined);visit('Overview');
  };
  const start=async()=>{
    if(starting)return;
    setStarting(true);setError('');
    try{enter(await request<Session>('/api/demos',{body:{}}))}
    catch(e){setError(errorText(e))}
    finally{setStarting(false)}
  };
  useEffect(()=>{
    void request<WebMode>('/client-config.json').then(c=>setConfig(c)).catch(e=>setFailedConfig(errorText(e)));
    const nav=()=>{
      setSection(sectionFromHash());setLab(location.pathname==='/trace');
      // Back leaves the page of a guest that the organizer tries out.
      if(trying.current&&!history.state?.guest){trying.current=false;setGuest(undefined)}
    };
    // A second personal link opened in this tab belongs to another person.
    const link=()=>{const token=takeInvite();if(token!==undefined)setGuest(token)};
    window.addEventListener('popstate',nav);
    window.addEventListener('hashchange',link);
    return()=>{window.removeEventListener('popstate',nav);window.removeEventListener('hashchange',link)};
  },[]);
  useEffect(()=>{
    if(!config||guest!==undefined||lab||booted.current)return;
    booted.current=true;
    if(config.mode==='local'&&!session)void start();
  },[config,lab,session,guest]);

  const query=useCallback(async <T,>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>=>
    request<T>(path,{body,bearer:session?.token,signal}),[session?.token]);
  const refresh=useCallback(async()=>{
    if(!session)return;
    const ticket=++serial.current;
    try{
      if(!session.id){
        const list=await query<Trip[]>('/api/plans');
        if(ticket!==serial.current)return;
        if(list[0])enter({...session,id:list[0].id});
        else setLoadError('new');
        return;
      }
      const latest=await query<Snapshot>(planURL(session.id));
      if(ticket!==serial.current)return;
      setData(current=>current?.plan.id===latest.plan.id&&current.plan.revision===latest.plan.revision?current:latest);
      // A message about the last step can be out of date, such as "The recipient must confirm receipt."
      if(shown.current&&shown.current!==latest.plan.revision)notify('');
      shown.current=latest.plan.revision;
      setLoadError('');
    }catch(e){
      if(ticket!==serial.current)return;
      if(e instanceof RequestError&&e.status===401){enter(undefined);setError(e.message);return}
      // The example was reset in another tab. Its new copy is in the list.
      const other=e instanceof RequestError&&e.code==='plan_unavailable'?(await query<Trip[]>('/api/plans').catch(()=>[]))[0]:undefined;
      if(ticket!==serial.current)return;
      if(other&&other.id!==session.id){enter({...session,id:other.id});return}
      setLoadError(errorText(e));
    }
  },[session,query]);
  useEffect(()=>{if(session&&!guest&&!lab)void refresh()},[session,guest,lab,refresh]);
  useEffect(()=>{
    if(!session||!data||guest||windows.open||lab)return;
    const check=()=>{if(document.visibilityState==='visible')void refresh()};
    const timer=setInterval(check,20000);
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)};
  },[session,!!data,guest,windows.open,lab,refresh]);
  const isSample=!!data?.plan.demo&&data.plan.activities.fri?.title==='Friday hotel'&&!!data.plan.expenses.room;
  useEffect(()=>{
    if(isSample&&!hotel)void request<Hotel>('/api/replay/hotel').then(setHotel).catch(()=>notify('The recorded example could not load. Refresh to try again.'));
  },[isSample]);
  const write=useCallback(async <T,>(path:string,body?:unknown,method:Method='POST'):Promise<T>=>{
    let result:T;
    try{result=await save<T>(path,{bearer:session?.token,body,method})}
    catch(e){
      // Load the newer plan at once. The open form keeps its text and can be saved again.
      if(e instanceof RequestError&&e.status===409)await refresh();
      throw e;
    }
    if(!path.endsWith('/reset')&&path!=='/api/plans')await refresh();
    return result;
  },[session,refresh]);
  const logout=async()=>{
    try{
      await query('/api/logout',{});
      enter(undefined);
    }catch(e){notify(errorText(e));close()}
  };
  useEffect(()=>{
    const subject=lab?'Trace lab':guest!==undefined?'Your invitation':data?.plan.title;
    document.title=subject?subject+' · Who’s In?':'Who’s In? · Group planning';
  },[lab,guest,data?.plan.title]);

  if(failedConfig)return <main className="center"><Brand/><ErrorLine message={failedConfig} retry={()=>location.reload()}/></main>;
  if(!config)return <main className="center"><Brand/><Loading label="Opening your planner…"/></main>;
  if(guest!==undefined)return <Participant key={guest} token={guest} embedded={!!session} config={config} leave={()=>{
    if(session&&history.state?.guest)history.back();
    else if(session)setGuest(undefined);
    else{forgetInvite();location.replace('/')}
  }}/>;
  if(lab)return <TraceLab back={exitLab}/>;
  if(!session)return starting?<main className="center"><Brand/><Loading label="Preparing your trip…"/></main>:<Start config={config} enter={enter} tryDemo={start} lab={toLab} error={error} busy={starting}/>;
  if(!data){
    if(loadError==='new')return <main className="welcome"><Brand/><div className="card col"><CreatePlan standaloneSession={session} finish={id=>enter({...session,id})}/><Button tone="plain" onClick={logout}>Sign out</Button></div></main>;
    return <main className="center"><Brand/>{loadError?<><ErrorLine message={loadError} retry={refresh}/><Button onClick={()=>enter(undefined)}>Return to start</Button></>:<Loading label="Opening your plan…"/>}</main>;
  }
  const {plan}=data;
  const canReviewSample=isSample && !!hotel && plan.expenses.room?.version===1 &&
    ['fri','sat'].every(id=>{
      const a=plan.activities[id];
      const r=a?.attendance.aman;
      return a?.version===1&&a.rosterVersion===1&&r?.status==='confirmed'&&!r.disputed&&!r.reconfirm;
    })&& !plan.proposals.some(p=>p.state!=='stale'&&(
      (p.item.kind==='attendance'&&p.item.person==='aman'&&p.item.activity==='fri')||
      (p.item.kind==='split'&&p.item.expense==='room'&&p.state==='pending')));
  const sample=canReviewSample&&dismissed!==plan.id;
  const workspace:Workspace={
    config,data,plan,session,section,visit,query,write,refresh,show,close,back,notify,asGuest,
    changePlan:id=>enter({...session,id}),logout,trace:toLab,hotel:isSample?hotel:undefined,
    sample,canReviewSample,dismissSample:()=>{rememberDismissal(plan.id);setDismissed(plan.id);notify('Dismissed. You can reopen it from Updates.')},
  };
  const message=toast&&<Toast message={toast} close={()=>notify('')}/>;
  return <Context.Provider value={workspace}>
    {loadError&&<ErrorLine message={loadError} retry={refresh}/>}
    <Organizer key={plan.id}/>
    {windows.view(message)}
    {!windows.open&&message}
  </Context.Provider>;
}
createRoot(mount).render(<Boundary page><App/></Boundary>);
