import { useEffect,useLayoutEffect,useRef,type RefObject } from 'react';
import { still } from './route.js';
import { Cap,clamp,Failed,inOut,Leaver,mix,Opening,out,Roller,times,Waiter,type Line,type Way } from './look/motion.js';

/**
 * What a page shows while it waits, and how one page becomes the next.
 * The drawing is the design's own (look/motion.js). This file only tells it what the site really waits for:
 * nothing for the first 0.22 s, then a line for each block of words, a sentence after 4 s and a way out after 10 s.
 */
export type Kind='plan'|'change'|'costs'|'decisions'|'ask'|'import'|'tests'|'friend';
/** A board of the design, as it hangs on its element. */
type Stage=HTMLElement&{__stage?:{hollows?:()=>unknown[];free?:()=>void}};
type Spec={
  /** How the marble spends the time. */
  way:Way;
  /** What the app knows before the trip is there. It stays on the page. */
  known:string;
  /** Known only when this is the sample, because it holds names. */
  sample?:string;
  what:string;
};
const specs:Record<Kind,Spec>={
  plan:{way:'hollows',known:'.seg,#stand,.sect .quiet,.try',what:'The plan'},
  change:{way:'hollows',known:'.seg,.back',what:'The change'},
  costs:{way:'swing',known:'.seg,.wire-ends,#how,#bills,#pays,.bill-add,tfoot th',sample:'thead',what:'The costs'},
  decisions:{way:'rock',known:'.h1,.seg',what:'The decisions'},
  friend:{way:'arrow',known:'.fr-main>.tiny,dl+.tiny',what:'Your link'},
  ask:{way:'read',known:'',what:'The answers'},
  import:{way:'read',known:'',what:'The chat'},
  tests:{way:'read',known:'',what:'The tests'},
};
/** What the last page hands over: its lines in the window, and where the marble under the tabs was. */
type Start={lines?:Line[];slide?:{from:number;at:number};opening?:boolean;t?:number};
/** What the page can do about a long wait. */
export type Help={name?:string;retry?:()=>void;copy?:()=>void};
let help:Help={};
export const helpWith=(next:Help)=>{help=next};

const tabs=(app:Element|null)=>[...app?.querySelectorAll<HTMLElement>('.wi-nav,.wi-three')??[]].find(e=>e.getBoundingClientRect().width>4);
/** The marble under the tabs. The design rolls it by hand while one page becomes the next. */
function slide(app:Element|null,{from,at}:NonNullable<Start['slide']>,now:number){
  const nav=tabs(app),way=nav?.querySelector<HTMLElement>('.wi-way'),tab=nav?.querySelector<HTMLElement>('[aria-current]');
  if(!way||!tab)return;
  const ball=way.firstElementChild as HTMLElement,to=tab.offsetLeft+tab.offsetWidth/2,part=(now-at)/460;
  ball.style.transition=part<1?'none':'';
  way.style.setProperty('--x',from+(to-from)*inOut(part)+'px');
}

