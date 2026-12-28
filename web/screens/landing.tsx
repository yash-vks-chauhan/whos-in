import { useEffect,useLayoutEffect,useState,type ReactNode } from 'react';
import WhosIn from '../look/index.js';
import { SiteSplash } from '../look/motion.js';
import { Screen,Skip } from './screen.js';

const narrow='(max-width: 760px)';
/** The website. A computer shows one long film that follows the scroll position, a phone its own page. */
export function Landing({first,once,after}:{first?:boolean;once:string;after?:ReactNode}){
  // The website opens once in each visit, and only at its top.
  const [opens]=useState(()=>!!first&&!location.hash);
  useLayoutEffect(()=>document.documentElement.classList.remove('sp-first'),[]);
  const [slim,setSlim]=useState(()=>matchMedia(narrow).matches);
  useEffect(()=>{
    const small=matchMedia(narrow),turned=()=>setSlim(small.matches);
    small.addEventListener('change',turned);
    turned();
    return()=>small.removeEventListener('change',turned);
  },[]);
  return <Screen className="site" id="top"><Skip/>{opens&&<SiteSplash once={once}/>}
    <header className="wi-top"><div className="wrap"><WhosIn.SiteBar/></div></header>
    <main id="content" tabIndex={-1}>{slim?<WhosIn.PhoneLanding/>:<WhosIn.Film/>}</main>
    <footer className="wrap foot"><span>Goa weekend is a sample. The messages, people and codes in it are fictional.</span>
      <nav aria-label="Footer"><a href="/plan">Plan</a><a href="/costs">Costs</a><a href="/import">Import a chat</a><a href="/tests">Tests</a><a href="/privacy">Privacy</a></nav></footer>
    <WhosIn.Arrive key={String(slim)}/>{after}
  </Screen>;
}
