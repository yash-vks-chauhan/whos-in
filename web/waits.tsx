import { useEffect,useLayoutEffect,useRef,type ComponentProps,type ReactNode } from 'react';
import { still } from './route.js';
import { clamp,inOut,mix,out,Roller,write } from './look/motion.js';

/** Small waits stay where somebody pressed, on the same beat as the pages: 520 ms. */
const beat=520,part=(at:number,from:number,length:number)=>clamp((at-from)/length);
/** Calls `draw` for each frame until it returns true. */
function frames(draw:(at:number)=>boolean|void){
  const began=performance.now();
  let id=0,over=false;
  const step=(now:number)=>{if(over)return;if(draw(Math.max(0,now-began))!==true)id=requestAnimationFrame(step)};
  id=requestAnimationFrame(step);
  return()=>{over=true;cancelAnimationFrame(id)};
}

/**
 * A button that waits for itself. The label closes into a line, a marble rolls along it,
 * and the same button says that it is done. A short wait shows nothing at all.
 */
export function WaitButton({busy,ready,done,children,className='btn',...props}:ComponentProps<'button'>&{busy?:boolean;ready?:boolean;done?:string}){
  const label=useRef<HTMLSpanElement>(null),scene=useRef<HTMLSpanElement>(null),told=useRef<HTMLSpanElement>(null);
  const end=useRef<(good:boolean)=>void>(undefined),said=useRef({ready,done});
  said.current={ready,done};
  useEffect(()=>{
    if(!busy||still())return;
    const words=label.current!,box=scene.current!,answer=told.current!;
    let stop:(()=>void)|undefined;
    const begin=()=>{
      const width=box.offsetWidth;
      // The other one of two such buttons is for a wider or a narrower screen.
      if(!width)return;
      const height=box.offsetHeight,size=Math.min(34,height*.54),edge=Math.min(32,width*.12),lane=document.createElement('i'),marble=new Roller(box,size);
      lane.className='wb-lane';lane.style.left=lane.style.right=edge+'px';box.prepend(lane);
      const left=edge,right=width-edge,length=Math.max(420,Math.min(780,(right-left)*3.3));
      let closed=0,good=true,from=left;
      end.current=ok=>{if(!closed){closed=-1;good=ok}};
      const clear=()=>{lane.remove();marble.e.remove();words.style.clipPath=words.style.opacity=answer.style.opacity=answer.style.clipPath='';end.current=undefined};
      const run=frames(at=>{
        if(!words.isConnected)return true;
        const turn=Math.max(0,at-170)/length,way=Math.floor(turn),go=.5-Math.cos(Math.PI*(turn-way))/2;
        const x=way%2?mix(right,left,go):mix(left,right,go);
        if(closed<0){closed=at;from=x}
        const since=closed?at-closed:0,there=closed?mix(from,right,inOut(since/300)):x,open=closed?part(since,300,420):0;
        write(words,closed&&!(good&&said.current.done)?open:1-out(part(at,0,170)));
        if(at>170&&!open)words.style.opacity='0';
        const line=out(part(at,70,200))*(1-out(part(since,180,160)));
        lane.style.transform='translateY(-50%) scaleX('+line.toFixed(3)+')';lane.style.opacity=String(line);
        marble.set(there,height/2,{roll:there,z:mix(.3,1,out(part(at,90,240)))*(closed&&!(good&&said.current.done)?1-part(since,280,200):1),o:part(at,90,90),tone:closed&&good?part(since,200,200):0});
        if(good&&said.current.done)write(answer,open);
        if(closed&&since>(good&&said.current.done?2200:760)){clear();return true}
      });
      stop=()=>{run();clear()};
    };
    const wait=setTimeout(begin,220);
    return()=>{
      clearTimeout(wait);
      if(end.current)end.current(true);else stop?.();
    };
  },[busy]);
  useEffect(()=>{if(ready)end.current?.(true)},[ready]);
  return <button type="button" {...props} className={className+' wb'} aria-busy={busy||undefined}>
    <span ref={label} className="wb-label">{children}</span><span ref={scene} className="wb-in" aria-hidden="true"/><span ref={told} className="wb-done" aria-hidden="true" data-done={done}/></button>;
}

/** How long a button needs to say that it is done. A wait that nobody noticed needs no word. */
export const saysDone=(began:number)=>new Promise<void>(go=>setTimeout(go,still()||performance.now()-began<260?0:1250));

