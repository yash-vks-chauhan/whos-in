import { useState } from 'react';
import { ArrowRight,ArrowUp,BookOpen,Check,ChevronRight,Clock3,FileText,History,Lightbulb,MessageSquare,ReceiptText,RotateCcw,ShieldCheck,Sparkles,Trash2,Users } from 'lucide-react';
import { money,planURL,schedule,statuses,who,type Answer,type HistoryRow,type Run,type Snapshot } from '../api.js';
import { Avatar,Button,Caption,DialogTitle,Empty,ErrorLine,IconButton,Loading,Message,PanelTitle,RowLink,Tag,useAction,usePlan,useResource } from '../ui.js';
import { Review } from './decisions.js';
import { Spans } from './traces.js';

export function Planner({full=false,initial=''}:{full?:boolean;initial?:string}){
  const {plan,query,show,hotel}=usePlan();
  const [text,setText]=useState(initial);
  const [asked,setAsked]=useState('');
  const [answer,setAnswer]=useState<Answer>();
  const action=useAction();
  const first=schedule(plan)[0];
  const guest=first&&Object.values(plan.participants).find(p=>first.attendance[p.id]?.status==='confirmed');
  const starters=[
    hotel&&plan.activities.fri?.attendance.aman?.status==='confirmed'?'What if Aman comes Saturday?':first&&guest?'What if '+guest.name+' skips '+first.title+'?':'What is still pending?',
    Object.keys(plan.expenses).length?'Who owes what?':'Who has confirmed?',
    hotel?'Who is handling check-in?':first?'Who is going to '+first.title+'?':'What are the open tasks?',
  ];
  const ask=(q:string)=>action.run(async()=>{
    if(!q.trim())return;
    setAsked(q.trim());setText('');setAnswer(undefined);
    const result=await query<Answer>(planURL(plan.id,'ask'),{question:q.trim()});
    setAnswer(result);
  });
  const source=(ref:string)=>plan.activities[ref]?.title??plan.expenses[ref]?.title??plan.tasks[ref]?.title??plan.participants[ref]?.name??(plan.payments.some(p=>p.source===ref)?'Payment record':plan.proposals.some(p=>p.id===ref)?'Decision':plan.evidence[ref]?.app??'Plan record');
  return <section className={full?'col assistant-full':'card col assistant'}>
    {full?<DialogTitle lead="Ask about the plan or preview a change. Nothing is saved until you review it.">Ask the planner</DialogTitle>:<PanelTitle title={<><Sparkles size={19}/>Ask the planner</>}/>}
    {!answer&&!action.busy&&<div className="starters">
      {starters.slice(0,full?3:2).map(q=><button key={q} onClick={()=>ask(q)}>{q}<ArrowRight size={15}/></button>)}
    </div>}
    {!!asked&&<div aria-live="polite" className="col reply-area">
      <strong>{asked}</strong>
      {action.busy&&<Loading label="Checking the plan…"/>}
      {answer&&<>
        <p>{answer.answer}</p>
        {!!answer.sources.length&&<div className="inline wrap">{[...new Set(answer.sources.map(source))].map(title=><Tag key={title}>{title}</Tag>)}</div>}
        {answer.changes&&answer.preview&&<Button tone="ink" onClick={()=>show(<Review changes={answer.changes!} revision={answer.revision} reason="Group planning scenario"/>,{wide:true})}>Review scenario <ArrowRight size={15}/></Button>}
      </>}
      <Button size="sm" tone="plain" onClick={()=>{setAnswer(undefined);setAsked('');action.clear()}}>Try another question</Button>
    </div>}
    <ErrorLine message={action.error}/>
    <form className="ask-input" onSubmit={e=>{e.preventDefault();void ask(text)}}>
      <input data-focus={full||undefined} type="text" required aria-label="Ask about this plan" value={text} placeholder="Ask about this plan…" maxLength={500} onChange={e=>setText(e.target.value)}/>
      <button type="submit" aria-label="Ask" disabled={!text.trim()||action.busy}><ArrowUp size={18}/></button>
    </form>
    {full&&<Caption>Answers use saved facts and planning rules. Try a person’s name, an activity or a specific expense.</Caption>}
  </section>;
}

