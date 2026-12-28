import { flushSync } from 'react-dom';
import { sections,type Section } from './ui.js';

/** The pages that show a trip, and the ones that work without one. */
export type TripPage='plan'|'change'|'costs'|'decisions'|'ask';
export type Page='home'|'signin'|'tests'|'invite'|TripPage;
export type Route={
  page:Page;
  /** The address of the page itself. "/sample" and "/import" lead to another one. */
  path:string;
  section:Section;
  /** The visitor asked for the sample trip and not for their own. */
  sample?:boolean;
  /** What opens on top of the plan. */
  intent?:'import';
};
export const sectionPath:Record<Section,string>={Overview:'/plan',Itinerary:'/plan#itinerary',People:'/plan#people',Expenses:'/costs',Decisions:'/decisions'};
const onPlan:Section[]=['Overview','Itinerary','People'];
export const isTrip=(page:Page):page is TripPage=>['plan','change','costs','decisions','ask'].includes(page);

/** Reads an address of this site. Addresses of the first version, such as "/#people", still lead to their page. */
export function parse(url:string):Route|undefined{
  const {pathname,hash}=new URL(url,location.origin);
  const plain=(page:Page,path='/'+page):Route=>({page,path,section:'Overview'});
  switch(pathname){
    case '/':case '/index.html':{
      const section=sections.find(s=>'#'+s.toLowerCase()===hash);
      return section?parse(sectionPath[section]):plain('home','/'+hash);
    }
    case '/signin':return plain('signin');
    case '/tests':case '/trace':return plain('tests');
    case '/invite':return plain('invite');
    case '/sample':return {...plain('plan'),sample:true};
    case '/plan':{
      const section=onPlan.find(s=>'#'+s.toLowerCase()===hash)??'Overview';
      return {page:'plan',path:sectionPath[section],section};
    }
    // The part after "#" names the change. Without it the page shows the newest one.
    case '/change':return plain('change','/change'+hash);
    case '/import':return {...plain('plan'),intent:'import'};
    case '/costs':return {...plain('costs'),section:'Expenses'};
    case '/decisions':return {...plain('decisions'),section:'Decisions'};
    case '/ask':return plain('ask');
  }
}

export const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
/** One page becomes the next the way the design does it. The stylesheet holds the movement. */
export function turn(change:()=>void){
  const run=()=>{flushSync(change)};
  if(!document.startViewTransition||still()||document.visibilityState==='hidden')return run();
  const move=document.startViewTransition(run);
  // A second press ends the first movement. That is not an error.
  move.ready.catch(()=>{});
  move.finished.catch(()=>{});
}

const key='whos-in:scroll';
const places=new Map<string,number>();
export const rememberPlace=(path:string)=>{places.set(path,window.scrollY)};
export const placeOf=(path:string)=>places.get(path)??0;
/** The site restores the scroll position itself, because a page is only as long as its content once that is there. */
export function keepPlaces(){
  history.scrollRestoration='manual';
  try{
    const [path,y]=JSON.parse(sessionStorage.getItem(key)??'[]') as [string?,number?];
    const kind=(performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined)?.type;
    if(path===location.pathname&&typeof y==='number'&&kind!=='navigate')places.set(parse(location.href)?.path??path,y);
  }catch{ /* start at the top */ }
  window.addEventListener('pagehide',()=>{
    try{sessionStorage.setItem(key,JSON.stringify([location.pathname,window.scrollY]))}catch{ /* start at the top */ }
  });
}

/** Ordinary links of this site change the page without loading it again. */
export function followLinks(open:(path:string)=>void){
  const click=(e:MouseEvent)=>{
    if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||!(e.target instanceof Element))return;
    const link=e.target.closest('a');
    const href=link?.getAttribute('href');
    if(!link||!href?.startsWith('/')||link.target||link.hasAttribute('download')||!parse(href))return;
    e.preventDefault();
    open(href);
  };
  document.addEventListener('click',click);
  return()=>document.removeEventListener('click',click);
}
