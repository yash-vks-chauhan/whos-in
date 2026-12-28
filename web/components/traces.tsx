import { useState } from 'react';
import { Activity,ArrowRight,ChevronDown } from 'lucide-react';
import type { Recorded } from '../api.js';
import { Avatar,Button,Caption,DialogTitle,Tag,usePlan } from '../ui.js';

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
        <svg viewBox="0 0 100 7" preserveAspectRatio="none" aria-hidden="true"><rect className="span-all" width="100" height="7" rx="3"/>
          <rect className={s.op==='gen_ai.chat'?'is-chat':undefined} width={Math.max(1.5,s.durationMs*100/max)} height="7" rx="3"/></svg>
        <small>{s.durationMs>=10000?(s.durationMs/1000).toFixed(1)+' s':(s.durationMs===0?'<1':s.durationMs)+' ms'}</small>
      </div>)}
    </div>
    <Caption>Recorded span durations, rounded to milliseconds. Trace ID</Caption><code>{r.traceId}</code>
  </div>;
}

/** The five messages that the sample story starts from, with the run that read them. */
export function SampleChat(){
  const {hotel,canReviewSample}=usePlan();
  const [debug,setDebug]=useState(false);
  if(!hotel)return <DialogTitle>No example available</DialogTitle>;
  const pivot=hotel.messages.find(m=>m.id==='r3')!;
  return <div className="col">
    <DialogTitle lead="Five fictional messages from the Goa group. The saved Claude response is checked against the planning rules each time.">Source conversation</DialogTitle>
    <div className="messages">{hotel.messages.map(m=><div className={'bubble'+(m.id===pivot.id?' pivot':'')} key={m.id}>
      <div className="inline"><Avatar name={m.author} size="xs"/><b>{m.author}</b>{m.id===pivot.id&&<Tag tone="green">Change of plan</Tag>}</div>
      {m.replyTo&&<small>↳ {hotel.messages.find(parent=>parent.id===m.replyTo)?.text}</small>}
      <p>{m.text}</p></div>)}</div>
    <Button size="sm" onClick={()=>setDebug(!debug)}><Activity size={16}/>{debug?'Hide':'Inspect'} recorded Sentry trace <ChevronDown size={16}/></Button>
    {debug&&<Spans recording={hotel.recording}/>}
    {canReviewSample&&<a className="btn primary" href="/change">Review the change <ArrowRight size={15}/></a>}
  </div>;
}