const actionNames:Record<string,string>={
  create:'Created the plan',links:'Created a personal link',revoke:'Revoked personal links',contacts:'Updated a verified contact',
  participants:'Added a person',identify:'Named a guest',activities:'Added an activity',schedule:'Changed the schedule',
  attendance:'Updated attendance',tasks:'Added a task',questions:'Asked a question',proposals:'Created proposals',
  decision_attendance:'Decided on attendance',decision_split:'Reviewed an expense',decision_task:'Reviewed a task',
  response:'Updated a personal response',participant:'Updated a personal response',payments:'Reported a payment',receipt:'Confirmed a receipt',
  evidence:'Added a source',excerpts:'Saved a message excerpt',remove_excerpt:'Removed a message excerpt',proof:'Added payment evidence',
};
const stamp=(s:string)=>new Date(s).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true});
export function PlanHistory(){
  const {plan,query,show,config}=usePlan();
  const [activity,setActivity]=useState('');
  const list=useResource(plan.id+activity,signal=>query<HistoryRow[]>(planURL(plan.id,'history')+(activity?'?activity='+activity:''),undefined,signal));
  return <div className="col">
    <DialogTitle lead="Open an earlier version to check its attendance and balances. Past versions are read-only.">Plan history</DialogTitle>
    {config.mode!=='public'&&<Button size="sm" onClick={()=>show(<Audit/>,{drawer:true})}><FileText size={16}/>Sources & agent runs</Button>}
    <select aria-label="History by activity" value={activity} onChange={e=>setActivity(e.target.value)}><option value="">All activities</option>
      {schedule(plan).map(a=><option value={a.id} key={a.id}>{a.title}</option>)}
    </select>
    <ErrorLine message={list.error} retry={list.retry}/>{!list.data&&!list.error&&<Loading/>}
    <div className="rows">{list.data?.slice().reverse().map(row=><RowLink key={row.revision} title={actionNames[row.action]??'Plan updated'} detail={who(plan,row.actor)+' · '+stamp(row.recorded)} onClick={()=>show(<Version revision={row.revision}/>,{drawer:true})}>
      <Tag>v{row.revision}</Tag></RowLink>)}</div>
  </div>;
}
function Version({revision}:{revision:number}){
  const {plan,query,show}=usePlan();
  const {data,error,retry}=useResource(String(revision),s=>query<Snapshot>(planURL(plan.id)+'?revision='+revision,undefined,s));
  return <div className="col"><DialogTitle mark={<Tag>Read only</Tag>}>Version {revision}</DialogTitle>
    <ErrorLine message={error} retry={retry}/>{!data&&!error&&<Loading/>}
    {data&&<>
      <h3>{data.plan.title}</h3>
      <div className="rows">{schedule(data.plan).map(a=><div className="reply-row" key={a.id}><div className="row"><b>{a.title}</b><Tag>{statuses(a)} going</Tag></div>
        <Caption>{Object.entries(a.attendance).map(([id,row])=>who(data.plan,id)+' · '+(row.disputed?'disputed':row.status)).join(', ')||'No replies yet.'}</Caption></div>)}</div>
      <h3>Agreed balances</h3>{Object.entries(data.balances).map(([currency,group])=><div key={currency} className="col">{Object.entries(group).map(([id,n])=><div className="row" key={id}><span>{who(data.plan,id)}</span><b>{money(n,currency)}</b></div>)}</div>)}
      {!Object.keys(data.balances).length&&<Caption>No bills recorded.</Caption>}
      <h3>Decisions</h3>{data.plan.proposals.map(p=><div className="row" key={p.id}><span>{p.reason}</span><Tag>{p.state}</Tag></div>)}
      {!data.plan.proposals.length&&<Caption>No requests at this point.</Caption>}
    </>}
    <Button onClick={()=>show(<PlanHistory/>,{drawer:true})}>Back to history</Button>
  </div>;
}
function failureHint(reason?:string){
  switch(reason){
    case 'timeout':return 'The model timed out. Wait for other runs to finish, then try a shorter selection.';
    case 'provider':return 'The local model did not respond. Check that Ollama and the selected model are running.';
    case 'context':case 'generation':case 'budget':return 'The run reached its size limit. Try a shorter exchange including the original invitation.';
    case 'lookup':return 'The model did not retrieve the source messages correctly. Check tool support before retrying.';
    case 'activity':case 'reference':case 'evidence':case 'missed_burst':return 'A reply could not be matched to the source messages. Check the invitation and reply links.';
    case 'schema':return 'The model returned an unreadable attendance report. Retry a smaller selection.';
    case 'trace':return 'The run could not finish its trace. Check the trace settings.';
    default:return 'Analysis stopped. Check the selected messages and model settings before retrying.';
  }
}
function Audit(){
  const {plan,data,query,write,notify,show}=usePlan();
  const runs=useResource(plan.id,s=>query<Run[]>(planURL(plan.id,'runs'),undefined,s));
  const [confirm,setConfirm]=useState('');
  const action=useAction();
  return <div className="col">
    <DialogTitle lead="Only excerpts explicitly approved for storage appear here. Removing one also removes it from past views.">Sources & agent runs</DialogTitle>
    {Object.entries(plan.evidence).map(([id,source])=><div className="reply-row" key={id}>
      <span>{source.app} · {id}</span>{data.excerpts[id]?<>
        <blockquote>{data.excerpts[id]}</blockquote>
        {confirm===id?<div className="actions"><Button size="sm" onClick={()=>setConfirm('')}>Keep</Button><Button tone="danger" size="sm" busy={action.busy} onClick={()=>action.run(async()=>{
          await write(planURL(plan.id,'excerpts/'+id),{revision:plan.revision},'DELETE');setConfirm('');notify('Excerpt removed.');
        })}>Remove from all views</Button></div>:
        <Button tone="plain" size="sm" onClick={()=>setConfirm(id)}><Trash2 size={14}/>Remove excerpt</Button>}</>:<Caption>Reference only</Caption>}
    </div>)}
    {!Object.keys(plan.evidence).length&&<Caption>No saved sources yet.</Caption>}
    <ErrorLine message={action.error}/>
    <h3>Agent runs</h3><ErrorLine message={runs.error} retry={runs.retry}/>
    {runs.data?.slice().reverse().map(r=><div key={r.id} className="reply-row">
      <div className="row"><b>{r.summary.model??'Analysis'}</b><Tag tone={r.summary.status==='failed'?'coral':'grey'}>{r.summary.status}</Tag></div>
      <Caption>{stamp(r.created)} · Version {r.revision} · {(r.summary.elapsed/1000).toFixed(1)} s</Caption>
      {r.summary.status==='failed'&&<Message warning>{failureHint(r.summary.reason)}</Message>}
      {r.summary.trace&&r.summary.spans?.length?<details>
        <summary>{r.summary.mode==='local'?'Local trace':'Sentry trace'} · {r.summary.calls} model {r.summary.calls===1?'call':'calls'}</summary>
        {r.summary.flushed===false&&<Caption>Trace delivery was not confirmed.</Caption>}
        <Spans recording={{traceId:r.summary.trace,spans:r.summary.spans}}/>
      </details>:r.summary.trace&&<code>{r.summary.trace}</code>}
    </div>)}
    {runs.data?.length===0&&<Caption>No live analysis runs. Recorded examples are in Trace lab.</Caption>}
    <Button onClick={()=>show(<PlanHistory/>,{drawer:true})}>Back to history</Button>
  </div>;
}
