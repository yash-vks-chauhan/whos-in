import { Component,useCallback,useEffect,useRef,useState,type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Layer,type LayerValue,type Show,type ShowOptions } from './layer.js';
import { Screen } from './screens/screen.js';
import { Button,IconButton } from './ui.js';

type Window={
  key:number;node:ReactNode;wide?:boolean;drawer?:boolean;
  /** Text was typed into a form, or a component asked to be kept. */
  guard:{typed:boolean;held:Map<string,string>};
};
const lost='Close this window and lose what you typed?';
const question=(w:Window)=>[...w.guard.held.values()].at(-1)??(w.guard.typed?lost:undefined);
const marked=()=>history.state?.window===true;
const content=(x:EventTarget)=>x instanceof HTMLInputElement&&['checkbox','radio'].includes(x.type)?x.checked:
  x instanceof HTMLInputElement||x instanceof HTMLTextAreaElement||x instanceof HTMLSelectElement?x.value:undefined;

/** A page that could not load a file, or that failed, says so and can be reloaded. */
export class Boundary extends Component<{children:ReactNode;page?:boolean},{failed:boolean}>{
  override state={failed:false};
  static getDerivedStateFromError(){return {failed:true}}
  override render(){
    if(!this.state.failed)return this.props.children;
    const title='This part could not open',text='Check the connection and reload the page. Saved plans are not affected.',reload=()=>location.reload();
    if(this.props.page)return <Screen className="page"><main className="wrap" role="alert"><div className="page-head"><div><h1 className="h1">{title}</h1><p>{text}</p></div></div>
      <div className="hero-acts"><button type="button" className="btn" onClick={reload}>Reload the page</button></div></main></Screen>;
    return <div className="col" role="alert"><h2 id="dialog-title">{title}</h2><p>{text}</p><Button tone="primary" onClick={reload}>Reload the page</Button></div>;
  }
}

