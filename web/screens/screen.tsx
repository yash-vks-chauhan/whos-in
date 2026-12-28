import { Fragment,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode } from 'react';
import WhosIn,{ type BarTrip,type Look,type Stage,type Tab } from '../look/index.js';
import { usePull,Wait,type Kind } from '../wait.js';
import { Context } from '../ui.js';

const looks:Look[]=['light','dark','sea'];
const saved=():Look=>looks.find(l=>l===WhosIn.memory.get('theme'))??'light';
/** The browser's own bars and the space around the page follow the look. */
function ground(root:Element){
  const colour=getComputedStyle(root).getPropertyValue('--bg').trim();
  document.documentElement.style.background=colour;
  document.documentElement.style.colorScheme=root.getAttribute('data-theme')==='dark'?'dark':'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content',colour);
}

/**
 * The outer element of every page. The theme button in a bar changes its look and remembers it.
 * On pages with steps or modes, and where `glass` is set, the light in the glass follows the pointer over the whole page.
 */
export function Screen({className='',id,step,mode,glass,children}:{className?:string;id?:string;step?:string;mode?:string;glass?:boolean;children:ReactNode}){
  const ref=useRef<HTMLDivElement>(null);
  const [look]=useState(saved);
  useLayoutEffect(()=>ground(ref.current!),[]);
  useEffect(()=>{
    const watch=new MutationObserver(()=>ground(ref.current!));
    watch.observe(ref.current!,{attributes:true,attributeFilter:['data-theme']});
    return()=>watch.disconnect();
  },[]);
  return <div ref={ref} className={('app '+className).trim()} id={id} data-theme={look} data-step={step} data-mode={mode} data-stage={step||mode||glass?'':undefined} tabIndex={-1}>{children}</div>;
}
export const Skip=()=><a className="skip" href="#content">Skip to the content</a>;

/** The bar of the sign-in page: the name, and the look. */
export function PlainBar(){
  return <header className="wi-top"><div className="wrap"><div className="wi-bar" style={{gridTemplateColumns:'1fr auto'}}>
    <a className="wi-brand" href="/" aria-label="Who’s In?, home" style={{justifySelf:'start'}}><WhosIn.Mark size={26}/><span>Who’s In?</span></a><WhosIn.Theme/>
  </div></div></header>;
}

/** A page about one trip: the bar above, the page, and the tabs at the bottom of a phone. */
export function TripScreen({tab,trip,stage,wrap,blank,sample,children,after}:{tab:Tab;trip?:BarTrip;stage?:Stage;wrap?:boolean;blank?:boolean;sample?:boolean;children:ReactNode;after?:ReactNode}){
  const tabs=['Plan','Costs','Decisions','Ask'].includes(tab);
  const main=useRef<HTMLElement>(null),refresh=useContext(Context)?.refresh;
  usePull(main,blank?undefined:refresh);
  return <Screen className="page" glass={tab!=='Tests'}><Skip/>
    <header className="wi-top stick app-top"><div className="wrap"><WhosIn.AppBar page={tab} stage={stage} trip={trip}/></div></header>
    <main id="content" ref={main} tabIndex={-1} className={wrap?'wrap':undefined}><Wait key={blank?'blank':'page'} kind={tab.toLowerCase() as Kind} blank={blank} sample={sample}/><Fragment key={blank&&!sample?'laid':'there'}>{children}</Fragment></main>
    {tabs&&<WhosIn.Tabs page={tab} name={trip?.title}/>}{after}
  </Screen>;
}

/** The short message of the design. It closes itself after six seconds. */
export function Notice({title,text,close}:{title:string;text?:string;close:()=>void}){
  useEffect(()=>{const id=setTimeout(close,6000);return()=>clearTimeout(id)},[title,text]);
  return <div className="toast" role="status"><p><b><span>{title}</span></b>{text&&<span>{text}</span>}</p><button type="button" onClick={close}>Close</button></div>;
}
