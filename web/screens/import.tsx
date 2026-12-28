import { useEffect,useMemo,useRef,useState,type ReactNode } from 'react';
import { ChatChoice,ImportError,type DateOrder,type ImportOptions,type Source } from '../../src/client/imports/parse.js';
import type { Draft } from '../../src/client/imports/review.js';
import { activityLabel } from '../../src/domain/attention.js';
import { appLabel,displayTime,errorText,InputError,money,people,planURL,RequestError,schedule,statusLabel,uuid,who,type Result,type Run,type Snapshot } from '../api.js';
import { bring,requestFor,requestPath,topicPath } from '../cases.js';
import { Claim } from '../components/imports.js';
import WhosIn,{ type BarTrip,type Stage } from '../look/index.js';
import { approvedPayload,excerpt,readExport,why,type Masked } from '../read-export.js';
import { still } from '../route.js';
import { failureHint,recorded } from '../rules.js';
import { toned } from '../trip.js';
import { Caption,usePlan } from '../ui.js';
import { Screen,Skip } from './screen.js';
import { Wait } from '../wait.js';
import { Reading } from '../waits.js';
import { Steps } from './tests.js';

type Row=Draft['messages'][number];
type Way='file'|'paste'|'sample';
type Names=Record<string,string>;
/** Why there is no result: a title, a sentence, a button and the step it leads to. */
type Stop=[title:string,text:string,action:string,step:number];
type State={
  step:number;moved:boolean;way:Way;files:File[];paste:string;
  format:NonNullable<ImportOptions['format']>;order:DateOrder|'';image?:File;imageOK:boolean;chats:ChatChoice['chats'];chat:string;
  /** The chat as it was read, and with the corrections of the organizer. */
  first?:Draft;draft?:Draft;batch:string;
  selected:string[];links:Names;mapping:Names;hide:string;checked:boolean;cloud:boolean;
  result?:Result;before:string[];recorded?:boolean;stop?:Stop;settled:Record<number,string>;
};
const blank=():State=>({step:1,moved:false,way:'file',files:[],paste:'',format:'auto',order:'',imageOK:false,chats:[],chat:'',batch:uuid(),selected:[],links:{},mapping:{},hide:'',checked:false,cloud:false,before:[],settled:{}});
/** The import of this visit. It is still there after a look at another page, and only in this tab. */
let kept:{key:string;state:State}|undefined;

const titles=['Add a chat','Choose the messages','Who is who?','Check what is sent','What it found'];
const sampleText='Friday nahi, Saturday hi aaunga';
const formats:[State['format'],string][]=[['auto','Find out by itself'],['whatsapp','WhatsApp'],['paste','Pasted conversation'],['telegram','Telegram'],['messenger','Messenger'],['instagram','Instagram']];
const orders:[DateOrder|'',string][]=[['','Find out by itself'],['dmy','Day, month, year'],['mdy','Month, day, year']];
const orderText={dmy:'day, month, year',mdy:'month, day, year'};
const numbers=['no','one','two','three','four','five','six','seven','eight','nine','ten'];
const count=(n:number,one:string,capital=false)=>{const word=(numbers[n]??n.toLocaleString('en'))+' '+one+(n===1?'':'s');return capital?word.charAt(0).toUpperCase()+word.slice(1):word};
const readable=(e:unknown)=>e instanceof ImportError?e.message.replace('specify --format paste','choose “Pasted conversation” as the format'):
  e instanceof RequestError||e instanceof InputError?e.message:'This could not be opened. Check the format, and use an export without a password.';
const pageSize=20,most=180;

/** "claude-haiku-5-5" is written as "Claude Haiku 5.5". Other names stay as they are. */
const modelName=(id='A model')=>id.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/,(_,name:string,a:string,b:string)=>'Claude '+name.charAt(0).toUpperCase()+name.slice(1)+' '+a+'.'+b);

/** Everything the organizer typed to hide. A phrase that nobody wrote is hidden word by word. */
function phrases(hide:string,texts:string[]){
  const all=texts.join('\n').normalize('NFKC').toLowerCase();
  return [...new Set(hide.split(/[,;\n]/).map(p=>p.trim()).filter(Boolean).flatMap(p=>!/\s/.test(p)||all.includes(p.normalize('NFKC').toLowerCase())?[p]:p.split(/\s+/)))].slice(0,200);
}
const marker=/\[(?:redacted|name|link|contact|handle|number)\]/;
type Word={before:string;hid:string;rest:string;was?:string;hidden:boolean};
/** Each word as it was written and as it is sent. Without the same number of words only the sent ones are known. */
function pairs(original:string,sent:string):Word[]{
  const from=original.normalize('NFKC').split(/\s+/).filter(Boolean),to=sent.split(/\s+/).filter(Boolean),same=from.length===to.length;
  return to.map((word,i)=>{
    const was=same?from[i]!:undefined,cut=marker.exec(word);
    if(!cut)return {before:word,hid:'',rest:'',was,hidden:!!was&&was!==word};
    const before=word.slice(0,cut.index),rest=word.slice(cut.index+cut[0].length).replace(new RegExp(marker,'g'),'');
    const hid=was&&was.startsWith(before)&&was.endsWith(rest)&&was.length>before.length+rest.length?was.slice(before.length,was.length-rest.length):'hidden';
    return {before,hid,rest,was,hidden:true};
  });
}

const Arrow=()=><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9h12M10.5 4.5L15 9l-4.5 4.5"/></svg>;
const Left=()=><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 9H3M7.500 4.5L3 9l4.500 4.500"/></svg>;
const Chevron=()=><svg className="wi-chev" width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const Ball=({tone,size,state='is-in'}:{tone:string;size:number;state?:string})=><span className={'gm gm-'+tone.toLowerCase()+' '+state} style={{'--s':size+'px'} as object} aria-hidden="true"/>;

/** What it found, one block for each change. */
const Shift=({person,plan,before,now}:{person:string;plan:string;before:string;now:string})=>
  <h2 className="imp-shift"><span className="tiny">{person}, {plan}</span><span><s>{before}</s><Arrow/><span className="sr">to</span><b>{now}</b></span></h2>;
const Said=({r,tone}:{r?:Row;tone:(sender?:string|null)=>string})=>r?<div className="say-mini"><Ball tone={tone(r.sender)} size={34}/><span>{r.text}</span></div>:null;

