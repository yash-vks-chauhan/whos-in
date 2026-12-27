import { Fragment,useEffect,useMemo,useRef,useState,type ChangeEvent,type Dispatch,type ReactNode,type SetStateAction } from 'react';
import { ArrowRight,ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,ListCollapse,LockKeyhole,MessageCircle,Pencil,Search,Upload } from 'lucide-react';
import { ChatChoice,ImportError,orderName,type DateOrder,type ImportOptions,type Source } from '../../src/client/imports/parse.js';
import type { Draft } from '../../src/client/imports/review.js';
import { approvedPayload,excerpt,readExport,why,type Masked } from '../read-export.js';
import { activityLabel } from '../../src/domain/attention.js';
import { InputError,RequestError,appLabel,money,people,plainAmount,planURL,schedule,statusLabel,uuid,who,type Result,type Run,type Snapshot } from '../api.js';
import { failureHint,positive,typed } from '../rules.js';
import { useLayer,useUnsaved } from '../layer.js';
import { Button,Caption,DialogTitle,ErrorLine,IconButton,Message,Tag,useAction,usePlan } from '../ui.js';
import { Review } from './decisions.js';
import { usePaymentCheck } from './expenses.js';
import { Spans } from './traces.js';
import { Invite } from './manage.js';

type Row=Draft['messages'][number];
type Associations=Record<string,string>;
const platforms={auto:'Detect automatically',whatsapp:'WhatsApp',paste:'Pasted conversation',telegram:'Telegram',messenger:'Facebook Messenger',instagram:'Instagram'};
const friendly=(e:unknown)=>e instanceof ImportError?new InputError(e.message.replace('specify --format paste','select “Pasted conversation” as the source')):e instanceof Error&&e.name==='RequestError'?e:new InputError('Could not open the selection. Check the format and use an unencrypted export.');
/** The date and the time of a message on the clock of the plan. */
const moment=(at:string,timeZone:string)=>{
  const date=new Date(at);
  return {
    day:date.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone}),
    time:date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone}),
  };
};
const lost='Close the import? Your selection and matches will be lost.';
const goaExample='[14/01/2027, 18:18] Aman: Friday nahi, Saturday hi aaunga';
/** An analysis can only suggest changes for people and activities that are already in the plan. */
function Unready(){
  const {plan}=usePlan();
  const missing=[!Object.keys(plan.participants).length&&'people',!Object.keys(plan.activities).length&&'activities'].filter(Boolean);
  return missing.length?<Message warning>This plan has no {missing.join(' and no ')} yet. Add them first. Otherwise the analysis cannot suggest any changes.</Message>:null;
}
export default function ImportFlow(){
  const {plan,config,query,hotel}=usePlan();
  const [text,setText]=useState('');
  const [files,setFiles]=useState<File[]>([]);
  const [image,setImage]=useState<File>();
  const [imageOK,setImageOK]=useState(false);
  const [format,setFormat]=useState<ImportOptions['format']>('auto');
  const [dateOrder,setOrder]=useState<DateOrder|''>('');
  // A Telegram file can hold several chats. The organizer picks one of them.
  const [chats,setChats]=useState<ChatChoice['chats']>([]);
  const [chat,setChat]=useState('');
  const [draft,setDraft]=useState<Draft>();
  const [version,setVersion]=useState(0);
  // The same input can be read again with the other date order.
  const input=useRef<{files:File[];text:string;ocr?:Source;options:ImportOptions}>(undefined);
  const pasted=useRef<HTMLTextAreaElement>(null);
  const action=useAction();
  useUnsaved(!!draft&&lost);
  const changed=()=>{setChats([]);setChat('');action.clear()};
  const open=async(order:DateOrder|'')=>{
    const {files,text,ocr,options}=input.current!;
    try{setDraft(await readExport(files,text,{...options,dateOrder:order||undefined},ocr))}
    catch(e){throw e instanceof ChatChoice?e:friendly(e)}
    setOrder(order);setVersion(n=>n+1);
  };
  const read=async()=>{
    let ocr:Source|undefined;
    if(image&&imageOK&&config.nativeOCR){
      if(image.type!=='image/png'||image.size>6*1024*1024)throw new InputError('Select one PNG screenshot up to 6 MB.');
      const url=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(new InputError('Could not open this screenshot.'));
        reader.readAsDataURL(image);
      });
      ocr=await query<Source>('/api/local-ocr',{png:url.split(',')[1],reviewed:true});
    }
    try{
      // An export has the times of the phone. The list shows them on the clock of the plan, so they stay the same.
      input.current={files,text,ocr,options:{format,thread:chat?Number(chat):undefined,zone:plan.zone,people:people(plan).map(p=>p.name)}};
      await open(dateOrder);
      // The files and the text stay for "Start over", for example to choose another source or chat.
      setImage(undefined);setImageOK(false);changed();
    }catch(e){
      if(!(e instanceof ChatChoice))throw e;
      setChats(e.chats);
    }
  };
  if(draft)return <Pick key={version} initial={draft} back={()=>setDraft(undefined)} reorder={open}/>;
  return <form className="col" onSubmit={e=>action.run(read,e)}>
    <DialogTitle mark={<span className="eyebrow"><LockKeyhole size={15}/>Private preview</span>} lead="Paste messages, choose a WhatsApp TXT or ZIP, or open a Telegram, Instagram or Messenger JSON export.">Import chat</DialogTitle>
    <Unready/>
    <label className="file-zone"><Upload size={22}/><b>{files.length?files.length+' file'+(files.length===1?'':'s')+' selected':'Choose chat exports'}</b>
      <small>Up to 20 MB · Export without media</small>
      <input type="file" multiple accept=".zip,.txt,.json" onChange={e=>{setFiles(Array.from(e.target.files??[]));changed()}}/></label>
    <label>Or paste messages<textarea ref={pasted} spellCheck={false} rows={4} value={text} maxLength={2_000_000} onChange={e=>{setText(e.target.value);changed()}} placeholder={'Alex: Who’s joining brunch?\nSam: I’ll be there.'}/></label>
    {hotel&&<Button size="sm" tone="plain" disabled={!!text||!!files.length||!!image} onClick={()=>{setFormat('auto');setText(goaExample);pasted.current?.focus()}}><MessageCircle size={15}/>Use Aman’s fictional message</Button>}
    <div className="form-grid"><label>Source<select value={format} onChange={e=>{setFormat(e.target.value as ImportOptions['format']);changed()}}>
      {Object.entries(platforms).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>Date order<select value={dateOrder} onChange={e=>setOrder(e.target.value as DateOrder|'')}><option value="">Detect automatically</option><option value="dmy">Day / month / year</option><option value="mdy">Month / day / year</option></select></label></div>
    {config.nativeOCR&&<details><summary>Read a PNG screenshot on this Mac</summary>
      <label>Reviewed crop · Up to 6 MB<input type="file" accept="image/png" onChange={e=>{setImage(e.target.files?.[0]);setImageOK(false)}}/></label>
      {image&&<label className="checkline"><input type="checkbox" checked={imageOK} onChange={e=>setImageOK(e.target.checked)}/>Read this image with Apple Vision on this Mac. I’ll check each line before using it.</label>}
    </details>}
    {chats.length>0&&<><Message>This Telegram file has {chats.length} chats. Choose the one that belongs to this plan.</Message>
      <label>Chat<select autoFocus required value={chat} onChange={e=>setChat(e.target.value)}><option value="">Choose a chat</option>
        {chats.map(c=><option key={c.thread} value={c.thread}>{c.name} · {c.messages.toLocaleString('en')} {c.messages===1?'message':'messages'}</option>)}</select></label></>}
    <Caption>Use only conversations you have permission to process. Files stay in this browser, except screenshots you explicitly send to this Mac. Message analysis is a separate step.</Caption>
    <ErrorLine message={action.error}/>
    <Button tone="primary" type="submit" busy={action.busy} disabled={(!text.trim()&&!files.length&&!image)||!!image&&!imageOK}>Preview locally <ArrowRight size={15}/></Button>
  </form>;
}
function EditRow({row,draft,save,cancel}:{row:Row;draft:Draft;save:(next:Draft)=>void;cancel:()=>void}){
  const [sender,setSender]=useState(row.sender??'');
  const [newName,setName]=useState('');
  const [text,setText]=useState(row.text);
  const [reply,setReply]=useState(row.replyTo??'');
  const before=draft.messages.slice(0,draft.messages.indexOf(row)).filter(r=>r.status!=='exclude');
  const [error,setError]=useState('');
  return <form className="col" onSubmit={e=>{
    e.preventDefault();
    if(reply&&reply!=='missing'&&!before.some(r=>r.id===reply)){setError('Use an earlier, available message number such as r1.');return}
    const people=[...draft.participants];
    const id=sender==='new'?'u'+(people.length+1):sender;
    if(sender==='new')people.push({id,label:newName.trim(),source:row.source,aliasOf:null});
    const messages=draft.messages.map(x=>x===row?{...x,text:text.trim(),sender:id,replyTo:reply||null,status:'include' as const,reason:undefined}:x);
    save({...draft,participants:people,messages});
  }}>
    <DialogTitle lead="Check the author, contents and any explicit reply link against the original.">Review {row.id}</DialogTitle>
    <label>Sender<select value={sender} onChange={e=>setSender(e.target.value)} required><option value="">Choose sender</option><option value="new">New sender…</option>
      {draft.participants.filter(p=>p.source===row.source).map(p=><option key={p.id} value={p.id}>{p.label} · {p.id}</option>)}</select></label>
    {sender==='new'&&<label>Sender label<input maxLength={120} required value={newName} onChange={e=>setName(e.target.value)}/></label>}
    <label>Message<textarea rows={5} spellCheck={false} value={text} required onChange={e=>setText(e.target.value)}/></label>
    <Caption>{text.length} / 1,200 characters</Caption>
    <label>Reply to an earlier row <span className="hint">Only if you can verify it</span><input placeholder="e.g. r1" value={reply} onChange={e=>setReply(e.target.value.trim())}/></label>
    <ErrorLine message={error}/>
    <div className="actions"><Button onClick={cancel}>Back</Button><Button type="submit" tone="primary" disabled={!sender||!text.trim()||text.length>1200||(sender==='new'&&!newName.trim())}>Confirm line</Button></div>
  </form>;
}
/** What the reader was not sure about, and what an export leaves out. */
function Notes({draft,corrected,reorder}:{draft:Draft;corrected:boolean;reorder:(order:DateOrder)=>Promise<void>}){
  const action=useAction();
  const [asking,setAsking]=useState(false);
  const several=draft.sources.length>1;
  const notes=draft.sources.flatMap(({id,platform,notes=[],warnings})=>[...notes,
    ...(warnings.includes('aggregate-poll-no-voters')?['A poll shows only its totals, not who voted. Ask the people for their answers.']:[])
  ].map(note=>(several?'Source '+id.slice(1)+' ('+appLabel(platform)+'): ':'')+note));
  const guess=draft.sources.flatMap(s=>s.warnings).find(w=>w.startsWith('ambiguous-day-month'));
  const other=guess?.endsWith('mdy')?'dmy':'mdy';
  return <>{notes.map(note=><Message warning key={note}>{note}</Message>)}
    {guess&&<>{asking&&<Message warning>The chat is read again from the start. Your corrected lines will be lost.</Message>}
      <div className="actions left">{asking&&<Button size="sm" onClick={()=>setAsking(false)}>Keep my corrections</Button>}
        <Button size="sm" busy={action.busy} onClick={()=>corrected&&!asking?setAsking(true):action.run(()=>reorder(other))}>Read the dates as {orderName[other]}</Button></div><ErrorLine message={action.error}/></>}</>;
}
function Pick({initial,back,reorder}:{initial:Draft;back:()=>void;reorder:(order:DateOrder)=>Promise<void>}){
  const {plan}=usePlan();
  const [draft,setDraft]=useState(initial);
  const [selected,setSelected]=useState(()=>initial.messages.length<=12?initial.messages.filter(m=>m.status==='include'&&m.text.length<=1200).map(m=>m.id):[]);
  const [term,setTerm]=useState('');
  const [filter,setFilter]=useState('usable');
  const [chosenPage,setPage]=useState<number>();
  const [found,setFound]=useState('');
  const [editing,setEditing]=useState<Row>();
  const [step,setStep]=useState(false);
  const [links,setLinks]=useState<Associations>({});
  const [mapping,setMapping]=useState<Associations>({});
  const [extra,setExtra]=useState('');
  const nameMap=useMemo(()=>new Map(draft.participants.map(p=>[p.id,p.label])),[draft]);
  const chosen=useMemo(()=>new Set(selected),[selected]);
  const filtered=useMemo(()=>draft.messages.filter(row=>{
    if(filter==='selected'&&!chosen.has(row.id)||filter==='usable'&&row.status==='exclude'||filter==='check'&&row.status!=='review'||filter==='excluded'&&row.status!=='exclude')return false;
    return !term||(row.id+' '+(nameMap.get(row.sender??'')??'')+' '+row.text).toLowerCase().includes(term.toLowerCase());
  }),[draft,term,filter,chosen,nameMap]);
  const total=Math.max(1,Math.ceil(filtered.length/20));
  // The whole chat opens at its newest messages. A search or a filter starts with the first match.
  const whole=filter==='usable'&&!term;
  const page=Math.min(chosenPage??(whole?total-1:0),total-1);
  const current=filtered.slice(page*20,page*20+20);
  const [error,setError]=useState('');
  const original=useMemo(()=>new Map(initial.messages.map(m=>[m.id,m])),[initial]);
  const edited=(row:Row)=>{
    const before=original.get(row.id)!;
    return before.text!==row.text||!!before.sender&&before.sender!==row.sender;
  };
  useEffect(()=>{if(found)document.getElementById('row-'+found)?.scrollIntoView({block:'center'})},[found]);
  if(editing)return <EditRow row={editing} draft={draft} save={next=>{
    setDraft(next);setEditing(undefined);
    setSelected(existing=>[...new Set([...existing,editing.id])]);setError('');setPage(page);
  }} cancel={()=>setEditing(undefined)}/>;
  if(step)return <Mask {...{draft,selected,links,setLinks,mapping,setMapping,extra,setExtra}} edited={draft.messages.filter(edited).map(m=>m.id)} back={()=>setStep(false)}/>;
  const narrow=(nextTerm:string,nextFilter:string)=>{setTerm(nextTerm);setFilter(nextFilter);setPage(undefined);setFound('')};
  const showInChat=(row:Row)=>{
    narrow('','usable');
    setPage(Math.floor(draft.messages.filter(m=>m.status!=='exclude').indexOf(row)/20));
    setFound(row.id);
  };
  const next=()=>{
    setFound('');
    try{
      const result=excerpt(draft,selected,'',{});
      if(result.blocked.length){setError(result.blocked.slice(0,4).join('. '));return}
      setError('');setStep(true);
    }catch(e){setError(friendly(e).message)}
  };
  const all=current.filter(m=>m.status==='include').map(m=>m.id);
  return <div className="col">
    <DialogTitle lead="Choose a specific exchange. Correct uncertain lines and reply links before analysis.">Choose messages</DialogTitle>
    <div className="inline wrap"><Tag>{draft.messages.length.toLocaleString('en')} {draft.messages.length===1?'message':'messages'}</Tag>
      <Tag tone="green">{selected.length} selected</Tag>
      <Tag tone="amber">{draft.messages.filter(m=>m.status==='review').length} to check</Tag></div>
    <Notes draft={draft} corrected={draft!==initial} reorder={reorder}/>
    <div className="row">
      <label className="search grow"><Search size={17}/><input type="search" placeholder="Search chat or row ID" aria-label="Search chat" value={term} onChange={e=>narrow(e.target.value,filter)}/></label>
      <select value={filter} aria-label="Filter messages" className="compact-select" onChange={e=>narrow(term,e.target.value)}>
        <option value="usable">Available</option><option value="check">To check</option><option value="selected">Selected</option><option value="excluded">Excluded</option>
      </select>
    </div>
    <div className="row"><Button size="sm" disabled={!all.length} onClick={()=>setSelected([...new Set([...selected,...all])])}>Select ready rows on page</Button><Button size="sm" tone="plain" onClick={()=>{setSelected([]);setError('')}}>Clear all</Button></div>
    <div className="chat-picker">
      {current.map((row,i)=>{
        const at=row.at&&moment(row.at,plan.zone),above=current[i-1]?.at;
        return <Fragment key={row.id}>
          {at&&(!above||moment(above,plan.zone).day!==at.day)&&<p className="pick-day">{at.day}</p>}
          <div className={'pick-row'+(row.id===found?' found':'')} id={'row-'+row.id}>
            <label className="checkline"><input type="checkbox" disabled={row.status!=='include'} checked={chosen.has(row.id)} onChange={e=>{
              setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id));
              setError('');
            }}/><span><b>{nameMap.get(row.sender??'')??'Unknown'}</b>{at?' · '+at.time:''} · {row.id}{row.replyTo?' ↳ '+row.replyTo:''}
              {row.reason&&<small>{why(row.reason)}</small>}
              {edited(row)&&<small>Edited by you</small>}
              <span className="line-text">{row.text.slice(0,500)}{row.text.length>500?'…':''}</span></span></label>
            {!whole&&row.status!=='exclude'&&<IconButton label={'Show '+row.id+' in the chat'} icon={ListCollapse} onClick={()=>showInChat(row)}/>}
            {row.status!=='exclude'&&<IconButton label={'Edit '+row.id} icon={Pencil} onClick={()=>setEditing(row)}/>}
          </div></Fragment>;
      })}
      {!current.length&&<Caption>No messages in this selection.</Caption>}
    </div>
    {total>1&&<div className="row pages"><IconButton label="First page" icon={ChevronsLeft} disabled={!page} onClick={()=>setPage(0)}/><IconButton label="Previous page" icon={ChevronLeft} disabled={!page} onClick={()=>setPage(page-1)}/>
      <span>{page+1} of {total}</span>
      <IconButton label="Next page" icon={ChevronRight} disabled={page>=total-1} onClick={()=>setPage(page+1)}/><IconButton label="Last page" icon={ChevronsRight} disabled={page>=total-1} onClick={()=>setPage(total-1)}/></div>}
    <Caption>Up to 180 messages including linked earlier messages per request. Use the local history tool for an entire large group.</Caption>
    <ErrorLine message={selected.length>180?'Choose a shorter selection.':error}/>
    <div className="actions"><Button onClick={back}>Start over</Button><Button disabled={selected.length<1||selected.length>180} tone="primary" onClick={next}>Review privacy <ArrowRight size={16}/></Button></div>
  </div>;
}