class Run{
  waiter?:Waiter;
  private frames=0;
  private cap?:Cap;
  private failure?:Failed;
  private opening?:Opening;
  private readonly opened=performance.now();
  /** When the lines begin. The opening of the app comes before them. */
  private from:number;
  private ready?:number;
  private failed?:{at:number;text:string};
  /** The lines on the page, not in the window, so they are right after scrolling too. */
  private lines:Line[]=[];
  private kids:HTMLElement[]=[];
  private readonly calm=still();
  private asked=0;
  private stopped=false;
  constructor(public base:HTMLElement,public kind:Kind,private start:Start,private readonly sample:boolean){
    this.from=this.opened+(start.opening&&!this.calm?2400:0);
    if(start.opening&&!this.calm)this.opening=new Opening(base);
    this.attach(base);
    this.frames=requestAnimationFrame(this.frame);
  }
  private get root(){return this.base.parentElement??document.createElement('main')}
  private get app(){return this.base.closest<HTMLElement>('.app')}
  /** Waits until the page is laid out and its boards know where their hollows are. That is still the same frame, so nothing is seen of it. */
  private attach(base:HTMLElement){
    this.base=base;this.asked=performance.now();
    base.dataset.live='';
    this.root.classList.add('wt-veil');
    if(this.opening&&this.app&&this.opening.app!==this.app){this.opening.app=this.app;this.app.append(this.opening.e)}
    if(this.cap)base.append(this.cap.e);
    const watch=new ResizeObserver(()=>{watch.disconnect();this.settle(base)});
    watch.observe(base);
  }
  private settle(base:HTMLElement){
    if(this.base!==base||this.stopped)return;
    const boards=[...this.root.querySelectorAll<Stage>('.bd')];
    const placed=document.fonts.status==='loaded'&&boards.every(b=>b.__stage?.hollows?.().length||b.classList.contains('no-glass'));
    if(placed||performance.now()-this.asked>600)try{this.build()}catch(e){console.warn('The waiting could not be drawn.',e);this.stop()}
    else requestAnimationFrame(()=>this.settle(base));
  }
  private build(){
    const {known,sample,way}=specs[this.kind],before=this.waiter,from=before?this.lines.map(l=>({...l,c:l.c-window.scrollY})):this.start.lines;
    before?.done();
    this.waiter=new Waiter(this.root,this.base,{way,known:[known,this.sample&&sample].filter(Boolean).join(','),from,was:before,view:window.innerHeight});
    this.lines=this.waiter.lines.map(l=>({...l,c:l.c+window.scrollY}));
    this.kids=[...this.root.children].filter((el):el is HTMLElement=>el instanceof HTMLElement&&el!==this.base);
    this.root.classList.remove('wt-veil');
    if(this.calm&&this.ready!==undefined)this.finish();else this.draw(performance.now());
  }
  /** The page is here. It opens at once, or as soon as the lines have found their places. */
  arrive(){
    if(this.ready!==undefined)return;
    this.ready=Math.max(performance.now(),this.from+(this.calm?0:times.turn*.62));
    // A window in the background draws nothing. Its page must not wait for that.
    setTimeout(()=>{if(!this.stopped)this.finish()},this.ready-performance.now()+4000);
  }
  /** The page took the place of the one that was only laid out. */
  replace(base:HTMLElement){
    if(this.failed)this.recover();
    this.arrive();
    // Nobody watches a tab in the background, so its page is simply there.
    if(document.hidden){this.waiter?.done();this.waiter=undefined;this.base=base;this.finish()}
    else this.attach(base);
  }
  fail(text:string){this.failed??={at:performance.now(),text}}
  private recover(){
    this.failure?.end();
    this.failure=undefined;this.failed=undefined;
  }
  private again(){
    this.recover();
    this.cap?.e.remove();this.cap=undefined;
    this.waiter?.done();this.waiter=undefined;
    this.start={};this.from=performance.now();
    this.attach(this.base);
    help.retry?.();
  }
  private readonly frame=(now:number)=>{
    if(this.stopped)return;
    this.frames=requestAnimationFrame(this.frame);
    this.draw(now);
  };
  /** Whatever goes wrong while drawing, the page itself is there. */
  private draw(now:number){
    try{this.paint(now)}catch(e){console.warn('The waiting could not be drawn.',e);this.stop()}
  }
  private paint(now:number){
    if(this.opening){
      this.opening.draw(now-this.opened);
      if(now-this.opened>2800){this.opening.end();this.opening=undefined}
    }
    if(this.start.slide)slide(this.app,this.start.slide,now);
    const w=this.waiter,at=now-this.from;
    if(!w||this.root.classList.contains('wt-veil'))return;
    if(this.failed&&this.ready===undefined){
      if(at<0)return;
      if(!this.failure){
        w.t0=at;
        this.failure=new Failed(w,specs[this.kind].what,this.failed.text);
        this.failure.e.querySelector('button')!.onclick=()=>this.again();
        this.failed.at=now;
        this.say(1,'','',0);
      }
      this.failure.draw(this.calm?9000:now-this.failed.at);
      return;
    }
    const gone=this.ready===undefined?-1:now-this.ready;
    if(this.start.lines&&!this.calm)for(const el of this.kids)el.style.opacity=at<200?String(clamp((at-20)/180)):'';
    this.line(at,gone);
    if(this.calm){w.draw(900);return}
    if(w.draw(at,gone)&&!this.opening&&gone>=0)this.finish();
  }
  /** Words for a long wait. */
  private line(at:number,gone:number){
    if(gone>=0){if(this.cap)this.say(1-clamp(gone/220),this.cap.e.textContent??'','',at);return}
    const name=help.name??'your trip';
    if(at>=times.long)this.say((at-times.long)/500,'Slower than usual.',help.copy?'See the last copy':'Try again',at);
    else if(at>=times.slow)this.say((at-times.slow)/500,'Still fetching '+name+'.','',at);
  }
  private text='';
  private say(shown:number,text:string,button:string,at:number){
    if(!text){this.cap?.e.remove();this.cap=undefined;return}
    if(!this.cap){
      this.cap=new Cap(this.base);
      this.cap.e.dataset.stay='1';
      this.cap.b.onclick=()=>{if(help.copy)help.copy();else this.again()};
    }
    if(shown<0.001&&this.ready!==undefined){this.cap.e.remove();this.cap=undefined;return}
    if(this.ready===undefined&&this.text!==text){this.text=text;tell(this.base,text)}
    // While it leaves it keeps its words.
    this.cap.draw(this.ready===undefined?text:this.text,this.ready===undefined?button:'',this.calm?1:clamp(shown),at*.03);
  }
  finish(){
    if(this.stopped)return;
    this.stop();
    if(this.calm&&this.ready!==undefined){
      const root=this.root;
      root.classList.add('wt-calm');
      setTimeout(()=>root.classList.remove('wt-calm'),220);
    }
  }
  stop(){
    this.stopped=true;
    cancelAnimationFrame(this.frames);
    this.opening?.end();this.failure?.end();this.cap?.e.remove();
    if(this.start.slide)slide(this.app,this.start.slide,Infinity);
    for(const el of this.kids)el.style.opacity='';
    try{this.waiter?.done()}catch{ /* the classes below are what hides the words */ }
    // A board starts empty while its page waits. It must never stay so.
    for(const board of this.root.querySelectorAll<Stage>('.bd'))board.__stage?.free?.();
    this.root.classList.remove('wt-veil','wt-on','wt-go');
    this.root.removeAttribute('aria-busy');
    delete this.base.dataset.live;
    if(run===this)run=undefined;
    if(this.ready!==undefined)tell(this.base,'');
  }
  /** Where the lines are now, for the page that comes next. */
  leave():Start{
    return {lines:this.lines.map(l=>({...l,c:l.c-window.scrollY})),slide:slideFrom(this.app)};
  }
  /** Its words are not here yet, so they are closed already. */
  get waits(){return this.ready===undefined}
}
let run:Run|undefined,next:Start|undefined;
let going:{end:()=>void}|undefined;

