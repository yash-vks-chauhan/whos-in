import { createContext,useContext,useEffect,useRef,useState,type ReactNode,type ComponentProps,type FormEvent,type RefObject } from 'react';
import { Check, CircleAlert, ChevronRight, LoaderCircle, X, type LucideIcon } from 'lucide-react';
import { errorText,type Snapshot,type Plan,type WebMode,type Session,type Hotel,type Method } from './api.js';
import { useLayer,type Show } from './layer.js';

export const sections=['Overview','Itinerary','People','Expenses','Decisions'] as const;
export type Section=typeof sections[number];
export type Workspace={
  config:WebMode;session:Session; data:Snapshot; plan:Plan; hotel?:Hotel; section:Section;
  show:Show;
  /** Closes every open window. */
  close:()=>void;
  /** Closes only this window. A window that was kept below comes back. */
  back:()=>void;
  /** `stay` keeps the page that is open, for the sample that starts again. */
  visit:(section:Section)=>void; changePlan:(id:string,stay?:boolean)=>void;
  refresh:()=>Promise<void>; notify:(message:string)=>void; logout:()=>void;
  /** The short message of the design, with a title and a line below it. */
  say:(title:string,text?:string)=>void;
  /** What a link such as "Add a chat" wants to open on the plan. Call `settled` once it is open. */
  intent?:'import'; settled:()=>void;
  asGuest:(token:string)=>void; trace:()=>void; dismissSample:()=>void;sample:boolean;canReviewSample:boolean;
  query:<T>(path:string,body?:unknown,signal?:AbortSignal)=>Promise<T>;
  write:<T=Record<string,unknown>>(path:string,body?:unknown,method?:Method)=>Promise<T>;
};
export const Context=createContext<Workspace|null>(null);
export function usePlan():Workspace{
  const value=useContext(Context);
  const layer=useLayer();
  if(!value)throw Error('Missing active plan.');
  if(!layer)return value;
  // Work that ends after its window was closed must not touch the window that is open now.
  return {...value,show:layer.show,close:layer.close,back:layer.back,
    visit:section=>{if(layer.open())value.visit(section)},
    changePlan:(id,stay)=>{if(layer.open())value.changePlan(id,stay)}};
}

/**
 * A pressed button can disappear with its row, and a window can close after its button is gone.
 * The keyboard then continues here and not at the top of the page. Use the result as onFocus.
 */
export function useKeptFocus(fallback:RefObject<HTMLElement|null>){
  const last=useRef<Element>(null);
  useEffect(()=>{
    if(!last.current||last.current.isConnected||document.querySelector('dialog[open]'))return;
    last.current=null;
    if(document.activeElement===document.body)fallback.current?.focus({preventScroll:true});
  });
  return (e:{target:Element})=>{last.current=e.target};
}

export function useAction(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const guard=useRef(false);
  const run=async(job:()=>Promise<void>,e?:FormEvent)=>{
    e?.preventDefault();
    if(guard.current)return;
    guard.current=true;
    setBusy(true);
    setError('');
    try{await job()}catch(err){setError(errorText(err))}
    finally{setBusy(false);guard.current=false}
  };
  return {run,busy,error,clear:()=>setError('')};
}
export function useResource<T>(key:string,loader:(signal:AbortSignal)=>Promise<T>){
  const [loaded,setLoaded]=useState<{key:string;attempt:number;data?:T;error?:string}>();
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    void loader(ctrl.signal).then(value=>{if(!ctrl.signal.aborted)setLoaded({key,attempt,data:value})}).catch(e=>{if(!ctrl.signal.aborted)setLoaded({key,attempt,error:errorText(e)})});
    return ()=>ctrl.abort();
  },[key,attempt]);
  const current=loaded?.key===key&&loaded.attempt===attempt?loaded:undefined;
  return {data:current?.data,error:current?.error??'',retry:()=>setAttempt(n=>n+1)};
}
export function Brand({onClick}:{onClick?:()=>void}){
  const content=<><img width="41" height="41" src="/brand.svg" alt=""/>Who’s In?</>;
  return onClick?<button className="brand" onClick={onClick} aria-label="Who’s In? Home">{content}</button>:<span className="brand">{content}</span>;
}