/** Corrects one line that was not read well: who wrote it, the words, and what it answers. */
function Fix({row,draft,save,cancel}:{row:Row;draft:Draft;save:(next:Draft)=>void;cancel:()=>void}){
  const [sender,setSender]=useState(row.sender??''),[name,setName]=useState('');
  const [text,setText]=useState(row.text),[reply,setReply]=useState(row.replyTo??'');
  const labels=new Map(draft.participants.map(p=>[p.id,p.label]));
  const before=draft.messages.slice(0,draft.messages.indexOf(row)).filter(r=>r.status!=='exclude'),near=before.slice(-30).reverse();
  const old=before.find(r=>r.id===row.replyTo);
  const answers=[...near,...(old&&!near.includes(old)?[old]:[])];
  return <form className="imp-fix came" onSubmit={e=>{
    e.preventDefault();
    const people=[...draft.participants],id=sender==='new'?'u'+(people.length+1):sender;
    if(sender==='new')people.push({id,label:name.trim(),source:row.source,aliasOf:null});
    save({...draft,participants:people,messages:draft.messages.map(x=>x===row?{...x,text:text.trim(),sender:id,replyTo:reply||null,status:'include' as const,reason:undefined}:x)});
  }}>
    <div className="imp-field"><span>Written by</span><WhosIn.Pick label="Written by" value={sender} onChange={setSender} options={[{value:'',label:'Choose a name'},...draft.participants.filter(p=>p.source===row.source).map(p=>({value:p.id,label:p.label})),{value:'new',label:'Another name'}]}/></div>
    {sender==='new'&&<label className="lab">Their name in the chat<input className="box" maxLength={120} required value={name} onChange={e=>setName(e.target.value)}/></label>}
    <label className="lab">Message<textarea className="box" rows={4} spellCheck={false} required value={text} onChange={e=>setText(e.target.value)}/><span className="tiny">{text.length.toLocaleString('en')} of 1,200 characters</span></label>
    <div className="imp-field"><span>Answers</span><WhosIn.Pick label="Answers" value={reply} onChange={setReply} options={[{value:'',label:'Nothing, or not sure'},...(row.replyTo==='missing'?[{value:'missing',label:'A message that is not here'}]:[]),
      ...answers.map(r=>({value:r.id,label:(labels.get(r.sender??'')??'Unknown')+': '+(r.text.length>42?r.text.slice(0,42)+'…':r.text)}))]}/></div>
    <div className="acts"><button type="submit" className="btn" disabled={!sender||!text.trim()||text.length>1200||sender==='new'&&!name.trim()}>Keep this line</button><button type="button" className="quiet" onClick={cancel}>Cancel</button></div></form>;
}

