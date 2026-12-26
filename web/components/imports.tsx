import { useMemo,useState } from 'react';
import { ArrowLeft,ArrowRight,Check,ChevronLeft,ChevronRight,FileText,Image,LockKeyhole,MessageCircle,Paperclip,Pencil,Plus,Search,ShieldCheck,Upload,X } from 'lucide-react';
import { ImportError, type Source, type ImportOptions } from '../../src/client/imports/parse.js';
import type { Draft } from '../../src/client/imports/review.js';
import { approvedPayload,excerpt,readExport,type Masked } from '../read-export.js';
import { InputError,money,planURL,schedule,statusLabel,uuid,who,type Result } from '../api.js';
import { Button,Caption,DialogTitle,ErrorLine,IconButton,Loading,Message,PanelTitle,Tag,useAction,usePlan } from '../ui.js';
import { Review } from './decisions.js';
import { Spans } from './traces.js';
import { Invite } from './manage.js';

type Row=Draft['messages'][number];
type Associations=Record<string,string>;
const platforms={auto:'Detect automatically',whatsapp:'WhatsApp',paste:'Pasted conversation',telegram:'Telegram',messenger:'Facebook Messenger',instagram:'Instagram'};
const friendly=(e:unknown)=>e instanceof ImportError?new InputError(e.message.replace('--format paste','Pasted conversation').replace('--thread N','a thread number')):e instanceof Error&&e.name==='RequestError'?e:new InputError('Could not open the selection. Check the format and use an unencrypted export.');
const goaExample='[14/01/2027, 18:18] Aman: Friday nahi, Saturday hi aaunga';
export default function ImportFlow(){
  const {config,query,hotel}=usePlan();
  const [text,setText]=useState('');
  const [files,setFiles]=useState<File[]>([]);
  const [image,setImage]=useState<File>();
  const [imageOK,setImageOK]=useState(false);
  const [format,setFormat]=useState<ImportOptions['format']>('auto');
  const [dateOrder,setOrder]=useState<'dmy'|'mdy'>('dmy');
  const [thread,setThread]=useState('');
  const [draft,setDraft]=useState<Draft>();
  const action=useAction();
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
      setDraft(await readExport(files,text,{format,dateOrder,thread:thread?Number(thread):undefined},ocr));
      setFiles([]);setText('');setImage(undefined);setImageOK(false);
    }catch(e){throw friendly(e)}
  };
  if(draft)return <Pick initial={draft} back={()=>setDraft(undefined)}/>;
  return <form className="col" onSubmit={e=>action.run(read,e)}>
    <DialogTitle mark={<span className="eyebrow"><LockKeyhole size={15}/>Private preview</span>} lead="Paste messages, choose a WhatsApp TXT or ZIP, or open a Telegram, Instagram or Messenger JSON export.">Import chat</DialogTitle>
    <label className="file-zone"><Upload size={22}/><b>{files.length?files.length+' file'+(files.length===1?'':'s')+' selected':'Choose chat exports'}</b>
      <small>Up to 20 MB · Export without media</small>
      <input type="file" multiple accept=".zip,.txt,.json" onChange={e=>{setFiles(Array.from(e.target.files??[]));action.clear()}}/></label>
    <label>Or paste messages<textarea spellCheck={false} rows={4} value={text} maxLength={2_000_000} onChange={e=>setText(e.target.value)} placeholder={'Alex: Who’s joining brunch?\nSam: I’ll be there.'}/></label>
    {hotel&&<Button size="sm" tone="plain" disabled={!!text||!!files.length||!!image} onClick={()=>{setFormat('auto');setText(goaExample)}}><MessageCircle size={15}/>Use Aman’s fictional message</Button>}
    <div className="form-grid"><label>Source<select value={format} onChange={e=>setFormat(e.target.value as ImportOptions['format'])}>
      {Object.entries(platforms).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>WhatsApp date order<select value={dateOrder} onChange={e=>setOrder(e.target.value as 'dmy'|'mdy')}><option value="dmy">Day / month / year</option><option value="mdy">Month / day / year</option></select></label></div>
    {format==='telegram'&&<label>Thread number for multi-chat files<input min={1} type="number" value={thread} onChange={e=>setThread(e.target.value)}/></label>}
    {config.nativeOCR&&<details><summary>Read a PNG screenshot on this Mac</summary>
      <label>Reviewed crop · Up to 6 MB<input type="file" accept="image/png" onChange={e=>{setImage(e.target.files?.[0]);setImageOK(false)}}/></label>
      {image&&<label className="checkline"><input type="checkbox" checked={imageOK} onChange={e=>setImageOK(e.target.checked)}/>Read this image with Apple Vision on this Mac. I’ll check each line before using it.</label>}
    </details>}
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
function Pick({initial,back}:{initial:Draft;back:()=>void}){
  const {plan}=usePlan();
  const [draft,setDraft]=useState(initial);
  const [selected,setSelected]=useState(()=>initial.messages.length<=12?initial.messages.filter(m=>m.status==='include'&&m.text.length<=1200).map(m=>m.id):[]);
  const [term,setTerm]=useState('');
  const [filter,setFilter]=useState('usable');
  const [page,setPage]=useState(0);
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
  const current=filtered.slice(page*20,page*20+20);
  const total=Math.max(1,Math.ceil(filtered.length/20));
  const [error,setError]=useState('');
  if(editing)return <EditRow row={editing} draft={draft} save={next=>{
    setDraft(next);setEditing(undefined);
    setSelected(existing=>[...new Set([...existing,editing.id])]);setError('');setPage(0);
  }} cancel={()=>setEditing(undefined)}/>;
  if(step)return <Mask {...{draft,selected,links,setLinks,mapping,setMapping,extra,setExtra}} back={()=>setStep(false)}/>;
  const next=()=>{
    try{
      const result=excerpt(draft,selected,'',{});
      if(result.blocked.length){setError(result.blocked.slice(0,4).join('. '));return}
      setError('');setStep(true);
    }catch(e){setError(friendly(e).message)}
  };
  const all=current.filter(m=>m.status==='include').map(m=>m.id);
  return <div className="col">
    <DialogTitle lead="Choose a specific exchange. Correct uncertain lines and reply links before analysis.">Choose messages</DialogTitle>
    <div className="inline wrap"><Tag>{draft.messages.length.toLocaleString('en')} rows</Tag>
      <Tag tone="green">{selected.length} selected</Tag>
      <Tag tone="amber">{draft.messages.filter(m=>m.status==='review').length} to check</Tag></div>
    <div className="row">
      <label className="search grow"><Search size={17}/><input type="search" placeholder="Search chat or row ID" aria-label="Search chat" value={term} onChange={e=>{setTerm(e.target.value);setPage(0)}}/></label>
      <select value={filter} aria-label="Filter messages" className="compact-select" onChange={e=>{setFilter(e.target.value);setPage(0)}}>
        <option value="usable">Available</option><option value="check">To check</option><option value="selected">Selected</option><option value="excluded">Excluded</option>
      </select>
    </div>
    <div className="row"><Button size="sm" disabled={!all.length} onClick={()=>setSelected([...new Set([...selected,...all])])}>Select ready rows on page</Button><Button size="sm" tone="plain" onClick={()=>{setSelected([]);setPage(0)}}>Clear all</Button></div>
    <div className="chat-picker">
      {current.map(row=><div className="pick-row" key={row.id}>
        <label className="checkline"><input type="checkbox" disabled={row.status!=='include'} checked={chosen.has(row.id)} onChange={e=>{
          setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id));
          if(filter==='selected'&&filtered.length%20===1)setPage(Math.max(0,page-1));
          setError('');
        }}/><span><b>{nameMap.get(row.sender??'')??'Unknown'}</b> · {row.id}{row.replyTo?' ↳ '+row.replyTo:''}
          {row.reason&&<small>{row.reason.replaceAll('-',' ')}</small>}
          <span className="line-text">{row.text.slice(0,500)}{row.text.length>500?'…':''}</span></span></label>
        {row.status!=='exclude'&&<IconButton label={'Edit '+row.id} icon={Pencil} onClick={()=>setEditing(row)}/>}
      </div>)}
      {!current.length&&<Caption>No messages in this selection.</Caption>}
    </div>
    {total>1&&<div className="row"><IconButton label="Previous page" icon={ChevronLeft} disabled={!page} onClick={()=>setPage(page-1)}/><span>{page+1} of {total}</span><IconButton label="Next page" icon={ChevronRight} disabled={page>=total-1} onClick={()=>setPage(page+1)}/></div>}
    <Caption>Up to 180 messages including linked earlier messages per request. Use the local history tool for an entire large group.</Caption>
    <ErrorLine message={selected.length>180?'Choose a shorter selection.':error}/>
    <div className="actions"><Button onClick={back}>Start over</Button><Button disabled={selected.length<1||selected.length>180} tone="primary" onClick={next}>Review privacy <ArrowRight size={16}/></Button></div>
  </div>;
}