/** A thin line runs round a marble until the change is saved. */
export function Ring({done}:{done:boolean}){
  const ref=useRef<SVGCircleElement>(null),now=useRef(done);
  now.current=done;
  useEffect(()=>{
    const c=ref.current!,all=2*Math.PI*37;
    let closed=0;
    return frames(at=>{
      if(now.current&&!closed)closed=Math.max(at,still()?0:400);
      const full=closed?inOut(part(at,closed,320)):0;
      c.style.strokeDasharray=(mix(.22,1,full)*all).toFixed(1)+' '+all.toFixed(1);
      c.style.strokeDashoffset=still()?'0':(-at/1040*all).toFixed(1);
      c.style.stroke=full>.5?'#9cc400':'';
      c.style.opacity=String(part(at,0,200)*(closed?1-part(at,closed+420,240):1));
    });
  },[]);
  return <svg className="ring" viewBox="0 0 80 80" aria-hidden="true"><circle ref={ref} cx="40" cy="40" r="37"/></svg>;
}

/** A small marble that rolls on the spot. */
export const Rolling=({size=20}:{size?:number})=><span className="rolling" style={{'--s':size+'px'} as object} aria-hidden="true"><b/></span>;

/** The answer opens behind a marble that rolls along its lines. It ends as the full stop. */
export function Spoken({text,className=''}:{text:string;className?:string}){
  const ref=useRef<HTMLParagraphElement>(null),long=text.length>90;
  useLayoutEffect(()=>{
    const el=ref.current!;
    if(still()||long)return;
    let stop=()=>{};
    const node=el.firstChild,range=document.createRange(),base=el.getBoundingClientRect(),lines:{x:number;y:number;w:number;h:number;text:string}[]=[];
    if(!(node instanceof Text))return;
    for(const word of text.matchAll(/\S+\s*/g)){
      range.setStart(node,word.index);range.setEnd(node,word.index+word[0].trimEnd().length);
      const r=range.getBoundingClientRect(),last=lines.at(-1);
      if(last&&Math.abs(last.y-(r.top-base.top+r.height/2))<r.height/2){last.w=r.right-base.left-last.x;last.text+=word[0]}
      else lines.push({x:r.left-base.left,y:r.top-base.top+r.height/2,w:r.width,h:r.height,text:word[0]});
    }
    if(!lines.length||!lines[0]!.w)return;
    const type=parseFloat(getComputedStyle(el).fontSize),size=Math.min(44,type*.8),scene=document.createElement('span');
    scene.className='spoken';scene.setAttribute('aria-hidden','true');
    const parts=lines.map(l=>{
      const words=document.createElement('span');
      words.textContent=l.text.trimEnd();
      words.style.left=l.x+'px';words.style.top=l.y-l.h/2+'px';words.style.lineHeight=l.h+'px';
      scene.append(words);
      return words;
    });
    el.append(scene);el.classList.add('is-spoken');
    const marble=new Roller(scene,size,'priya'),speed=Math.max(.7,lines.reduce((n,l)=>n+l.w,0)/1100),hop=180,stopped=/\.$/.test(text);
    const over=()=>{scene.remove();el.classList.remove('is-spoken')};
    const starts=lines.map((_,i)=>lines.slice(0,i).reduce((n,l)=>n+l.w/speed+hop,60));
    const run=frames(at=>{
      if(!el.isConnected)return true;
      const i=Math.max(0,starts.findLastIndex(s=>at>=s)),line=lines[i]!,last=i===lines.length-1,length=line.w/speed*(last?1.25:1);
      let done=last?out((at-starts[i]!)/length):clamp((at-starts[i]!)/length),x=line.x+done*line.w,y=line.y;
      if(!last&&at>starts[i]!+length){const go=inOut((at-starts[i]!-length)/hop);done=1;x=mix(line.x+line.w,lines[i+1]!.x,go);y=mix(line.y,lines[i+1]!.y,go)}
      const end=last?part(at,starts[i]!+length*.9,360):0,small=inOut(end);
      parts.forEach((p,k)=>{p.style.clipPath='inset(-10% '+(k<i?-10:k===i?Math.max(0,line.w*(1-done)+(last&&stopped&&end<1?type*.2:0)):lines[k]!.w+20)+'px -20% -6px)'});
      // It becomes the full stop: as large as the dot of this type, and on its line.
      marble.set(mix(x+size*.5,x-type*.12,small),mix(y,y+type*.3,small),{roll:x+y*3,z:mix(1,type*.135/size,small)*(stopped?1:1-small),o:part(at,0,90),tone:clamp(end*2)});
      if(end>=1&&at>starts[i]!+length+500){over();return true}
    });
    stop=()=>{run();over()};
    return()=>stop();
  },[text]);
  return <p ref={ref} className={'ask-a'+(long?' came is-long':'')+className}>{text}</p>;
}

