// Writes web/blank.ts: the untouched sample trip. While a trip is loading, its page is laid out with this one and all words stay hidden.
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createApi } from '../src/server/api.js';
import { token } from '../src/server/auth.js';
import { database } from '../src/server/db.js';
import { httpServer } from '../src/server/http.js';
import { webSite } from '../src/server/site.js';

const db=await database(),server=httpServer(createApi(db,{secret:token(),publicDemo:true}),webSite({mode:'public'}));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
const call=async(path:string,bearer?:string,body?:unknown)=>(await fetch(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,...(body?{'Content-Type':'application/json'}:{}),...(bearer?{Authorization:'Bearer '+bearer}:{})},body:body?JSON.stringify(body):undefined})).json();
const session=await call('/api/demos',undefined,{}) as {token:string};
const list=await call('/api/plans',session.token) as {id:string}[];
const data=await call('/api/plans/'+list[0]!.id,session.token) as {plan:{id:string}};
const hotel=await call('/api/replay/hotel') as {recording:{spans:unknown[]}};
data.plan.id='blank';
hotel.recording.spans=[];
await writeFile('web/blank.ts',`// Written by "npm run blank". While a trip is loading, its page is laid out with this sample and all words stay hidden.
import type { Hotel,Snapshot } from './api.js';
export const blank=${JSON.stringify({data,hotel})} as unknown as {data:Snapshot;hotel:Hotel};
`);
server.close();
process.exit(0);
