import { createContext,useContext,useEffect,useRef,useState,type ReactNode,type ComponentProps,type FormEvent } from 'react';
import { Check, CircleAlert, ChevronRight, X, type LucideIcon } from 'lucide-react';
import { errorText,people,type Snapshot,type Plan,type WebMode,type Session,type Hotel,type Method } from './api.js';
import { useLayer,type Show } from './layer.js';
import { toned } from './trip.js';
import { ListWait,Rolling } from './waits.js';

export const sections=['Overview','Itinerary','People','Expenses','Decisions'] as const;
export type Section=typeof sections[number];
export type Workspace={
  /** The trip is still on its way. The page is only laid out, and nobody can see or press its words. */
  laid?:boolean;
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
export function Button({className='',tone='outline',size='md',busy,children,type='button',onClick,...props}:
  ComponentProps<'button'>&{tone?:'primary'|'outline'|'plain'|'ink'|'danger';size?:'sm'|'md';busy?:boolean}){
  // A busy button keeps the keyboard focus, so it is not disabled. It only ignores a press.
  return <button {...props} type={type} aria-disabled={busy||undefined} aria-busy={busy||undefined}
      onClick={e=>{if(busy)e.preventDefault();else onClick?.(e)}} className={`btn ${tone} ${size} ${className}`}>
    {busy?<Rolling size={20}/>:null}{children}
  </button>;
}
export function IconButton({label,icon:Icon,className='',...props}:ComponentProps<'button'>&{label:string;icon:LucideIcon}){
  return <button type="button" {...props} className={'icon-btn '+className} aria-label={label} title={label}><Icon size={20} aria-hidden="true"/></button>;
}
export function Loading({label='Loading…'}:{label?:string}){
  return <ListWait label={label}/>;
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
export function Tag({tone='grey',children}:{tone?:'green'|'amber'|'grey'|'coral';children:ReactNode}){
  return <span className={'tag '+tone}>{children}</span>;
}
export function Caption({children}:{children:ReactNode}){return <p className="caption">{children}</p>}

const marble={xs:23,sm:32,md:36,lg:48} as const;
/** The same glass that stands for this person on the pages. Clear glass is somebody outside the plan. */
export function Avatar({name,size='md'}:{name:string;size?:keyof typeof marble}){
  const plan=useContext(Context)?.plan,tone=plan&&toned(people(plan).map(p=>p.name)).find(t=>t.name===name)?.tone;
  return <span className={'gm is-in'+(tone?' gm-'+tone.toLowerCase():'')} style={{'--s':marble[size]+'px'} as object} aria-hidden="true"/>;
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