export function Import({trip,stage,blank:laid,after}:{trip:BarTrip;stage?:Stage;blank?:boolean;after?:ReactNode}){
  const {plan,config,session,hotel,query,refresh,show}=usePlan();
  const key=plan.id+session.token;
  const [s,setAll]=useState<State>(()=>kept?.key===key?{...kept.state,step:kept.state.step===5&&!kept.state.result&&!kept.state.recorded&&!kept.state.stop?4:kept.state.step}:blank());
  const set=(next:Partial<State>)=>setAll(old=>({...old,...next}));
  useEffect(()=>{kept={key,state:s}},[key,s]);
  const [over,setOver]=useState(false),[opening,setOpening]=useState(false),[error,setError]=useState('');
  const [hit,setHit]=useState<{at:number;text:string;who:string;more:number}>();
  const [waiting,setWaiting]=useState(false),[settled,setSettled]=useState(false),[secs,setSecs]=useState(0),[again,setAgain]=useState(0);
  const [term,setTerm]=useState(''),[filter,setFilter]=useState('usable'),[picked,setPage]=useState<number>(),[found,setFound]=useState(''),[fixing,setFixing]=useState(''),[tools,setTools]=useState(false);
  const running=useRef<AbortController>(undefined),timer=useRef<ReturnType<typeof setInterval>>(undefined),last=useRef<ReturnType<typeof setTimeout>>(undefined);
  const lead=useRef(false),next=useRef<Way>(undefined),gone=useRef(false);
  const halt=()=>{running.current?.abort();running.current=undefined;clearInterval(timer.current);clearTimeout(last.current);setWaiting(false)};
  useEffect(()=>{gone.current=false;return()=>{gone.current=true;running.current?.abort();clearInterval(timer.current);clearTimeout(last.current)}},[]);
  useEffect(()=>{if(found)document.getElementById('row-'+found)?.scrollIntoView({block:'center'})},[found]);
  const titleRef=(el:HTMLHeadingElement|null)=>{if(el&&lead.current){lead.current=false;el.focus({preventScroll:true})}};
  /** Moves on to the way that was just picked. */
  const onto=(way:Way)=>(el:HTMLElement|null)=>{if(el&&next.current===way){next.current=undefined;el.focus({preventScroll:true})}};

  const go=(step:number,more:Partial<State>={})=>{
    lead.current=true;setError('');setFixing('');set({...more,step,moved:true});
    if(window.scrollY>120)window.scrollTo({top:0,behavior:still()?'auto':'smooth'});
  };
  /** A change in an earlier step. What was found belongs to the old choice. */
  const edit=(more:Partial<State>)=>{halt();setError('');set({...more,checked:false,cloud:false,result:undefined,recorded:undefined,stop:undefined,settled:{}})};
  /** Another file or text. It has to be read again. */
  const input=(more:Partial<State>)=>edit({first:undefined,draft:undefined,selected:[],links:{},mapping:{},chats:[],chat:'',moved:true,...more});
  const {step,way,draft,first,selected,links,mapping}=s;
  const has=way==='file'?s.files.length>0||!!s.image&&s.imageOK:way==='paste'?!!s.paste.trim():true;

  const read=async(order:DateOrder|'',to=2)=>{
    if(opening)return;
    setOpening(true);setError('');
    try{
      let ocr:Source|undefined;
      if(way==='file'&&s.image&&s.imageOK&&config.nativeOCR){
        if(s.image.type!=='image/png'||s.image.size>6*1024*1024)throw new InputError('Choose one PNG screenshot up to 6 MB.');
        const image=s.image;
        const url=await new Promise<string>((done,fail)=>{
          const reader=new FileReader();
          reader.onload=()=>done(String(reader.result));
          reader.onerror=()=>fail(new InputError('This screenshot could not be opened.'));
          reader.readAsDataURL(image);
        });
        ocr=await query<Source>('/api/local-ocr',{png:url.split(',')[1],reviewed:true});
      }
      // An export has the times of the phone. The list shows them on the clock of the plan, so they stay the same.
      const next=await readExport(way==='file'?s.files:[],way==='paste'?s.paste:way==='sample'?'[14/01/2027, 18:18] Aman: '+sampleText:'',
        {format:s.format,dateOrder:order||undefined,thread:s.chat?Number(s.chat):undefined,zone:plan.zone,people:people(plan).map(p=>p.name)},ocr);
      if(gone.current)return;
      const ready=next.messages.length<=12?next.messages.filter(m=>m.status==='include'&&m.text.length<=1200).map(m=>m.id):[];
      setTerm('');setFilter('usable');setPage(undefined);
      // The steps after the choice need at least one message.
      go(ready.length?to:Math.min(to,2),{first:next,draft:next,batch:uuid(),selected:ready,links:{},mapping:{},order,chats:[],chat:'',checked:false,cloud:false,result:undefined,recorded:undefined,stop:undefined,settled:{}});
    }catch(e){
      if(gone.current)return;
      if(e instanceof ChatChoice){set({chats:e.chats});setError('')}else setError(readable(e));
    }finally{if(!gone.current)setOpening(false)}
  };

  const labels=useMemo(()=>new Map(draft?.participants.map(p=>[p.id,p.label])),[draft]);
  const tones=useMemo(()=>{const all=draft?.participants??[],t=toned(all.map(p=>p.label));return new Map(all.map((p,i)=>[p.id,t[i]!.tone]))},[draft]);
  const tone=(sender?:string|null)=>tones.get(sender??'')??'Aman';
  const row=(id:string)=>draft?.messages.find(m=>m.id===id);
  const senderOf=(r:Row)=>draft?.participants.find(p=>p.id===r.sender)?.label??'somebody';
  const chosen=new Set(selected);
  // Six places are enough to see it read. Of a longer chat they stand for messages from all parts of it.
  const all=draft?.messages.filter(m=>chosen.has(m.id))??[],looked=all.length<=6?all:Array.from({length:6},(_,i)=>all[Math.round(i*(all.length-1)/5)]!);
  const hidden=useMemo(()=>phrases(s.hide,draft?.messages.filter(m=>s.selected.includes(m.id)).map(m=>m.text)??[]),[s.hide,draft,s.selected]);
  const {masked,problem}=useMemo(():{masked?:Masked;problem?:string}=>{
    if(!draft||!selected.length)return {};
    try{
      const masked=excerpt(draft,selected,hidden.join('\n'),links,plan.participants);
      return {masked,problem:masked.blocked.slice(0,4).join('. ')};
    }catch(e){return {problem:readable(e)}}
  },[draft,selected,hidden,links,plan.participants]);
  const chat=masked?.chat??undefined,sent=chat?.messages.length??0;
  const senders=chat?[...new Map(masked!.reference.map(r=>[r.sender,r.alias]))]:[];
  // The model only sees P1, P2 and so on. The organizer sees names.
  const names=new Map<string,string>();
  for(const [id,alias] of senders)if(links[id]||!names.has(alias))names.set(alias,links[id]?who(plan,links[id]):labels.get(id)!);
  const named=(text='')=>text.replace(/\bP\d+\b/g,alias=>names.get(alias)??alias);
  const original=(message:string)=>row(masked?.reference.find(r=>r.message===message)?.row??'');
  const edited=(r:Row)=>{const was=first?.messages.find(m=>m.id===r.id);return !!was&&(was.text!==r.text||!!was.sender&&was.sender!==r.sender)};

  const cloud=config.analysis==='cloud',enabled=!!config.analysis&&(!plan.demo||!cloud);
  // Without a model the sample can still show the saved answer to exactly this message.
  const saved=!enabled&&!!hotel?.messages.some(m=>m.text===sampleText)&&draft?.messages.length===1&&draft.messages[0]!.text===sampleText&&labels.get(draft.messages[0]!.sender??'')==='Aman';
  const able=(enabled||saved)&&!!chat&&s.checked&&(!cloud||s.cloud);
  const wait=(end:(stop?:Stop)=>void,found?:typeof hit)=>{
    clearInterval(timer.current);setSettled(true);
    // The marble rolls to the message that changes something before the result shows.
    if(found)setHit(found);
    last.current=setTimeout(()=>{lead.current=true;setWaiting(false);setHit(undefined);end()},still()?0:found?1900:300);
  };
  const analyze=async()=>{
    if(!able||!draft||!masked)return;
    if(!enabled){
      go(5,{recorded:!hidden.length,stop:hidden.length?['There is no answer for this version.','The saved answer belongs to the whole message.','Check what is sent',4]:
        !Object.values(links).some(Boolean)?['It found a change, but not whose.','Aman in the chat is not matched to anyone yet.','Match the name',3]:undefined});
      return;
    }
    halt();go(5,{result:undefined,recorded:undefined,stop:undefined,settled:{}});
    setWaiting(true);setSettled(false);setSecs(0);setHit(undefined);
    const start=Date.now(),ctrl=running.current=new AbortController();
    timer.current=setInterval(()=>setSecs(Math.floor((Date.now()-start)/1000)),200);
    const payload=approvedPayload(draft,masked,links,mapping,s.batch,draft.messages.filter(edited).map(m=>m.id));
    const send=(revision:number)=>query<Result>(planURL(plan.id,'analyze'),{...payload,revision,planId:plan.id,reviewed:true,...(cloud?{allowCloud:true}:{})},ctrl.signal);
    try{
      const result=await send(plan.revision).catch(async e=>{
        if(!(e instanceof RequestError&&e.code==='refresh_plan'))throw e;
        // Somebody answered in the meantime. The matches are still valid, so go on with the newer plan.
        await refresh();
        return send((await query<Snapshot>(planURL(plan.id),undefined,ctrl.signal)).plan.revision);
      });
      if(gone.current||ctrl.signal.aborted)return;
      const seen=result.roster.activities.flatMap(a=>a.people.map(p=>p.participant)).find(alias=>!payload.people[alias]);
      const more=result.claims.length+result.roster.questions.length+result.notes.length+result.facts.questions.length;
      const stop:Stop|undefined=result.changes.length?undefined:
        seen?['It found a reply, but not whose.',(names.get(seen)??seen)+' in the chat is not matched to anyone yet.','Match the name',3]:
        hidden.length?['It found nothing to change.','The words that say so may be hidden.','Check what is sent',4]:
        ['It found nothing to change.',more?'A few things below still need your eyes.':'These messages say nothing new about this plan.','Choose other messages',2];
      // What the plan said when this was found. It stays on the page after the change is made.
      const before=result.changes.map(c=>{const now=c.kind==='attendance'?plan.activities[c.activity]?.attendance[c.person]?.status:undefined;return now?statusLabel[now]:'No reply'});
      const from=result.changes.length?original(result.citations[0]?.sources[0]??''):undefined;
      wait(()=>set({result,before,stop}),from&&{at:Math.max(0,looked.indexOf(from)),text:from.text,who:senderOf(from),more:result.changes.length});
    }catch(e){
      if(gone.current||ctrl.signal.aborted)return;
      let text=errorText(e);
      if(e instanceof RequestError&&e.code==='analysis_failed_retry'){
        const reason=(await query<Run[]>(planURL(plan.id,'runs')).catch(()=>[])).at(-1)?.summary.reason;
        text=reason==='timeout'?'The model took too long.':failureHint(reason);
      }
      if(gone.current||ctrl.signal.aborted)return;
      wait(()=>set({stop:['It stopped before finding anything.',text+' Nothing has changed.','Try again',4]}));
    }
  };
  const cancel=()=>{halt();go(5,{stop:['You stopped it.','Nothing has changed. Your messages are still here.','Try again',4]})};
  const jump=(to:number)=>{if(to>1&&!draft)void read(s.order,to);else go(to)};
  const onward=()=>{
    if(step===1){if(draft)go(2);else void read(s.order);return}
    if(selected.length>most){setError('Choose up to 180 messages.');return}
    if(problem){setError(problem);return}
    go(step+1);
  };

  const done=step===5&&!waiting;
  const far=waiting?5:!has?1:draft&&!selected.length?2:problem?2:s.result||s.recorded||s.stop?5:4;
  const stuck=step===1?!has||opening:step===2?!selected.length:step===4?!able:false;
  const many=sent>1?'these '+sent.toLocaleString('en')+' messages':'this message';
  const readIt=!enabled&&saved?'Show the saved answer':'Read '+many;
  const change=s.result?.changes.length??0;
  const sources=new Set(s.result?.citations.flatMap(c=>c.sources)).size||1;
  const heading=waiting?'Reading the chat':titles[step-1]!;
  const subline=['It is read in this browser first. You choose what goes further.','Only the messages you choose are used.','Match a name only when you are sure.',
    enabled?cloud?'The cloud model that is set up here reads this. Names are hidden first.':'The model on your own computer reads this. Nothing goes to the cloud.':
      saved?'This sample shows a saved answer. Nothing is sent.':'No model is set up here, so these messages stay in this browser.',
    waiting?'':s.stop?'':s.recorded?'One change, from one message. This is a saved answer.':change?count(change,'change',true)+', from '+count(sources,'message')+'.':''][step-1]!;

  // Step 1
  const ready=['people','activities'].filter(k=>!Object.keys(k==='people'?plan.participants:plan.activities).length);
  const file=s.files.length>1?s.files.length+' files':s.files[0]?.name??(s.imageOK?s.image?.name:undefined);
  const use=(to:Way)=>{next.current=to;input({way:to,files:[],image:undefined,imageOK:false})};
  // Step 2
  const messages=draft?.messages??[];
  const whole=filter==='usable'&&!term;
  const rows=messages.filter(r=>!(filter==='chosen'&&!chosen.has(r.id)||filter==='usable'&&r.status==='exclude'||filter==='check'&&r.status!=='review'||filter==='left'&&r.status!=='exclude')&&
    (!term||((labels.get(r.sender??'')??'')+' '+r.text).toLowerCase().includes(term.toLowerCase())));
  const pages=Math.max(1,Math.ceil(rows.length/pageSize));
  // The whole chat opens at its newest messages. A search or a filter starts with the first match.
  const page=Math.min(picked??(whole?pages-1:0),pages-1),current=rows.slice(page*pageSize,(page+1)*pageSize);
  const narrow=(term:string,filter:string)=>{setTerm(term);setFilter(filter);setPage(undefined);setFound('')};
  const guess=draft?.sources.flatMap(x=>x.warnings).find(w=>w.startsWith('ambiguous-day-month')),guessed:DateOrder=guess?.endsWith('mdy')?'mdy':'dmy',other=guessed==='mdy'?'dmy':'mdy';
  const dates=guess?guessed:s.order||(way==='sample'?'dmy':undefined);
  const notes=draft?.sources.flatMap(({platform,notes=[],warnings})=>[...notes,...(warnings.includes('aggregate-poll-no-voters')?['A poll shows only its totals, not who voted. Ask the people for their answers.']:[])]
    .map(note=>(draft.sources.length>1?appLabel(platform)+': ':'')+note))??[];
  const stamp=(at:string)=>{
    const date=new Date(at),timeZone=plan.zone;
    return date.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone})+', '+displayTime(date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone}));
  };
  const ofRow=(r:Row)=>(labels.get(r.sender??'')??'Unknown')+(r.at?', '+stamp(r.at):'');
  const choose=(id:string,yes:boolean)=>edit({selected:yes?[...selected,id]:selected.filter(x=>x!==id)});
  const single=messages.length===1;

  const back=<button type="button" className="quiet" onClick={()=>go(step===5?4:step-1)}>Back</button>;
  const wrong=error&&<p className="tiny imp-kinds is-wrong" role="alert">{error}</p>;
  const quote=(id:string)=>{const r=original(id);return r&&<Caption key={id}>{labels.get(r.sender??'')}: {r.text}</Caption>};

  const result=s.result;
  // One block for each plan. The page of the change shows one plan at a time.
  const groups=result?[...new Set(result.changes.map(c=>c.kind==='attendance'?c.activity:''))].filter(Boolean).map(activity=>{
    const all=result.changes.flatMap((c,i)=>c.kind==='attendance'&&c.activity===activity?[{c,i}]:[]),left=all.filter(({c})=>!recorded(plan,c)&&!requestFor(plan,c));
    // One request holds up to 30 messages. The other replies follow after it.
    const refs=new Set<string>(),now=left.filter(({i})=>{
      const mine=result.citations[i]?.proof.map(p=>p.ref)??[],more=new Set([...refs,...mine]).size<=30;
      if(more)mine.forEach(ref=>refs.add(ref));
      return more;
    });
    const asked=all.map(({c})=>requestFor(plan,c)).findLast(Boolean);
    return {activity,all,now,left:left.length,asked};
  }):[];
  const carry=(now:typeof groups[number]['now'])=>{
    const payload=approvedPayload(draft!,masked!,links,mapping,s.batch,messages.filter(edited).map(m=>m.id)),words=new Map(chat!.messages.map(m=>[m.id,m.text]));
    bring({plan:plan.id,replies:now.map(({c})=>c),proof:now.map(({i})=>result!.citations[i]?.proof??[]),
      texts:Object.fromEntries(Object.entries(payload.provenance).flatMap(([id,refs])=>refs.map(p=>[p.ref,words.get(id)??''])))});
  };
  const open=result?[
    ...(result.rejectedSelfReply?[{text:'One reply pointed to itself, so it was left out. '+(change?'The change comes from the booking and the exact words of the message.':'Choose the original invitation too, or record the reply yourself.'),sources:[] as string[]}]:[]),
    ...result.roster.questions.map(q=>({text:named(q.question),sources:[q.messageId]})),...result.notes.map(n=>({text:named(n.text),sources:n.sources})),...result.facts.questions.map(q=>({text:named(q),sources:[] as string[]}))]:[];

  return <Screen className="page"><Skip/>
    <header className="wi-top stick app-top"><div className="wrap"><WhosIn.AppBar page="Import" stage={stage} trip={trip}/></div></header>
    <main id="content" tabIndex={-1} className="wrap imp"><Wait kind="import" blank={laid}/>
      <a className="quiet back" href="/plan"><Left/>{plan.title}</a>
      <div className="imp-track"><WhosIn.Track at={step} titles={titles} far={Math.max(far,step)} onStep={jump} label="Steps"/></div>
      <section className={'imp-pane '+(s.moved?'came':'')} key={'s'+step+(waiting?'w':'')} aria-labelledby="imp-title">
        <div className="imp-head"><h1 id="imp-title" className="h1" tabIndex={-1} ref={titleRef}>{heading}</h1><p className="sub1">{subline}</p></div>

        {step===1&&<div className="imp-body">
          {way==='file'&&<><label className={'dish'+(over?' is-over':'')+(file?' is-full':'')} onDragEnter={()=>setOver(true)} onDragLeave={()=>setOver(false)} onDrop={()=>setOver(false)}>
              <input type="file" multiple accept=".txt,.zip,.json" aria-describedby="imp-kinds" ref={onto('file')} onChange={e=>{const files=Array.from(e.target.files??[]);setOver(false);if(files.length)input({files})}}/>
              <span className="dish-balls" aria-hidden="true">{['aman','neha','priya','rahul'].map((n,i)=><span key={n} className={'gm gm-'+n+' is-in'} style={{'--i':i} as object}/>)}</span>
              <b className="h2">{file??<><span className="can-drop">Drop a chat export here</span><span className="no-drop">Add a chat export</span></>}</b><span className="btn line">{file?'Choose another file':'Choose a file'}</span></label>
            <p id="imp-kinds" className="tiny imp-kinds">WhatsApp TXT or ZIP. Telegram, Instagram or Messenger JSON. Up to 20 MB, without media.</p></>}
          {way==='paste'&&<textarea className="box imp-paste" aria-label="Paste messages" spellCheck={false} maxLength={2_000_000} placeholder={'14/01/2027, 6:18 pm - Aman: '+sampleText} value={s.paste} onChange={e=>input({paste:e.target.value})} ref={onto('paste')}/>}
          {way==='sample'&&<div className="imp-sample" tabIndex={-1} ref={onto('sample')}><Ball tone="Aman" size={64}/><div className="bubble"><small>Aman, in the group chat</small><p lang="hi-Latn">{sampleText}</p><small>I’ll only come on Saturday</small></div></div>}
          {s.chats.length>0&&<div className="imp-who is-many came"><p className="strong">This file has {s.chats.length} chats. Use</p><WhosIn.Pick label="Chat" value={s.chat} onChange={chat=>set({chat})} options={[{value:'',label:'Choose a chat'},...s.chats.map(c=>({value:String(c.thread),label:c.name+', '+c.messages.toLocaleString('en')+(c.messages===1?' message':' messages')}))]}/></div>}
          {wrong}{ready.length>0&&<p className="tiny imp-kinds">This plan has no {ready.join(' and no ')} yet. <a href="/plan">Add them first</a>, or nothing can be found.</p>}
          <div className="imp-foot"><div className="acts">{way!=='file'&&<button type="button" className="quiet" onClick={()=>use('file')}>Choose a file</button>}{way!=='paste'&&<button type="button" className="quiet" onClick={()=>use('paste')}>Paste messages</button>}{way!=='sample'&&hotel&&<button type="button" className="quiet" onClick={()=>use('sample')}>Use the sample message</button>}</div>
            {has&&<button type="button" className="btn came not-slim" onClick={onward} disabled={stuck||s.chats.length>0&&!s.chat} aria-busy={opening||undefined}>Read it in this browser</button>}</div></div>}

        {step===2&&draft&&<div className="imp-body">
          {!single&&<div className="imp-tools"><input className="box" type="search" aria-label="Search the chat" placeholder="Search the chat" value={term} onChange={e=>narrow(e.target.value,filter)}/>
            <WhosIn.Pick label="Show" value={filter} onChange={v=>narrow(term,v)} options={[{value:'usable',label:'All messages'},{value:'check',label:'To check'},{value:'chosen',label:'Chosen'},{value:'left',label:'Left out'}]}/></div>}
          {current.map(r=>fixing===r.id?<Fix key={r.id} row={r} draft={draft} cancel={()=>setFixing('')} save={next=>{edit({draft:next,selected:[...new Set([...selected,r.id])]});setFixing('');setPage(page)}}/>:
            <div className={'imp-line'+(single?'':' is-many')+(found===r.id?' is-found':'')} id={'row-'+r.id} key={r.id}><label className={'imp-msg'+(chosen.has(r.id)?'':' is-off')}><Ball tone={tone(r.sender)} size={single?52:34}/>
              <span className="bubble"><small>{ofRow(r)}</small><span>{r.text.slice(0,500)}{r.text.length>500?'…':''}</span>
                {r.replyTo&&<small>Answers {r.replyTo==='missing'?'a message that is not here':labels.get(row(r.replyTo)?.sender??'')+': '+(row(r.replyTo)?.text.slice(0,60)??'')}</small>}{(r.reason||edited(r))&&<small>{[r.reason&&why(r.reason),edited(r)&&'Corrected by you'].filter(Boolean).join('. ')}</small>}</span>
              <span className="tick"><input type="checkbox" disabled={r.status!=='include'} checked={chosen.has(r.id)} onChange={e=>choose(r.id,e.target.checked)} aria-label="Use this message"/></span></label>
              {(tools||r.status==='review'||!whole)&&r.status!=='exclude'&&<div className="acts imp-fixes"><button type="button" className="quiet" onClick={()=>setFixing(r.id)}>Correct it</button>
                {!whole&&<button type="button" className="quiet" onClick={()=>{const at=messages.filter(m=>m.status!=='exclude').indexOf(r);narrow('','usable');setPage(Math.floor(at/pageSize));setFound(r.id)}}>See it in the chat</button>}</div>}</div>)}
          {!current.length&&<p className="sub1 imp-kinds">No message here.</p>}
          {pages>1&&<div className="imp-pages"><button type="button" className="quiet" disabled={!page} onClick={()=>setPage(0)}>First</button><button type="button" className="quiet" disabled={!page} onClick={()=>setPage(page-1)}>Earlier</button><span className="tiny num">{page+1} of {pages}</span>
            <button type="button" className="quiet" disabled={page>=pages-1} onClick={()=>setPage(page+1)}>Later</button><button type="button" className="quiet" disabled={page>=pages-1} onClick={()=>setPage(pages-1)}>Last</button></div>}
          <p className="tiny imp-kinds" aria-live="polite">{messages.length.toLocaleString('en')} {single?'message':'messages'}, {selected.length} chosen.{dates?' Dates were read as '+orderText[dates]+'.':''}</p>
          {notes.map(note=><p className="tiny imp-kinds" key={note}>{note}</p>)}{wrong}
          <div className="imp-foot">{back}<button type="button" className="btn" onClick={onward} disabled={stuck}>Continue</button></div></div>}

        {step===3&&<div className="imp-body">
          {senders.map(([id])=><div className={'imp-who'+(senders.length>1?' is-many':'')} key={id}><Ball tone={tone(id)} size={senders.length>1?46:72} state={links[id]?'is-in':'is-out'}/><p className="h2">{labels.get(id)} in the chat is</p>
            <WhosIn.Pick big label={labels.get(id)+' in the chat is'} value={links[id]??''} onChange={person=>edit({links:{...links,[id]:person}})} options={[{value:'',label:'Nobody yet'},...toned(people(plan).map(p=>p.name)).map(({name,tone},i)=>({value:people(plan)[i]!.id,label:name,who:tone}))]}/></div>)}
          {!senders.length&&<p className="sub1 imp-kinds is-wrong">{problem||'Choose a message first.'}</p>}
          <p className="tiny imp-kinds">Unmatched people stay out of the plan.</p>
          {senders.length>1&&new Set(senders.map(([,alias])=>alias)).size<senders.length&&<p className="tiny imp-kinds">Two names now stand for one person. Check that this is right.</p>}
          {senders.length>1&&<p className="tiny imp-kinds">Two people with the same name can look like one.</p>}{wrong}
          <div className="imp-foot">{back}<button type="button" className="btn" onClick={onward}>Continue</button></div></div>}

        {step===4&&<div className="imp-body">{chat&&masked?<><div className={'gate'+(sent>1?' is-many':'')} key={'g'+again} style={{'--rows':sent+1} as object}>
            {sent===1?<Gate message={chat.messages[0]!} row={row(masked.reference[0]!.row)!} from={labels.get(masked.reference[0]!.sender)!} at={stamp} again={()=>setAgain(n=>n+1)}/>:<>
              <h2 className="tiny gate-top">Original</h2>{chat.messages.map((m,i)=>{const r=row(masked.reference[i]!.row)!;return <div className="gate-one" key={m.id} style={{'--row':i+2} as object}><p className="gate-from">{labels.get(r.sender??'')} {r.at&&<s>{stamp(r.at)}</s>}{masked.context.includes(r.id)&&<span className="tiny">added, because another one answers it</span>}</p><Written words={pairs(r.text,m.text)} text={r.text}/></div>})}
              <div className="gate-pane"><Again go={()=>setAgain(n=>n+1)}/></div>
              <h2 className="tiny gate-top is-out">What is sent</h2>{chat.messages.map((m,i)=><div className="gate-one is-out" key={m.id} style={{'--row':i+2} as object}><p className="gate-from"><b className={i<8?'thru':''} style={{'--i':0} as object}>{m.author}</b>{m.replyTo&&<span className="tiny">answers {m.replyTo==='missing'?'an unknown message':chat.messages.find(x=>x.id===m.replyTo)?.author}</span>}</p><Sent words={pairs(original(m.id)?.text??'',m.text)} moving={i<8}/></div>)}</>}</div>
          <div className="imp-hide"><label className="lab" htmlFor="hide">Hide more words</label><input id="hide" className="box" type="text" maxLength={900} value={s.hide} onChange={e=>edit({hide:e.target.value})} autoComplete="off" spellCheck={false} placeholder="For example, Friday"/></div>
          {masked.visibleNames.length>0&&<div className="imp-who is-many"><p>Still readable: {masked.visibleNames.join(', ')}.</p><button type="button" className="quiet" onClick={()=>edit({hide:[s.hide.trim(),...masked.visibleNames].filter(Boolean).join(', ')})}>Hide {masked.visibleNames.length===1?'this name':'these names'}</button></div>}
          {masked.warnings.some(w=>w.includes('missing parent')||w==='no-reply-links')&&sent>1&&<p className="tiny imp-kinds">This chat does not say which message answers which. A short “me” may need a question.</p>}</>:
          <p className="sub1 imp-kinds is-wrong" role="alert">{problem||'Choose a message first.'}</p>}
          {!chat&&s.hide&&<div className="imp-hide"><label className="lab" htmlFor="hide">Hide more words</label><input id="hide" className="box" type="text" value={s.hide} onChange={e=>edit({hide:e.target.value})}/></div>}
          <div className="imp-foot">{back}<div className="acts"><label className="tick"><input type="checkbox" checked={s.checked} disabled={!chat} onChange={e=>set({checked:e.target.checked})}/>I checked every line.</label>
            {cloud&&enabled&&<label className="tick"><input type="checkbox" checked={s.cloud} disabled={!chat} onChange={e=>set({cloud:e.target.checked})}/>The cloud may read this.</label>}
            <button type="button" className="btn not-slim" onClick={()=>void analyze()} disabled={stuck}>{readIt}</button></div></div></div>}

        {step===5&&<div className="imp-body" aria-live="polite">
          {waiting&&<div className="imp-reading"><Reading texts={looked.map(r=>r.text)} found={hit} tone={hit?toned([hit.who])[0]!.tone.toLowerCase():'aman'}>
              <p className="h2 num">{sent===1?'One message':sent.toLocaleString('en')+' messages'}, <span role="timer" aria-label="Elapsed time">{Math.floor(secs/60)}:{String(secs%60).padStart(2,'0')}</span></p>
              <p className="sub1">{hit?'Found '+(hit.more>1?hit.more+' changes':'one change')+', from '+hit.who+'.':cloud?'The cloud model reads this. It can take a minute.':'Read on your own computer. This can take a few minutes.'}</p></Reading>
            <button type="button" className="quiet" onClick={cancel} disabled={settled}>Stop</button></div>}
          {done&&s.recorded&&!s.stop&&<><section className="do imp-found"><Said r={messages[0]} tone={tone}/><Shift person="Aman" plan="Friday hotel" before="Going" now="Not going"/>
              <div className="acts"><a className="btn" href="/change">See what it changes</a><p className="tiny">{Object.values(links).some(id=>id&&id!=='aman')?'This sample goes on with Aman.':stage==='review'||stage==='dismissed'?'Nothing in the plan has changed yet.':'The plan already has this request.'}</p></div></section>
            <div className="imp-foot">{back}<details className="src"><summary><span>How it was read</span><Chevron/></summary><p className="tiny imp-how">{modelName(hotel?.recording.model)} read this message in a run that was saved{hotel?.recording.recordedAt?' on '+stamp(hotel.recording.recordedAt).replace(/,.*/,''):''}. Nothing was read just now.</p>{hotel&&<Steps title="The steps of that run" run={hotel.recording}/>}</details></div></>}
          {done&&result&&groups.map(({activity,all,now,left,asked})=><section className={'do imp-found'+(change>1?' is-many':'')} key={activity}>
              {all.map(({c,i})=>c.kind==='attendance'&&<div className="imp-one" key={i}><Said r={original(result.citations[i]?.sources[0]??'')} tone={tone}/><Shift person={who(plan,c.person)} plan={activityLabel(plan,activity)} before={s.before[i]!} now={statusLabel[c.after]}/></div>)}
              <div className="acts">{now.length?<a className="btn" href={topicPath({found:true})} onClick={()=>carry(now)}>{left<all.length?'See the rest':'See what it changes'}</a>:asked?<a className="btn" href={requestPath(asked.id)}>Open the change</a>:<a className="btn" href="/plan">Back to the plan</a>}
                <p className="tiny">{now.length?left<all.length?'The first replies are with your friends or in the plan.':'Nothing in the plan has changed yet.':asked?'The plan already has this request.':'The plan already says so.'}</p></div></section>)}
          {done&&s.stop&&<section className="do"><h2 className="h2">{s.stop[0]}</h2><p className="sub1">{s.stop[1]}</p><div className="acts"><button type="button" className="btn" onClick={()=>go(s.stop![3])}>{s.stop[2]}</button></div></section>}
          {done&&result&&<><div className="imp-foot">{back}<details className="src"><summary><span>How it was read</span><Chevron/></summary><p className="tiny imp-how">The model {result.model} read {sent===1?'1 message':sent.toLocaleString('en')+' messages'} {cloud?'in the cloud':'on your own computer'}.{result.fixedRule?' The change itself comes from a fixed rule, not from the model.':''}</p><Steps title="The steps of this run" run={result.trace}/></details></div>
            <div className="imp-more">
              {result.claims.length>0&&<section><h2 className="h2">{result.claims.length===1?'A payment to check':'Payments to check'}</h2><ul className="rows">{result.claims.map((c,i)=><li className="row" key={i}><span><b className="num">{money(c.amount,c.currency)}</b><br/><span className="tiny">{c.from&&c.to?who(plan,c.from)+' to '+who(plan,c.to):'It is not clear who paid whom.'}</span></span>
                <span className="push">{s.settled[i]===''?<span className="tiny">Skipped</span>:<button type="button" className="btn line small-btn" onClick={()=>show(<Claim claim={c} quote={quote} settled={s.settled[i]} settle={receiver=>setAll(old=>({...old,settled:{...old.settled,[i]:receiver}}))}/>)}>{s.settled[i]?'Reported':'Check it'}</button>}</span></li>)}</ul></section>}
              {open.length>0&&<details className="src" open={!change}><summary><span>Left to ask ({open.length})</span><Chevron/></summary>{open.map((o,i)=><div className="imp-note" key={i}><p>{o.text}</p>{o.sources.map(id=>{const r=original(id);return r&&<p className="tiny" key={id}>{labels.get(r.sender??'')}: {r.text}</p>})}</div>)}</details>}
              {result.roster.activities.length>0&&<details className="src"><summary><span>Who said what</span><Chevron/></summary>{result.roster.activities.map(a=><div className="imp-note" key={a.id}><p><b>{named(a.label)}</b>, {a.count} going</p>
                {a.people.map(p=><p className="tiny" key={p.participant}>{names.get(p.participant)??p.participant}{p.guests?' and '+count(p.guests,'guest'):''}: {statusLabel[p.status]}. {p.evidence.map(id=>'“'+(original(id)?.text??'')+'”').join(' ')}</p>)}</div>)}</details>}
              {result.facts.facts.length>0&&<details className="src"><summary><span>Other details ({result.facts.facts.length})</span><Chevron/></summary>{result.facts.facts.map((f,i)=><p className="tiny imp-how" key={i}>{f.kind}: {named(f.value)}</p>)}</details>}
            </div></>}
        </div>}
      </section>
      {step<5&&<p className="tiny imp-safe">Nothing has been sent. Only use chats you have permission to read.</p>}
      {step===1&&way!=='sample'&&<div className="imp-more"><details className="src"><summary><span>Format, dates{config.nativeOCR?' and screenshots':''}</span><Chevron/></summary>
        <div className="imp-field"><span>Format</span><WhosIn.Pick label="Format" value={s.format} onChange={v=>input({format:v as State['format']})} options={formats.map(([value,label])=>({value,label}))}/></div>
        <div className="imp-field"><span>Dates are written as</span><WhosIn.Pick label="Dates are written as" value={s.order} onChange={v=>input({order:v as State['order']})} options={orders.map(([value,label])=>({value,label}))}/></div>
        {config.nativeOCR&&way==='file'&&<><label className="lab imp-shot">A PNG screenshot, up to 6 MB<input type="file" accept="image/png" onChange={e=>input({image:e.target.files?.[0],imageOK:false})}/></label>
          {s.image&&<label className="tick"><input type="checkbox" checked={s.imageOK} onChange={e=>input({imageOK:e.target.checked})}/>Read it with Apple Vision on this Mac. I will check each line.</label>}</>}</details></div>}
      {step===2&&draft&&<div className="imp-more"><details className="src"><summary><span>{single?'Correct this message':'Choose many, or correct a line'}</span><Chevron/></summary><div className="acts">
          {!single&&<><button type="button" className="quiet" onClick={()=>edit({selected:[...new Set([...selected,...current.filter(m=>m.status==='include').map(m=>m.id)])]})}>Choose this page</button><button type="button" className="quiet" disabled={!selected.length} onClick={()=>edit({selected:[]})}>Choose none</button></>}
          <button type="button" className="quiet" onClick={()=>single?setFixing(messages[0]!.id):setTools(!tools)}>{single?'Correct it':tools?'Stop correcting':'Correct a line'}</button>
          {guess&&<button type="button" className="quiet" onClick={()=>void read(other)}>Read the dates as {orderText[other]}</button>}</div>
          {guess&&draft!==first&&<p className="tiny imp-how">Reading the dates again starts over, so your corrections go.</p>}<p className="tiny imp-how">Up to 180 messages can be read at once, with the earlier ones they answer.</p></details></div>}
      {step===4&&chat&&Object.keys(plan.activities).length>0&&<div className="imp-more"><details className="src"><summary><span>Say which message is an invitation</span><Chevron/></summary>
        <p className="tiny imp-how">Only for the message that first asked who is coming.</p>
        {chat.messages.map((m,i)=>{const r=row(masked!.reference[i]!.row)!;return <div className="imp-field" key={m.id}><span>{labels.get(r.sender??'')}: {r.text.slice(0,90)}</span><WhosIn.Pick label={'Invitation: '+r.text.slice(0,60)} value={mapping[r.id]??''} onChange={v=>edit({mapping:{...mapping,[r.id]:v}})} options={[{value:'',label:'Not an invitation'},...schedule(plan).map(a=>({value:a.id,label:activityLabel(plan,a.id)}))]}/></div>})}</details></div>}
    </main>
    {step===1&&has&&<div className="dock is-one"><button type="button" className="btn" onClick={onward} disabled={stuck||s.chats.length>0&&!s.chat}>Read it in this browser</button></div>}
    {step>1&&step<5&&<div className="dock is-back"><button type="button" className="quiet" onClick={()=>go(step-1)} aria-label="Back"><Left/></button><button type="button" className="btn" onClick={step===4?()=>void analyze():onward} disabled={stuck}>{step===4?readIt:'Continue'}</button></div>}
    {after}</Screen>;
}

