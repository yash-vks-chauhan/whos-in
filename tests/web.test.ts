import { expect,test,afterEach,vi } from 'vitest';
import { zipSync,strToU8 } from 'fflate';
import { token } from '../src/server/auth.js';
import { createApi } from '../src/server/api.js';
import type { Store } from '../src/server/db.js';
import { goa,holdsPlace,type Plan } from '../src/domain/plan.js';
import { overruled as original,prepare as preparePlan,simulate,type Preview } from '../src/domain/proposals.js';
import { ChatChoice,prepare,parseSource } from '../src/client/imports/review.js';
import { approvedPayload,excerpt,maxFile,readExport,readZip,why } from '../web/read-export.js';
import { readdirSync,readFileSync } from 'node:fs';
import { actionNames,activityUpdate,cents,codeDigits,codeOver,codeWait,dates,type GuestProposal,inNameOrder,inviteUrl,labels,money,onlyThisComputer,pastRequest,people,plainAmount,type Proposal,readOrganizer,repeated,replies,request,sameDetails,save,saveOrganizer,schedule,splitNames,statuses,takeInvite,tasksInOrder,updateWarnings,uuid,waitingCosts } from '../web/api.js';
import { askAgain,cut,isEqual,leftToShare,overruled,paidToward,positive,recorded,sharesAgain,sharing,typed } from '../web/rules.js';
import { organizerCommands } from '../src/server/workspace.js';

const fictional='[15/01/2027, 12:35] Leon: Friday nahi, Saturday hi aaunga';
afterEach(()=>vi.unstubAllGlobals());

