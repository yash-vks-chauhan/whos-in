import type { Recorded } from '../api.js';
import { Caption } from '../ui.js';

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