const slideFrom=(app:Element|null)=>{
  const nav=tabs(app),way=nav?.querySelector<HTMLElement>('.wi-way'),tab=nav?.querySelector<HTMLElement>('[aria-current]');
  if(!way||!tab)return;
  const x=parseFloat(way.style.getPropertyValue('--x'));
  return {from:Number.isFinite(x)?x:tab.offsetLeft+tab.offsetWidth/2,at:performance.now()};
};
const tell=(base:HTMLElement,text:string)=>{const status=base.querySelector('p[data-stay]');if(status&&status.textContent!==text)status.textContent=text};

/** The page that comes next opens out of its lines. Without this it is simply there. */
export function enter(start:Start={}){next={...start,t:performance.now()}}
/** The words of this page close into their lines. Then the next page is drawn, and the lines slide to its words. */
export function leave(change:()=>void){
  going?.end();
  const base=document.querySelector<HTMLElement>('main>.wt');
  if(!base||still()||document.hidden){enter();change();return}
  if(run?.waits){enter(run.leave());run.stop();change();return}
  run?.finish();
  const root=base.parentElement!,app=base.closest('.app'),from=slideFrom(app),began=performance.now(),w=new Leaver(root,base);
  let frame=0,over=false;
  const end=()=>{
    if(over)return;
    over=true;going=undefined;cancelAnimationFrame(frame);clearTimeout(timer);
    enter({lines:w.lines,slide:from});
    change();
    if(w.lines.length&&base.isConnected)w.done();
  };
  const step=(now:number)=>{
    if(over)return;
    frame=requestAnimationFrame(step);
    if(w.draw(Math.max(0,now-began)))end();
  };
  // A frame that never comes must not keep the page from turning.
  const timer=setTimeout(end,600);
  going={end};
  frame=requestAnimationFrame(step);
}
/** The page could not load. The marble comes to rest, and the page offers one button. */
export const failWait=(text:string)=>run?.fail(text);
export const waiting=()=>!!run;

/**
 * Stands first in the main part of a page that can wait. `blank` means that the page is only laid out:
 * nobody can see, press or hear its words. The same page without `blank` then takes its place.
 */