/** A list on its way: the marble looks into each place. */
export function ListWait({label}:{label:string}){
  return <div className="list-wait" role="status"><span className="sr">{label}</span>
    <div aria-hidden="true">{[60,38,74].map(w=><span className="list-place" key={w}><i/><span><b style={{width:46}}/><b style={{width:w+'%'}}/></span></span>)}<Rolling size={30}/></div></div>;
}

/**
 * A chat while a model reads it. The marble visits one message after another, and starts again when it was everywhere.
 * Nobody knows how far the model is, so nothing here pretends to: it says how many messages and how long.
 */
export function Reading({texts,found,tone,children}:{texts:string[];found?:{at:number;text:string};tone:string;children:ReactNode}){
  const box=useRef<HTMLDivElement>(null),now=useRef(found);
  now.current=found;
  useEffect(()=>{
    const el=box.current!,rows=[...el.querySelectorAll<HTMLElement>('.sm-bub')],marble=new Roller(el,40,tone);
    const places=()=>{const b=el.getBoundingClientRect();return rows.map(r=>{const q=r.getBoundingClientRect();return {x:q.left-b.left+q.width/2,y:q.top-b.top+q.height/2,left:q.left-b.left}})};
    let all=places(),x=el.offsetWidth/2,y=-34,hit=0,from:[number,number]=[x,y];
    const look=new ResizeObserver(()=>{all=places()});
    look.observe(el);
    if(still()){marble.set(all[0]!.x,all[0]!.y,{o:1});return()=>{look.disconnect();marble.e.remove()}}
    const round=rows.length*780+beat;
    const stop=frames(at=>{
      const it=now.current;
      if(it&&!hit){hit=at;from=[x,y]}
      if(!hit){
        const t=Math.max(0,at-200)%round,i=Math.min(rows.length,Math.floor(t/780)),go=inOut((t-i*780)/beat),a=i?all[i-1]!:{x:el.offsetWidth/2,y:-34},b=all[i];
        x=b?mix(a.x,b.x,go):a.x;y=b?mix(a.y,b.y,go):a.y+go*70;
        marble.set(x,y,{roll:x*.3+y,o:Math.min(part(t,0,140),b?1:1-go)});
        rows.forEach((r,k)=>{const near=clamp(1-Math.abs(y-all[k]!.y)/74);(r.lastElementChild as HTMLElement).style.opacity=String(near);r.style.transform='translateX('+((k%2?1:-1)*7*inOut(near)).toFixed(1)+'px)'});
        return;
      }
      const since=at-hit,to=all[it!.at]!,go=inOut(since/420),row=rows[it!.at]!;
      if(since>400&&!row.classList.contains('is-on')){row.classList.add('is-on','is-it');all=places()}
      const end=all[it!.at]!;
      x=mix(from[0],since>400?end.left+23:to.x,go);y=mix(from[1],to.y,go);
      marble.set(x,y,{roll:x*.3+y,o:1,tone:part(since,380,220)});
      rows.forEach((r,k)=>{(r.lastElementChild as HTMLElement).style.opacity='0';r.style.transform='';if(k!==it!.at)r.style.opacity=String(mix(1,.5,part(since,0,300)))});
      const words=row.querySelector<HTMLElement>('.sm-t');
      if(words)write(words,part(since,440,460));
    });
    return()=>{stop();look.disconnect();marble.e.remove()};
  },[]);
  return <div className="sm sm-read"><div ref={box} className="sm-chat" aria-hidden="true">{texts.map((text,i)=>
    <div key={i} className={'sm-bub'+(i%2?' is-r':'')} style={{'--w':Math.round(clamp(text.length*7,60,300))+'px'} as object}>{found?.at===i&&<span className="sm-t">{found.text}</span>}<i/></div>)}</div>
    <div className="sm-far">{children}</div></div>;
}