export function Button({className='',tone='outline',size='md',busy,children,type='button',onClick,...props}:
  ComponentProps<'button'>&{tone?:'primary'|'outline'|'plain'|'ink'|'danger'|'subtle'|'soft';size?:'sm'|'md'|'lg';busy?:boolean}){
  // A busy button keeps the keyboard focus, so it is not disabled. It only ignores a press.
  return <button {...props} type={type} aria-disabled={busy||undefined} aria-busy={busy||undefined}
      onClick={e=>{if(busy)e.preventDefault();else onClick?.(e)}} className={`btn ${tone} ${size} ${className}`}>
    {busy?<LoaderCircle className="spin" aria-hidden="true" size={17}/>:null}{children}
  </button>;
}
export function IconButton({label,icon:Icon,className='',...props}:ComponentProps<'button'>&{label:string;icon:LucideIcon}){
  return <button type="button" {...props} className={'icon-btn '+className} aria-label={label} title={label}><Icon size={20} aria-hidden="true"/></button>;
}
export function Loading({label='Loading…'}:{label?:string}){
  return <div role="status" className="loading"><LoaderCircle size={20} className="spin" aria-hidden="true"/>{label}</div>;
}
export function ErrorLine({message,retry}:{message?:string;retry?:()=>void}){
  return message?<div className="error-line" role="alert"><CircleAlert size={18}/><span>{message}</span>{retry&&<Button size="sm" onClick={retry}>Retry</Button>}</div>:null;
}
export function Message({children,warning=false}:{children:ReactNode;warning?:boolean}){
  return <div className={'note'+(warning?' warn':'')}>{children}</div>;
}
export function Empty({icon:Icon,title,children,action}:{icon:LucideIcon;title:string;children:ReactNode;action?:ReactNode}){
  return <div className="empty"><span className="tile"><Icon size={24}/></span><h3>{title}</h3><p>{children}</p>{action}</div>;
}
export function Tag({tone='grey',children}:{tone?:'green'|'amber'|'blue'|'grey'|'coral'|'purple';children:ReactNode}){
  return <span className={'tag '+tone}>{children}</span>;
}
export function PanelTitle({icon:Icon,title,end}:{icon?:LucideIcon;title:ReactNode;end?:ReactNode}){
  return <div className="panel-title"><h2>{Icon&&<Icon size={20} aria-hidden="true"/>}{title}</h2>{end}</div>;
}
export function Caption({children}:{children:ReactNode}){return <p className="caption">{children}</p>}