export function Wait({kind,blank=false,sample=true}:{kind:Kind;blank?:boolean;sample?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const base=ref.current!,start=next&&performance.now()-next.t!<900?next:undefined;
    next=undefined;
    // Of a page that is only laid out, nobody can see, press or hear anything.
    for(const el of base.parentElement!.children)if(el!==base){
      if(blank){el.setAttribute('inert','');el.setAttribute('aria-hidden','true')}
      else if(el.hasAttribute('inert')){el.removeAttribute('inert');el.removeAttribute('aria-hidden')}
    }
    if(run&&!blank&&run.kind===kind&&!start)run.replace(base);
    else if(blank||start&&!document.hidden){
      run?.stop();
      run=new Run(base,kind,start??{},sample);
      if(!blank)run.arrive();
    }
    lines.forEach(l=>l.move());
    return()=>{
      // A page that takes this place says so in the same moment. Otherwise there is nothing left to wait for.
      queueMicrotask(()=>{if(run?.base===base)run.stop()});
    };
  },[]);
  return <div ref={ref} className="wt"><p className="sr" role="status" data-stay="1">{blank?'Loading '+(help.name??'your trip'):''}</p></div>;
}

/** One line above the bottom of the page that stays until it is taken away, such as "You are offline". */
class Strip{
  private cap?:Cap;
  private frame=0;
  private at=performance.now();
  private leaving=0;
  constructor(private text:string,private tone:number){this.move()}
  /** The page changed. The line goes along. */
  move(){
    const base=document.querySelector<HTMLElement>('main>.wt');
    if(!base||this.cap?.e.parentElement===base)return;
    this.cap?.e.remove();
    this.cap=new Cap(base);
    this.cap.e.dataset.stay='1';
    tell(base,this.text);
    cancelAnimationFrame(this.frame);
    this.draw(performance.now());
  }
  private readonly draw=(now:number)=>{
    const part=still()?1:clamp((now-this.at)/500),off=this.leaving?1-clamp((now-this.leaving)/240):1;
    this.cap?.draw(this.text,'',Math.min(part,off),0,this.tone&&clamp((now-this.at-160)/260));
    if(off<=0){this.end();return}
    if(part<1||off<1||this.tone&&now-this.at<460)this.frame=requestAnimationFrame(this.draw);
  };
  leave(){if(this.leaving)return;this.leaving=performance.now();cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(this.draw);setTimeout(()=>this.end(),600)}
  end(){cancelAnimationFrame(this.frame);this.cap?.e.remove();lines.delete(this)}
}
const lines=new Set<Strip>();
let offline:Strip|undefined;
/** "You are offline. Last saved 9:40 pm.", and "Up to date again" once the site answers. */
export function setOffline(saved?:string){
  if(saved!==undefined){
    if(offline)return;
    lines.forEach(l=>l.end());
    offline=new Strip('You are offline.'+(saved?' Last saved '+saved+'.':''),0);
    lines.add(offline);
    return;
  }
  if(!offline)return;
  offline.leave();
  offline=undefined;
  setTimeout(()=>{
    if(offline)return;
    const back=new Strip('Up to date again',1);
    lines.add(back);
    setTimeout(()=>back.leave(),2600);
  },340);
}

