import { useState } from 'react';
import { Activity,ArrowLeft,ArrowRight,Check,ChevronDown,Clock3,Code2,ExternalLink,FlaskConical,Layers,MessagesSquare,RefreshCw,ShieldCheck,Sparkles } from 'lucide-react';
import { request,money,type Chat,type Recorded,type Hotel } from '../api.js';
import { Avatar,Brand,Button,Caption,ErrorLine,Loading,Message,PanelTitle,Tag,useResource } from '../ui.js';

type Observation={exact:boolean;counts: Record<string,number>;people:string[];review:string[]};
type Recording=Recorded&{tokens:{input:number;output:number};screenshot:string;proposal:{updates:{id:string;activityId:string;status:string}[]}};
type Case={
  inspect:string;rulesAloneFixOriginal:boolean;messages:Chat['messages'];
  compare:{originalResult:Observation;originalProposalWithCurrentRules:Observation;revisedProposalWithCurrentRules:Observation;expected:Omit<Observation,'exact'>};
  recordings:{before:Recording;fixed:Recording};
};
export function Spans({recording:r}:{recording:Recorded}){
  const max=Math.max(...r.spans.map(s=>s.durationMs),1);
  const calls=r.spans.filter(s=>s.op==='gen_ai.chat');
  const total=calls.reduce((n,c)=>n+(c.usage?.input??0)+(c.usage?.output??0),0);
  return <div className="col trace-data">
    <div className="trace-metrics">
      <div><b>{r.spans.length}</b><small>Spans</small></div>
      <div><b>{calls.length}</b><small>Model calls</small></div>
      <div><b>{total.toLocaleString('en')}</b><small>Tokens</small></div>
      <div><b>{(max/1000).toFixed(2)}s</b><small>Run time</small></div>
    </div>
    <div className="spans">
      {r.spans.map((s,i)=><div className="span-row" key={i}>
        <span>{s.name.replace(/^execute_tool /,'').replace(/^invoke_agent /,'').replace('chat claude-','Claude ').replaceAll('_',' ')}{s.status==='error'&&<strong> · Failed</strong>}</span>
        <svg viewBox="0 0 100 7" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="7" rx="3" fill="#edece8"/>
          <rect width={Math.max(1.5,s.durationMs*100/max)} height="7" rx="3" fill={s.op==='gen_ai.chat'?'#df562d':s.op==='gen_ai.invoke_agent'?'#2d4842':'#2c8774'}/></svg>
        <small>{s.durationMs>=10000?(s.durationMs/1000).toFixed(1)+' s':(s.durationMs===0?'<1':s.durationMs)+' ms'}</small>
      </div>)}
    </div>
    <Caption>Recorded span durations, rounded to milliseconds. Trace ID</Caption><code>{r.traceId}</code>
  </div>;
}
function CaseReview({topic}:{topic:'pottery'|'clinic'}){
  const [when,setWhen]=useState<'before'|'fixed'>('before');
  const r=useResource(topic,s=>request<Case>('/api/replay/'+topic,{signal:s}));
  if(r.error)return <ErrorLine message={r.error} retry={r.retry}/>;
  if(!r.data)return <Loading label="Replaying both recorded proposals…"/>;
  const {recordings,compare,messages,rulesAloneFixOriginal}=r.data;
  const rec=recordings[when];
  const relevant=topic==='pottery'?['a6']:['u5','u6'];
  const cases:[string,Observation][]=[['Original run',compare.originalResult],['Original answer + fixed rules',compare.originalProposalWithCurrentRules],['Revised answer + fixed rules',compare.revisedProposalWithCurrentRules]];
  const counts=(row:Pick<Observation,'counts'>)=>Object.values(row.counts).join(' / ');
  const row=when==='before'?compare.originalResult:compare.revisedProposalWithCurrentRules;
  return <div className="stack">
    <section className="card col">
      <PanelTitle title={topic==='pottery'?'Raj was counted twice':'Two clear replies became maybes'} end={<Button size="sm" onClick={r.retry}><RefreshCw size={15}/>Replay</Button>}/>
      <p>{rulesAloneFixOriginal?'The model had already read the replies correctly. The conflict checker treated polite wording as uncertainty. Replaying the same answer with the corrected tool repairs the roster.':'Raj switched to Sunday. The original model recorded the new seat but missed his cancellation. Replaying that incomplete answer still leaves an extra Saturday seat. The revised model instruction captures both changes.'}</p>
      <div className="trace-board">
        {cases.map(([label,v])=><div key={label}><Tag tone={v.exact?'green':'coral'}>{v.exact?'Exact match':'Mismatch'}</Tag><b>{counts(v)}</b><span>{label}</span></div>)}
      </div>
      <Caption>Expected {topic==='pottery'?'Saturday / Sunday headcounts':'confirmed volunteers'} · {counts(compare.expected)}. An exact match also checks who replied, which message decided it and what needs review.</Caption>
    </section>
    <div className="pair">
      <section className="card col">
        <PanelTitle title="What the group said"/>
        <div className="messages">{messages.filter(m=>relevant.includes(m.id)).map(m=><div className="bubble pivot" key={m.id}>
          <div className="inline"><Avatar name={m.author} size="sm"/><b>{m.author}</b><Tag>{m.id}</Tag></div><p>{m.text}</p>
        </div>)}</div>
        <details><summary>Read all {messages.length} messages</summary><div className="messages">
          {messages.map(m=><div className="bubble" key={m.id}><b>{m.author}</b> · {m.id}{m.replyTo?' ↳ '+m.replyTo:''}<p>{m.text}</p></div>)}
        </div></details>
        <hr/><h3>Model answer · {when==='before'?'Original':'Revised'}</h3>
        {rec.proposal.updates.filter(u=>relevant.includes(u.id)).map(u=><div className="row" key={u.id+u.activityId}>
          <b>{u.id} · {topic==='pottery'?(u.activityId==='q1'?'Saturday':'Sunday'):'Sunday clinic'}</b><Tag>{u.status}</Tag>
        </div>)}
        <h3>Final attendance</h3>
        {row.people.map(line=>{
          const [a,id,status]=line.split(' ');
          return <div className="row" key={line}><span>{messages.find(m=>m.id===id)?.author??id} · {topic==='pottery'?(a==='q1'?'Saturday':'Sunday'):'Clinic'}</span><Tag tone={status==='confirmed'?'green':status==='tentative'?'amber':'grey'}>{status}</Tag></div>;
        })}
      </section>
      <section className="card col">
        <PanelTitle title="Sentry trace"/>
        <div className="segmented" role="group" aria-label="Trace version">
          <button aria-pressed={when==='before'} onClick={()=>setWhen('before')}>Before</button>
          <button aria-pressed={when==='fixed'} onClick={()=>setWhen('fixed')}>After</button>
        </div>
        <Spans recording={rec}/>
        <a className="evidence" href={rec.screenshot} target="_blank" rel="noopener noreferrer"><img src={rec.screenshot} loading="lazy" alt={'Recorded Sentry trace for '+topic+', '+when+' the fix'}/><span>Open full screenshot <ExternalLink size={15}/></span></a>
      </section>
    </div>
  </div>;
}
type Roster={messages:Chat['messages'];recording:Recorded;roster:{activities:{id:string;label:string;people:{name:string;status:string}[]}[];questions:unknown[]}};
function Replies(){
  const [variant,setVariant]=useState('original');
  const r=useResource(variant,s=>request<Roster>('/api/replay/'+variant,{signal:s}));
  return <section className="card col">
    <h2>Same replies, different people</h2><p>Change only the reply links. Both activities can have the right headcount with the wrong people.</p>
    <div className="segmented" role="group" aria-label="Reply links">{['original','swapped','missing'].map(v=><button key={v} aria-pressed={variant===v} onClick={()=>setVariant(v)}>{v.charAt(0).toUpperCase()+v.slice(1)}</button>)}</div>
    <ErrorLine message={r.error} retry={r.retry}/>
    {!r.data&&!r.error&&<Loading/>}
    {r.data&&<div className="pair"><div className="col">
      {r.data.messages.map(m=><div className="bubble" key={m.id}><b>{m.author} · {m.id}</b>{m.replyTo?' ↳ '+m.replyTo:''}<p>{m.text}</p></div>)}
    </div><div className="col">
      {r.data.roster.activities.map(a=><div className="reply-row" key={a.id}><b>{a.label}</b><p>{a.people.map(p=>p.name+' · '+p.status).join(', ')||'No confirmed replies'}</p></div>)}
      <Message>{r.data.roster.questions.length} replies awaiting clarification</Message>
      <Spans recording={r.data.recording}/>
    </div></div>}
  </section>;
}
function Quotes(){
  const [room,setRoom]=useState('6000');
  const [cost,setCost]=useState('6000');
  const example=useResource(cost,s=>request<Hotel>('/api/replay/hotel?room='+cost,{signal:s}));
  const p=example.data?.preview;
  return <section className="card col"><h2>One rupee changes the decision</h2>
    <p>Aman skips Friday. The room used to cost ₹6,000 for four guests. What happens when three people split a revised quote?</p>
    <form className="row" onSubmit={e=>{e.preventDefault();setCost(String(Number(room)))}}>
      <label className="grow">New room quote in rupees<input type="number" min={1} max={1000000} required step={1} value={room} onChange={e=>setRoom(e.target.value)}/></label>
      <Button tone="ink" type="submit">Calculate</Button>
    </form>
    <div className="inline wrap">{['4500','4501','6000'].map(v=><Button key={v} size="sm" onClick={()=>{setRoom(v);setCost(v)}}>{money(Number(v)*100)}</Button>)}</div>
    <ErrorLine message={example.error} retry={example.retry}/>
    {p?<><h3>Proposed shares for {money(p.total)}</h3>
      {Object.entries(p.before).map(([id,v])=><div className="row" key={id}><span className="capitalize grow">{id}</span><span>{money(v)}</span><ArrowRight size={16}/><b>{money(p.proposed[id]??0)}</b></div>)}
      <Message>Expense approval required from {p.expenseApprovals.map(s=>s.charAt(0).toUpperCase()+s.slice(1)).join(', ')}.</Message>
      <Spans recording={example.data!.recording}/></>:!example.error&&<Loading/>}
  </section>;
}
export function TraceLab({back}:{back:()=>void}){
  const [topic,setTopic]=useState<'pottery'|'clinic'|'links'|'hotel'>('pottery');
  return <><header className="topbar"><div className="nav-inner"><Brand onClick={back}/><Button onClick={back}><ArrowLeft size={15}/>Back to planner</Button></div></header>
    <main className="shell lab stack">
      <div className="lab-intro"><span className="eyebrow"><Activity size={17}/> Sentry agent tracing</span><h1>Trace lab</h1>
        <p>See where a correct-looking plan went wrong. These examples rerun the planning rules on recorded Claude responses to fictional chats. They never call a paid model or change your plan.</p></div>
      <nav className="lab-tabs" aria-label="Replay examples">
        {([['pottery','Pottery switch'],['clinic','Clinic volunteers'],['links','Reply links'],['hotel','Hotel split']] as const).map(([v,label])=><button key={v} aria-current={topic===v?'page':undefined} onClick={()=>setTopic(v)}>{label}</button>)}
      </nav>
      {topic==='pottery'||topic==='clinic'?<CaseReview key={topic} topic={topic}/>:topic==='links'?<Replies/>:<Quotes/>}
    </main></>;
}
