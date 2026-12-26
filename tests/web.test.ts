import { expect,test,afterEach,vi } from 'vitest';
import { zipSync,strToU8 } from 'fflate';
import { token } from '../src/server/auth.js';
import { createApi } from '../src/server/api.js';
import type { Store } from '../src/server/db.js';
import { goa } from '../src/domain/plan.js';
import { prepare,parseSource } from '../src/client/imports/review.js';
import { approvedPayload,excerpt,maxFile,readExport,readZip } from '../web/read-export.js';
import { cents,dates,money,request,schedule,statuses,takeInvite,inviteUrl,readOrganizer,saveOrganizer } from '../web/api.js';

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