const svg='http://www.w3.org/2000/svg';
/** Pull down to refresh, on a phone: the marble bends a line, bounces on it until the plan is here, and takes a colour. */
class Pull{
  private readonly e=document.createElement('div');
  private readonly line:HTMLElement;private readonly paths:SVGPathElement[];private readonly glow:Element;private readonly marble:Roller;
  private readonly kids:HTMLElement[];
  private readonly width:number;
  private part=0;private let=0;private over=0;private frame=0;
  constructor(base:HTMLElement,private readonly end:()=>void){
    this.width=base.clientWidth;
    this.kids=[...base.parentElement!.children].filter((el):el is HTMLElement=>el instanceof HTMLElement&&el!==base);
    this.e.className='wt-pull';this.e.setAttribute('aria-hidden','true');this.e.dataset.stay='1';
    this.e.innerHTML=`<div class="wt-lines"><svg xmlns="${svg}" width="${this.width}" height="60" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><defs><radialGradient id="wt-pulled" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="100"><stop offset="0" stop-color="#ff5a2b"/><stop offset=".3" stop-color="#e35bd0"/><stop offset=".6" stop-color="#2f56ff" stop-opacity=".85"/><stop offset=".82" stop-color="#b4dc14" stop-opacity=".5"/><stop offset="1" stop-color="#b4dc14" stop-opacity="0"/></radialGradient></defs><g class="wt-lo"><path/></g><path stroke="url(#wt-pulled)"/></svg></div>`;
    base.append(this.e);
    this.line=this.e.firstElementChild as HTMLElement;this.paths=[...this.e.querySelectorAll('path')];this.glow=this.e.querySelector('radialGradient')!;
    this.marble=new Roller(this.e,34);
    this.frame=requestAnimationFrame(this.step);
  }
  to(part:number){this.part=part}
  /** The finger left. Far enough down it refreshes, otherwise the page goes back. */
  release(refresh?:()=>Promise<unknown>){
    this.let=performance.now();
    if(!refresh){this.over=-1;return}
    void refresh().finally(()=>{
      // It leaves on a beat, after it bounced at least once.
      const waited=performance.now()-this.let;
      this.over=this.let+Math.max(1,Math.ceil(waited/520))*520;
    });
  }
  private readonly step=(now:number)=>{
    this.frame=requestAnimationFrame(this.step);
    const back=this.over===-1?clamp((now-this.let)/260):0,c=this.let&&!back&&this.over!==-1?now-this.let:0,ended=this.over>0?now-this.over:-1;
    if(back>=1||ended>940){this.stop();return}
    const i=this.part*(1-inOut(back)),away=ended>0?inOut((ended-460)/460):0,d=(94*i-18*inOut(c/260))*(1-away);
    const swing=c>520?Math.sin(((ended>0?this.over-this.let:c)-520)/780*Math.PI)*this.width*.24*(ended>0?1-inOut(ended/300):1):0,rest=clamp(ended/260);
    const sag=c?24*Math.exp(-c/170)*Math.cos(c/520*2*Math.PI)+7*(1-Math.exp(-c/170))*(1-.45*(swing/(this.width/2))**2)*(1-rest*.5):24*i;
    const x=this.width/2+swing,left=24,right=this.width-24,w=13,a=sag*(1-w/(x-left)),b=sag*(1-w/(right-x)),f=(n:number)=>n.toFixed(1);
    for(const el of this.kids)el.style.transform=d>.1?`translateY(${f(d)}px)`:'';
    for(const p of this.paths)p.setAttribute('d',`M${left} 0L${f(x-w)} ${f(a)}Q${f(x)} ${f(sag)} ${f(x+w)} ${f(b)}L${right} 0`);
    this.glow.setAttribute('gradientTransform',`translate(${f(x)} ${f(sag)})`);
    this.line.style.transform=`scaleX(${out(d/70).toFixed(3)})`;this.line.style.opacity=String(clamp(d/60)*(1-away));
    this.paths[1]!.style.opacity=String(clamp(i*1.4-.4)*(ended>200?1-clamp((ended-200)/260):1));
    this.e.style.transform=`translateY(${f(d*.56)}px)`;
    this.marble.set(x,(a+2*sag+b)/4-18,{roll:swing+d*1.2,z:mix(.2,1,clamp(d/60)),o:clamp(d/24),tone:clamp(ended/200)});
  };
  stop(){
    cancelAnimationFrame(this.frame);
    for(const el of this.kids)el.style.transform='';
    this.e.remove();
    this.end();
  }
}
export function usePull(main:RefObject<HTMLElement|null>,refresh?:()=>Promise<unknown>){
  const ask=useRef(refresh);
  ask.current=refresh;
  useEffect(()=>{
    const el=main.current;
    if(!el||still()||!matchMedia('(pointer:coarse)').matches)return;
    let from:{x:number;y:number}|undefined,pull:Pull|undefined,busy=false,part=0;
    const start=(e:TouchEvent)=>{
      const t=e.touches[0]!;
      from=e.touches.length===1&&!busy&&!run&&window.scrollY<=0&&ask.current&&!(e.target as Element).closest('input,textarea,select,.wi-pop,[role=dialog]')?{x:t.clientX,y:t.clientY}:undefined;
    };
    const move=(e:TouchEvent)=>{
      if(!from)return;
      const t=e.touches[0]!,down=t.clientY-from.y,side=Math.abs(t.clientX-from.x);
      if(!pull){
        if(down<8&&side<8)return;
        if(down<=side||window.scrollY>0||e.touches.length>1){from=undefined;return}
        busy=true;
        pull=new Pull(el.querySelector<HTMLElement>(':scope>.wt')!,()=>{busy=false;pull=undefined});
      }
      if(e.cancelable)e.preventDefault();
      part=out(down/300);
      pull.to(clamp(part));
    };
    const end=()=>{if(from&&pull)pull.release(part>.62?ask.current:undefined);from=undefined};
    el.addEventListener('touchstart',start,{passive:true});el.addEventListener('touchmove',move,{passive:false});
    el.addEventListener('touchend',end);el.addEventListener('touchcancel',end);
    return()=>{pull?.stop();el.removeEventListener('touchstart',start);el.removeEventListener('touchmove',move);el.removeEventListener('touchend',end);el.removeEventListener('touchcancel',end)};
  },[]);
}