type MaskProps={
  draft:Draft;selected:string[];links:Associations;setLinks:(m:Associations)=>void;
  mapping:Associations;setMapping:(m:Associations)=>void;extra:string;setExtra:(s:string)=>void;
  /** Messages that the organizer rewrote or gave to another sender. */
  edited:string[];back:()=>void;
};
function Mask({draft,selected,links,setLinks,mapping,setMapping,extra,setExtra,edited,back}:MaskProps){
  const {plan,config,query,refresh}=usePlan();
  const [reviewed,setReviewed]=useState(false);
  const [result,setResult]=useState<Result>();
  // The findings stay while the organizer looks at the matches again, until something is changed there.
  const [reading,setReading]=useState(false);
  // Who has to confirm each payment that was recorded here. Empty for a skipped one.
  const [settled,setSettled]=useState<Record<number,string>>({});
  const [proposed,setProposed]=useState(false);
  const claimsLeft=result?.claims.filter((_,i)=>settled[i]===undefined).length??0;
  const findings=result?result.changes.length+result.roster.questions.length+result.notes.length+result.facts.questions.length:0;
  const [batch]=useState(()=>uuid());
  const [cloud,setCloud]=useState(false);
  const [phrases,setPhrases]=useState(extra);
  const [stopped,setStopped]=useState(false);
  const running=useRef<AbortController>(null);
  const action=useAction();
  useUnsaved(action.busy?'Stop the analysis and close the import?':!!result&&(claimsLeft>0||(findings>0&&!proposed)?'Close the import? These findings will be lost.':''));
  useEffect(()=>()=>running.current?.abort(),[]);
  const {masked,error}=useMemo(()=>{
    try{return {masked:excerpt(draft,selected,extra,links,plan.participants)}}catch(e){return {error:friendly(e).message}}
  },[draft,selected,extra,links,plan.participants]);
  const reset=()=>{setResult(undefined);setReviewed(false);setCloud(false);setStopped(false);action.clear()};
  const hiding=<>
    <label>One per line<textarea rows={3} maxLength={900} value={phrases} disabled={action.busy} onChange={e=>{setPhrases(e.target.value);reset()}}/></label>
    <Button size="sm" disabled={phrases===extra} onClick={()=>{setExtra(phrases);reset()}}>Apply masking</Button></>;
  // "May" or "Sunny" can be a person or an ordinary word. Only the organizer can tell.
  const readable=masked?.visibleNames??[];
  const hide=()=>{
    const next=[...phrases.split('\n').filter(line=>line.trim()),...readable].join('\n');
    setPhrases(next);setExtra(next);reset();
  };
  if(!masked?.chat)return <div className="col"><DialogTitle>Review required</DialogTitle><ErrorLine message={error??masked?.blocked.join('. ')}/>
    {extra&&<><h3>Extra words or phrases to mask</h3>{hiding}</>}
    <div className="actions"><Button onClick={back}>Back to messages</Button></div></div>;
  const labels=new Map(draft.participants.map(p=>[p.id,p]));
  const apps=new Map(draft.sources.map(s=>[s.id,s.platform]));
  const senders=[...new Map(masked.reference.map(r=>[r.sender,r.alias]))];
  const payload=approvedPayload(draft,masked,links,mapping,batch,edited);
  // The model only sees P1, P2 and so on. The organizer sees names.
  const names=new Map<string,string>();
  for(const [id,alias] of senders)
    if(links[id]||!names.has(alias))names.set(alias,links[id]?who(plan,links[id]):labels.get(id)!.label);
  const namesOnly=[...new Set(senders.map(([id])=>apps.get(labels.get(id)!.source)!))].some(app=>app==='whatsapp'||app==='paste');
  const cloudProvider=config.analysis==='cloud';
  const enabled=!!config.analysis&&(!plan.demo||!cloudProvider);
  const allow=enabled&&reviewed&&(!cloudProvider||cloud)&&phrases===extra;
  const run=async()=>{
    if(!allow)return;
    setStopped(false);
    const {signal}=running.current=new AbortController();
    const send=(revision:number)=>query<Result>(planURL(plan.id,'analyze'),{
      ...payload,revision,planId:plan.id,reviewed:true,...(cloudProvider?{allowCloud:true}:{})
    },signal);
    try{
      const found=await send(plan.revision).catch(async e=>{
        if(!(e instanceof RequestError&&e.code==='refresh_plan'))throw e;
        // Somebody answered in the meantime. The matches are still valid, so go on with the newer plan.
        await refresh();
        return send((await query<Snapshot>(planURL(plan.id),undefined,signal)).plan.revision);
      });
      setSettled({});setProposed(false);setResult(found);setReading(true);
    }catch(e){
      if(signal.aborted){setStopped(true);return}
      if(!(e instanceof RequestError&&e.code==='analysis_failed_retry'))throw e;
      const runs=await query<Run[]>(planURL(plan.id,'runs')).catch(()=>[]);
      throw new InputError(e.message+' '+failureHint(runs.at(-1)?.summary.reason));
    }
  };
  if(result&&reading)return <AnalysisView result={result} masked={masked} original={new Map(masked.chat.messages.map((m,i)=>[m.id,draft.messages.find(row=>row.id===masked.reference[i]!.row)?.text??m.text]))}
    names={names} provenance={payload.provenance} {...{settled,setSettled,proposed,setProposed,claimsLeft}} back={()=>setReading(false)}/>;
  return <div className="col">
    <DialogTitle lead="Match each sender to a person only when you know who they are. Unmatched people stay out of proposals.">Review before analysis</DialogTitle>
    <Unready/>
    {senders.map(([id,alias])=>{
      const p=labels.get(id)!;
      return <label key={id} className="mapping"><span>{p.label}<small>{appLabel(apps.get(p.source)!)} · {p.id} → {alias}</small></span>
        <select disabled={action.busy} value={links[id]??''} onChange={e=>{setLinks({...links,[id]:e.target.value});reset()}}><option value="">Leave unmatched</option>
          {people(plan).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>;
    })}
    {namesOnly&&<Caption>This chat shows names only. Two people with the same name look like one sender, so check their messages.</Caption>}
    {new Set(senders.map(([,v])=>v)).size<senders.length&&<Message warning>Some sender labels have been merged. Check that they belong to the same person.</Message>}
    <div className="row"><h3>Masked messages</h3><Tag>{masked.chat.messages.length} total</Tag></div>
    <Caption>{masked.context.length?masked.context.length+' earlier '+(masked.context.length===1?'message':'messages')+' included for context. ':''}Choose an activity only for its original invitation. Other messages can stay unassigned.</Caption>
    <div className="chat-picker">
      {masked.chat.messages.map((m,i)=>{
        const row=masked.reference[i]!.row;
        return <div className="reply-row" key={m.id}><small>{m.id} · {m.author}{m.replyTo?' ↳ '+m.replyTo:''}</small><p>{m.text}</p>
          <select aria-label={'Invitation for '+m.id} value={mapping[row]??''} disabled={action.busy} onChange={e=>{setMapping({...mapping,[row]:e.target.value});reset()}}>
            <option value="">No invitation match</option>{schedule(plan).map(a=><option value={a.id} key={a.id}>{activityLabel(plan,a.id)}</option>)}
          </select></div>;
      })}
    </div>
    {masked.warnings.some(w=>w.includes('missing parent')||w==='no-reply-links')&&<Message warning>Some reply links are unavailable. An isolated “me” may need a follow-up question.</Message>}
    {readable.length>0&&<><Message warning>{readable.length===1?'This name is':'These names are'} still readable: {readable.join(', ')}. Hide {readable.length===1?'it':'them'} unless you only see ordinary words.</Message>
      <Button size="sm" disabled={action.busy} onClick={hide}>Hide {readable.length===1?'this name':'these names'}</Button></>}
    <details><summary>Mask extra words or phrases</summary>{hiding}</details>
    {!enabled?<Message warning>Live analysis is disabled in this workspace. Your selection has stayed in the browser.</Message>:
      <><Message>{cloudProvider?'The configured cloud model will receive these masked messages.':'Analysis will use Ollama on the server device. No cloud model is called.'} Automatic masking can miss personal details. Review all lines.</Message>
        <label className="checkline"><input type="checkbox" disabled={action.busy||phrases!==extra} checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I checked the messages, identity matches and reply links, including any added context.</label>
        {cloudProvider&&<label className="checkline"><input type="checkbox" checked={cloud} disabled={action.busy} onChange={e=>setCloud(e.target.checked)}/>I authorize cloud analysis of this exact selection.</label>}
      </>}
    <ErrorLine message={action.error}/>
    {result&&<Message>The findings of the last analysis are still here. Changing something above discards them.</Message>}
    {stopped&&<Message>The analysis was stopped. Your selection is still here.</Message>}
    {action.busy&&<Message>Analysis can take several minutes. Keep this window open. Nothing will be applied automatically.</Message>}
    <div className="actions">{action.busy?<Button onClick={()=>running.current?.abort()}>Stop</Button>:<Button onClick={back}>Back</Button>}{result?<Button tone="primary" onClick={()=>setReading(true)}>Back to the findings</Button>:
      <Button tone="primary" disabled={!allow} busy={action.busy} onClick={()=>action.run(run)}>{cloudProvider?'Analyze selection':'Analyze locally'}</Button>}</div>
  </div>;
}
type AnalysisProps={
  result:Result;masked:Masked;
  /** The messages as they were written. Hidden names are only hidden from the model. */
  original:Map<string,string>;
  names:Map<string,string>;provenance:ReturnType<typeof approvedPayload>['provenance'];
  settled:Record<number,string>;setSettled:Dispatch<SetStateAction<Record<number,string>>>;
  proposed:boolean;setProposed:(yes:boolean)=>void;claimsLeft:number;back:()=>void;
};
function AnalysisView({result:r,masked,original,names,provenance,settled,setSettled,proposed,setProposed,claimsLeft,back}:AnalysisProps){
  const {plan,show,visit,close}=usePlan();
  const layer=useLayer();
  const messages=new Map(masked.chat?.messages.map(m=>[m.id,m.text]));
  const named=(text='')=>text.replace(/\bP\d+\b/g,alias=>names.get(alias)??alias);
  const quote=(id:string)=><Caption key={id}>{id} · {original.get(id)}</Caption>;
  const maskedText=Object.fromEntries(Object.entries(provenance).flatMap(([id,refs])=>refs.map(s=>[s.ref,messages.get(id)??''])));
  return <div className="col">
    <DialogTitle mark={<Tag tone="green">Preview only</Tag>} lead={'Analyzed with '+r.model+'. '+(r.fixedRule?'The suggested change comes from a fixed rule, not from the model. ':'')+'No shared decision has changed.'}>Review the findings</DialogTitle>
    {r.rejectedSelfReply&&<Message warning>We discarded a reply that pointed to itself. {r.changes.length?'The suggestion below comes from the existing booking and the exact wording of the message.':'Include the original invitation or confirm the reply manually.'}</Message>}
    {r.roster.activities.map(a=><div className="reply-row" key={a.id}><div className="row"><b>{named(a.label)}</b><Tag>{a.count} confirmed</Tag></div>
      {a.people.map(p=><div key={p.participant} className="col"><div className="row"><span>{names.get(p.participant)??p.participant}{p.guests?' + '+p.guests:''}</span><b>{statusLabel[p.status]}</b></div>
        {p.evidence.map(quote)}</div>)}</div>)}
    {r.roster.questions.map((q,i)=><Message warning key={i}>{named(q.question)}{quote(q.messageId)}</Message>)}
    {r.notes.map((note,i)=><Message warning key={i}>{named(note.text)}{note.sources.map(quote)}</Message>)}
    {r.facts.facts.length>0&&<details><summary>Other details to check ({r.facts.facts.length})</summary>{r.facts.facts.map((fact,i)=><div className="reply-row" key={i}><strong>{fact.kind}</strong> {named(fact.value)}<Caption>{fact.sources.join(', ')}</Caption></div>)}</details>}
    {r.facts.questions.map((question,i)=><Message warning key={i}>{named(question)}</Message>)}
    {r.claims.map((claim,i)=><Claim key={i} claim={claim} quote={quote} settled={settled[i]} settle={receiver=>setSettled(all=>({...all,[i]:receiver}))}/>)}
    {r.changes.length?<><h3>Suggested changes</h3>
      {r.changes.map((c,i)=><div className="reply-row" key={i}>
        {c.kind==='attendance'&&<b>{who(plan,c.person)} · {activityLabel(plan,c.activity)} → {statusLabel[c.after]}</b>}
        {r.citations[i]?.sources.map(quote)}
      </div>)}</>:<Message>No matched changes are ready to propose. Check the invitation and identity matches.</Message>}
    <details><summary>Inspect this run</summary><Spans recording={r.trace}/><Caption>Trace mode · {r.trace.mode}</Caption></details>
    {proposed&&<Message>The requests are under Decisions now. {claimsLeft?'A payment above still needs a check.':'All payments above are checked.'}</Message>}
    <div className="actions"><Button onClick={back}>Review matches</Button>
      {proposed?<Button tone="primary" onClick={()=>layer?.leave(()=>visit('Decisions'))}>Go to Decisions</Button>:
        r.changes.length?<Button tone="primary" onClick={()=>show(<Review changes={r.changes} revision={r.revision} reason="Reviewed attendance update" byChange={r.citations.map(c=>c.proof)} maskedText={maskedText} done={claimsLeft?()=>setProposed(true):undefined}/>,{wide:true,stack:true})}>Preview impact</Button>:
        <Button tone="ink" onClick={close}>Done</Button>}</div>
  </div>;
}
/** A payment that somebody wrote about. The organizer checks who paid, how much and for which bill. */
function Claim({claim,quote,settled,settle}:{claim:Result['claims'][number];quote:(id:string)=>ReactNode;settled?:string;settle:(receiver:string)=>void}){
  const {plan,show,write,notify}=usePlan();
  const unclear=claim.review||!claim.from||!claim.to;
  const [open,setOpen]=useState(unclear);
  const [from,setFrom]=useState(claim.from??'');
  const [raw,setRaw]=useState(()=>plainAmount(claim.amount,claim.currency));
  const [picked,setPicked]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const action=useAction();
  // The money goes to the person who paid the bill.
  const bills=Object.values(plan.expenses).filter(b=>b.currency===claim.currency&&b.payer!==from&&(open||b.payer===claim.to));
  const bill=bills.find(b=>b.id===picked);
  const amount=typed(raw,claim.currency)??0;
  const check=usePaymentCheck(bill,from,bill?.payer??'',amount);
  const edit=(set:(value:string)=>void)=>(e:ChangeEvent<HTMLInputElement|HTMLSelectElement>)=>{set(e.target.value);setReviewed(false);action.clear()};
  const save=()=>action.run(async()=>{
    if(!bill)return;
    const amount=positive(raw,claim.currency);
    try{await write(planURL(plan.id,'import-payment'),{revision:plan.revision,id:uuid(),expense:bill.id,from,to:bill.payer,amount,currency:claim.currency,proof:claim.proof,reviewed:true,...check.answers})}
    catch(e){check.refuse(e);throw e}
    settle(bill.payer);notify('Payment recorded. The recipient must confirm receipt.');
  });
  return <div className="reply-row">
    <h3>Possible payment · {money(claim.amount,claim.currency)}</h3>
    {claim.sources.map(quote)}
    {settled?<><Message>Recorded as a report. {who(plan,settled)} must confirm the receipt before the balance changes.</Message>
      <Button size="sm" onClick={()=>show(<Invite initial={settled} initialScope="finance"/>,{stack:true})}>Link for {who(plan,settled)}</Button></>:
    settled===''?<Caption>Skipped. Nothing was recorded.</Caption>:<>
      {unclear&&<Message warning>The app is not sure who paid whom, or how much. Read the message and correct the details.</Message>}
      {open?<div className="form-grid"><label>Paid by<select value={from} onChange={edit(setFrom)}><option value="">Select person</option>{people(plan).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
          <label>Amount ({claim.currency})<input inputMode="decimal" value={raw} onChange={edit(setRaw)}/></label></div>:
        <div className="row"><b>{who(plan,claim.from)} → {who(plan,claim.to)}</b><Button size="sm" tone="plain" onClick={()=>setOpen(true)}>Correct</Button></div>}
      {bills.length?<label>Related expense<select value={bill?.id??''} onChange={edit(setPicked)}><option value="">Choose bill</option>
          {bills.map(b=><option value={b.id} key={b.id}>{b.title}{open?' · paid by '+who(plan,b.payer):''}</option>)}</select></label>:
        <Message warning>{open?'There is no bill in '+claim.currency+' for this payment.':who(plan,claim.to)+' has not paid a bill in '+claim.currency+'.'} Add the bill under Expenses. Then record the payment there.</Message>}
      {check.questions}
      {bills.length>0&&<><Caption>This is a report. Only the recipient can confirm receipt.</Caption>
        <label className="checkline"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I checked the original message and matched the amount and people.</label></>}
      <ErrorLine message={action.error}/>
      <div className="actions"><Button size="sm" onClick={()=>settle('')}>Skip</Button>
        {bills.length>0&&<Button size="sm" tone="primary" busy={action.busy} disabled={!reviewed||!bill||!from||!amount||check.blocked} onClick={save}>Request confirmation</Button>}</div>
    </>}
  </div>;
}
