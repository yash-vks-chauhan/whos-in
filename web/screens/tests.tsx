import { useState,type ReactNode } from 'react';
import { money,request,type Chat,type Hotel,type Recorded } from '../api.js';
import WhosIn from '../look/index.js';
import { listed } from '../trip.js';
import { useResource } from '../ui.js';

type Observation={exact:boolean;counts:Record<string,number>;people:string[]};
type Recording=Recorded&{tokens:{input:number;output:number};screenshot:string};
type Case={
  messages:Chat['messages'];
  compare:{originalResult:Observation;originalProposalWithCurrentRules:Observation;revisedProposalWithCurrentRules:Observation;expected:Omit<Observation,'exact'>};
  recordings:{before:Recording;fixed:Recording};
};
type Roster={messages:Chat['messages'];recording:Recorded;roster:{activities:{id:string;label:string;people:{name:string;status:string}[]}[];questions:unknown[]}};
type Example='pottery'|'clinic'|'links'|'hotel';
const replay=<T,>(path:string,signal:AbortSignal)=>request<T>('/api/replay/'+path,{signal});
const variants=['original','swapped','missing'] as const;
const quotes=['4500','4501','6000'] as const;

const examples:[Example,string,string][]=[
  ['pottery','Pottery class','A mistake, fixed'],['clinic','Clinic volunteers','A mistake, fixed'],
  ['links','Reply links','What changes an answer'],['hotel','Hotel split','What changes an answer'],
];
const said:Record<string,string>={confirmed:'Going',tentative:'Maybe',cancelled:'Not going'};
const ball:Record<string,string>={confirmed:'is-in',tentative:'is-maybe',cancelled:'is-out'};
const exact=(minor:number)=>'₹'+(minor/100).toLocaleString('en-IN',{minimumFractionDigits:2});
const seconds=(r:Recorded)=>(Math.max(...r.spans.map(s=>s.durationMs))/1000).toFixed(2);
const calls=(r:Recorded)=>r.spans.filter(s=>s.op==='gen_ai.chat').length;
const tokens=(r:Recording)=>(r.tokens.input+r.tokens.output).toLocaleString('en');
const Trace=({id}:{id:string})=><span className="trace">{id}</span>;