const faces:Record<string,number>={aman:0,neha:1,priya:2,rahul:3,organizer:4};
const palette=[
  ['#f6bd78','#b97046','#202e34','#12675c'],
  ['#96c8c2','#da9367','#38262e','#d94a33'],
  ['#d3baf3','#ebad7b','#291f24','#fff1c5'],
  ['#ffd59b','#ac6040','#25272b','#526391'],
  ['#b9d8d0','#db8c61','#272529','#294342'],
] as const;
// All avatars are original illustrations. Name labels never leave this page.
export function Avatar({name,size='md',label=true}:{name:string;size?:'xs'|'sm'|'md'|'lg'|'xl';label?:boolean}){
  const key=name.trim().toLowerCase();
  const index=Object.hasOwn(faces,key)?faces[key]!: -1;
  const code=Array.from(name).reduce((n,s)=>(n*31+s.charCodeAt(0))%997,0);
  const [bg,skin,hair,top]=palette[index>=0?index:code%palette.length]!;
  const initial=Array.from(name)[0]?.toUpperCase();
  return <span title={label?name:undefined} aria-hidden="true" className={'avatar '+size}>
    <svg viewBox="0 0 48 48" fill="none">
      <rect width="48" height="48" fill={bg}/>
      {index<0?<text x="24" y="32" textAnchor="middle" fontSize="24" fontWeight="700" fill="#302c2a">{initial}</text>:<>
        {(index===1||index===2)&&<path fill={hair} d="M10 18Q10 3 23 4Q40 3 38 22L42 39H6Z"/>}
        <path d="M4 50Q7 35 24 35T44 50" fill={top}/>
        <path d="M21 30H28V38Q24 42 20 38Z" fill={skin}/>
        <ellipse cx="13" cy="25" rx="3" ry="4" fill={skin}/><ellipse cx="35" cy="25" rx="3" ry="4" fill={skin}/>
        <path d="M12 18Q12 6 24 7T36 18L34 28Q32 36 24 36Q16 36 14 28Z" fill={skin}/>
        <path fill={hair} d={[
          'M12 24Q7 18 10 13Q9 7 15 8Q18 1 23 5Q30 0 34 8Q41 8 36 24L33 16Q30 13 26 16Q19 18 15 14Z',
          'M12 23Q7 6 23 6Q38 5 36 25L33 18L25 11Q21 17 14 18Z',
          'M12 25Q7 12 14 9Q19 0 28 6Q38 6 36 26L33 18Q22 20 16 12Z',
          'M12 24Q7 11 15 8Q18 5 29 5L35 3Q43 15 36 24L32 14Q25 18 15 16Z',
          'M12 23Q7 18 11 13Q8 8 15 8Q16 4 21 6Q25 1 31 6Q41 6 36 24L32 15Q24 11 16 15Z',
        ][index]}/>
        <path d="M19 22v2m10-2v2" stroke="#34241f" strokeWidth="2.1" strokeLinecap="round"/>
        {index===3&&<path d="M14 25Q20 37 26 31Q30 32 35 24Q35 36 24 37Q14 36 14 25" fill={hair}/>}
        <path d="M21 29q3 2.8 6 0" stroke="#582f29" strokeWidth="1.35" strokeLinecap="round"/>
        {(index===4||index===1)&&<g stroke="#312829" strokeWidth="1.4"><circle cx="19" cy="23" r="4"/><circle cx="29" cy="23" r="4"/><path d="M23 23h2"/></g>}
        {index===2&&<><circle cx="12" cy="28" r="1.6" fill="#fff0ae"/><circle cx="36" cy="28" r="1.6" fill="#fff0ae"/></>}
      </>}
    </svg>
  </span>;
}
export function AvatarGroup({names,limit=5}:{names:string[];limit?:number}){
  return <span className="avatars" aria-label={names.join(', ')}>
    {names.slice(0,limit).map((n,i)=><Avatar key={i} size="sm" name={n}/>)}
    {names.length>limit&&<span className="avatar more sm">+{names.length-limit}</span>}
  </span>;
}
export function RowLink({icon:Icon,title,detail,onClick,children}:{icon?:LucideIcon;title:string;detail?:string;onClick:()=>void;children?:ReactNode}){
  return <button className="row-link" onClick={onClick}>{Icon&&<span className="tile"><Icon size={19}/></span>}
    <span className="grow"><b>{title}</b>{detail&&<small>{detail}</small>}</span>{children}<ChevronRight size={18}/></button>;
}
export function DialogTitle({children,lead,mark}:{children:ReactNode;lead?:ReactNode;mark?:ReactNode}){
  const ref=useRef<HTMLHeadingElement>(null);
  const id=useLayer()?.titleId??'dialog-title';
  const box=()=>{const dialog=ref.current?.closest('dialog');return dialog?.open?dialog:undefined};
  useEffect(()=>{box()?.scrollTo(0,0)},[]);
  useEffect(()=>{
    // The next step replaces the button that was pressed. Continue from its first field or its title.
    const dialog=box(),active=document.activeElement;
    if(dialog&&(!active||active===document.body||active===dialog))
      (dialog.querySelector<HTMLElement>('[data-focus]')??ref.current)?.focus({preventScroll:true});
  });
  return <header className="dialog-title">{mark}<h2 id={id} ref={ref} tabIndex={-1}>{children}</h2>{lead&&<p>{lead}</p>}</header>;
}
export function Toast({message,close}:{message:string;close:()=>void}){
  useEffect(()=>{const id=setTimeout(close,4500);return()=>clearTimeout(id)},[message]);
  return <div className="toast" role="status"><Check size={18}/>{message}<IconButton icon={X} label="Dismiss" onClick={close}/></div>;
}
