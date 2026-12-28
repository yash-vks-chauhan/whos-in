import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { webSite } from '../src/server/site.js';
import { httpServer } from '../src/server/http.js';

const dir=mkdtempSync(join(tmpdir(),'planner-static-'));
const asset='app-QW8D5X6C.js',glass='aman-QW8D5X6C.webp',icon='tick-QW8D5X6C.svg';
for(const [name,content] of Object.entries({
  'index.html':'<main>Local</main>',
  'assets.json':JSON.stringify([asset,glass,icon]),
  [asset]:'// public',[glass]:'glass',[icon]:'<svg/>',
  'unlisted-QW8D5X6C.js':'private',
  '.env':'private',
})) writeFileSync(join(dir,name),content);
let calls=0;
const server=httpServer(async()=>{calls++;return {status:200,data:{ok:true}}},webSite({mode:'local',analysis:'device'},dir));
let port:number;

beforeAll(async()=>{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  if(!addr||typeof addr==='string') throw Error('Loopback unavailable');
  port=addr.port;
});
afterAll(async()=>{
  try{await new Promise<void>(resolve=>server.close(()=>resolve()))}
  finally{rmSync(dir,{recursive:true,force:true})}
});
function send(path:string,headers:Record<string,string>={},method='GET',data='',to=port){
  return new Promise<{status:number;body:string;headers:import('node:http').IncomingHttpHeaders}>((resolve,reject)=>{
    const req=request({method,path,port:to,host:'127.0.0.1',headers,agent:false},res=>{
      const parts:Buffer[]=[];
      res.on('data',b=>parts.push(b));res.once('error',reject);
      res.on('end',()=>resolve({status:res.statusCode!,body:Buffer.concat(parts).toString(),headers:res.headers}));
    });
    req.once('error',reject);
    req.end(data);
  });
}
const nav={'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};

test('top-level external links can open the planner shell, never a data request or an iframe',async()=>{
  for(const path of ['/','/signin','/sample','/plan','/costs','/decisions','/ask','/change','/import','/tests','/invite','/trace','/privacy']){
    const res=await send(path,nav);
    expect(res.status).toBe(200);
    expect(res.body).toBe('<main>Local</main>');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    for(const directive of ["default-src 'none'","connect-src 'self'","frame-ancestors 'none'","base-uri 'none'"]){
      expect(res.headers['content-security-policy']).toContain(directive);
    }
    expect((await send(path,{...nav,'Sec-Fetch-Dest':'iframe'})).status).toBe(403);
    expect((await send(path,{...nav,Host:'foreign.invalid:'+port})).status).toBe(403);
  }
  const initial=calls;
  for(const path of ['/api/health','/api/demos','/client-config.json','/'+asset]){
    expect((await send(path,nav)).status).toBe(403);
    expect((await send(path,nav,'POST')).status).toBe(403);
    expect((await send(path,{Origin:'https://foreign.invalid'},'POST')).status).toBe(403);
    expect((await send(path,{Host:'localhost:1'})).status).toBe(403);
  }
  expect(calls).toBe(initial);
  const origin='http://127.0.0.1:'+port;
  expect((await send('/api/health',{Origin:origin})).status).toBe(200);
  expect(JSON.parse((await send('/client-config.json')).body)).toEqual({mode:'local',analysis:'device'});
  expect(calls).toBe(initial+1);
});
test('the asset manifest limits public files even if private files are in the build folder',async()=>{
  expect((await send('/'+asset+'?foo=1')).body).toBe('// public');
  expect((await send('/'+asset,{},'HEAD')).body).toBe('');
  for(const [path,type,body] of [[glass,'image/webp','glass'],[icon,'image/svg+xml','<svg/>']] as const){
    const image=await send('/'+path);
    expect([image.status,image.headers['content-type'],image.body]).toEqual([200,type,body]);
  }
  expect((await send('/',{},'POST')).status).toBe(405);
  for(const path of ['/.env','/assets.json','/unlisted-QW8D5X6C.js','/assets/../.env','/../.env','/%2e%2e/.env','/local','/invite/token','/index.html.js','/evidence/other.jpg']){
    const res=await send(path);
    expect(res.status).toBe(404);
    expect(res.body).toBe('');
  }
});
test('an address that does not exist shows the page with status 404',async()=>{
  const typed={...nav,'Sec-Fetch-Site':'none'};
  const res=await send('/plann',typed);
  expect([res.status,res.headers['content-type'],res.body]).toEqual([404,'text/html; charset=utf-8','<main>Local</main>']);
  expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  expect((await send('/plann',nav)).status).toBe(403);
});
test('JSON limits reject invalid and oversized requests before routing, including image limits',async()=>{
  const content={'Content-Type':'application/json; charset=utf-8'};
  const initial=calls;
  expect((await send('/api/plans',{},'POST','{}')).status).toBe(415);
  for(const raw of ['{"constructor":1}','{"field":{"__proto__":{}}}','{']){
    expect((await send('/api/plans',content,'POST',raw)).status).toBe(400);
  }
  for(const [path,limit] of [['/api/plans',350000],['/api/vision',1450000],['/api/local-ocr',8400000]] as const){
    expect((await send(path,content,'POST','"'+ 'x'.repeat(limit-1)+'"')).status).toBe(413);
  }
  expect(calls).toBe(initial);
  expect((await send('/api/plans',content,'POST','{}')).status).toBe(200);
  expect(calls).toBe(initial+1);
});
// The server without a web page (npm run serve). Like the real API it knows no HEAD requests.
async function alone(run:(port:number,answered:()=>number)=>Promise<void>){
  let answers=0;
  const other=httpServer(async({method})=>{answers++;return {status:method==='HEAD'?404:200,data:{ok:true}}});
  other.listen(0,'127.0.0.1');
  await once(other,'listening');
  try{await run((other.address() as import('node:net').AddressInfo).port,()=>answers)}
  finally{other.close()}
}
test('HEAD gives the status and headers of GET without the content',async()=>{
  await alone(async own=>{
    const [full,short]=[await send('/api/health',{},'GET','',own),await send('/api/health',{},'HEAD','',own)];
    expect(short.status).toBe(200);
    expect(short.body).toBe('');
    expect(short.headers['content-type']).toBe(full.headers['content-type']);
  });
});
test('the server without a web page refuses other websites and other host names too',async()=>{
  await alone(async(own,answered)=>{
    const post=(headers:Record<string,string>)=>send('/api/demos',headers,'POST','',own);
    const refused:Record<string,string>[]=[
      {Origin:'https://foreign.invalid'},{Origin:'null'},{Origin:'http://127.0.0.1:'+(own+1)},
      {Host:'foreign.invalid:'+own},{Host:'127.0.0.1'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'},
    ];
    for(const headers of refused){
      const res=await post(headers);
      expect(res.status).toBe(403);
      expect(JSON.parse(res.body)).toEqual({error:'not_permitted'});
    }
    expect((await send('/api/health',{Host:'foreign.invalid:'+own},'GET','',own)).status).toBe(403);
    expect(answered()).toBe(0);
    // Command-line clients send no origin. A typed address sends "none".
    const accepted:Record<string,string>[]=[
      {},{Host:'localhost:'+own},{Origin:'http://127.0.0.1:'+own},{'Sec-Fetch-Site':'none'},
    ];
    for(const headers of accepted) expect((await post(headers)).status).toBe(200);
    expect(answered()).toBe(4);
  });
});