const Chevron=()=><svg className="wi-chev" width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
function Runs({title='The recorded runs',head,rows,children}:{title?:string;head:string[];rows:[string,...ReactNode[]][];children?:ReactNode}){
  const first=head.length>3?28:34,rest=(100-first)/(head.length-1);
  return <details className="src t-runs"><summary><span>{title}</span><Chevron/></summary>
    <table className="grid runs"><thead><tr>{head.map((h,i)=><th scope="col" key={h} style={{width:(i?rest:first)+'%'}}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(([name,...cells])=><tr key={name}><th scope="row">{name}</th>{cells.map((c,i)=><td className="num" key={i}>{c}</td>)}</tr>)}</tbody></table>
    {children}</details>;
}
/** The steps of one recorded run, and the picture of it in Sentry. */
export function Steps({title,run}:{title:string;run:Recorded&{screenshot?:string}}){
  return <details className="src t-more"><summary><span>{title}</span><Chevron/></summary>
    <ul className="rows">{run.spans.map((s,i)=><li className="row" key={i}><span>{s.name.replace(/^(?:execute_tool|invoke_agent) /,'').replace(/^chat claude-.*/,'Model call').replaceAll('_',' ')}{s.status==='error'&&', failed'}</span>
      <span className="push num mute">{s.durationMs?s.durationMs.toLocaleString('en')+' ms':'under 1 ms'}</span></li>)}</ul>
    <p className="tiny">Trace <span className="trace">{run.traceId}</span></p>
    {run.screenshot&&<a className="btn plain" href={run.screenshot} target="_blank" rel="noopener noreferrer">See this run in Sentry</a>}</details>;
}
const Messages=({messages}:{messages:Chat['messages']})=><details className="src t-more"><summary><span>All {messages.length} messages</span><Chevron/></summary>
  <ul className="rows">{messages.map(m=>{
    const to=messages.find(x=>x.id===m.replyTo);
    return <li className="t-line" key={m.id}><b>{m.author}</b>{to&&<span className="tiny"> answers {to.author}</span>}<p>{m.text}</p></li>;
  })}</ul></details>;

function Switch({label,at,options,choose}:{label:string;at:number;options:[string,string][];choose:(value:string)=>void}){
  return <div className="seg" role="group" aria-label={label} style={{'--n':options.length,'--at':at} as object}>
    {options.map(([value,text],i)=><button key={value} type="button" aria-pressed={i===at} onClick={()=>choose(value)}>{text}</button>)}</div>;
}
const Top=({title,line,children}:{title:string;line:string;children:ReactNode})=>
  <div className="t-top"><div><h3 className="h2">{title}</h3><p className="sub1" aria-live="polite">{line}</p></div>{children}</div>;

/** One day with its seats. A seat that the recorded answer got wrong is marked. */
function Day({name,activity,people,got,want,messages}:{name:string;activity:string;people:string[];got:Observation;want:Case['compare']['expected'];messages:Chat['messages']}){
  const status=(from:string[],person:string)=>from.map(line=>line.split(' ')).find(([a,id])=>a===activity&&messages.find(m=>m.id===id)?.author===person)?.[2]??'';
  const n=got.counts[activity]??0,expected=want.counts[activity]??0;
  return <div className="day"><h4 className="day-name">{name}</h4><ul className="seats">{people.map(person=>{
    const now=status(got.people,person),wrong=now!==status(want.people,person);
    return <li key={person} className={'seat'+(wrong?' is-off':'')}><span className="seat-spot" aria-hidden="true"><span className="wi-hollow"/><span className={'gm '+(ball[now]??'is-out')}/></span><b>{person}</b><span className="tiny">{(said[now]??'No reply')+(wrong?', wrong':'')}</span></li>;
  })}</ul><p className="day-sum"><b className="num">{n}</b> <span className={n===expected?'mute':'is-wrong'}>{n===expected?'going, as expected':'going, expected '+expected}</span></p></div>;
}
const answers:[string,string][]=[['first','First answer'],['fixed','After the fix']];

function Pottery({data}:{data:Case}){
  const [now,setNow]=useState('first');
  const first=now==='first',{messages,compare,recordings:{before,fixed}}=data;
  const got=first?compare.originalResult:compare.revisedProposalWithCurrentRules;
  const [start,middle,end]=/^(.*?)(Take me off Saturday pottery)(.*)$/.exec(messages.find(m=>m.id==='a6')!.text)!.slice(1);
  const day={got,want:compare.expected,messages};
  return <><Top title="Raj was counted twice." line={first?'Raj moved from Saturday to Sunday. The first answer added the Sunday seat, but missed that Raj was leaving Saturday.':'The new answer has both changes, so Raj has one seat. New rules alone could not fix this one.'}>
    <Switch label="Answer" at={first?0:1} options={answers} choose={setNow}/></Top>
    <div className="t-show"><blockquote className="bubble t-say"><small>Raj, in the group chat</small><p>{start}<mark className={first?'is-missed':''}>{middle}</mark>{end}</p></blockquote>
      <div className="days"><Day name="Saturday" activity="q1" people={['Raj','Meera','Anu']} {...day}/><Day name="Sunday" activity="q2" people={['Raj','Kiran','Nina']} {...day}/></div></div>
    <Runs head={['Recorded','Before','After']} rows={[
      ['Steps',before.spans.length,fixed.spans.length],['Model calls',calls(before),calls(fixed)],['Tokens',tokens(before),tokens(fixed)],
      ['Seconds',seconds(before),seconds(fixed)],['Trace ID',<Trace id={before.traceId}/>,<Trace id={fixed.traceId}/>],
    ]}><p className="tiny">The first answer was also run through the fixed rules. Raj still had both seats. “As expected” also covers who replied, which message decided it and what needs review.</p>
      <Messages messages={messages}/><Steps title="The steps before" run={before}/><Steps title="The steps after" run={fixed}/></Runs></>;
}

function Clinic({data}:{data:Case}){
  const [now,setNow]=useState('first');
  const first=now==='first',{messages,compare,recordings:{before,fixed}}=data;
  const got=first?compare.originalResult:compare.originalProposalWithCurrentRules;
  const missed=first?'is-missed':'';
  const text=(id:string)=>messages.find(m=>m.id===id)!.text.replaceAll('\'','’');
  const [min,yes]=/^(.*?\. )(.*)$/.exec(text('u5'))!.slice(1),[jai,no]=/^(.*?)(but .*)$/.exec(text('u6'))!.slice(1);
  const runs=[compare.originalResult,compare.originalProposalWithCurrentRules,compare.revisedProposalWithCurrentRules];
  const row=(person:string):[string,...string[]]=>[person,...runs.map(r=>said[r.people.find(line=>messages.find(m=>m.id===line.split(' ')[1])?.author===person)?.split(' ')[2]??'']??'No reply')];
  return <><Top title="Two clear replies became maybes." line={first?'The model was right both times. Our rule reacted to the first words, and put Min and Jai down as maybe.':'The same saved answer, with the rule fixed. Min has a seat again, and Jai is out.'}>
    <Switch label="Answer" at={first?0:1} options={answers} choose={setNow}/></Top>
    <div className="t-show"><div className="t-two"><blockquote className="bubble t-say"><small>Min, in the group chat</small><p>{min}<mark className={missed}>{yes}</mark></p></blockquote>
      <blockquote className="bubble t-say"><small>Jai, in the group chat</small><p>{jai}<mark className={missed}>{no}</mark></p></blockquote></div>
      <div className="days is-one"><Day name="Clinic" activity="q1" people={['Min','Jai','Ash']} got={got} want={compare.expected} messages={messages}/></div></div>
    <Runs head={['Recorded','First answer','Same answer, fixed rule','New answer, fixed rule']} rows={[
      row('Min'),row('Jai'),row('Ash'),row('Rin'),['Headcount',...runs.map(r=>r.counts.q1??0)],
      ['Tokens',tokens(before),'No model call',tokens(fixed)],['Seconds',seconds(before),'Not run',seconds(fixed)],
      ['Trace ID',<Trace id={before.traceId}/>,'Not run',<Trace id={fixed.traceId}/>],
    ]}><Messages messages={messages}/><Steps title="The steps of the first answer" run={before}/><Steps title="The steps of the new answer" run={fixed}/></Runs></>;
}

function Links({data}:{data:Roster[]}){
  const [link,setLink]=useState<string>('original');
  const at=variants.findIndex(v=>v===link);
  const doing=(r:Roster,what:RegExp)=>r.roster.activities.find(a=>what.test(a.label))?.people.filter(p=>p.status==='confirmed').map(p=>p.name)??[];
  const seats=data.map(r=>[doing(r,/cab/i),doing(r,/dinner/i)].map(names=>listed(names)||'Nobody yet'));
  const [cab,dinner]=seats[at]!;
  const count=(n:number)=>n?(['One','Two','Three'][n-1]??n)+(n===1?' question':' questions'):'Nothing';
  return <><Top title="Same replies, different people." line={{original:'Neha answers the cab message, and Aman answers the dinner one.',swapped:'Swap the links and the two people swap too. The headcount stays the same.',missing:'Without links nobody is confirmed. Both replies need a question first.'}[link]!}>
    <Switch label="Reply links" at={at} options={[['original','Original'],['swapped','Swapped'],['missing','Missing']]} choose={setLink}/></Top>
    <div className={'t-links is-'+link} role="img" aria-label={'Cab: '+cab+'. Dinner: '+dinner+'.'}><div className="t-well is-cab"><span className="wi-hollow"/><b>Cab</b><span>{cab}</span></div><div className="t-well is-dinner"><span className="wi-hollow"/><b>Dinner</b><span>{dinner}</span></div>
      <span className="t-run is-neha"><span className="gm gm-neha is-in"/><small>Neha’s reply</small></span><span className="t-run is-aman"><span className="gm gm-aman is-in"/><small>Aman’s reply</small></span></div>
    <Runs head={['Recorded','Original','Swapped','Missing']} rows={[
      ['Cab',...seats.map(s=>s[0])],['Dinner',...seats.map(s=>s[1])],['To ask',...data.map(r=>count(r.roster.questions.length))],
    ]}><Messages key={link} messages={data[at]!.messages}/><Steps title={'The steps, links '+link} run={data[at]!.recording}/></Runs></>;
}

const guests=['neha','priya','rahul'];
const names:Record<string,string>={aman:'Aman',neha:'Neha',priya:'Priya',rahul:'Rahul',organizer:'The organizer'};
/** Everyone who has to agree before the new shares count. */
const deciding=(h:Hotel)=>listed(h.preview.expenseApprovals.map(id=>names[id]??id));
function Split({data}:{data:Hotel[]}){
  const [price,setPrice]=useState<string>('4500');
  const [typed,setTyped]=useState(''),[other,setOther]=useState('');
  const own=useResource(other,s=>other?replay<Hotel>('hotel?room='+other,s):Promise.resolve(undefined));
  const at=quotes.findIndex(q=>q===price),{preview}=data[at]!;
  const alone=!preview.expenseApprovals.some(id=>guests.includes(id)),total=money(preview.total);
  const more=(id:string)=>{
    const d=(preview.proposed[id]??0)-(preview.before[id]??0);
    return !d?'Same as now':d<0?money(-d)+' less':d<100?d+' paise more':money(d)+' more';
  };
  const found=own.data?.preview;
  return <><Top title="One rupee changes the decision." line={'Aman skips Friday, so three people share the room. '+(alone?'At '+total+' nobody pays more, and the organizer can approve it alone.':'At '+total+' each of them pays more, so all three must say yes.')}>
    <Switch label="Room price" at={at} options={quotes.map(q=>[q,money(Number(q)*100)])} choose={setPrice}/></Top>
    <div className="t-hotel"><div className="t-price"><span className="t-rs num"><WhosIn.Roll value={total}/></span><p className="sub1">for the Friday room, shared by three.</p><p className="h2">{alone?'Nobody has to be asked.':'All three must say yes.'}</p></div>
      <ul className="rows t-shares">{guests.map(id=><li className="row" key={id}><span className={'gm gm-'+id+' is-in'} style={{'--s':'40px'} as object} aria-hidden="true"/><span><b>{names[id]}</b><br/><span className="tiny num">{more(id)}</span></span><span className="push num t-share"><WhosIn.Roll value={money(preview.proposed[id]??0)}/></span><span className="t-ask">{alone?'':'Must say yes'}</span></li>)}</ul></div>
    <Runs title="The recorded run" head={['Recorded',...quotes.map(q=>money(Number(q)*100))]} rows={[
      ...['aman',...guests].map((id):[string,...string[]]=>[names[id]!,...data.map(h=>exact(h.preview.proposed[id]??0))]),['Must say yes',...data.map(deciding)],
    ]}><p className="tiny">The recorded run used ₹6,000. Another price only runs the split again.</p>
      <form className="t-own" onSubmit={e=>{e.preventDefault();setOther(String(Number(typed)))}}><label className="lab" htmlFor="t-price">Try another price, in rupees</label>
        <input id="t-price" className="box" type="number" min={1} max={1000000} step={1} required value={typed} onChange={e=>setTyped(e.target.value)}/><button type="submit" className="btn plain">Split it</button></form>
      <p className="tiny" role="status">{own.error||found&&'At '+money(found.total)+': '+listed(guests.map(id=>names[id]+' '+money(found.proposed[id]??0)))+'. Must say yes: '+deciding(own.data!).replace(/^The/,'the')+'.'}</p>
      <Messages messages={data[2]!.messages}/><Steps title="The steps of the recorded run" run={data[2]!.recording}/></Runs></>;
}

/** The page about the tests. Its examples run the current rules on recorded answers when the page opens. */
export function Tests(){
  const [example,setExample]=useState<Example>('pottery');
  const r=useResource('tests',async s=>{
    const [pottery,clinic,links,hotel]=await Promise.all([
      replay<Case>('pottery',s),replay<Case>('clinic',s),
      Promise.all(variants.map(v=>replay<Roster>(v,s))),Promise.all(quotes.map(q=>replay<Hotel>('hotel?room='+q,s))),
    ]);
    return {pottery,clinic,links,hotel};
  });
  return <div className="wrap">
    <div className="t-hero"><h1 className="h1">Tested on 233 made-up chats.</h1><p className="sub1">In the latest pass all 233 gave the answer we expected. The pass before that got 232.</p></div>
    <div className="t-dots"><WhosIn.Dots count={233} label="233 marbles, one for each made-up chat. All 233 gave the expected answer in the latest pass."/></div>
    <div className="t-facts"><div><b className="num">50 of 50</b><p>Kept back during tuning. All 50 were right on the first run.</p></div><div><b className="num">36 of 36</b><p>Twice, after the fixes. Before them, the same chats got 11 and then 12.</p></div><div><b>Not measured</b><p>These are regression tests, run with Claude Haiku 5.5. Nobody has measured how it does on private conversations.</p></div></div>
    <section className="t-cases" aria-labelledby="cases"><h2 id="cases" className="big t-big">See what went wrong.</h2>
      <div className="t-tabs" role="group" aria-label="Recorded examples">{examples.map(([id,title,note])=><button key={id} type="button" aria-pressed={example===id} onClick={()=>setExample(id)}><b>{title}</b><span>{note}</span></button>)}</div>
      {r.data?<div className="t-case came" key={example}>
        {example==='pottery'?<Pottery data={r.data.pottery}/>:example==='clinic'?<Clinic data={r.data.clinic}/>:example==='links'?<Links data={r.data.links}/>:<Split data={r.data.hotel}/>}</div>:
      <div className="t-case t-wait">{r.error?<div role="alert"><p className="sub1">{r.error}</p><button type="button" className="btn" onClick={r.retry}>Try again</button></div>:<p className="sub1 late" role="status">Running the examples…</p>}</div>}</section>
    <section className="t-end"><h2 className="big t-big">Now change a plan yourself.</h2><a className="btn" href="/sample">Open the sample trip</a></section>
  </div>;
}
export const TestsFoot=()=><footer className="wrap foot"><span>Every chat and person in these tests is made up.</span><nav aria-label="Footer"><a href="/">How it works</a><a href="/sample">Sample trip</a><a href="/signin">Sign in</a></nav></footer>;