test('reads one WhatsApp transcript from a ZIP without opening the archive on disk',async()=>{
  const zip=zipSync({'Chat/_chat.txt':strToU8(fictional),'Chat/dinner.jpg':new Uint8Array(100),'__MACOSX/._chat.txt':strToU8('ignored')});
  expect(readZip(zip)).toBe(fictional);
  const result=await readExport([new File([zip.slice().buffer],'whatsapp.zip')],'',{format:'auto'});
  expect(result.messages).toHaveLength(1);
  expect(result.messages[0]).toMatchObject({text:'Friday nahi, Saturday hi aaunga',status:'include'});
  expect(result.sources[0]!.platform).toBe('whatsapp');
});
test('a typed name that is also used in small letters needs no check if the person is in the plan',async()=>{
  const text='Rahul: Room money please\nBowling: 6 pm at Phoenix\nNeha: paid rahul 1500, who is in for bowling?';
  const status=async(people?:string[])=>(await readExport([],text,{format:'paste',people})).messages.map(m=>m.status);
  expect(await status()).toEqual(['review','review','include']);
  expect(await status(['Rahul Mehta','Neha'])).toEqual(['include','review','include']);
});
test('text pasted in the browser is checked for the line of another writer',async()=>{
  const text='[6:10 pm, 14/01/2027] Rahul: Who is in?\n[6:11 pm, 14/01/2027] Neha: Me\n[6:12 pm, 14/01/2027] Rahul: See you\nNeha: I am out';
  const {messages}=await readExport([],text,{format:'auto'});
  expect(messages.map(m=>m.status)).toEqual(['include','include','review']);
  expect(messages[2]!.reason).toBe('another-name-inside');
  // In a file the reader already knows where each message starts.
  const plain=await readExport([],text.replace('Neha: I am out','Bus: 6 pm'),{format:'auto'});
  expect(plain.messages.map(m=>m.status)).toEqual(['include','include','include']);
});
test('rejects multiple transcripts, traversal filenames and files containing no transcript',()=>{
  for(const bad of [{'a.txt':'one','b.txt':'two'},{'../chat.txt':'secret'},{'photo.jpg':'media'}]){
    const zip=zipSync(Object.fromEntries(Object.entries(bad).map(([name,body])=>[name,strToU8(body)])));
    expect(()=>readZip(zip)).toThrow();
  }
  expect(()=>readZip(new Uint8Array(maxFile+1))).toThrow(/20 MB/);
});
test('caps the expanded file independently of the original size field',()=>{
  const bytes=zipSync({'chat.txt':new Uint8Array(maxFile+1)});
  expect(()=>readZip(bytes)).toThrow();
  new DataView(bytes.buffer).setUint32(22,14,true);
  expect(()=>readZip(bytes)).toThrow();
});
test('retains verified reply links and sends only masked, explicitly selected rows',()=>{
  const draft=prepare([parseSource('Leon: Friday hotel?\nOther: Leon, yes, text me at contact@example.net.\nOther: private tail',{format:'paste'})]);
  draft.messages[1]!.replyTo='r1';
  const links={u1:'aman',u2:'neha'};
  const masked=excerpt(draft,['r2'],'Friday',links);
  expect(masked.context).toEqual(['r1']);
  const body=approvedPayload(draft,masked,links,{r1:'fri',r3:'sat'},'batch');
  expect(body.people).toEqual({P1:'aman',P2:'neha'});
  expect(body.activities).toEqual({m001:'fri'});
  expect(body.provenance.m002?.[0]).toEqual({app:'paste',batch:'batch',ref:'batch_r2',parent:'batch_r1'});
  expect(body.chat.messages[1]?.replyTo).toBe('m001');
  expect(JSON.stringify(body)).not.toMatch(/Leon|Other|Friday|example\.net|private tail/);
});
test('a save whose answer got lost is repeated with the same key and the same IDs, a changed form is new',async()=>{
  const sent:{key:string;body:Record<string,unknown>}[]=[];
  let online=false;
  vi.stubGlobal('fetch',async(_:string,init:RequestInit)=>{
    sent.push({key:(init.headers as Record<string,string>)['Idempotency-Key']!,body:JSON.parse(String(init.body))});
    if(!online)throw new TypeError('offline');
    return Response.json({ok:true});
  });
  const add=(title:string,revision:number)=>save('/api/plans/x/activities',{body:{revision,activity:{id:uuid(),title}}});
  await expect(add('Dinner',1)).rejects.toMatchObject({code:'network'});
  online=true;
  await add('Dinner',2);
  expect(sent.at(-1)).toEqual(sent[0]);
  // Once it is saved, the same words are a new activity.
  await add('Dinner',2);
  expect(sent.at(-1)!.key).not.toBe(sent[0]!.key);
  online=false;
  await expect(add('Lunch',2)).rejects.toMatchObject({code:'network'});
  online=true;
  await add('Late lunch',2);
  expect(sent.at(-1)!.key).not.toBe(sent.at(-2)!.key);
});
test('two bills with the same amount are never taken for the same lost payment',async()=>{
  const sent:string[]=[];
  let online=true;
  vi.stubGlobal('fetch',async(_:string,init:RequestInit)=>{
    if(!online)throw new TypeError('offline');
    sent.push(String(init.body));
    return Response.json({ok:true});
  });
  const [cab,food]=[uuid(),uuid()];
  for(const id of [cab,food])await save('/api/plans/x/proposals',{body:{revision:1,expense:id}});
  online=false;
  const pay=(expense:string)=>save('/api/plans/x/payments',{body:{revision:2,id:uuid(),expense,amount:500}});
  await expect(pay(cab)).rejects.toMatchObject({code:'network'});
  online=true;
  await pay(food);
  expect(sent.at(-1)).toContain(food);
});
test('hides people of the plan who wrote nothing, and lists names that are also ordinary words',()=>{
  const people=Object.fromEntries([['aman','Aman'],['neha','Neha'],['may','May']].map(([id,name])=>[id!,{id:id!,name:name!}]));
  const draft=prepare([parseSource('Aman S: I paid Neha ₹500 for the May trip',{format:'paste'}),parseSource('Asha: Aman and Neha are in',{format:'paste'})]);
  const text=(links:Record<string,string>,redact='')=>{const {chat,visibleNames}=excerpt(draft,['r1','r2'],redact,links,people);return [...chat!.messages.map(m=>m.text),visibleNames.join()]};
  expect(text({u1:'aman'})).toEqual(['I paid [name] ₹500 for the May trip','P1 and [name] are in','May']);
  expect(text({u1:'aman'},'May').slice(0,3).join()).not.toMatch(/May|Neha/);
});
test('only merges sender identities after they were explicitly matched across sources',()=>{
  const draft=prepare([parseSource(fictional),parseSource('Alex: Only Saturday',{format:'paste'})]);
  const rows=draft.messages.map(r=>r.id);
  expect(excerpt(draft,rows,'',{}).reference.map(r=>r.alias)).toEqual(['P1','P2']);
  const links={u1:'aman',u2:'aman'};
  const mask=excerpt(draft,rows,'',links);
  expect(mask.reference.map(r=>r.alias)).toEqual(['P1','P1']);
  expect(approvedPayload(draft,mask,links,{},'x').people).toEqual({P1:'aman'});
});
test('blocks unresolved senders and selections above the interactive limit',()=>{
  const bad=prepare([parseSource('No author here',{format:'paste'})]);
  expect(excerpt(bad,['r1'],'',{}).blocked.length).toBeGreaterThan(0);
  const long=prepare([parseSource(Array.from({length:181},(_,i)=>'Ada: Statement '+i).join('\n'),{format:'paste'})]);
  const mask=excerpt(long,long.messages.map(r=>r.id),'',{});
  expect(mask.blocked.join(' ')).toContain('180');
  expect(()=>approvedPayload(long,mask,{},{},'x')).toThrow();
});
test('totals and dates use minor units and calendar dates, excluding conflicts',()=>{
  expect(cents('4500.01')).toBe(450001);
  expect(cents('0.1')).toBe(10);
  for(const invalid of ['1e2','0.0001','-40','999999999999999999','', 'abc'])expect(()=>cents(invalid)).toThrow();
  expect(money(150034)).toBe('₹1,500.34');
  const example=goa('example');
  expect(schedule(example).map(a=>a.id)).toEqual(['fri','sat','ride']);
  expect(dates(example)).toMatch(/15.*17 Jan 2027/);
  const friday=example.activities.fri!;
  expect(statuses(friday)).toBe(4);
  friday.attendance.aman!.disputed='cancelled';
  expect(statuses(friday)).toBe(3);
});
test('reads amounts the way people write them, and refuses an unclear one',()=>{
  for(const same of ['6000','6,000','₹6000','₹ 6,000','Rs. 6000','rs 6,000','INR 6000','6000/-','6 000','6\u00a0000','6000.00',' 6000 ','６０００'])
    expect(cents(same),same).toBe(600000);
  expect(cents('1,00,000')).toBe(10000000);
  expect(cents('1,234,567.5')).toBe(123456750);
  expect(cents('.50')).toBe(50);
  expect(cents('0')).toBe(0);
  for(const unclear of ['6,50','6.000','1,2,3','12,34','.','₹','6000 6000','5-','1/2'])expect(()=>cents(unclear),unclear).toThrow(/Enter an amount/);
  for(const [foreign,currency] of [['$50','INR'],['50 USD','INR'],['€20','INR'],['₹500','USD'],['£5','EUR']] as const)
    expect(()=>cents(foreign,currency),foreign).toThrow('Enter the amount in '+currency+', without another currency.');
  expect([cents('$50','USD'),cents('50 usd','USD'),cents('$50','AUD'),cents('€20','EUR'),cents('₹500 INR')]).toEqual([5000,5000,5000,2000,50000]);
  expect(cents('1,250','JPY')).toBe(1250);
  expect(()=>cents('12.5','JPY')).toThrow(/whole amount/);
  expect(cents('1.250','KWD')).toBe(1250);
  expect(money(1250,'JPY')).toBe('¥1,250');
  expect(money(150000)).toBe('₹1,500');
  for(const [minor,currency] of [[600000,'INR'],[150050,'INR'],[1,'INR'],[1250,'JPY'],[1250,'KWD']] as const)
    expect(cents(plainAmount(minor,currency),currency)).toBe(minor);
});
test('lists people by name, whatever their saved IDs are',()=>{
  const plan=goa('order');
  plan.participants={z:{id:'z',name:'aman'},b:{id:'b',name:'Zoya'},a:{id:'a',name:'Neha'},c:{id:'c',name:'Guest 10'},d:{id:'d',name:'Guest 2'}};
  expect(people(plan).map(p=>p.name)).toEqual(['aman','Guest 2','Guest 10','Neha','Zoya']);
  expect(inNameOrder(plan,['b','a','z'])).toEqual(['z','a','b']);
});
test('every error a person can cause has its own message',()=>{
  // These are programming or setup errors. The app never sends them on its own.
  const internal=new Set(['approve_cloud_text','circular_source','configure_access_secret','configure_demo_only','data_folder_in_use','duplicate_change','duplicate_reference','duplicate_response',
    'get_only','incomplete_vision','invalid_input','invalid_path','invalid_question','invalid_quote','invalid_range','invalid_request','invalid_selection','invalid_source',
    'login_configuration','operation_failed','review_hotel_evidence','review_hotel_quote','review_png_crop','select_smaller_crop','service_unavailable','shorten_path',
    'unknown_contributor','unknown_evidence','unknown_example','unknown_host','unknown_operation','unknown_or_existing_expense','unknown_payer','unknown_payment_or_evidence',
    'unknown_revision','vision_failed_use_local','vision_unavailable','wrong_person']);
  const found=new Set<string>();
  for(const folder of ['src/server','src/domain'])for(const name of readdirSync(folder))
    for(const m of readFileSync(folder+'/'+name,'utf8').matchAll(/(?:requireThat|Problem)\((?:[^;]*?[^\w])?'([a-z]+(?:_[a-z]+)+)'(?:,\s*\d{3})?,?\s*\)/g))found.add(m[1]!);
  expect(found.size).toBeGreaterThan(50);
  expect([...found].filter(code=>!labels[code]&&!internal.has(code))).toEqual([]);
});
test('every saved change has a name in the plan history',()=>{
  const source=readFileSync('src/server/api.ts','utf8');
  const other=[...source.matchAll(/action = '([a-z_]+)'/g)].map(m=>m[1]!).filter(a=>a!=='decision_');
  expect(other).toContain('withdraw_payment');
  const actions=[...Object.keys(organizerCommands),...other,'create','links','contacts','participant','receipt','decision_attendance','decision_split','decision_task'];
  expect(actions.filter(action=>!actionNames[action])).toEqual([]);
});
test('a private invitation scrubs the fragment and never falls back to organizer credentials',()=>{
  const values=new Map<string,string>();
  const fake={hash:'',pathname:'/invite',origin:'http://127.0.0.1:4321'};
  const replaceState=vi.fn();
  vi.stubGlobal('history',{replaceState});
  vi.stubGlobal('location',fake);
  vi.stubGlobal('sessionStorage',{setItem:(k:string,v:string)=>values.set(k,v),getItem:(k:string)=>values.get(k),removeItem:(k:string)=>values.delete(k)});
  const organizer={id:token(),token:token(),demo:true},participant=token();
  saveOrganizer(organizer);
  fake.hash='#'+participant;
  expect(inviteUrl(participant)).toBe(fake.origin+'/invite'+fake.hash);
  expect(takeInvite()).toBe(participant);
  expect(replaceState).toHaveBeenCalledWith(null,'','/invite');
  fake.hash='';
  expect(takeInvite()).toBe(participant);
  fake.hash='#not-a-token';
  expect(takeInvite()).toBeNull();
  fake.hash='';
  expect(takeInvite()).toBeNull();
  expect(readOrganizer()).toEqual(organizer);
});
test('the local sandbox refuses any remote provider, delivery channel or hosted telemetry',()=>{
  for(const options of [{publicDemo:true},{sender:async()=>{}},{dsn:'disabled-example'},{provider:{name:'anthropic'}}]){
    expect(()=>createApi({} as Store,{...options,localSandbox:true,secret:token()} as Parameters<typeof createApi>[1])).toThrow(/external services/);
  }
  expect(()=>createApi({} as Store,{secret:token(),localOcr:async()=>({})})).toThrow(/restricted/);
});
test('network retry preserves the exact operation and never retries an OTP request',async()=>{
  const transport=vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(Response.json({ok:true}));
  vi.stubGlobal('fetch',transport);
  const value=await request('/api/plans/example/links',{bearer:token(),key:'one',body:{person:'test'}});
  expect(value.ok).toBe(true);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[0]).toEqual(transport.mock.calls[1]);
  transport.mockRejectedValueOnce(Error());
  await expect(request('/api/verification/start',{body:{}})).rejects.toMatchObject({code:'network'});
  expect(transport).toHaveBeenCalledTimes(3);
  await expect(request('https://example.invalid/',{bearer:token()})).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(3);
});
test('reads names from a pasted list and keeps everything but list marks',()=>{
  expect(splitNames('1. Aman\n2) Neha\n- Rahul\n• Priya')).toEqual(['Aman','Neha','Rahul','Priya']);
  expect(splitNames('Aman; Neha,Rahul\r\n\r\n Zoya ,')).toEqual(['Aman','Neha','Rahul','Zoya']);
  expect(splitNames('(1) Aman\n2.Neha\n3 - Rahul\n4.) Priya\n* Zoya\n–Kabir\n▪️ Leon\n5️⃣ Mia\n१. अमन\n6.\n-\n*')).toEqual(['Aman','Neha','Rahul','Priya','Zoya','Kabir','Leon','Mia','अमन']);
  for(const typed of ['Neha +1','Rahul (maybe)','Aman and Neha','Aman Neha Rahul','@Aman','Aman - driver','3 Idiots','2-3 friends','5:30 batch','*Aman*','J. R. Rao','O’Neil'])
    expect(splitNames(typed),typed).toEqual([typed]);
  expect(splitNames(' \n, ;')).toEqual([]);
});
test('names each repeated name once, as it was typed first',()=>{
  expect(repeated(['Aman','Neha','Rahul'])).toEqual([]);
  expect(repeated(['Aman','neha','aman','Neha','AMAN'])).toEqual(['Aman','neha']);
});
test('knows the addresses that open only on this computer',()=>{
  for(const host of ['localhost','127.0.0.1','[::1]'])expect(onlyThisComputer(host),host).toBe(true);
  for(const host of ['whos-in.example','192.168.1.5','127.0.0.1.example.com','localhost.example',''])expect(onlyThisComputer(host),host).toBe(false);
});
test('knows which costs a link without expenses would hide',()=>{
  const plan=goa('costs');
  expect(waitingCosts(plan,'neha')).toEqual([]);
  preparePlan(plan,{revision:1,select:[0,1],reason:'Aman skips Friday',sources:[],changes:[{kind:'attendance',person:'aman',activity:'fri',after:'cancelled'}]},token);
  const cost=plan.proposals.find(p=>p.item.kind==='split')!;
  expect(waitingCosts(plan,'neha')).toEqual(['a cost to approve']);
  // An attendance request alone is part of every link.
  expect(waitingCosts(plan,'aman')).toEqual([]);
  cost.votes.push({person:'neha',accept:true,at:'2026-12-26T10:00:00.000Z'});
  expect(waitingCosts(plan,'neha')).toEqual([]);
  plan.payments.push({...plan.payments[0]!,id:'p2',source:'s2',from:'neha',amount:100,status:'reported'});
  expect(waitingCosts(plan,'rahul')).toEqual(['a cost to approve','a payment to confirm']);
  expect(waitingCosts(plan,'neha')).toEqual([]);
  cost.state='stale';
  expect(waitingCosts(plan,'rahul')).toEqual(['a payment to confirm']);
});
test('an activity update holds only the typed changes, and a null for a cleared detail',()=>{
  const plan=goa('edit'),sat=plan.activities.sat!;
  expect(activityUpdate({},sat)).toEqual({});
  expect(activityUpdate({title:' Saturday hotel ',time:'14:00'},sat)).toEqual({});
  expect(activityUpdate({date:'',time:'15:30',venue:'  '},sat)).toEqual({date:null,time:'15:30',venue:null});
  // Saturday has no destination, so an empty field changes nothing.
  expect(activityUpdate({destination:''},sat)).toEqual({});
  expect(activityUpdate({title:''},sat)).toEqual({title:null});
  expect(activityUpdate({title:' Dinner ',date:'2027-01-16',time:'',venue:'Beach '})).toEqual({title:'Dinner',date:'2027-01-16',venue:'Beach'});
});
test('warns about confirmations and requests only when an update really touches them',()=>{
  const plan=goa('warn'),fri=plan.activities.fri!;
  const maybe='Existing confirmations will move to “Maybe” until each person confirms the new details.',expire='Related pending requests will expire.';
  expect(updateWarnings(plan,fri,{title:'Hotel'})).toEqual([]);
  expect(updateWarnings(plan,fri,{date:'2027-01-14'})).toEqual([maybe]);
  expect(updateWarnings(plan,fri,{venue:null})).toEqual([maybe]);
  preparePlan(plan,{revision:1,select:[0],reason:'Hand over',sources:[],changes:[{kind:'task',task:'checkin',after:'neha'}]},token);
  expect(updateWarnings(plan,fri,{title:'Hotel'})).toEqual([]);
  expect(updateWarnings(plan,fri,{venue:null})).toEqual([maybe,expire]);
  expect(updateWarnings(plan,plan.activities.sat!,{venue:null})).toEqual([maybe]);
  for(const row of Object.values(fri.attendance))row.status='cancelled';
  expect(updateWarnings(plan,fri,{time:'10:00'})).toEqual([expire]);
  // A conflict ends with new details too, whatever the two replies were.
  fri.attendance.aman!.disputed='tentative';
  expect(updateWarnings(plan,fri,{time:'10:00'})).toEqual([maybe,expire]);
});
test('names the details that somebody else changed while the form was open',()=>{
  const plan=goa('both'),seen=plan.activities.ride!;
  const ride={...seen,venue:'Pool bar',time:'08:15',date:undefined,attendance:{}};
  expect(updateWarnings(plan,ride,{destination:'Goa'},seen)).toEqual([]);
  expect(updateWarnings(plan,ride,{venue:'Main gate',destination:'Goa'},seen)).toEqual(['Changed in the meantime: venue “Pool bar”. Saving replaces that.']);
  expect(updateWarnings(plan,ride,{time:'10:00',date:'2027-01-18'},seen)).toEqual(['Changed in the meantime: time “8:15 am”, date removed. Saving replaces that.']);
  expect(updateWarnings(plan,{...seen,title:'Taxi'},{title:'Cab'},seen)).toEqual(['Changed in the meantime: name “Taxi”. Saving replaces that.']);
});
test('tells the person’s own answer from the record of the organizer',()=>{
  const row=(actor:string,disputed?:'cancelled')=>({status:'confirmed' as const,actor,sources:[],...(disputed?{disputed}:{})});
  expect(replies('neha')).toEqual({own:undefined,recorded:undefined});
  expect(replies('neha',row('organizer'))).toEqual({own:undefined,recorded:'confirmed'});
  expect(replies('neha',row('neha'))).toEqual({own:'confirmed',recorded:undefined});
  expect(replies('neha',row('neha','cancelled'))).toEqual({own:'confirmed',recorded:'cancelled'});
  expect(replies('neha',row('organizer','cancelled'))).toEqual({own:'cancelled',recorded:'confirmed'});
});
test('tasks come by due date, then by title, those without a date last',()=>{
  const plan=goa('tasks');
  const add=(id:string,title:string,due?:string)=>{plan.tasks[id]={id,title,activity:'fri',version:1,sources:[],...(due?{due}:{})}};
  add('a','Snacks');add('b','Tickets','2027-01-12');add('c','Fuel','2027-01-12');add('d','Room 10');add('e','Room 9');add('f','Visa','2026-12-30');
  expect(tasksInOrder(plan).map(t=>t.title)).toEqual(['Visa','Fuel','Tickets','Check-in','Room 9','Room 10','Snacks']);
});
const result=(plan:Plan,...changes:Preview['changes'])=>{
  try{return simulate(plan,{revision:plan.revision,changes})}catch(e){return (e as Error).message}
};
const dinner={kind:'split' as const,expense:'dinner',create:{title:'Dinner',currency:'INR',payer:'aman',activity:'sat',total:100000}};
/** The same changes for every combination of replies that two people can have. */
const everyReply=[undefined,...(['confirmed','tentative','cancelled'] as const).flatMap(status=>[{},{reconfirm:true},{disputed:'cancelled' as const}].map(extra=>({status,actor:'neha',sources:[],...extra})))];
test('an equal split names the same people as the server, or says why there is none',()=>{
  for(const first of everyReply)for(const second of everyReply)for(const host of [undefined,'aman'])for(const alone of [false,true]){
    const plan=goa('equal'),row=plan.activities.sat!.attendance;
    plan.participants.priya!.host=host;
    if(alone){delete row.aman;delete row.rahul}
    for(const [id,reply] of [['neha',first],['priya',second]] as const)if(reply)row[id]=structuredClone(reply);else delete row[id];
    const today=sharing(plan,'sat'),server=result(plan,dinner);
    expect(today.going).toEqual(Object.keys(plan.participants).filter(id=>holdsPlace(row[id])).sort());
    if(today.disputed.length)expect(server).toBe('resolve_attendance_first');
    else if(today.guests.length)expect(server).toBe('guest_shares_require_review');
    else if(!today.going.length)expect(server).toBe('empty_contributors');
    else expect(server).toMatchObject({items:[{item:{after:Object.fromEntries(today.going.map(id=>[id,expect.any(Number)]))}}]});
    expect([...today.going,...today.silent,...today.unsure,...today.disputed,...Object.keys(row).filter(id=>row[id]!.status==='cancelled')])
      .toEqual(expect.arrayContaining(Object.keys(plan.participants)));
  }
  const plan=goa('names');
  delete plan.activities.sat!.attendance.rahul;
  plan.activities.sat!.attendance.priya!.status='tentative';
  expect(sharing(plan,'sat')).toEqual({going:['aman','neha'],guests:[],disputed:[],silent:['rahul'],unsure:['priya']});
});
test('a bill opens with its agreed shares unless an equal split today gives the same',()=>{
  const plan=goa('custom'),bill=plan.expenses.taxi!;
  const same=()=>{const now=result(plan,{kind:'split',expense:'taxi'});return typeof now!=='string'&&!now.items.length};
  expect([isEqual(plan,bill),same()]).toEqual([true,true]);
  bill.shares={aman:60000,neha:20000,priya:20000,rahul:20000};
  expect([isEqual(plan,bill),same()]).toEqual([false,false]);
  // Two people share it equally, but four are going.
  bill.shares={aman:60000,neha:60000,priya:0};
  expect([isEqual(plan,bill),same()]).toEqual([false,false]);
  for(const id of ['priya','rahul'])plan.activities.ride!.attendance[id]!.status='cancelled';
  expect([isEqual(plan,bill),same()]).toEqual([true,true]);
  bill.total=120001;bill.shares={aman:60001,neha:60000};
  expect([isEqual(plan,bill),same()]).toEqual([true,true]);
  for(const id of ['aman','neha'])plan.activities.ride!.attendance[id]!.status='cancelled';
  expect(isEqual(plan,bill)).toBe(false);
});
test('says how much of a bill is still to be shared, in its own currency',()=>{
  expect(leftToShare('1,000',['600','₹300',''],'INR')).toBe('₹100 left to share');
  expect(leftToShare('₹1000/-',['600','450.50'],'INR')).toBe('₹50.50 too much');
  expect(leftToShare('1000',['600','400'],'INR')).toBe('The shares add up to the bill.');
  expect(leftToShare('6,000',['2000'],'JPY')).toBe('¥4,000 left to share');
  expect(leftToShare('1.500',['0.250'],'KWD').replace(/\s/g,' ')).toBe('KWD 1.250 left to share');
  for(const [total,share] of [['','5'],['abc','5'],['0','5'],['10','5x'],['10.5','5']] as const)expect(leftToShare(total,[share],'JPY')).toBe('');
  expect(positive('6,000','INR')).toBe(600000);
  expect(typed('6000.5','JPY')).toBeUndefined();
  expect(()=>positive('0','INR')).toThrow('Enter an amount greater than zero.');
  expect(()=>positive('12.5','JPY')).toThrow('Enter a whole amount such as 1,250.');
});
test('counts reported and confirmed payments toward a bill, and takes refunds off again',()=>{
  const plan=goa('paid'),move=(id:string,from:string,to:string,amount:number,expense='room')=>
    plan.payments.push({id,expense,from,to,amount,source:id,status:'reported',kind:to==='rahul'?'payment':'refund'});
  expect([paidToward(plan,'room','aman'),paidToward(plan,'room','neha'),paidToward(plan,'taxi','aman')]).toEqual([50000,0,0]);
  move('a','aman','rahul',100000);move('b','rahul','aman',30000);move('c','aman','priya',500,'taxi');
  expect([paidToward(plan,'room','aman'),paidToward(plan,'taxi','aman')]).toEqual([120000,500]);
});
test('knows an own answer and a change that is already recorded, like the server',()=>{
  for(const actor of ['neha','organizer'])for(const reply of everyReply)for(const after of ['confirmed','tentative','cancelled'] as const){
    const plan=goa('own'),row=plan.activities.sat!.attendance;
    if(reply)row.neha={...structuredClone(reply),actor};else delete row.neha;
    const change={kind:'attendance' as const,person:'neha',activity:'sat',after};
    const item={...change,version:1,rosterVersion:1,required:['neha']};
    expect(overruled(plan,item)).toBe(original(plan,item));
    expect(recorded(plan,change)).toBe(result(plan,change)==='unchanged_attendance');
  }
  const plan=goa('task'),task=(after:string)=>({kind:'task' as const,task:'checkin',after});
  expect([recorded(plan,task('aman')),result(plan,task('aman'))]).toEqual([true,'invalid_task']);
  expect(recorded(plan,task('neha'))).toBe(false);
  expect(recorded(plan,dinner)).toBe(false);
});
test('amounts chosen by hand stay after the attendance change that they were made for',()=>{
  const plan=goa('hand'),shares={neha:300000,priya:300000};
  preparePlan(plan,{revision:1,select:[0,1],reason:'Aman skips Friday',sources:[],changes:[
    {kind:'attendance',person:'aman',activity:'fri',after:'cancelled'},{kind:'split',expense:'room',shares}]},token);
  const [reply,cost]=plan.proposals;
  expect(cost!.dependencies).toEqual([reply!.id]);
  reply!.state='applied';
  plan.activities.fri!.attendance.aman!.status='cancelled';
  plan.activities.fri!.rosterVersion++;
  expect(askAgain(plan,cost!)).toEqual({kind:'split',expense:'room',shares});
});
test('a closed request can be asked again with the same change',()=>{
  const closed=(plan:Plan,...changes:Preview['changes']):Proposal=>{
    const {items}=result(plan,...changes) as ReturnType<typeof simulate>;
    return {id:'p',version:1,state:'stale',item:items[0]!.item,reason:'Again',dependencies:[],sources:[],votes:[]};
  };
  const plan=goa('again');
  const seat=closed(plan,{kind:'attendance',person:'neha',activity:'fri',after:'cancelled'});
  expect(askAgain(plan,seat)).toEqual({kind:'attendance',person:'neha',activity:'fri',after:'cancelled'});
  const task=closed(plan,{kind:'task',task:'checkin',after:'neha'});
  expect(askAgain(plan,task)).toEqual({kind:'task',task:'checkin',after:'neha'});
  const added=closed(plan,dinner);
  expect(askAgain(plan,added)).toEqual(dinner);
  const raised=closed(plan,{kind:'split',expense:'room',newTotal:640000});
  expect(askAgain(plan,raised)).toEqual({kind:'split',expense:'room',newTotal:640000});
  // Equal amounts for two of four people were chosen by hand.
  const two=closed(plan,{...dinner,shares:{aman:50000,neha:50000}});
  expect(askAgain(plan,two)).toEqual({...dinner,shares:{aman:50000,neha:50000}});
  const custom=closed(plan,{kind:'split',expense:'taxi',shares:{aman:60000,neha:20000,priya:20000,rahul:20000}});
  expect(askAgain(plan,custom)).toEqual({kind:'split',expense:'taxi',shares:{aman:60000,neha:20000,priya:20000,rahul:20000}});
  for(const p of [seat,task,added,raised,two,custom])expect(closed(plan,askAgain(plan,p)!).item).toEqual(p.item);
  expect(sharesAgain(plan,'fri')).toBe('If you ask again, the bill is split equally between Aman, Neha, Priya and Rahul.');
  expect(sharesAgain(plan,'fri',{aman:1})).toBe('If you ask again, the shares stay the same.');

  // Rahul is not coming any more. An equal split is for the others, chosen amounts stay as they were.
  for(const id of ['sat','fri','ride']){plan.activities[id]!.attendance.rahul!.status='cancelled';plan.activities[id]!.rosterVersion++}
  expect(askAgain(plan,added)).toEqual(dinner);
  expect(result(plan,askAgain(plan,added)!)).toMatchObject({items:[{item:{after:{aman:33334,neha:33333,priya:33333}}}]});
  expect(askAgain(plan,custom)).toMatchObject({shares:{rahul:20000}});
  expect(sharesAgain(plan,'ride',{rahul:20000,aman:1})).toBe('If you ask again, the shares stay the same, also for Rahul, who is not going.');
  // The server refuses an equal split with a guest, so the same amounts are used.
  plan.participants.priya!.host='neha';
  expect(askAgain(plan,added)).toEqual({...dinner,shares:{aman:25000,neha:25000,priya:25000,rahul:25000}});
  plan.participants.priya!.host=undefined;

  // Nothing is left to ask when it is already so, or when someone or something is gone.
  plan.activities.fri!.attendance.neha!.status='cancelled';
  plan.tasks.checkin!.owner='neha';
  expect([askAgain(plan,seat),askAgain(plan,task)]).toEqual([undefined,undefined]);
  delete plan.tasks.checkin;
  expect(askAgain(plan,task)).toBeUndefined();
  for(const row of Object.values(plan.activities.sat!.attendance))row.status='cancelled';
  expect(askAgain(plan,added)).toBeUndefined();
  delete plan.participants.aman;
  expect([askAgain(plan,added),askAgain(plan,custom)]).toEqual([undefined,undefined]);
  delete plan.activities.fri;
  expect(askAgain(plan,raised)).toBeUndefined();
});
test('cuts a long reason between whole characters',()=>{
  const start='x'.repeat(119);
  for(const end of ['🎉','👩‍👩‍👧','🇮🇳','é'.normalize('NFD')])expect(cut(start+end)).toBe(start);
  expect(cut('x'.repeat(118)+'🎉🎉')).toBe('x'.repeat(118)+'🎉');
  expect(cut('New expense for Dinner 🎉')).toBe('New expense for Dinner 🎉');
  expect(cut('x'.repeat(119)+' y')).toBe('x'.repeat(119));
  vi.stubGlobal('Intl',{...Intl,Segmenter:undefined});
  expect(cut(start+'🎉')).toBe(start);
});
test('reads a one-time code with spaces, and names the limit that stopped it',()=>{
  for(const raw of ['123456',' 123 456 ','123-456','１２３４５６','Your code is 123456. It expires in five minutes.'])expect(codeDigits(raw)).toBe('123456');
  expect(codeDigits('12 34')).toBe('1234');
  expect(codeOver(4,60000)).toBeUndefined();
  expect(codeOver(5,60000)).toMatch(/Too many wrong codes/);
  expect(codeOver(1,300000)).toMatch(/has expired/);
  const sent={at:1000,tries:0};
  expect(codeWait(sent,7000)).toBe('The last code still works. You can request a new one in 24 seconds.');
  expect(codeWait(sent,30900)).toBe('The last code still works. You can request a new one in 1 second.');
  expect(codeWait({...sent,over:'expired'},7000)).toBe('You can request a new one in 24 seconds.');
});
test('only a visible change of an activity needs a second look before an answer is sent again',()=>{
  const seen={title:'Boat ride',date:'2027-01-16',time:'17:00',venue:undefined,destination:'Goa'};
  expect(sameDetails(seen,{...seen})).toBe(true);
  for(const change of [{title:'Boat trip'},{date:'2027-01-17'},{time:undefined},{venue:'Pier 2'},{destination:'Panjim'}])
    expect(sameDetails(seen,{...seen,...change})).toBe(false);
});
test('past decisions use the words of the page, not of the program',()=>{
  const base={id:'x',version:1,reason:'',activity:'Friday hotel',waiting:false,responded:true};
  const cost={...base,kind:'split',title:'Dinner',currency:'INR',amount:100000,was:0,increase:100000,total:400000,payer:'Rahul'};
  const past=(p:object)=>pastRequest(p as GuestProposal);
  expect(past({...cost,state:'applied'})).toEqual({title:'Dinner',state:'Approved',detail:'New cost: ₹1,000 for you'});
  expect(past({...cost,state:'stale'})).toEqual({title:'Dinner',state:'Expired',detail:'New cost: ₹1,000 for you. Nothing was agreed.'});
  expect(past({...cost,was:50000,state:'declined'})).toEqual({title:'Dinner',state:'Declined',detail:'Changed cost: ₹1,000 for you. Nothing was agreed.'});
  expect(past({...base,kind:'task',task:'Check-in',state:'applied'})).toEqual({title:'Check-in',state:'Approved',detail:'Task'});
  expect(past({...base,kind:'attendance',after:'cancelled',state:'stale'})).toEqual({title:'Friday hotel',state:'Expired',detail:'RSVP: Not going'});
});
test('a file with several Telegram chats offers their names, and reads only the chosen one',async()=>{
  const chat=(name:string,...texts:string[])=>({name,type:'private_group',id:name.length,messages:texts.map((text,id)=>({id,type:'message',date:'2027-01-14T10:0'+id+':00',date_unixtime:String(1800000000+id),from:'Asha',from_id:'user1',text}))});
  const file=new File([JSON.stringify({chats:{list:[chat('Goa trip','Who is in?','Me'),chat('Work','Report is late')]}})],'result.json');
  const failed=await readExport([file],'',{}).catch(e=>e);
  expect(failed).toBeInstanceOf(ChatChoice);
  expect(failed.chats).toEqual([{thread:1,name:'Goa trip',messages:2},{thread:2,name:'Work',messages:1}]);
  expect((await readExport([file],'',{thread:2})).messages.map(m=>m.text)).toEqual(['Report is late']);
});
test('the times of an export stay the same on the clock of the plan',async()=>{
  const draft=await readExport([],'[14/01/2027, 23:30] Asha: Late dinner?',{zone:'Asia/Kolkata'});
  expect(draft.messages[0]!.at).toBe('2027-01-14T18:00:00.000Z');
  // The same input can be read again with the other date order.
  const input='[05/06/2027, 09:00] Asha: Who is in?\n[05/06/2027, 09:05] Rahul: Me';
  const days=async(dateOrder?:'dmy'|'mdy')=>(await readExport([],input,{dateOrder})).messages.map(m=>m.at!.slice(0,10));
  expect([await days(),await days('mdy')]).toEqual([['2027-06-05','2027-06-05'],['2027-05-06','2027-05-06']]);
  expect((await readExport([],input,{})).sources[0]!.warnings).toContain('ambiguous-day-month-default-dmy');
});
test('every reason to check or leave out a message is a sentence, not a code',()=>{
  const code=['parse','review'].map(name=>readFileSync('src/client/imports/'+name+'.ts','utf8')).join('\n');
  // These describe a whole file. The screen shows the notes of the reader for them.
  const file=/^(?:aggregate-poll-no-voters|ambiguous-day-month|long-post-use-local-history|meta-format-inferred|missing-year|no-reply-links|one-telegram-thread-selected|undated-preserve-file-order|unzoned-times-as-utc|verify-lines-and-senders)/;
  const codes=[...new Set([...code.matchAll(/'([a-z]+(?:-[a-z]+)+)'/g)].map(m=>m[1]!))].filter(c=>!file.test(c));
  expect(codes.length).toBeGreaterThan(12);
  expect(codes.filter(c=>why(c)===c.replaceAll('-',' '))).toEqual([]);
});
