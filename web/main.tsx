import { useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { accountAside,dismissedExample,displayTime,errorText,forgetInvite,keepCopy,lastCopy,planURL,readOrganizer,rememberDismissal,request,RequestError,save,saveOrganizer,setAccountAside,takeInvite,type Hotel,type Method,type Session,type Snapshot,type Trip,type WebMode } from './api.js';
import { Button,Context,Toast,type Section,type Workspace } from './ui.js';
import { Boundary,goTo,useDialogs } from './windows.js';
import { CreatePlan } from './components/manage.js';
import { followLinks,isTrip,keepPlaces,parse,placeOf,rememberPlace,sectionPath,turn,type Page,type Route } from './route.js';
import { barTrip,isGoa,load,loadHotel,type Ready } from './trip.js';
import { blank } from './blank.js';
import { enter,failWait,helpWith,leave,setOffline } from './wait.js';
import { Ask } from './screens/ask.js';
import { Change } from './screens/change.js';
import { Costs } from './screens/costs.js';
import { Decisions } from './screens/decisions.js';
import { Friend } from './screens/friend.js';
import { Landing } from './screens/landing.js';
import { Plan } from './screens/plan.js';
import { Notice,PlainBar,Screen,TripScreen } from './screens/screen.js';
import { Lost,Privacy } from './screens/privacy.js';
import { SignIn } from './screens/signin.js';
import { Tests,TestsFoot } from './screens/tests.js';
import './look/font.css';
import './look/look.css';
import './look/motion.css';
import './style.css';
import './shell.css';
import './screens/trip.css';
// A reload keeps the history entry of a window that is no longer open.
if(history.state?.window||history.state?.guest)history.replaceState(null,'');
const invite=takeInvite();
keepPlaces();
const mount=document.getElementById('root')!;
const lost=():Route=>({page:'lost',path:location.pathname+location.hash,section:'Overview'});
const start=parse(location.href)??lost();
/** These pages open out of their lines, and close into them again. */
const rolls=(page:Page)=>isTrip(page)||page==='tests';
/** The app opens with its mark once in each visit. The website has an opening of its own. */
const opened='whos-in:opened';
if(invite===undefined&&isTrip(start.page)){
  let first=false;
  try{first=!sessionStorage.getItem(opened);sessionStorage.setItem(opened,'1')}catch{ /* the page itself is enough */ }
  if(first)enter({opening:true});
}
const unreached='Nothing in the plan has changed. Check the connection, then try again.';
const clock=(at:number)=>{const d=new Date(at);return displayTime(String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'))!};
type Told={title:string;text?:string};
/** "Payment withdrawn." has only a title. "Payment recorded. Rahul must confirm it." also has a line below. */
function inTwo(message:string):Told{
  const [,title,text]=/^(.{6,}?\p{L}{3}”?)\.\s+(\p{Lu}.*)$/su.exec(message)??[];
  return {title:title??message.replace(/\.$/,''),text};
}
const names={home:'',signin:'Sign in',tests:'How it was tested',invite:'Your invitation',privacy:'Privacy',lost:'Page not found',plan:'Plan',change:'The change',costs:'Costs',decisions:'Decisions',ask:'Ask',import:'Add a chat'} as const;
const tabs={plan:'Plan',change:'Change',costs:'Costs',decisions:'Decisions'} as const;
/** The chat reader is large, so it is loaded before its page opens and not earlier. */
let ImportPage:typeof import('./screens/import.js').Import|undefined;
const loadImport=async()=>{ImportPage??=(await import('./screens/import.js')).Import};
const never=<T,>()=>new Promise<T>(()=>{});

function App(){
  const [config,setConfig]=useState<WebMode>();
  const [route,setRoute]=useState<Route>(start);
  const [serial,setSerial]=useState(0);
  /** A page about a trip waits for that trip. The website and the sign-in page do not. */
  const [ready,setReady]=useState(!isTrip(start.page)&&start.page!=='tests');
  const [session,setSession]=useState<Session|undefined>(()=>readOrganizer());
  /** The trip of this page is still on its way. Until then the page is laid out with the sample, without its words. */
  const [held,setHeld]=useState<{sample:boolean}|undefined>(()=>isTrip(start.page)?{sample:!!start.sample||readOrganizer()?.demo!==false}:undefined);
  /** Changes when the pages show another trip. */
  const [epoch,setEpoch]=useState(0);
  const [guest,setGuest]=useState<string|null|undefined>(invite);
  const [data,setData]=useState<Snapshot>();
  const [hotel,setHotel]=useState<Hotel>();
  const [dismissed,setDismissed]=useState(dismissedExample);
  const [toast,notify]=useState('');
  const [told,tell]=useState<Told>();
  const [topic,setTopic]=useState('');
  const windows=useDialogs(()=>notify(''));
  const {show,close,back}=windows;
  const [loadError,setLoadError]=useState('');
  const [failedConfig,setFailedConfig]=useState('');
  const messages=useRef({told,toast});
  messages.current={told,toast};
  const now=useRef({route,session,data,hotel,config,held});
  now.current={route,session,data,hotel,config,held};
  const savedAt=useRef(0),setup=useRef<Promise<unknown>>(undefined);
  const reads=useRef(0),visits=useRef(0),shown=useRef(0),trying=useRef(false),scroll=useRef(placeOf(start.path)),moved=useRef(false);

  const keep=(next?:Session,ready?:Ready,stay=false)=>{
    // The chat of the sample is always the same. When it did not come this time, the one that is here stays.
    const hotel=ready?.hotel??(ready&&isGoa(ready.data.plan)?now.current.hotel??lastCopy(next?.id)?.hotel:undefined);
    const before=now.current.data?.plan.id;
    if(before&&!stay&&before!==ready?.data.plan.id)setEpoch(n=>n+1);
    if(next&&ready){savedAt.current=Date.now();keepCopy({id:next.id,at:savedAt.current,data:ready.data,hotel,config:now.current.config})}
    else if(!next)keepCopy();
    ++reads.current;
    shown.current=ready?.data.plan.revision??0;
    saveOrganizer(next);
    setSession(next);setData(ready?.data);setHotel(hotel);setLoadError('');
  };
  /** Where a page turn that has not happened yet leads. Back can be pressed before it does. */
  const ahead=useRef<Route>(undefined);
  const turnTo=(to:Route,change:()=>void,far=false)=>{
    ahead.current=to;
    const go=()=>{if(ahead.current===to)ahead.current=undefined;change()};
    // One tap, all the way through: the words close into lines, and the lines slide to the words of the next page.
    if(!far&&rolls(to.page)&&rolls(now.current.route.page)&&guestNow.current===undefined)leave(()=>flushSync(go));
    else turn(()=>{if(!far&&rolls(to.page))enter();go()});
  };
  /** Returns the trip that a page needs, "signin" when only its organizer may see it, or nothing for an account without trips. */
  const prepare=async(sample:boolean):Promise<Ready|'signin'|{session:Session}>=>{
    const {session,data,hotel,config}=now.current;
    if(session&&data&&(!sample||isGoa(data.plan)))return {session,data,hotel};
    if(session&&!(sample&&!session.demo)){
      try{
        const found=await load(session,sample);
        if(found)return found;
        if(!sample)return {session};
      }catch(e){
        if(!(e instanceof RequestError&&e.status===401))throw e;
        if(!data)keep(undefined);
        tell({title:'Your last session has ended',text:session.demo?'This is a fresh sample trip.':'Sign in again to open your trips.'});
      }
    }
    if(!sample&&config?.mode==='connected')return 'signin';
    const fresh=await request<Session>('/api/demos',{body:{}});
    if(session&&!session.demo)setAccountAside(session);
    const found=await load(fresh);
    if(!found)throw Error('The sample trip is missing.');
    return found;
  };
  /** Opens a page of this site. What it shows is loaded first, so the old page stays until the new one is complete. */
  const open=async(url:string,how:{pop?:boolean;replace?:boolean;first?:boolean;again?:boolean}={})=>{
    let to=parse(url)??(how.pop||how.first?lost():undefined);
    if(!to)return;
    const visit=++visits.current,before=messages.current;
    let trip:Ready|{session:Session}|undefined;
    if(to.page==='signin'){
      // Somebody who is signed in, or was before they looked at the sample, has nothing to do here.
      const account=now.current.session?.demo===false?now.current.session:accountAside();
      if(account){
        const own=account===now.current.session&&now.current.data;
        const found=own?{session:account,data:own}:await load(account).then(r=>r??{session:account}).catch(()=>undefined);
        if(visit!==visits.current)return;
        setAccountAside();
        if(found){trip=found;to=parse('/plan')!}
      }
    }else if(isTrip(to.page)||to.page==='tests'&&now.current.session&&!now.current.data){
      const {session,data,config}=now.current,waits=isTrip(to.page)&&!(session&&data&&(!to.sample||isGoa(data.plan)))&&!(config?.mode==='connected'&&!session&&!to.sample);
      try{
        if(to.page==='import')await loadImport();
        if(waits){
          const sample=!!to.sample||session?.demo!==false,copy=lastCopy(session?.id),saved=session&&copy&&(config||copy.config)&&(!to.sample||isGoa(copy.data.plan))?{session,data:copy.data,hotel:copy.hotel}:undefined;
          const showCopy=()=>{if(!now.current.config&&!copy!.config)return;flushSync(()=>{if(!now.current.config)setConfig(copy!.config);keep(session,saved);setHeld(undefined);setReady(true)});savedAt.current=copy!.at;keepCopy(copy)};
          helpWith({name:sample?'Goa weekend':saved?.data.plan.title,copy:saved&&showCopy,retry:()=>{if(visit===visits.current)void open(url,{...how,again:true})}});
          if(visit!==visits.current)return;
          if(how.again&&!config)setup.current=request<WebMode>('/client-config.json').then(c=>{now.current.config=c;setConfig(c)});
          // The next page stands at once. Its words follow when they are here.
          if(!how.first&&!how.again){
            const target=to;
            await new Promise<void>(done=>moveTo(target,()=>{setHeld({sample});done()}));
          }
          try{
            const [found]=await Promise.all([prepare(!!to.sample),setup.current]);
            if(visit!==visits.current)return;
            if(found==='signin'){void open('/signin',{replace:true});return}
            const target=to;
            flushSync(()=>{
              if(found.session!==now.current.session||now.current.held||!now.current.data)keep(found.session,'data' in found?found:undefined);
              setHeld(undefined);setLoadError('');setReady(true);
              if(how.first){setRoute(target);scroll.current=placeOf(target.path)}
            });
            if(how.first&&target.path!==location.pathname+location.hash)history.replaceState(null,'',target.path);
          }catch(e){
            if(visit!==visits.current||!now.current.held)return;
            const network=e instanceof RequestError&&e.code==='network';
            if(network&&saved){showCopy();setOffline(clock(copy!.at))}
            else failWait(network?unreached:errorText(e));
          }
          return;
        }
        const found=await prepare(!!to.sample);
        if(found==='signin')to=to.page==='tests'?to:parse('/signin')!;else trip=found;
      }catch(e){
        if(visit!==visits.current)return;
        if(to.page!=='tests'){tell({title:'The trip could not open',text:errorText(e)});return}
      }
    }
    if(visit!==visits.current)return;
    moveTo(to,undefined,trip);

    /** Changes the address and turns to the page. */
    function moveTo(target:Route,also?:()=>void,trip?:Ready|{session:Session}){
      const here=ahead.current??now.current.route,address=location.pathname+location.hash;
      if(!how.first&&!ahead.current)rememberPlace(here.path);
      if(target.path!==address){
        if(how.first||how.pop||how.replace)history.replaceState(null,'',target.path);
        else goTo(target.path);
      }
      const change=()=>{
        if(!how.pop)close();
        // A message belongs to the page that it was shown on. It could lie over the next one.
        if(here.page!==target.page)notify(old=>old===before.toast?'':old);
        tell(old=>here.page!==target.page&&old===before.told?undefined:old);
        if(trip&&(trip.session!==now.current.session||!now.current.data))keep(trip.session,'data' in trip?trip:undefined);
        moved.current=!how.first&&here.page!==target.page;
        scroll.current=how.pop||how.first?placeOf(target.path):0;
        setGuest(undefined);setLoadError('');setHeld(undefined);setRoute(target);setReady(true);setSerial(n=>n+1);
        also?.();
      };
      if(how.first||!ahead.current&&here.page===target.page&&guestNow.current===undefined&&readyNow.current&&!also)change();
      // Back leads to a place further down. Its words are simply there.
      else turnTo(target,change,!!how.pop&&placeOf(target.path)>120);
    }
  };
  const guestNow=useRef(guest),readyNow=useRef(ready),opening=useRef(open);
  guestNow.current=guest;readyNow.current=ready;opening.current=open;
  useLayoutEffect(()=>{
    if(!ready)return;
    window.scrollTo({top:scroll.current,behavior:'instant'});
    // The keyboard and a screen reader continue at the top of the new page.
    if(moved.current)document.querySelector<HTMLElement>('.app')?.focus({preventScroll:true});
  },[serial,ready]);

  useEffect(()=>{
    if(start.page==='import')void loadImport().then(()=>setSerial(n=>n+1)).catch(()=>{});
    const mine=invite===undefined&&isTrip(start.page),known=mine&&!!now.current.session;
    if(now.current.held?.sample)helpWith({name:'Goa weekend'});
    const asked=request<WebMode>('/client-config.json');
    setup.current=asked;
    // A tab that has a session knows what to ask for. It does not wait to hear how the site is set up.
    if(known)void opening.current(location.href,{first:true});
    void asked.then(c=>{
      now.current.config=c;
      setConfig(c);
      if(!known&&invite===undefined&&start.page!=='home')void opening.current(location.href,{first:true});
    }).catch(e=>{
      if(known)return;
      if(now.current.held&&isTrip(start.page)){helpWith({retry:()=>location.reload()});failWait(unreached)}
      else setFailedConfig(errorText(e));
    });
    const nav=()=>{
      const to=parse(location.href)??lost(),from=ahead.current??now.current.route;
      // Back leaves the page of a guest that the organizer tries out.
      if(trying.current&&!history.state?.guest){trying.current=false;turn(()=>setGuest(undefined));return}
      if(history.state?.window||to.page===from.page&&to.section===from.section&&(to.page!=='change'||to.path===from.path))return;
      if(to.page==='invite'){location.reload();return}
      void opening.current(location.href,{pop:true});
    };
    // A second personal link opened in this tab belongs to another person.
    const link=()=>{const token=takeInvite();if(token!==undefined)setGuest(token)};
    const unfollow=followLinks(path=>void opening.current(path));
    window.addEventListener('popstate',nav);
    window.addEventListener('hashchange',link);
    return()=>{unfollow();window.removeEventListener('popstate',nav);window.removeEventListener('hashchange',link)};
  },[]);

  const asGuest=(token:string)=>{
    trying.current=true;
    if(history.state?.window)history.replaceState({guest:true},'');else history.pushState({guest:true},'');
    turn(()=>{close();setGuest(token);window.scrollTo(0,0)});
  };
  const visit=(tab:Section)=>{close();void open(sectionPath[tab])};
  const query=useCallback(async <T,>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>=>
    request<T>(path,{body,bearer:session?.token,signal}),[session?.token]);
  /** Shows another plan of the same session. */
  const changePlan=async(id:string,stay=false)=>{
    const own=now.current.session!;
    ++reads.current;
    close();
    try{
      const found=await load({...own,id});
      if(!found)return;
      if(stay){keep(found.session,found,true);return}
      const address=sectionPath.Overview,to=parse(address)!;
      if(location.pathname+location.hash!==address)goTo(address);
      turnTo(to,()=>{keep(found.session,found);moved.current=true;scroll.current=0;setRoute(to);setReady(true);setSerial(n=>n+1)});
    }catch(e){notify(errorText(e))}
  };
  const ended=(message:string)=>{
    tell({title:'You are signed out',text:message});
    const to=parse(now.current.config?.mode==='connected'?'/signin':'/')!;
    history.replaceState(null,'',to.path);
    turnTo(to,()=>{close();keep(undefined);moved.current=true;scroll.current=0;setRoute(to);setReady(true);setSerial(n=>n+1)});
  };
  const refresh=useCallback(async()=>{
    if(!session?.id)return;
    const ticket=++reads.current;
    try{
      const latest=await query<Snapshot>(planURL(session.id));
      if(ticket!==reads.current)return;
      savedAt.current=Date.now();
      keepCopy({id:session.id,at:savedAt.current,data:latest,hotel:now.current.hotel??lastCopy(session.id)?.hotel,config:now.current.config});
      setOffline();
      setData(current=>current?.plan.id===latest.plan.id&&current.plan.revision===latest.plan.revision?current:latest);
      // A message about the last step can be out of date, such as "The recipient must confirm receipt."
      if(shown.current&&shown.current!==latest.plan.revision)notify('');
      shown.current=latest.plan.revision;
      setLoadError('');
    }catch(e){
      if(ticket!==reads.current)return;
      if(e instanceof RequestError&&e.status===401){ended(e.message);return}
      // The example was reset in another tab. Its new copy is in the list.
      const other=e instanceof RequestError&&e.code==='plan_unavailable'?(await query<Trip[]>('/api/plans').catch(()=>[]))[0]:undefined;
      if(ticket!==reads.current)return;
      if(other&&other.id!==session.id){void changePlan(other.id);return}
      if(e instanceof RequestError&&e.code==='network')setOffline(clock(savedAt.current||Date.now()));
      else setLoadError(errorText(e));
    }
  },[session,query]);
  const watching=!!session&&!!data&&!held&&guest===undefined&&ready&&isTrip(route.page);
  // The plan can have changed while a personal link or another page was open.
  const seen=useRef(false);
  useEffect(()=>{
    if(!watching)return;
    if(seen.current)void refresh();
    return()=>{seen.current=true};
  },[watching]);
  useEffect(()=>{
    if(!watching||windows.open)return;
    const check=()=>{if(document.visibilityState==='visible')void refresh()};
    const timer=setInterval(check,20000);
    const off=()=>setOffline(clock(savedAt.current||Date.now()));
    window.addEventListener('focus',check);window.addEventListener('online',check);window.addEventListener('offline',off);
    document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);window.removeEventListener('online',check);window.removeEventListener('offline',off);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)};
  },[watching,windows.open,refresh]);
  const isSample=!!data&&isGoa(data.plan);
  useEffect(()=>{
    if(isSample&&!hotel)void loadHotel().then(h=>h?setHotel(h):notify('The recorded example could not load. Refresh to try again.'));
  },[isSample,hotel]);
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
    try{await query('/api/logout',{})}
    catch(e){notify(errorText(e));close();return}
    ended('Nothing of the trip stays in this tab.');
  };

  const title=data&&!held&&isTrip(route.page)&&guest===undefined?data.plan.title:'';
  const heading=guest!==undefined?names.invite:[names[route.page],title].filter(Boolean).join(' · ');
  useEffect(()=>{document.title=heading?heading+' · Who’s In?':'Who’s In?'},[heading]);
  const after=<><p className="sr" role="status">{serial>1||moved.current?heading||'Who’s In?':''}</p>
    {told&&<Notice {...told} close={()=>tell(undefined)}/>}</>;
  const plain=(content?:ReactNode)=><Screen className="page"><PlainBar/><main id="content">{content}</main>{after}</Screen>;
  const failed=(text:string,retry:()=>void)=>plain(<div className="wrap" role="alert"><div className="page-head"><div><h1 className="h1">This page could not open</h1><p>{text}</p></div></div>
    <div className="hero-acts"><button type="button" className="btn" onClick={retry}>Try again</button><a className="btn plain" href="/">Go to the start</a></div></div>);

  if(failedConfig&&route.page!=='home')return failed(failedConfig,()=>location.reload());
  if(guest!==undefined)return <Friend key={'friend'+guest} token={guest} embedded={!!session&&trying.current} after={after} leave={()=>{
    if(session&&history.state?.guest)history.back();
    else if(session&&trying.current)turn(()=>setGuest(undefined));
    else{forgetInvite();location.replace('/')}
  }}/>;
  if(route.page==='home')return <Landing key="home" first={!serial} once={opened} after={after}/>;
  const laid=held&&isTrip(route.page);
  if(!laid&&(!config||!ready))return plain();
  if(route.page==='import'&&!ImportPage)return plain();
  if(route.page==='privacy')return plain(<Privacy config={config!}/>);
  if(route.page==='lost')return plain(<Lost/>);
  if(route.page==='signin')return <SignIn key="signin" config={config!} enter={keep} after={after}
    sample={async()=>{const found=await prepare(true);return typeof found==='object'&&'data' in found?found:undefined}}/>;

  // While the trip is on its way, the same page is laid out with the untouched sample.
  const view=laid?blank.data:data,story=laid?blank.hotel:hotel;
  const plan=view?.plan,goa=!!plan&&isGoa(plan);
  const canReviewSample=!!plan&&goa&&!!story&&plan.expenses.room?.version===1&&
    ['fri','sat'].every(id=>{
      const a=plan.activities[id];
      const r=a?.attendance.aman;
      return a?.version===1&&a.rosterVersion===1&&r?.status==='confirmed'&&!r.disputed&&!r.reconfirm;
    })&& !plan.proposals.some(p=>p.state!=='stale'&&(
      // "Still going" keeps the plan as it was, so the change can be reviewed again.
      (p.item.kind==='attendance'&&p.item.person==='aman'&&p.item.activity==='fri'&&!p.votes.some(v=>!v.accept&&v.person==='organizer'))||
      (p.item.kind==='split'&&p.item.expense==='room'&&p.state==='pending')));
  const bar=plan&&barTrip(plan,story,canReviewSample,dismissed===plan.id);
  // The name of somebody's own trip is not known yet either.
  if(bar&&laid&&!held.sample)bar.trip={title:'',dates:'',people:[],note:'',talk:null};
  if(route.page==='tests')return <TripScreen key={'tests'+serial} tab="Tests" {...bar} after={<><TestsFoot/>{after}</>}><Tests/></TripScreen>;
  if(!laid&&(!session||!data)||!plan||!bar){
    if(loadError||!session)return failed(loadError||'The trip could not be loaded.',()=>void open(location.href,{first:true}));
    return plain(<div className="wrap"><div className="old start"><CreatePlan standaloneSession={session} finish={id=>void changePlan(id)}/><Button tone="plain" onClick={logout}>Sign out</Button></div></div>);
  }
  const workspace:Workspace={
    laid:!!laid,
    config:config??{mode:'public'} as WebMode,data:view!,plan,session:laid?{id:'',token:'',demo:true}:session!,section:laid&&route.section==='People'?'Overview':route.section,visit,
    query:laid?never:query,write:laid?never:write,refresh:laid?never:refresh,show,close,back,notify,asGuest,
    changePlan:(id,stay)=>void changePlan(id,stay),say:(title,text)=>tell({title,text}),logout,trace:()=>{close();void open('/tests')},hotel:goa?story:undefined,
    sample:canReviewSample&&dismissed!==plan.id,canReviewSample,
    dismissSample:()=>{rememberDismissal(plan.id);setDismissed(plan.id);tell({title:'Change dismissed',text:'The plan stays as it was.'})},
  };
  // A message goes into the window that is open. On the page itself it is the short message of the design, one at a time.
  const over=<>{after}<div className="old">{windows.view(toast&&<Toast message={toast} close={()=>notify('')}/>)}</div>
    {!told&&!windows.open&&(toast?<Notice {...inTwo(toast)} close={()=>notify('')}/>:
      loadError&&<Notice title="This may be out of date" text={loadError} close={()=>setLoadError('')}/>)}</>;
  const page=route.page==='ask'?<Ask key={'ask'+plan.id} {...bar} blank={!!laid} after={over}/>:
    route.page==='import'?ImportPage&&<ImportPage key={'import'+plan.id} {...bar} blank={!!laid} after={over}/>:
    <TripScreen key={route.page+epoch} blank={!!laid} sample={laid?held.sample:goa} tab={tabs[route.page as keyof typeof tabs]} stage={bar.stage} trip={{...bar.trip,topic}} wrap={route.page!=='plan'} after={over}>
      {/* The page changes its own address, so a page that comes back reads the newest one. */}
      {route.page==='change'?<Change key={serial} about={setTopic}at={location.pathname==='/change'?location.pathname+location.hash:route.path}/>:
        route.page==='costs'?<Costs/>:route.page==='decisions'?<Decisions/>:<Plan/>}
    </TripScreen>;
  return <Context.Provider value={workspace}>{page}</Context.Provider>;
}
createRoot(mount).render(<Boundary page><App/></Boundary>);