const Again=({go}:{go:()=>void})=><button type="button" onClick={go} aria-label="Show it again"><svg width="22" height="22" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.500 9A5.500 5.500 0 1 1 12.700 4.950M14.700 2.700v3.200h-3.200"/></svg></button>;
/** The message as it was written. A hidden word is crossed out. */
const Written=({words,text}:{words:Word[];text:string})=><p className="gate-words">{words.every(w=>w.was!==undefined)?words.map((w,i)=><span key={i}><span className={w.hidden?'is-hid':''}>{w.was}</span>{' '}</span>):text}</p>;
/** The words as they are sent. They come through the pane one after another, the last one first. */
function Sent({words,moving=true}:{words:Word[];moving?:boolean}){
  const at=(k:number)=>words.length>5?1+k/(words.length-1)*4:k+1;
  return <><p className="gate-words" aria-hidden="true">{words.map((w,k)=><span key={k}><span className={moving?'thru':''} style={{'--i':at(k)} as object}>{w.before}{w.hid&&<i>{w.hid}</i>}{w.rest}</span>{' '}</span>)}</p>
    <p className="sr" aria-live="polite">{words.map(w=>w.hid?'hidden':w.before).join(' ')}</p></>;
}
function Gate({message,row,from,at,again}:{message:NonNullable<Masked['chat']>['messages'][number];row:Row;from:string;at:(time:string)=>string;again:()=>void}){
  const words=pairs(row.text,message.text);
  return <><div className="gate-side"><h2 className="tiny">Original</h2><p className="gate-from"><span>{from}</span> {row.at&&<s>{at(row.at)}</s>}</p><Written words={words} text={row.text}/></div>
    <div className="gate-pane"><Again go={again}/></div>
    <div className="gate-side is-out"><h2 className="tiny">What is sent</h2><p className="gate-from"><b className="thru" style={{'--i':0} as object}>{message.author}</b></p><Sent words={words}/></div></>;
}
