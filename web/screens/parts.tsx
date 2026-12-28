import { useEffect,useState,type ReactNode } from 'react';
import { displayDate,displayTime,money,people,plainAmount,planURL,type Activity,type Plan } from '../api.js';
import { still } from '../route.js';
import { useAction,usePlan } from '../ui.js';
import { toned } from '../trip.js';

export type Friend={id:string;name:string;tone:string};
/** Everyone in the plan by name, each with the colour of their glass. */
export function friends(plan:Plan):Friend[]{
  const all=people(plan),tones=toned(all.map(p=>p.name));
  return all.map((p,i)=>({id:p.id,name:p.name,tone:tones[i]!.tone}));
}
export type MarbleState='in'|'out'|'maybe'|'asked'|'none';
/** One person as glass. The name stands next to it, so it is only a picture. */
export const Marble=({tone,state='in',size}:{tone:string;state?:MarbleState;size:number})=>
  <span className={'gm gm-'+tone.toLowerCase()+' is-'+state} style={{'--s':size+'px'} as object} aria-hidden="true"/>;
const line={fill:'none',stroke:'currentColor',strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true} as const;
export const Chevron=()=><svg className="wi-chev" width="16" height="16" viewBox="0 0 12 12" {...line} strokeWidth="1.6"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>;
export const Arrow=({back}:{back?:boolean})=><svg width="18" height="18" viewBox="0 0 18 18" {...line} strokeWidth="1.7"><path d={back?'M15 9H3M7.500 4.5L3 9l4.500 4.500':'M3 9h12M10.5 4.5L15 9l-4.5 4.5'}/></svg>;

/** "Fri 15 Jan, 2:00 pm" */
export const whenText=(a?:Activity)=>[displayDate(a?.date)?.replace(/^(\p{L}+),/u,'$1'),displayTime(a?.time)].filter(Boolean).join(', ')||'No date yet';
/** "15 Jan, 2 pm", for the narrow column beside the glass. */
export const whenShort=(a:Activity)=>[displayDate(a.date)?.replace(/^\p{L}+,?\s/u,''),displayTime(a.time)?.replace(':00','')].filter(Boolean).join(', ')||'No date yet';

/** True on a phone, where the design changes from tables to rows. */
export function useNarrow(width=760){
  const query=`(max-width:${width}px)`;
  const [narrow,set]=useState(()=>matchMedia(query).matches);
  useEffect(()=>{
    const m=matchMedia(query),change=()=>set(m.matches);
    change();m.addEventListener('change',change);
    return()=>m.removeEventListener('change',change);
  },[query]);
  return narrow;
}

/** The sign in front of an amount: "₹". */
export const signOf=(currency:string)=>money(0,currency).replace(/[\d.,]+/,'');
/** An amount without its cents, for the big number beside the glass. */
export function whole(minor:number,currency:string,round=Math.round){
  const unit=Math.round(1/Number(plainAmount(1,currency)));
  return money(minor<unit?minor:round(minor/unit)*unit,currency);
}
/** An amount while it is typed, with its commas. `digits` limits the whole part. */
export function amountText(raw:string,currency:string){
  const [whole,part]=raw.split('.');
  return (whole?Number(whole).toLocaleString(currency==='INR'?'en-IN':'en-US'):part==null?'':'0')+(part==null?'':'.'+part);
}
/** Reads the field after a key. The caret stays behind the same digit. */
export function readAmount(el:HTMLInputElement,currency:string,sign='',digits=7){
  const places=plainAmount(1,currency).split('.')[1]?.length??0,keep=(x:string)=>x.replace(/[^0-9.]/g,'');
  const before=keep(el.value.slice(0,el.selectionStart??el.value.length)).length;
  const raw=new RegExp(`^0*(\\d{0,${digits}}${places?`(?:\\.\\d{0,${places}})?`:''})`).exec(keep(el.value))?.[1]??'';
  const text=raw?sign+amountText(raw,currency):'';
  let caret=0,left=Math.min(before,raw.length);
  while(left>0&&caret<text.length){if(/[0-9.]/.test(text[caret]!))left--;caret++}
  requestAnimationFrame(()=>{if(document.activeElement===el&&el.value===text)el.setSelectionRange(caret,caret)});
  return {raw,text};
}

export const toTop=()=>window.scrollTo({top:0,behavior:still()?'auto':'smooth'});
/** The way back to the first state of the sample. */
export function StartAgain({top,after}:{top?:number;after:()=>void}){
  const {plan,write,changePlan}=usePlan();
  const {run,busy,error}=useAction();
  return <div className="acts" style={{paddingTop:top}}><p className="tiny">{error||'This is a sample trip.'}</p>
    <button type="button" className="quiet" aria-busy={busy||undefined} onClick={()=>run(async()=>{
      const next=await write<{id:string}>(planURL(plan.id,'reset'),{revision:plan.revision});
      changePlan(next.id,true);after();
    })}>Start the sample again</button></div>;
}
/** One more thing that needs a look, with the way to it. */
export const NeedRow=({text,children}:{text:ReactNode;children:ReactNode})=><li className="row need"><span>{text}</span><span className="push">{children}</span></li>;