function DialogBox({win,top,asked,toast,value,dismiss,keep,leave}:{
  win:Window;top:boolean;asked?:string;toast?:ReactNode;value:LayerValue;dismiss:()=>void;keep:()=>void;leave:()=>void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const last=useRef<HTMLElement|null>(null);
  const opened=useRef(0);
  const pressed=useRef(false);
  // What each field held when it was entered. Text that was typed and removed again is no loss.
  const fields=useRef(new Map<Element,string|boolean>());
  useEffect(()=>{
    if(!top)return;
    const el=ref.current!;
    const origin=document.activeElement;
    el.showModal();
    opened.current=performance.now();
    (last.current?.isConnected?last.current:el.querySelector<HTMLElement>('[data-focus]'))?.focus();
    return ()=>{
      const focused=document.activeElement;
      last.current=focused instanceof HTMLElement&&el.contains(focused)?focused:null;
      el.close();
      if(origin instanceof HTMLElement&&origin.isConnected)origin.focus({preventScroll:true});
    };
  },[top]);
  useEffect(()=>{if(asked)ref.current?.querySelector<HTMLElement>('.ask-close button')?.focus()},[asked]);
  const outside=(e:{target:EventTarget;currentTarget:HTMLElement;clientX:number;clientY:number})=>{
    if(e.target!==e.currentTarget)return false;
    const box=e.currentTarget.getBoundingClientRect();
    return e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom;
  };
  return <dialog ref={ref} className={win.drawer?'sheet':win.wide?'wide':''} aria-labelledby={value.titleId}
    onCancel={e=>{if(e.target===e.currentTarget){e.preventDefault();dismiss()}}}
    onClose={e=>{
      // The browser can close a window on a second Escape without asking.
      if(e.target!==e.currentTarget||!top||ref.current?.open)return;
      if(question(win)){ref.current?.showModal();dismiss()}else leave();
    }}
    onPointerDown={e=>{pressed.current=outside(e)}}
    onClick={e=>{
      // Ignore the second click of a double click, and a text selection that ends outside.
      if(pressed.current&&outside(e)&&performance.now()-opened.current>500)dismiss();
    }}
    onFocus={e=>{if(content(e.target)!==undefined&&!fields.current.has(e.target))fields.current.set(e.target,content(e.target)!)}}
    onInput={e=>{
      const field=e.target as Element,form=field.closest('form');
      if(!form||form.hasAttribute('data-free'))return;
      if(!fields.current.has(field))win.guard.typed=true;
      else win.guard.typed=[...fields.current].some(([x,before])=>content(x)!==before&&!x.closest('[data-free]'));
    }}>
    {asked&&<div className="ask-close" role="alertdialog" aria-label={asked}><b>{asked}</b>
      <div className="actions"><Button size="sm" onClick={keep}>Keep it open</Button><Button size="sm" tone="danger" onClick={leave}>Close</Button></div></div>}
    <div className="dialog-wrap"><IconButton label="Close" className="modal-x" icon={X} onClick={dismiss}/>
      <Layer.Provider value={value}><Boundary>{win.node}</Boundary></Layer.Provider></div>
    {top&&toast}
  </dialog>;
}

/**
 * Windows above a page. Escape, the X, a click outside and the Back button of the
 * phone close the top one, and ask first when something would be lost.
 */
export function useDialogs(onShow?:()=>void){
  const [stack,setStack]=useState<Window[]>([]);
  const [asking,setAsking]=useState<{key:number;text:string;then?:()=>void}>();
  const now=useRef(stack);
  const opening=useRef(onShow);
  opening.current=onShow;
  const serial=useRef(0);
  const own=useRef(false);
  const used=useRef(false);
  const change=useCallback((next:Window[])=>{now.current=next;setStack(next);setAsking(undefined)},[]);
  const place=useCallback((below:Window[],node:ReactNode,{stack:_,...options}:ShowOptions={})=>{
    // An earlier message would cover the buttons of the new window.
    opening.current?.();
    change([...below,{node,key:++serial.current,guard:{typed:false,held:new Map()},...options}]);
  },[change]);
  const show=useCallback<Show>((node,options)=>place(options?.stack?now.current:[],node,options),[place]);
  const close=useCallback(()=>{if(now.current.length)change([])},[change]);
  const back=useCallback(()=>change(now.current.slice(0,-1)),[change]);
  /** Returns true when a window stays open. */
  const dismiss=useCallback(()=>{
    const top=now.current.at(-1);
    if(!top)return false;
    const text=question(top);
    if(text){setAsking({key:top.key,text});return true}
    back();
    return now.current.length>0;
  },[back]);

  const open=stack.length>0;
  useEffect(()=>{
    // One history entry stands for the open windows, so Back closes them and keeps the page.
    if(open){
      used.current=true;
      if(!marked())history.pushState({window:true},'');
    }else if(used.current&&marked()){
      own.current=true;
      history.back();
      const id=setTimeout(()=>{own.current=false},1000);
      return ()=>clearTimeout(id);
    }
  },[open]);
  useEffect(()=>{
    const pop=()=>{
      const mine=own.current;
      own.current=false;
      const stays=mine?now.current.length>0:dismiss();
      if(stays&&!marked())history.pushState({window:true},'');
    };
    window.addEventListener('popstate',pop);
    return ()=>window.removeEventListener('popstate',pop);
  },[dismiss]);

  const layers=useRef(new Map<number,LayerValue>());
  const layer=(w:Window,depth:number)=>{
    const known=layers.current.get(w.key);
    if(known)return known;
    const isOpen=()=>now.current.some(x=>x.key===w.key);
    const below=()=>now.current.slice(0,now.current.findIndex(x=>x.key===w.key));
    const value:LayerValue={
      titleId:'dialog-title'+(depth?'-'+depth:''),open:isOpen,
      // The new window takes the place of this one. Windows below still have something to do.
      show:(node,options)=>{if(isOpen())place(options?.stack?now.current:below(),node,options)},
      close:()=>{if(isOpen())close()},
      back:()=>{if(isOpen())change(below())},
      leave:then=>{
        const text=now.current.map(question).findLast(Boolean),top=now.current.at(-1);
        if(!isOpen()||!top)return;
        if(text)setAsking({key:top.key,text,then});
        else{then();close()}
      },
      hold:(id,text)=>{
        if(text===undefined)w.guard.held.delete(id);else w.guard.held.set(id,text);
        // The question on the screen follows. "Stop the analysis?" makes no sense once it has ended.
        setAsking(old=>{
          if(old?.key!==w.key||old.then)return old;
          const next=question(w);
          return next?(next===old.text?old:{...old,text:next}):undefined;
        });
      },
    };
    layers.current.set(w.key,value);
    return value;
  };
  useEffect(()=>{for(const key of layers.current.keys())if(!stack.some(w=>w.key===key))layers.current.delete(key)},[stack]);
  /** The windows. A message goes into the top one, because everything behind it is out of reach. */
  const view=(toast?:ReactNode)=>stack.map((w,i)=>{
    const top=i===stack.length-1;
    return <DialogBox key={w.key} win={w} top={top} toast={toast} value={layer(w,i)}
      asked={top&&asking?.key===w.key?asking.text:undefined} dismiss={dismiss} keep={()=>setAsking(undefined)}
      leave={()=>{if(asking?.then){asking.then();close()}else back()}}/>;
  });
  return {show,close,back,open,view};
}
/** Opens an address. The history entry of an open window is replaced, so Back never needs a second press. */
export function goTo(url:string){
  if(marked())history.replaceState(null,'',url);
  else history.pushState(null,'',url);
}