type MaskProps={
  draft:Draft;selected:string[];links:Associations;setLinks:(m:Associations)=>void;
  mapping:Associations;setMapping:(m:Associations)=>void;extra:string;setExtra:(s:string)=>void;back:()=>void;
};
function Mask({draft,selected,links,setLinks,mapping,setMapping,extra,setExtra,back}:MaskProps){
  const {plan,config,query}=usePlan();
  const [reviewed,setReviewed]=useState(false);
  const [result,setResult]=useState<Result>();
  const [batch]=useState(()=>uuid());
  const [cloud,setCloud]=useState(false);
  const [phrases,setPhrases]=useState(extra);
  const action=useAction();
  const {masked,error}=useMemo(()=>{
    try{return {masked:excerpt(draft,selected,extra,links)}}catch(e){return {error:friendly(e).message}}
  },[draft,selected,extra,links]);
  if(!masked?.chat)return <div className="col"><DialogTitle>Review required</DialogTitle><ErrorLine message={error??masked?.blocked.join('. ')}/>
    <Button onClick={()=>{setExtra('');back()}}>Back to messages</Button></div>;
  const labels=new Map(draft.participants.map(p=>[p.id,p]));
  const apps=new Map(draft.sources.map(s=>[s.id,s.platform]));
  const senders=[...new Map(masked.reference.map(r=>[r.sender,r.alias]))];
  const payload=approvedPayload(draft,masked,links,mapping,batch);
  const cloudProvider=config.analysis==='cloud';
  const enabled=!!config.analysis&&(!plan.demo||!cloudProvider);
  const allow=enabled&&reviewed&&(!cloudProvider||cloud)&&phrases===extra;
  const reset=()=>{setReviewed(false);setCloud(false);action.clear()};
  const run=async()=>{
    if(!allow)return;
    const result=await query<Result>(planURL(plan.id,'analyze'),{
      ...payload,revision:plan.revision,planId:plan.id,reviewed:true,...(cloudProvider?{allowCloud:true}:{})
    });
    setResult(result);
  };
  if(result)return <AnalysisView result={result} masked={masked} links={payload.people} provenance={payload.provenance} back={()=>{setResult(undefined);reset()}}/>;
  return <div className="col">
    <DialogTitle lead="Match each sender to a person only when you know who they are. Unmatched people stay out of proposals.">Review before analysis</DialogTitle>
    {senders.map(([id,alias])=>{
      const p=labels.get(id)!;
      return <label key={id} className="mapping"><span>{p.label}<small>{apps.get(p.source)} · {p.id} → {alias}</small></span>
        <select disabled={action.busy} value={links[id]??''} onChange={e=>{setLinks({...links,[id]:e.target.value});reset()}}><option value="">Leave unmatched</option>
          {Object.values(plan.participants).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>;
    })}
    {new Set(senders.map(([,v])=>v)).size<senders.length&&<Message warning>Some sender labels have been merged. Check that they belong to the same person.</Message>}
    <div className="row"><h3>Masked messages</h3><Tag>{masked.chat.messages.length} total</Tag></div>
    <Caption>{masked.context.length?masked.context.length+' earlier replies included for context. ':''}Choose an activity only for its original invitation. Other messages can stay unassigned.</Caption>
    <div className="chat-picker">
      {masked.chat.messages.map((m,i)=>{
        const row=masked.reference[i]!.row;
        return <div className="reply-row" key={m.id}><small>{m.id} · {m.author}{m.replyTo?' ↳ '+m.replyTo:''}</small><p>{m.text}</p>
          <select aria-label={'Invitation for '+m.id} value={mapping[row]??''} disabled={action.busy} onChange={e=>{setMapping({...mapping,[row]:e.target.value});reset()}}>
            <option value="">No invitation match</option>{schedule(plan).map(a=><option value={a.id} key={a.id}>{a.title}</option>)}
          </select></div>;
      })}
    </div>
    {masked.warnings.some(w=>w.includes('missing parent')||w==='no-reply-links')&&<Message warning>Some reply links are unavailable. An isolated “me” may need a follow-up question.</Message>}
    <details><summary>Mask extra words or phrases</summary>
      <label>One per line<textarea rows={3} maxLength={900} value={phrases} disabled={action.busy} onChange={e=>{setPhrases(e.target.value);reset()}}/></label>
      <Button size="sm" disabled={phrases===extra} onClick={()=>{setExtra(phrases);reset()}}>Apply masking</Button>
    </details>
    {!enabled?<Message warning>Live analysis is disabled in this workspace. Your selection has stayed in the browser.</Message>:
      <><Message>{cloudProvider?'The configured cloud model will receive these masked messages.':'Analysis will use Ollama on the server device. No cloud model is called.'} Automatic masking can miss personal details. Review all lines.</Message>
        <label className="checkline"><input type="checkbox" disabled={action.busy||phrases!==extra} checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I checked the messages, identity matches and reply links, including any added context.</label>
        {cloudProvider&&<label className="checkline"><input type="checkbox" checked={cloud} disabled={action.busy} onChange={e=>setCloud(e.target.checked)}/>I authorize cloud analysis of this exact selection.</label>}
      </>}
    <ErrorLine message={action.error}/>
    {action.busy&&<Message>Analysis can take several minutes. Keep this window open. Nothing will be applied automatically.</Message>}
    <div className="actions"><Button disabled={action.busy} onClick={back}>Back</Button><Button tone="primary" disabled={!allow} busy={action.busy} onClick={()=>action.run(run)}>{cloudProvider?'Analyze selection':'Analyze locally'}</Button></div>
  </div>;
}
function AnalysisView({result:r,masked,links,provenance,back}:{result:Result;masked:Masked;links:Associations;provenance:ReturnType<typeof approvedPayload>['provenance'];back:()=>void}){
  const {plan,show,close}=usePlan();
  const name=(alias:string)=>links[alias]?who(plan,links[alias]):alias;
  const proof=(id:string)=>masked.chat?.messages.find(m=>m.id===id)?.text;
  const maskedText=Object.fromEntries(Object.entries(provenance).flatMap(([id,refs])=>refs.map(s=>[s.ref,proof(id)??''])));
  return <div className="col">
    <DialogTitle mark={<Tag tone="green">Preview only</Tag>} lead={'Analyzed with '+r.model+'. No shared decision has changed.'}>Review the findings</DialogTitle>
    {r.rejectedSelfReply&&<Message warning>We discarded a reply that pointed to itself. {r.changes.length?'The suggestion below comes from the existing booking and the exact wording of the message.':'Include the original invitation or confirm the reply manually.'}</Message>}
    {r.roster.activities.map(a=><div className="reply-row" key={a.id}><div className="row"><b>{a.label}</b><Tag>{a.count} confirmed</Tag></div>
      {a.people.map(p=><div key={p.participant} className="col"><div className="row"><span>{name(p.participant)}{p.guests?' + '+p.guests:''}</span><b>{statusLabel[p.status]}</b></div>
        {p.evidence.map(id=><Caption key={id}>{id} · {proof(id)}</Caption>)}</div>)}</div>)}
    {r.roster.questions.map((q,i)=><Message warning key={i}>{q.question} · {q.messageId}</Message>)}
    {r.review.length>0&&<Message warning>Review unmatched or ambiguous records before making changes. {r.review.join(', ')}</Message>}
    {r.facts.facts.length>0&&<details><summary>Other details to check ({r.facts.facts.length})</summary>{r.facts.facts.map((fact,i)=><div className="reply-row" key={i}><strong>{fact.kind}</strong> {fact.value}<Caption>{fact.sources.join(', ')}</Caption></div>)}</details>}
    {r.facts.questions.map((question,i)=><Message warning key={i}>{question}</Message>)}
    {r.claims.map((claim,i)=><Claim key={i} claim={claim}/>)}
    {r.changes.length?<><h3>Suggested changes</h3>
      {r.changes.map((c,i)=><div className="reply-row" key={i}>
        {c.kind==='attendance'&&<b>{who(plan,c.person)} · {plan.activities[c.activity]?.title} → {statusLabel[c.after]}</b>}
        {r.citations[i]?.sources.map(s=><Caption key={s}>{s} · {proof(s)}</Caption>)}
      </div>)}</>:<Message>No matched changes are ready to propose. Check the invitation and identity matches.</Message>}
    <details><summary>Inspect this run</summary><Spans recording={r.trace}/><Caption>Trace mode · {r.trace.mode}</Caption></details>
    <div className="actions"><Button onClick={back}>Review matches</Button>
      {r.changes.length?<Button tone="primary" onClick={()=>show(<Review changes={r.changes} revision={r.revision} reason="Reviewed attendance update" byChange={r.citations.map(c=>c.proof)} maskedText={maskedText}/>,{wide:true})}>Preview impact</Button>:<Button tone="ink" onClick={close}>Done</Button>}</div>
  </div>;
}
function Claim({claim}:{claim:Result['claims'][number]}){
  const {plan,show,write}=usePlan();
  const [expense,setExpense]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const action=useAction();
  const options=Object.values(plan.expenses).filter(e=>e.currency===claim.currency&&e.payer===claim.to);
  return <div className="reply-row">
    <h3>Possible payment · {money(claim.amount,claim.currency)}</h3>
    <Caption>{claim.sources.join(', ')} · This is a report. Only the recipient can confirm receipt.</Caption>
    {claim.review||!claim.from||!claim.to||!options.length?<Message warning>Check the parties and the bill. This report needs manual review.</Message>:<>
      <b>{who(plan,claim.from)} → {who(plan,claim.to)}</b>
      <label>Related expense<select value={expense} onChange={e=>{setExpense(e.target.value);setReviewed(false)}}><option value="">Choose bill</option>{options.map(b=><option value={b.id} key={b.id}>{b.title}</option>)}</select></label>
      <label className="checkline"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I checked the original message and matched the amount and people.</label>
      <ErrorLine message={action.error}/>
      <Button busy={action.busy} disabled={!reviewed||!expense} onClick={()=>action.run(async()=>{
        await write(planURL(plan.id,'import-payment'),{revision:plan.revision,id:uuid(),expense,from:claim.from,to:claim.to,amount:claim.amount,currency:claim.currency,proof:claim.proof,reviewed:true});
        show(<Invite initial={claim.to} initialScope="finance"/>);
      })}>Request confirmation</Button>
    </>}
  </div>;
}
