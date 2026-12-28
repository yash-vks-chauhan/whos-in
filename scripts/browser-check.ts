// Exercise the built site in a disposable browser with an isolated database.
// No .env, cloud provider, system clipboard, real contact or existing profile.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import puppeteer, { type Browser,type ElementHandle,type Page } from 'puppeteer';
import type { AxeResults } from 'axe-core';
import { database } from '../src/server/db.js';
import { createApi } from '../src/server/api.js';
import { webSite } from '../src/server/site.js';
import { token } from '../src/server/auth.js';
import { httpServer } from '../src/server/http.js';
import type { Provider } from '../src/contracts.js';
import type { Plan } from '../src/domain/plan.js';
import { ollamaProvider } from '../src/providers.js';

process.umask(0o077);
const executablePath=[process.env.WHOS_CHROME_PATH,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Chromium.app/Contents/MacOS/Chromium','/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(f=>f&&existsSync(f));
if(!executablePath)throw Error('Install Chrome or set WHOS_CHROME_PATH.');
const folder='output/playwright';
mkdirSync(folder,{recursive:true});
const capture=process.argv.includes('--screenshots');
const realLocal=process.argv.includes('--local-model');
const axeSource=readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8');
let liveCalls=0;
const fixture:Provider={
  name:'ollama',model:'browser-fixture',
  async complete({history}){
    liveCalls++;
    return {
      model:'browser-fixture',usage:{input:10,output:6},
      calls:history.length?[]:[{name:'retrieve_evidence',id:'one',args:{}}],
      text:history.length?JSON.stringify({activities:[],updates:[]}):'',
    };
  },
};
const db=await database();
const local=httpServer(createApi(db,{secret:token(),localSandbox:true,provider:realLocal?ollamaProvider('qwen3.5:4b',true,'cpu'):fixture}),webSite({mode:'local',analysis:'device'}));
const demo=httpServer(createApi(db,{secret:token(),publicDemo:true}),webSite({mode:'public'}));
// A second public example with counters of its own, so that its limit can be reached.
const limits=httpServer(createApi(db,{secret:token(),publicDemo:true}),webSite({mode:'public'}));
const waiting=httpServer(createApi(db,{secret:token(),publicDemo:true}),webSite({mode:'public'}));
let simulatedCode='';
const connected=httpServer(createApi(db,{secret:token(),sender:async(address,code)=>{
  assert.equal(address,'planner@example.invalid');
  simulatedCode=code;
}}),webSite({mode:'connected',email:true}));
const listen=async(server:typeof local)=>{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  if(!address||typeof address==='string')throw Error('No test server.');
  return 'http://127.0.0.1:'+address.port;
};
const start=()=>puppeteer.launch({executablePath,headless:true,defaultViewport:{width:1440,height:1000},args:['--disable-background-networking']});
// Two browsers work at the same time: one takes the usual way through the site, the other what is unusual.
const [browser,second]=await Promise.all([start(),start()]);
type Track={browser:Browser;stage:string;action:string};
const usual:Track={browser,stage:'Start',action:''},unlike:Track={browser:second,stage:'Start',action:''};
let checked=0;
const violations:string[]=[],browserErrors:string[]=[];
const began=performance.now(),seconds=()=>Math.round((performance.now()-began)/1000)+' s';
const goes=(track:Track)=>(stage:string)=>{track.stage=stage;console.log(seconds()+': checking '+stage)};
const cleanText=(v:string)=>v.replace(/\s+/g,' ').trim();
/** Waits for the fonts, for a page that is still turning and for windows that are still moving. */
async function settled(page:Page){
  // A click during a page turn lands on the picture of the old page.
  await page.waitForFunction(()=>!CSS.supports('selector(:active-view-transition)')||!document.documentElement.matches(':active-view-transition'));
  await page.evaluate(async()=>{await document.fonts.ready});
  // The opening, the lines of a page that comes, and a marble that rolls along a button or an answer.
  await page.waitForFunction(()=>!document.querySelector('.spl,.wt[data-live]:not(:has(.wt-fail)),.wt-open,.wb-lane,.spoken'));
  // Nothing is drawn inside a closed "details", so Chrome never reports the end of a colour change there.
  // The accessibility check starts such a change by asking for the styles. Only what is drawn has to come to rest.
  await page.waitForFunction(()=>document.getAnimations().every(a=>{
    const target=(a.effect as KeyframeEffect|null)?.target;
    return !Number.isFinite(a.effect?.getTiming().iterations)||a.playState==='finished'||a.playState==='idle'||!target?.checkVisibility();
  })).catch(()=>{throw Error('Something still moves on the page and does not stop.')});
}
async function screen(page:Page,name:string){
  await settled(page);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflows at '+name);
  const clipped=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>('dialog[open],.panel-title,.actions,.page-head,.do,.do-row,.row,.acts,.bill,.chg-side,.chg-from,.dec-list>li,.wi-pop.is-card,.fr-head,.fr-do,.fr-code,.fr-sect,.imp-pane,.imp-more,.t-top,.t-tabs')).filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>{
    // Also names the innermost part that sticks out.
    const edge=el.getBoundingClientRect().right,out=[...el.querySelectorAll<HTMLElement>('*')].filter(x=>x.getBoundingClientRect().right>edge+1).at(-1);
    return el.className+(out?' ('+out.tagName.toLowerCase()+'.'+out.className+')':'');
  }));
  assert.deepEqual(clipped,[],name+' has clipped controls: '+clipped.join(', '));
  if(capture)await page.screenshot({path:join(folder,name+'.png') as `${string}.png`,fullPage:!name.endsWith('-viewport')});
  checked++;
}
async function audit(page:Page,name:string){
  // Words that still fade in have no contrast yet.
  await settled(page);
  const result=await page.evaluate(async()=>{
    const axe=(window as unknown as {axe:{run:(options:object)=>Promise<AxeResults>}}).axe;
    const report=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
    return report.violations.map(v=>v.id+' '+v.nodes.map(n=>n.target.join(' ')).slice(0,3).join(', '));
  });
  for(const v of result)violations.push(name+' '+v);
}
async function makePage(origin:string,track=usual,opens=false){
  const p=await track.browser.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror',()=>browserErrors.push(track.stage+': page exception'));
  p.on('console',msg=>{if(msg.type()==='error'&&!/Failed to load resource/.test(msg.text()))browserErrors.push(track.stage+': console error')});
  p.on('request',req=>{if(!(req.url().startsWith(origin+'/')||req.url().startsWith('data:')))browserErrors.push(track.stage+': external request')});
  await p.evaluateOnNewDocument(axeSource);
  // The opening plays once in each visit. It has a check of its own.
  if(!opens)await p.evaluateOnNewDocument(()=>{try{sessionStorage.setItem('whos-in:opened','1')}catch{ /* not on this page */ }});
  return p;
}
function controls(page:Page,track=usual){
  const visible=(text:string)=>{track.action='visible '+text;return page.waitForFunction(q=>(!document.querySelector('main>[inert]')||!!document.querySelector('.wt-fail'))&&(document.querySelector<HTMLElement>('dialog[open]')??document.body).innerText.replace(/\s+/g,' ').includes(q),{},cleanText(text))};
  const absent=(text:string)=>{track.action='absent '+text;return page.waitForFunction(q=>!document.body.innerText.replace(/\s+/g,' ').includes(q),{},cleanText(text))};
  const press=async(action:string,name:string,index:number,exact:boolean,tag:'button'|'a'='button')=>{
    track.action=action+' '+name;
    for(;;){
      const ref=await page.waitForFunction((q,n,exact,tag)=>{
        const root=document.querySelector('dialog[open]')??document;
        return [...root.querySelectorAll<HTMLButtonElement|HTMLAnchorElement>(tag)].filter(b=>b.checkVisibility({visibilityProperty:true})&&!('disabled' in b&&b.disabled)&&
          (exact?(b.getAttribute('aria-label')||b.innerText).replace(/\s+/g,' ').trim()===q:b.innerText.includes(q)))[n]??false;
      },{},name,index,exact,tag);
      const button=ref.asElement() as ElementHandle<HTMLElement>;
      await settled(page);
      // The page can replace a button while its window is still opening.
      const there=await button.evaluate(b=>b.isConnected);
      if(there){
        // The bar at the bottom of a phone can lie over a button, so scroll to it first like a person does.
        await button.evaluate(b=>{
          const {left,top,width,height}=b.getBoundingClientRect(),on=document.elementFromPoint(left+width/2,top+height/2);
          if(!on||!b.contains(on))b.scrollIntoView({block:'center',behavior:'instant'});
        });
        await button.click();
      }
      await ref.dispose();
      if(there)return;
    }
  };
  const click=(name:string,index=0)=>press('click',name,index,true);
  const link=(name:string,index=0)=>press('link',name,index,true,'a');
  const row=(text:string)=>press('row',text,0,false);
  const theme=async(name:string)=>{
    track.action='theme '+name;
    await page.click('.wi-theme .wi-drop-btn');await click(name);
    await page.waitForFunction(q=>document.querySelector('.app')?.getAttribute('data-theme')===q,{},name.split(' ')[0]!.toLowerCase());
    await page.waitForFunction(()=>!document.querySelector('.wi-theme [data-open=true],.wi-under'));
  };
  const fill=async(selector:string,value:string)=>{
    track.action='fill '+selector;
    const input=await page.waitForSelector(selector,{visible:true});
    assert(input);
    await settled(page);
    await input.click({count:3});
    await page.keyboard.press('Backspace');
    await page.keyboard.type(value);
  };
  const select=async(selector:string,value:string)=>{await page.waitForSelector(selector,{visible:true});await page.select(selector,value)};
  const close=async()=>{await click('Close');await page.waitForSelector('dialog[open]',{hidden:true})};
  const tripMenu=async()=>{
    track.action='trip menu';
    await page.waitForSelector('dialog[open]',{hidden:true});await settled(page);
    await page.click('.wi-trip .wi-drop-btn');await page.waitForSelector('.wi-trip a[href="/import"]',{visible:true});
  };
  return {visible,absent,click,link,theme,fill,row,select,close,tripMenu};
}

const pause=(ms:number)=>new Promise(done=>setTimeout(done,ms));
/** A finger on the glass. The page sees touch, not a mouse. */
async function finger(page:Page,selector:string,dx:number,dy:number,hold=0){
  const box=await page.$eval(selector,el=>{const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}});
  await page.touchscreen.touchStart(box.x,box.y);
  for(let i=1;i<=8&&(dx||dy);i++){await page.touchscreen.touchMove(box.x+dx*i/8,box.y+dy*i/8);await pause(16)}
  if(hold)await pause(hold);
  await page.touchscreen.touchEnd();
}
type Unusual={name:string;title:string;people:string[];things:[string,string][];bills:[string,string,number][];says:Record<'plan'|'change'|'costs'|'decisions',string>;asks?:[string,string][]};
/** Trips that look nothing like the sample, and what each page has to say about them. */
const unusual:Unusual[]=[
  {name:'one-person',title:'Just me',people:['Sam'],things:[['Train to Pune','2027-02-05']],bills:[['Train ticket','EUR',4250]],
    says:{plan:'Sam is even',change:'Nothing is waiting.',costs:'€42.50 agreed',decisions:'Nothing is waiting.'},asks:[['What if Sam skips Train to Pune?','Then nobody is left to share the Train ticket.']]},
  // Farah has not answered, Hana is not going but has a share, and Ines said maybe.
  {name:'twelve-people',title:'Office trip to the hills',people:['Aarav','Bela','Chen','Dina','Emil','Farah','Goran','Hana','Ines','Jonas','Kavya','Lena'],
    things:[['Bus','2027-03-05'],['Lodge','2027-03-05'],['Long walk','2027-03-06'],['Dinner','2027-03-06']],bills:[['Bus','USD',100000],['Lodge','USD',240000]],
    says:{plan:'Hana is not going to Bus but still pays $83.33.',change:'No change is waiting.',costs:'$3,400 agreed',decisions:'No change is waiting. The plan has six other things to look at.'},
    asks:[['Who is coming?','Ines Maybe'],['Who owes what?','owe $2,833.32 in all.']]},
  {name:'long-names',title:'The very long weekend of the Featherstonehaugh and Konstantinopolska families in Thiruvananthapuram',
    people:['Maximiliana Konstantinopolska-Featherstonehaugh','Wolfeschlegelsteinhausenbergerdorffwelchevoralternwaren','Venkatanarasimharajuvaripeta','Al'],
    things:[['Dinner at the restaurant with the unusually long name by the river','2027-04-09'],['Donaudampfschifffahrtsgesellschaftskapitaen','2027-04-10']],bills:[['Dinner at the restaurant with the unusually long name','INR',1234567890]],
    says:{plan:'Everything is agreed. Nothing needs you.',change:'Nothing is waiting.',costs:'₹1,23,45,678.90 agreed',decisions:'Nothing is waiting.'},asks:[['Who owes what?','₹92,59,259.17'],['What if Al skips Friday?','Put Al back']]},
  {name:'two-currencies',title:'Tokyo',people:['Mina','Leo','Omar'],things:[['Hotel','2027-05-01'],['Flight','2027-05-01']],bills:[['Hotel','JPY',90000],['Flight','EUR',120050]],
    says:{plan:'€800.33',change:'Nothing is waiting.',costs:'¥90,000 + €1,200.50 agreed',decisions:'Nothing is waiting.'},asks:[['What if Mina skips Hotel?','Leo and Omar would each pay ¥15,000 more.']]},
  {name:'no-bills',title:'Picnic',people:['Mina','Leo','Omar'],things:[['Park','2027-05-08']],bills:[],
    says:{plan:'No bills yet. Nobody owes anything.',change:'Nothing is waiting.',costs:'Add the first bill to see who owes what.',decisions:'Nothing is waiting.'},asks:[['What if Mina skips Park?','Leo and Omar would still go.']]},
  {name:'empty-trip',title:'Nothing yet',people:[],things:[],bills:[],
    says:{plan:'Add the people first.',change:'Nothing is waiting.',costs:'No bills yet',decisions:'Nothing is waiting.'}},
];
const open=makePage,use=controls;
/** What a page shows while it waits, and how the website and the app open. "--loading" checks only this. */
async function loading(publicOrigin:string,track:Track){
  const go=goes(track),makePage=(origin:string,opens=false)=>open(origin,track,opens),controls=(page:Page)=>use(page,track);
  go('pages that wait');
  const slow=await makePage(publicOrigin),s=controls(slow);
  await slow.setViewport({width:1440,height:900});await slow.setRequestInterception(true);
  let wait=0,fail=false;
  slow.on('request',r=>{if(!r.url().includes('/api/')&&!r.url().endsWith('client-config.json')){void r.continue();return}setTimeout(()=>void(fail?r.abort():r.continue()).catch(()=>{}),wait)});
  await slow.goto(publicOrigin);await s.visible('Open the sample trip');wait=700;
  // The page stands at once with a line for each block of words. Nobody can press or hear what is not there yet.
  const waits=(kind:string)=>slow.waitForFunction(kind=>{
    const main=document.querySelector('main')!;
    return main.getAttribute('aria-busy')==='true'&&main.querySelectorAll('.wt-lo path').length>5&&main.querySelector('p[role=status]')?.textContent==='Loading Goa weekend'&&
      [...main.children].every(el=>el.classList.contains('wt')||el.hasAttribute('inert'))&&document.querySelector('.wi-nav [aria-current]')?.textContent===kind&&
      [...main.querySelectorAll<HTMLElement>('h1,.do .h2')].every(el=>kind==='Decisions'||el.style.clipPath!=='');
  },{},kind);
  await s.link('Open the sample trip');await waits('Plan');await s.visible('Review the change');await settled(slow);
  assert.equal(await slow.evaluate(()=>document.querySelectorAll('main [inert],main .wt-e,.wt-lines').length+[...document.querySelectorAll<HTMLElement>('main *')].filter(el=>el.style.clipPath&&el.style.clipPath!=='none').length),0,'Something of the waiting stayed on the page');
  await slow.reload();await waits('Plan');await s.visible('Review the change');
  await slow.goto(publicOrigin+'/costs');await waits('Costs');await s.visible('₹7,200 agreed');
  await slow.goto(publicOrigin+'/decisions');await waits('Decisions');await s.visible('One change from the chat is waiting for you.');
  // A long wait gets words, and then a way out: the last state of this tab.
  wait=11500;await slow.goto(publicOrigin+'/plan');await slow.waitForFunction(()=>document.querySelector('.wt-cap')?.textContent==='Still fetching Goa weekend.');
  await slow.waitForFunction(()=>document.querySelector('.wt-cap')?.textContent==='Slower than usual.See the last copy');
  await slow.evaluate(()=>document.querySelector<HTMLButtonElement>('.wt-cap button')!.click());wait=0;await s.visible('Review the change');await settled(slow);
  // Without a connection the last copy stands, and the page says so. Without a copy it says that it did not load.
  fail=true;await slow.reload();await s.visible('Review the change');await s.visible('You are offline. Last saved');
  fail=false;await slow.evaluate(()=>window.dispatchEvent(new Event('online')));await s.visible('Up to date again');await s.absent('You are offline');
  fail=true;await slow.evaluate(()=>sessionStorage.removeItem('whos-in:copy'));await slow.reload();await slow.waitForFunction(()=>(document.querySelector('.wt-fail [class=btn]') as HTMLElement|null)?.style.clipPath==='none');
  await s.visible('The plan did not load.');await s.visible('Nothing in the plan has changed.');await screen(slow,'not-loaded');await audit(slow,'not loaded');
  fail=false;await slow.evaluate(()=>document.querySelector<HTMLButtonElement>('.wt-fail button')!.click());await s.visible('Review the change');await settled(slow);
  await slow.close();

  go('the openings');
  for(const [name,width,height] of [['computer',1440,900],['phone',390,844]] as const){
    const first=await makePage(publicOrigin,true),f=controls(first);
    await first.setViewport({width,height,isMobile:width<700,hasTouch:width<700});
    await first.goto(publicOrigin);await first.waitForSelector('.spl.is-lit');
    assert.equal(await first.$eval('.spl',el=>(el as HTMLElement).dataset.way),width<700?'in':'out',name+' opens the wrong way');
    const from=performance.now();await first.keyboard.press('Space');await first.waitForFunction(()=>!document.querySelector('.spl'));
    assert(performance.now()-from<3600,'A key does not make the opening faster');await f.visible('Open the sample trip');
    assert.equal(await first.evaluate(()=>window.scrollY),0,'A key scrolls the page behind the opening');
    // The words that came in stay. Their older entrance used to start again after a second.
    await pause(700);
    for(let i=0;i<8;i++){await pause(150);assert(await first.evaluate(()=>[...document.querySelectorAll('.fl-lede,.fl-cue,.ph-low>*')].every(el=>getComputedStyle(el).opacity==='1'||!el.checkVisibility())),name+': words of the first screen vanish after the opening')}
    await first.reload();await f.visible('Open the sample trip');assert(!await first.$('.spl'),'The website opens a second time');await first.close();
    const app=await makePage(publicOrigin,true),a=controls(app);
    await app.setViewport({width,height,isMobile:width<700,hasTouch:width<700});
    await app.goto(publicOrigin+'/plan');await app.waitForSelector('.wt-open');await a.visible('Review the change');await app.waitForFunction(()=>!document.querySelector('.wt-open'));
    await app.reload();await a.visible('Review the change');assert(!await app.$('.wt-open'),'The app opens a second time');await app.close();
  }
  // Who asks for less motion gets the page and nothing before it.
  const calm=await makePage(publicOrigin,true),q=controls(calm);
  await calm.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await calm.goto(publicOrigin);await q.visible('Open the sample trip');assert(!await calm.$('.spl'),'The opening ignores the wish for less motion');
  await q.link('Open the sample trip');await q.visible('Review the change');await q.link('Costs');await q.visible('₹7,200 agreed');assert(!await calm.$('.wt-open'));await calm.close();
}
/** What the usual way through the site does not meet: gestures, odd trips, no WebGL, a bad connection and the limits. */
async function extras(origin:string,publicOrigin:string){
  const track=unlike,go=goes(track),makePage=(origin:string,opens=false)=>open(origin,track,opens),controls=(page:Page)=>use(page,track);
  go('a swipe, a press and hold, and a marble pulled out of the glass');
  const phone=await makePage(origin);
  await phone.setViewport({width:390,height:844,hasTouch:true,isMobile:true});
  await phone.goto(origin);
  await controls(phone).visible('Open the sample trip');
  const to=async(top:number)=>{do{await phone.evaluate(top=>window.scrollTo({top,behavior:'instant'}),top);await pause(700)}while(await phone.evaluate(top=>Math.abs(scrollY-top)>5,top))};
  const words=(selector:string,text:string)=>{track.action='wait for '+text;return phone.waitForFunction((q,text)=>document.querySelector<HTMLElement>(q)?.innerText.includes(text),{},selector,text)};
  await to(5000);await words('.ph-turn','Friday hotel');
  await finger(phone,'.ph-hands',-30,0,300);await pause(400);await words('.ph-turn','Friday hotel');
  await finger(phone,'.ph-hands',-150,0);await words('.ph-turn','Saturday hotel');
  await pause(400);await finger(phone,'.ph-hands',150,0);await words('.ph-turn','Friday hotel');
  await to(3700);
  await finger(phone,'.ph-hold button',0,0,300);await pause(500);await words('.ph-hold','Press and hold to say yes.');
  await finger(phone,'.ph-hold button',0,0,1200);await words('.ph-hold','Neha said yes');
  await phone.close();
  const page=await makePage(origin),c=controls(page);
  for(const [w,h,x,y,X] of [[1440,900,1290,340,1435],[390,844,290,270,385]] as const){
    await page.setViewport({width:w,height:h});await page.goto(origin+'/ask');await c.visible('Ask the trip');await page.waitForSelector('.ag-glass.is-drawn canvas,.is-drawn canvas');await pause(900);
    // A small pull goes back. A long one takes Neha out.
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+20,y,{steps:4});await page.mouse.up();await pause(400);await c.visible('Ask the trip');
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(X,120,{steps:12});await page.mouse.up();
    await c.visible('What if Neha skips Friday?');await c.visible('Aman, Priya and Rahul would each pay ₹500 more.');await c.visible('Only a try. Nothing is saved.');
    await screen(page,'pulled-'+w+'-viewport');
  }

  go('trips that look nothing like the sample');
  await page.setViewport({width:1440,height:900});await page.goto(origin+'/plan');await c.visible('Goa weekend');
  // The marbles stay when the window crosses the width of a phone.
  for(const w of [390,1440,700,1440]){await page.setViewport({width:w,height:900});await pause(250);await page.waitForSelector('.table-top .wi-stage.is-drawn')}
  for(const u of unusual){
    const id=await page.evaluate(async(u)=>{
      const me=JSON.parse(sessionStorage.getItem('whos-in:organizer')!) as {id:string;token:string};
      const saved=await fetch('/api/plans',{method:'POST',headers:{Authorization:'Bearer '+me.token,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({title:u.title,zone:'Asia/Kolkata',participants:u.people.map((name,i)=>({id:'p'+i,name})),activities:u.things.map(([title,date],i)=>({id:'a'+i,title,date}))})});
      if(!saved.ok)throw Error('No trip: '+saved.status);
      const {id}=await saved.json() as {id:string};
      sessionStorage.setItem('whos-in:organizer',JSON.stringify({...me,id}));
      return id;
    },u);
    const row=await db.transaction(sql=>sql.one<{state:Plan}>('select state from whos.plans where id=$1',[id])),state=row!.state;
    for(const a of Object.values(state.activities))u.people.forEach((_,i)=>{if(i!==5)a.attendance['p'+i]={status:i===7?'cancelled':i===8?'tentative':'confirmed',actor:'organizer',sources:[]}});
    u.bills.forEach(([title,currency,total],b)=>{
      const n=u.people.length,each=Math.floor(total/n);
      state.expenses['b'+b]={id:'b'+b,activity:'a'+b,title,currency,payer:'p'+b%n,version:1,total,shares:Object.fromEntries(u.people.map((_,i)=>['p'+i,each+(i<total-each*n?1:0)])),sources:[]};
    });
    await db.transaction(sql=>sql.rows('update whos.plans set state=$2::jsonb where id=$1',[id,JSON.stringify(state)]));
    const show=async(path:string,name:string,text?:string)=>{
      // Only the part behind "#" can differ, and then the browser would not load the page again.
      await page.goto('about:blank');await page.goto(origin+path);await page.waitForSelector('.wi-bar.is-app');
      if(text)await c.visible(text);
      // Each page is seen in the size that is open first, and then in the other one.
      const sizes=[[1440,900],[360,780]] as const;
      for(const [width,height] of page.viewport()!.width>1000?sizes:[...sizes].reverse()){await page.setViewport({width,height});await screen(page,u.name+'-'+name+'-'+width)}
    };
    for(const [name,text] of Object.entries(u.says))await show('/'+name,name,text);
    if(u.name!=='two-currencies'&&u.name!=='no-bills')await show('/import','import');
    if(u.name==='empty-trip')await audit(page,u.name+' import');
    const ask=async(question:string,answer:string)=>{await c.fill('.wi-dock.is-ask input',question);await page.keyboard.press('Enter');await c.visible(answer);await screen(page,u.name+'-answer-viewport')};
    if(u.people.length)await show('/ask','ask');
    for(const [question,answer] of u.asks??[])await ask(question,answer);
    if(u.name==='twelve-people'||u.name==='long-names'){
      await show('/change#reply.a0.p1.cancelled','change-one');await audit(page,u.name+' change');
      await page.setViewport({width:1440,height:900});await c.click('Create the change');await c.visible('First, is');await c.click('Not going');await c.visible('Waiting for');
      await screen(page,u.name+'-waits');await page.setViewport({width:360,height:780});await screen(page,u.name+'-waits-360');
      for(const name of ['plan','costs','decisions']){await show('/'+name,name+'-waits');await audit(page,u.name+' '+name)}
      await c.visible('is waiting');await c.absent('Nothing is waiting');
    }
  }
  await page.close();

  go('a browser without WebGL');
  const plainGlass=await makePage(origin),g=controls(plainGlass);
  await plainGlass.evaluateOnNewDocument(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,kind:string,...rest:unknown[]){return /webgl/.test(kind)?null:(get as (...a:unknown[])=>unknown).call(this,kind,...rest)} as typeof get;
  });
  // The words that lie on marbles have to be readable without them.
  await plainGlass.setViewport({width:1440,height:900});await plainGlass.goto(origin);await g.visible('Open the sample trip');
  await plainGlass.evaluate(()=>window.scrollTo({top:.15*(document.documentElement.scrollHeight-innerHeight),behavior:'instant'}));
  await plainGlass.waitForFunction(()=>getComputedStyle(document.querySelector('.fl-tag')!).color===getComputedStyle(document.querySelector('.film')!).color);
  for(const [w,h] of [[1440,900],[390,844]] as const){
    await plainGlass.setViewport({width:w,height:h});
    await plainGlass.goto(origin+'/plan');await g.visible('Review the change');await plainGlass.waitForSelector('.table-top .no-glass');
    await g.click('Neha is in for the Friday hotel');await g.visible('Without Neha, the Friday hotel is ₹2,000 each, not ₹1,500.');
    await plainGlass.waitForFunction(()=>[...document.querySelectorAll('.table-top .bd-cell')].every(b=>b.classList.contains('is-out')===(getComputedStyle(b).backgroundImage==='none')));
    await screen(plainGlass,'plain-plan-'+w);
    await g.link('Ask');await g.visible('Who owes what?');await g.row('Who owes what?');await g.visible('Aman, Neha and Priya owe');await screen(plainGlass,'plain-ask-'+w+'-viewport');
    await plainGlass.goto(origin+'/signin');await g.visible('Send the code');await screen(plainGlass,'plain-signin-'+w+'-viewport');
  }
  await plainGlass.close();

  go('many page changes leave nothing behind');
  const long=await makePage(origin),m=controls(long);
  await long.evaluateOnNewDocument(()=>{
    const made:WeakRef<object>[]=[],known=new WeakSet<object>(),get=HTMLCanvasElement.prototype.getContext;
    (window as unknown as {made:WeakRef<object>[]}).made=made;
    HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,...rest:unknown[]){
      if(!known.has(this)){known.add(this);made.push(new WeakRef(this))}
      return (get as (...a:unknown[])=>unknown).apply(this,rest);
    } as typeof get;
  });
  await long.setViewport({width:1440,height:900});await long.goto(origin);await m.visible('Open the sample trip');
  const cdp=await long.createCDPSession();
  const left:{nodes:number;listeners:number;canvases:number}[]=[];
  for(let round=0;round<3;round++){
    await m.link('Open the sample trip');await m.visible('Review the change');
    await m.link('Costs');await m.visible('₹7,200 agreed');await m.link('Decisions');await m.visible('One change from the chat is waiting for you.');
    await m.link('Ask');await m.visible('Who owes what?');await m.link('Plan');await m.visible('Review the change');await m.link('Review the change');await m.visible('Create the change');
    await m.link('Who’s In?, home');await m.visible('Open the sample trip');await settled(long);
    for(let i=0;i<3;i++){await cdp.send('HeapProfiler.collectGarbage');await pause(150)}
    const {Nodes=0,JSEventListeners=0}=await long.metrics();
    left.push({nodes:Nodes,listeners:JSEventListeners,canvases:await long.evaluate(()=>(window as unknown as {made:WeakRef<object>[]}).made.filter(r=>r.deref()).length)});
  }
  // The first round can still build what the next ones share.
  const [,second,third]=left as [unknown,typeof left[number],typeof left[number]];
  track.action='kept after each round: '+JSON.stringify(left);
  assert(third.nodes<=second.nodes+60&&third.listeners<=second.listeners+8&&third.canvases<=second.canvases+1,'Pages that closed are still kept');
  await long.close();

  go('a slow connection');
  const slow=await makePage(publicOrigin),s=controls(slow);
  await slow.setViewport({width:1440,height:900});await slow.setRequestInterception(true);
  let wait=0,fail=false;
  slow.on('request',r=>{if(!r.url().includes('/api/')&&!r.url().endsWith('client-config.json')){void r.continue();return}setTimeout(()=>void(fail?r.abort():r.continue()),wait)});
  await slow.goto(publicOrigin);await s.visible('Open the sample trip');wait=700;
  await s.link('Open the sample trip');await s.visible('Review the change');
  // Without a connection every action says so, and can be tried again.
  const offline='Could not reach the planner.';
  wait=0;fail=true;await s.link('Ask');await s.visible('Who owes what?');await s.row('Who owes what?');await s.visible(offline);
  fail=false;await s.click('Try again');await s.visible('Aman, Neha and Priya owe');
  await s.link('Plan');await s.link('Review the change');await s.visible('Create the change');
  await slow.waitForFunction(()=>document.querySelector<HTMLButtonElement>('.do>.btn')?.disabled===false);await slow.waitForNetworkIdle({idleTime:300});
  fail=true;await s.click('Create the change');await s.visible(offline);await s.absent('First, is Aman');
  fail=false;await s.click('Create the change');await s.visible('First, is Aman not going on Friday?');

  go('too many new sample trips');
  const limit='Too many requests. Wait a minute before trying again.';
  // The server counts by the minute. All of this has to happen in one of them.
  const rest=60000-Date.now()%60000;if(rest<25000)await pause(rest);
  assert(await slow.evaluate(async()=>{sessionStorage.clear();for(let i=0;i<9;i++)if((await fetch('/api/demos',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status===429)return true;return false}),'There is no limit on new sample trips');
  await slow.goto(publicOrigin);await s.link('Open the sample trip');await s.visible('The plan did not load.');await s.visible(limit);assert.equal(new URL(slow.url()).pathname,'/plan');
  await slow.goto(publicOrigin+'/plan');await s.visible('The plan did not load.');await s.visible(limit);await s.visible('Try again');await screen(slow,'too-many');await audit(slow,'too many trips');
  await slow.goto(publicOrigin+'/signin');await s.fill('#si-email','ravi@example.invalid');await s.click('Send the code');await s.click('Use it');await s.visible(limit);await screen(slow,'too-many-signin');
  await slow.close();
}

check:try{
  const origin=await listen(local),publicOrigin=await listen(demo),connectedOrigin=await listen(connected),otherDemo=await listen(limits),waitingDemo=await listen(waiting);
  let trouble:unknown;
  const beside=(process.argv.includes('--loading')?Promise.resolve():extras(origin,otherDemo)).then(()=>loading(waitingDemo,unlike)).catch(error=>{trouble=error??Error('Stopped')});
  if(process.argv.includes('--loading')){
    await beside;
    if(trouble)throw trouble;
    assert.deepEqual([...browserErrors,...violations],[]);
    console.log(seconds()+': the waiting and the openings are fine.');
    break check;
  }
  const track=usual,go=goes(track);
  const page=await makePage(origin);
  const {visible,absent,click,link,theme,fill,row,select,close,tripMenu}=controls(page);
  const resize=(width:number,height:number)=>page.setViewport({width,height});
  const at=(path:string)=>{track.action='address '+path;return page.waitForFunction(p=>location.pathname+location.hash===p,{},path)};
  /** Every theme on a computer, and the narrow widths of a phone. */
  const everywhere=async(name:string)=>{
    const now=page.viewport()!;
    await settled(page);
    for(const color of ['Dark','Sea glass','Light']){await theme(color);await screen(page,name+'-'+color.split(' ')[0]!.toLowerCase());await audit(page,name+' '+color)}
    for(const width of [390,360,320]){await resize(width,780);await screen(page,name+'-'+width)}
    await audit(page,name+' on a phone');await resize(now.width,now.height);
  };
  // The same organizer changes the plan on another device.
  const elsewhere=(operation:string,body:object)=>page.evaluate(async(operation,body)=>{
    const {id,token}=JSON.parse(sessionStorage.getItem('whos-in:organizer')!) as {id:string;token:string};
    const headers={Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()};
    const {plan}=await (await fetch('/api/plans/'+id,{headers})).json() as {plan:{revision:number}};
    const saved=await fetch('/api/plans/'+id+'/'+operation,{method:'POST',headers,body:JSON.stringify({revision:plan.revision,...body})});
    if(!saved.ok)throw Error('The other device got '+saved.status);
  },operation,body);
  go('website, three themes and widths');
  await page.goto(origin);
  await visible('A friend drops out in the group chat.');
  for(const name of ['Dark','Sea glass','Light']){
    await theme(name);await screen(page,'website-'+name.split(' ')[0]!.toLowerCase()+'-viewport');await audit(page,'website '+name);
  }
  await theme('Dark');await page.reload();
  await page.waitForFunction(()=>document.querySelector('.app')?.getAttribute('data-theme')==='dark');
  await theme('Light');
  // The whole story runs forwards and backwards with the scroll.
  for(const part of [.1,.25,.4,.55,.7,.85,1,.6,.3,0]){
    await page.evaluate(p=>window.scrollTo({top:p*(document.documentElement.scrollHeight-innerHeight),behavior:'instant'}),part);
    await new Promise(done=>setTimeout(done,250));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'The website overflows at '+part);
  }
  // The film holds a reader at each of its two big moments, so the way to the top can take more than one scroll.
  await page.waitForFunction(()=>{if(!scrollY)return true;window.scrollTo({top:0,behavior:'instant'});return false},{polling:500});
  for(const [w,h] of [[1024,768],[761,900],[760,900],[390,844],[360,740],[320,650]] as const){
    await resize(w,h);await visible('Open the sample trip');await screen(page,'website-'+w+'-viewport');
  }
  await resize(390,844);await audit(page,'website on a phone');
  await click('Menu');await visible('How it was tested');await screen(page,'website-menu-viewport');await audit(page,'website menu');
  await page.keyboard.press('Escape');await page.waitForSelector('.wi-swell',{hidden:true});
  go('sample sign-in, page changes and the Back button');
  await resize(1440,1000);await page.waitForSelector('.wi-bar a[href="/signin"]',{visible:true});
  await link('Sign in');await at('/signin');await visible('We’ll email you a code.');
  assert.equal(await page.title(),'Sign in · Who’s In?');
  assert(await page.evaluate(()=>document.activeElement?.classList.contains('app')),'The keyboard stays on the page that closed');
  await screen(page,'signin');await audit(page,'sign-in');
  await fill('#si-email','ravi');await click('Send the code');await visible('That address is not complete');
  await fill('#si-email','ravi@example.invalid');await click('Send the code');await visible('Sample, no email was sent.');
  await screen(page,'signin-code');await audit(page,'sign-in code');
  await fill('#si-code','111111');await visible('This code is wrong or too old.');
  await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('#si-code')?.value==='');
  await click('Use it');await visible('You’re in.');await visible('Goa weekend');
  await screen(page,'signin-done');await audit(page,'signed in');
  await link('Open Goa weekend');await at('/plan');await visible('Review the change');
  assert.equal(await page.title(),'Plan · Goa weekend · Who’s In?');
  await link('Costs');await at('/costs');await visible('₹7,200 agreed');
  await link('Decisions');await at('/decisions');await visible('One change from the chat is waiting for you.');
  await link('Ask');await at('/ask');await visible('Who owes what?');await everywhere('ask');
  await page.goBack();await at('/decisions');await visible('One change from the chat is waiting for you.');
  await page.goBack();await at('/costs');await visible('₹7,200 agreed');
  await page.goForward();await at('/decisions');await visible('One change from the chat is waiting for you.');
  assert.equal(await page.title(),'Decisions · Goa weekend · Who’s In?');
  go('the trip in three themes and every width');
  const tripPages=[['plan','Goa weekend'],['change','Ask Neha, Priya and Rahul?'],['costs','₹7,200 agreed'],['decisions','Three times yes: ₹2,000 each.']] as const;
  for(const [name,text] of tripPages){
    await resize(1440,1000);await page.goto(origin+'/'+name);await visible(text);
    for(const look of ['Dark','Sea glass','Light']){
      await theme(look);await screen(page,name+'-'+look.split(' ')[0]!.toLowerCase());await audit(page,name+' '+look);
    }
    for(const [w,h] of [[1280,800],[1024,768],[900,850],[820,1100],[721,920],[640,900],[430,932],[390,844],[375,812],[360,740],[320,650]] as const){
      await resize(w,h);await screen(page,name+'-'+w+'-viewport');
    }
    await resize(390,844);await audit(page,name+' on a phone');
  }
  go('board, list and the two small cards');
  await page.goto(origin+'/plan');await visible('Press a marble to see what it would cost everyone else.');
  const marble=(await page.$$('.table-top button'))[1]!;
  await marble.click();await visible('Without Neha, the Friday hotel is ₹2,000 each, not ₹1,500.');await click('Put everyone back');
  await visible('Press a marble to see what it would cost everyone else.');
  await click('List');await click('Aman, Friday hotel: going, with a change waiting');
  await visible('Neha, Priya and Rahul would each pay ₹500 more.');await screen(page,'reply-card-viewport');await audit(page,'reply card');
  await page.keyboard.press('Escape');await page.waitForSelector('.wi-pop.is-card',{hidden:true});
  track.action='the keyboard returns to the marble';
  await page.waitForFunction(q=>document.activeElement?.getAttribute('aria-label')===q,{},'Aman, Friday hotel: going, with a change waiting');
  await resize(1280,940);await row('Friday hotel');await visible('₹6,000, paid by Rahul');await settled(page);await audit(page,'plan card');
  await page.keyboard.press('Escape');await page.waitForSelector('.wi-pop.is-card',{hidden:true});await click('Board');
  go('source and Sentry spans');
  await resize(390,844);
  await click('Sample chat');await visible('Source conversation');
  await row('Inspect recorded Sentry trace');await visible('Model calls');
  await screen(page,'mobile-source-viewport');await close();
  go('price threshold, dependencies and split');
  const choose=async(option:string)=>{track.action='choose '+option;await settled(page);await page.$eval('.chg-more .wi-pick button',b=>b.scrollIntoView({block:'center',behavior:'instant'}));await page.click('.chg-more .wi-pick button');await row(option)};
  await link('Review the change');await at('/change');await visible('Ask Neha, Priya and Rahul?');
  await choose('Ask Priya');await visible('Priya is also asked to do check-in.');
  await choose('Keep Aman for now');await absent('Priya is also asked to do check-in.');
  await choose('Ask Priya');await visible('Priya must say yes to this too.');
  await fill('#price-slim','4500');await visible('Nobody pays more.');await visible('Approve it');
  await fill('#price-slim','4501');await visible('₹1,500.34');await visible('Create the change');
  await fill('#price-slim','0');await visible('Enter the total first.');
  assert.equal(await page.$eval('.dock .btn',b=>(b as HTMLButtonElement).disabled),true);
  await fill('#price-slim','6000');await visible('₹2,000');
  await screen(page,'mobile-change-viewport');await audit(page,'change with a job');
  await resize(1366,960);await screen(page,'change-viewport');
  await click('Create the change');await visible('First, is Aman not going on Friday?');await audit(page,'asked');
  await page.reload();await visible('First, is Aman not going on Friday?');
  await click('Still going');await visible('Nobody was asked. The shares stay the same.');await visible('Ask Neha, Priya and Rahul?');
  await click('Create the change');await visible('First, is Aman not going on Friday?');
  go('pending approvals cannot be replaced accidentally');
  // The same what-if leads to the request that is already open, not to a second one.
  await link('Ask');await at('/ask');await row('What if Aman comes Saturday');
  await link('Review the change');await at('/change');await visible('First, is Aman not going on Friday?');
  // Another change of the same bill says what it would replace.
  await page.goto(origin+'/change#reply.fri.neha.cancelled');await visible('Neha is not going to the Friday hotel.');
  await visible('This replaces the request that is still open.');
  // The window for amounts by hand asks for a tick first.
  await link('Costs');await at('/costs');await row('Friday hotel');await click('Change split');
  await fill('dialog[open] input[inputmode=decimal]','6100');await click('Preview split');await visible('Replace the pending requests');
  const createDisabled=()=>page.$eval('dialog[open] .actions button.primary',el=>(el as HTMLButtonElement).disabled);
  assert(await createDisabled());
  const acknowledge=await page.$$('dialog[open] .checkline input');
  await acknowledge.at(-1)!.click();
  assert(!(await createDisabled()));
  await page.click('dialog[open] .review-item input');
  assert(await createDisabled());
  // The form is still open below the review.
  await click('Close');await visible('Preview split');await click('Close');await visible('lose what you typed');await click('Close');
  await page.waitForSelector('dialog[open]',{hidden:true});
  await link('Decisions');await at('/decisions');await visible('Confirm that Aman is not going on Friday.');
  await link('Open the change');await at('/change');
  await click('Not going');await visible('Waiting for 3 answers');
  await screen(page,'waiting-viewport');await audit(page,'waiting');
  go('individual decisions and simulated financial verification');
  const asPerson=async(name:string,scope:string)=>{
    await link('Plan');await at('/plan');await click('Invite someone');await visible('Invite a participant');
    await select('dialog label select',name.toLowerCase());
    await select('dialog .form-grid select',scope);
    await click('Create personal link');await click('Try as '+name);
    await visible('Hi, '+name);
  };
  /** With a link from the page of the change, which also shows the plan. */
  const fromChange=async(name:string)=>{
    await page.goto(origin+'/change');await click('Make a link for '+name);await click('Make '+name+'’s link');
    await visible('Share this only with '+name+'.');await audit(page,'link for '+name);
    await click('See what '+name+' sees');await visible('Hi, '+name);
  };
  const vote=async(name:string,accept:boolean,direct=false)=>{
    if(direct)await fromChange(name);else{await asPerson(name,'finance');await visible('Your shares now');await absent('Your replies')}
    await visible('Friday hotel, your share');
    assert.deepEqual(await page.$$eval('.fr-sum s,.fr-sum b',all=>all.map(el=>el.textContent)),['₹1,500','₹2,000']);
    if(accept&&name==='Neha'){
      await resize(390,844);await screen(page,'participant');await audit(page,'participant');
      await resize(320,700);await screen(page,'participant-small-viewport');
      await resize(390,844);
    }
    await click('Answer');await visible('First, a code.');
    if(accept&&name==='Neha'){
      await fill('.codes input','111111');await visible('This code is wrong or too old.');
      await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('.codes input')?.value==='');
      await screen(page,'participant-code-viewport');await audit(page,'participant code');
    }
    // The right code leads to the question by itself.
    await click('Use it');
    await visible('Is ₹2,000 fine?');await visible('Nothing is saved until you do.');
    if(accept&&name==='Neha'){await screen(page,'verified-viewport');await audit(page,'verified')}
    await row(accept?'if all agree':'Stay at ₹1,500');
    await visible(!accept?'You said no.':name==='Rahul'?'Everyone said yes.':'You said yes to ₹2,000.');
    await visible(!accept?'The old shares stay. You pay ₹1,500, as before.':name==='Rahul'?'You now pay ₹2,000.':'You still pay ₹1,500 until everyone paying more says yes.');
    if(accept&&name!=='Priya'){await screen(page,'participant-answered-'+name.toLowerCase());await audit(page,'participant answered')}
    // The page of a friend leads back to where its link was made.
    await link('Back to the organizer');await at(direct?'/change':'/plan');
  };
  await vote('Neha',true);await visible('Waiting for Priya and Rahul.');
  await resize(1280,940);await vote('Priya',true,true);await visible('Waiting for 1 answer');
  await vote('Rahul',true);await visible('The change is agreed.');await screen(page,'plan-agreed');await audit(page,'plan agreed');
  await link('Costs');await at('/costs');await visible('₹7,200 agreed');await visible('Agreed by all three');
  await row('Friday hotel');await visible('₹2,000');await absent('₹1,500');
  if(capture)await screen(page,'approved-room-viewport');
  await close();
  await screen(page,'costs-agreed');await audit(page,'costs agreed');
  await link('Decisions');await at('/decisions');await visible('What everyone agreed to');await visible('₹2,000 each now.');await audit(page,'decisions agreed');
  await click('Waiting');await visible('No change is waiting.');await absent('Nothing is waiting');await click('Decided');await visible('All three said yes.');
  await asPerson('Priya','routine');await visible('Your replies');await absent('Your shares now');await click('Yes');await visible('What you do');
  await link('Back to the organizer');await at('/plan');await visible('Everything is agreed. Nothing needs you.');
  await click('Jobs');await visible('Check-in');await visible('Priya');await close();
  go('a new bill');
  await link('Costs');await at('/costs');await click('Add a bill');await visible('Everyone given a share must say yes first.');
  await click('Ask them');await visible('Type the amount.');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'cost-amount');
  await fill('#cost-amount','3001');await visible('₹750.25 each for 4 people.');
  await click('Ask them');await visible('Choose who paid.');
  await page.click('.payers label');await screen(page,'bill-viewport');await audit(page,'add a bill');
  await click('Ask them');await visible('Asked 4 people');await visible('Saturday hotel');await visible('₹7,200 agreed');
  await click('If agreed');await visible('would owe');await screen(page,'costs-if-agreed');
  go('what-if, task and history');
  await link('Ask');await at('/ask');
  const type=async(question:string)=>{await fill('.wi-dock.is-ask input',question);await page.keyboard.press('Enter')};
  await type('What if Neha skips the Friday hotel?');
  await visible('Only a try. Nothing is saved.');
  if(capture)await screen(page,'planner-viewport');
  await click('Put Neha back');await visible('Ask the trip');
  await type('What if Neha skips the Friday hotel?');await link('Review the change');await visible('Neha is not going to');await visible('Create the change');
  await page.goBack();await at('/ask');
  await link('Plan');await at('/plan');await click('History');await visible('Created proposals');await row('Created the plan');await visible('No requests at this point');await close();
  go('Back button, unsaved text and a change on another device');
  await click('My trips');await visible('New plan');await page.goBack();await page.waitForSelector('dialog[open]',{hidden:true});
  await at('/plan');await visible('Who owes what');
  await click('Add a plan');await fill('dialog[open] input[data-focus]','Sunset walk');
  await page.goBack();await visible('lose what you typed');await click('Keep it open');
  await elsewhere('activities',{activity:{id:'swim',title:'Morning swim'}});
  await click('Add activity');await visible('The plan changed in the meantime');
  assert.equal(await page.$eval('dialog[open] input[data-focus]',node=>(node as HTMLInputElement).value),'Sunset walk');
  await click('Add activity');await visible('Activity added');await visible('Morning swim');
  await screen(page,'five-plans');await click('List');
  const editWalk=async()=>{await row('Sunset walk');await click('Change the details');await click('Edit activity')};
  await editWalk();
  await fill('dialog[open] input[placeholder^=Meeting]','Pier');await click('Save changes');await visible('Activity updated');
  await editWalk();
  assert.equal(await page.$eval('dialog[open] input[placeholder^=Meeting]',node=>(node as HTMLInputElement).value),'Pier');
  await fill('dialog[open] input[placeholder^=Meeting]','');await click('Save changes');await visible('Activity updated');
  await row('Sunset walk');await visible('Not set yet');await absent('Pier');await page.keyboard.press('Escape');
  go('limits and withdrawal of a payment');
  await link('Costs');await at('/costs');await row('Friday hotel');await click('Report a payment');
  await select('dialog[open] select[data-focus]','neha');await fill('dialog[open] input[inputmode=decimal]','9,000');
  await visible('more than Neha still owes');
  await fill('dialog[open] input[inputmode=decimal]','₹500');await absent('more than Neha still owes');
  await click('Record and request receipt');await visible('Invite a participant');await close();
  await visible('Rahul has not confirmed it');await audit(page,'payment');
  await click('Withdraw');await visible('Withdraw this payment');await screen(page,'withdraw-viewport');
  await click('Withdraw');await visible('Payment withdrawn');
  go('Sentry examples');
  await link('Plan');await at('/plan');await click('Settings');await row('How it was tested');await at('/tests');
  await visible('Raj was counted twice');await visible('2 going, expected 1');await everywhere('tests');
  await click('After the fix');await visible('Raj has one seat');await absent('expected 1');
  if(capture)await screen(page,'traces-after');
  await page.click('.t-runs>summary');await visible('Model calls');await visible('Trace ID');
  await row('Clinic volunteers');await visible('Two clear replies');
  await row('Reply links');await visible('Same replies, different people');await click('Swapped');await visible('the two people swap too');
  await click('Missing');await visible('Both replies need a question first.');await page.click('.t-runs>summary');await visible('Two questions');
  await row('Hotel split');await click('₹4,500');await visible('Nobody has to be asked.');
  await click('₹4,501');await visible('All three must say yes.');await page.click('.t-runs>summary');await visible('₹1,500.34');await link('Plan');await at('/plan');
  go('fresh demo and locally masked import');
  const reset=async()=>{await click('Settings');await row('Reset Goa example');await click('Reset example');await visible('Review the change')};
  await reset();
  await tripMenu();await link('Add a chat');await at('/import');await visible('It is read in this browser first.');
  assert.equal(await page.title(),'Add a chat · Goa weekend · Who’s In?');
  await everywhere('import');
  await click('Use the sample message');await click('Read it in this browser');await visible('1 message, 1 chosen.');
  await screen(page,'import-messages');await audit(page,'import messages');
  await click('Continue');await visible('Match a name only when you are sure.');
  await page.click('.imp-who .wi-drop-btn');await settled(page);await page.click('.imp-who .wi-item:nth-child(2)');
  await page.waitForFunction(()=>/Aman/.test(document.querySelector<HTMLElement>('.imp-who .wi-drop-btn')!.innerText));
  await screen(page,'import-people');await audit(page,'import people');
  await click('Continue');await visible('Nothing goes to the cloud.');
  assert.equal(await page.$eval('.gate-side.is-out .gate-from',el=>el.textContent),'P1');
  assert.equal(liveCalls,0);
  await everywhere('import-check');
  assert.equal(await page.$eval('.imp-foot .btn',el=>(el as HTMLButtonElement).disabled),true);
  await page.click('.imp-foot .tick input');
  if(realLocal)go('on-device Qwen using fictional messages');
  const resultReady=page.waitForResponse(r=>r.url().endsWith('/analyze')&&r.request().method()==='POST',{timeout:realLocal?2_000_000:15_000});
  await click('Read this message');
  const reply=await resultReady;
  assert.equal(reply.status(),200);
  await visible('One change, from one message.');await visible('Nothing in the plan has changed yet.');
  if(realLocal){
    await page.click('.imp-foot summary');await visible('qwen3.5:4b');
    assert.equal(liveCalls,0);
    console.log('The on-device model completed the private preview.');
  }else assert.equal(liveCalls,2);
  await visible('Aman, Friday hotel');await visible('Not going');
  await everywhere('import-found');
  // A look at another page does not lose the findings.
  await link('Costs');await at('/costs');await page.goBack();await at('/import');await visible('One change, from one message.');
  await link('See what it changes');await at('/change#found');await visible('Ask Neha, Priya and Rahul?');await page.goBack();await at('/import');
  await visible('One change, from one message.');
  await link('See what it changes');await at('/change#found');await visible('₹2,000');
  go('per-excerpt consent and removal');
  await visible('It keeps no words.');
  const person='.chg-from label:nth-of-type(1) input',excerpts='.chg-from label:nth-of-type(2) input';
  const tick=async(box:string)=>{track.action='tick '+box;await settled(page);await page.$eval(box,el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.click(box)};
  assert.equal(await page.$$eval(excerpts,boxes=>boxes.filter(box=>(box as HTMLInputElement).checked).length),0);
  await tick(excerpts);await visible('This message is kept as you see it here.');
  // Without the reply there is nothing to ask for, and nothing to keep.
  await tick(person);await page.waitForSelector(excerpts,{hidden:true});await visible('Choose a reply first.');
  assert.equal(await page.$eval('.do .btn',b=>(b as HTMLButtonElement).disabled),true);
  await tick(person);await page.waitForSelector(excerpts);await visible('It keeps no words.');
  assert.equal(await page.$$eval(excerpts,boxes=>boxes.filter(box=>(box as HTMLInputElement).checked).length),0);
  await tick(excerpts);await visible('This message is kept as you see it here.');
  await screen(page,'storage-viewport');await audit(page,'storage');
  await click('Create the change');await at('/change');await visible('First, is Aman not going on Friday?');
  await link('Decisions');await at('/decisions');await visible('Confirm that Aman is not going on Friday.');
  await link('Plan');await at('/plan');await click('History');await click('Sources & agent runs');await click('Remove excerpt');await click('Remove from all views');
  await page.waitForFunction(()=>!document.querySelector('dialog blockquote'));
  await visible('Reference only');
  await page.click('dialog .reply-row summary');await visible('Model calls');await screen(page,'history-trace-viewport');await close();
  await reset();
  go('dismissal and return to sample conversation');
  await click('Dismiss');await visible('Nothing needs you. The plan stays as it was.');await page.reload();await visible('Nothing needs you. The plan stays as it was.');
  await click('Sample chat');await visible('Source conversation');
  go('declined proposal and unchanged bill');
  await link('Review the change');await at('/change');await click('Create the change');await click('Not going');await visible('Waiting for 3 answers');
  await vote('Neha',false,true);await visible('Neha said no. The old shares stay.');await screen(page,'declined');await audit(page,'declined');
  await link('Decisions');await at('/decisions');await visible('One change ended with a no.');await visible('Still ₹1,500 each.');await audit(page,'decisions declined');
  await link('Costs');await at('/costs');await visible('The old shares stay');await row('Friday hotel');await visible('₹1,500');await close();
  await resize(1280,920);
  go('a second request, answered in the sample');
  await link('Change the split');await at('/change');await click('Change the split');await visible('Ask Neha, Priya and Rahul?');
  await click('Create the change');await visible('Waiting for 3 answers');
  for(const left of ['Waiting for 2 answers','Waiting for 1 answer','The plan is up to date.']){await click('Yes');await visible(left)}
  await screen(page,'agreed');await audit(page,'agreed');
  await click('Votes and sources');await visible('Friday hotel');await close();
  await link('Back to the plan');await at('/plan');await visible('The change is agreed.');await visible('Aman is responsible for Check-in');
  go('nothing is called done while something is open');
  await link('Decisions');await at('/decisions');await visible('One change is decided. The plan has one other thing to look at.');
  // Neha drops out after everybody agreed. The agreed change does not hide that.
  await elsewhere('attendance',{activity:'fri',person:'neha',status:'cancelled',sources:[]});
  await link('Plan');await at('/plan');await page.reload();await visible('Neha is not going to Friday hotel but still pays ₹2,000');await absent('Nothing needs you');
  await link('Decisions');await at('/decisions');await visible('The plan has two other things to look at.');await absent('Nothing is waiting');
  await link('Plan');await at('/plan');
  go('new plan, activity, participant link and revocation');
  await click('My trips');await click('New plan');
  await fill('dialog input[placeholder="Sunday brunch"]','Brunch crew');
  await fill('dialog textarea','Sam, Alex');await fill('dialog input[placeholder="Meet for coffee"]','Coffee');
  await click('Create plan');await visible('Brunch crew');await visible('Coffee');
  await screen(page,'small-plan');await audit(page,'small plan');
  await click('People');await row('Review Sam for Coffee');await click('Going');await click('Save RSVP only');await visible('Reply recorded');
  await page.waitForSelector('dialog[open]',{hidden:true});await click('People');await visible('1 of 2 going');
  await click('Invite');await visible('Invite a participant');
  const sam=await page.$eval('dialog label select',node=>Array.from(node.options).find(option=>option.text==='Sam')?.value);
  assert(sam);
  assert.equal(await page.$eval('dialog label select',node=>node.value),'');
  assert.equal(await page.$eval('dialog .form-grid select',node=>node.value),'routine');
  assert.equal(await page.$eval('dialog button.primary',node=>(node as HTMLButtonElement).disabled),true);
  await select('dialog label select',sam);
  const inviteResponse=page.waitForResponse(r=>r.url().endsWith('/links')&&r.request().method()==='POST');
  await click('Create personal link');
  const invite=await (await inviteResponse).json() as {token:string};
  await visible('Link ready for');await close();
  const remote=await makePage(origin);
  const guest=controls(remote);
  await remote.setViewport({width:375,height:800});
  await remote.goto(origin+'/invite#'+invite.token);
  await guest.visible('Your replies');assert.equal(remote.url(),origin+'/invite');
  await remote.reload();await guest.visible('Your replies');
  await guest.click('Maybe');await guest.visible('The organizer has something else and will check it with you.');
  await page.bringToFront();await page.reload();await visible('Sam has two different replies for Coffee');await click('See the reply');await visible('Two replies conflict.');await click('Resolve conflicting replies');await visible('Attendance resolved');await absent('two different replies');
  await click('Invite someone');await select('dialog label select',sam);
  await click('Revoke links for Sam');await click('Revoke all for Sam');await visible('were revoked');
  // A tab in the background draws no frames, and the wait for a text counts them.
  await remote.bringToFront();await remote.reload();await guest.visible('This link has ended.');await remote.close();await page.bringToFront();
  go('restricted example');
  const limited=await makePage(publicOrigin);
  const publicView=controls(limited);
  await limited.goto(publicOrigin);await publicView.link('Open the sample trip');
  await publicView.visible('Review the change');await publicView.absent('Add a person');
  await publicView.click('Sample chat');await publicView.visible('Source conversation');await publicView.close();
  await publicView.tripMenu();await publicView.link('Add a chat');await publicView.visible('It is read in this browser first.');
  // Nothing is analysed here. The sample message gets the answer that was saved, and the page says so.
  await publicView.click('Use the sample message');await publicView.click('Read it in this browser');await publicView.click('Continue');
  await limited.click('.imp-who .wi-drop-btn');await settled(limited);await limited.click('.imp-who .wi-item:nth-child(2)');
  await publicView.click('Continue');await publicView.visible('This sample shows a saved answer. Nothing is sent.');
  await limited.click('.imp-foot .tick input');await publicView.click('Show the saved answer');await publicView.visible('This is a saved answer.');
  await publicView.link('See what it changes');await publicView.click('Create the change');
  await publicView.visible('First, is Aman not going on Friday?');
  await limited.goto(publicOrigin+'/privacy');await publicView.visible('This site is a sample.');
  for(const [w,h] of [[1440,1000],[360,740]] as const){await limited.setViewport({width:w,height:h});await screen(limited,'privacy '+w)}
  assert.equal((await limited.goto(publicOrigin+'/plann'))?.status(),404);
  await publicView.visible('This page is not here');await screen(limited,'an address that does not exist');
  await publicView.link('Go to the start');await publicView.link('Privacy');await publicView.visible('No cookies, no adverts, no tracking.');
  await limited.close();
  go('organizer sign-in, logout and a second device with an in-memory mailbox');
  const startSession=async()=>{
    simulatedCode='';
    const device=await makePage(connectedOrigin);
    const user=controls(device);
    await device.setViewport({width:390,height:844});
    // Without a session a trip page leads to the sign-in page.
    await device.goto(connectedOrigin+'/plan');
    await user.fill('input[type=email]','planner@example.invalid');
    await user.click('Send the code');await user.visible('Enter the code');
    assert(simulatedCode);
    await user.visible('New code in');await user.absent('no email was sent');
    // The last digit sends the code.
    await user.fill('input[autocomplete=one-time-code]',simulatedCode.slice(0,3)+' '+simulatedCode.slice(3));
    await user.visible('You’re in.');
    return {device,user};
  };
  const first=await startSession();
  await first.user.visible('No trip yet');await first.user.link('Start a trip');
  await first.user.visible('New plan');
  await first.user.fill('input[placeholder="Sunday brunch"]','Sunday potluck');
  await first.user.fill('textarea','Sam, sam');await first.user.click('Create plan');
  await first.user.visible('distinct labels');
  await first.user.fill('textarea','Sam, Ana');await first.user.click('Create plan');
  await first.user.visible('Sunday potluck');
  await screen(first.device,'new-plan-viewport');await audit(first.device,'empty plan');
  const second=await startSession();
  await second.user.link('Open Sunday potluck');await second.user.visible('Change the plan');
  await first.device.bringToFront();
  await first.user.click('Settings');await first.user.row('Sign out');await first.user.click('End session');
  await first.user.visible('Send the code');await first.device.reload();await first.user.visible('Send the code');
  await second.device.reload();await second.user.visible('Sunday potluck');
  await first.device.close();await second.device.close();
  await beside;
  if(trouble)throw trouble;
  assert.deepEqual(browserErrors,[]);
  assert.deepEqual(violations,[]);
  console.log(seconds()+': '+checked+' layout checks passed. No browser errors, external requests or automated WCAG violations on audited screens.');
}catch(error){
  // Do not print invitation URLs, API request bodies or DOM snapshots on failure.
  for(const {stage,action} of [usual,unlike])console.error('Browser check stopped at '+stage+'. Last action: '+action);
  if(error instanceof Error)console.error(error.name+' '+error.message.replace(/[\w-]{36,}/g,'[redacted]').slice(0,260));
  if(violations.length)console.error(violations.join('\n').slice(0,1800));
  // A picture of the sample stays on this computer.
  for(const [b,name] of [[browser,'stopped'],[second,'stopped-beside']] as const){
    const last=(await b.pages()).at(-1);
    await last?.screenshot({path:join(folder,name+'.png') as `${string}.png`}).then(()=>console.error('The page is in '+folder+'/'+name+'.png'),()=>{});
  }
  process.exitCode=1;
}finally{
  // The output pipes of a closed browser can stay open for minutes and would keep this script running.
  const pipes=[browser,second].flatMap(b=>b.process()?.stdio??[]);
  await Promise.all([browser.close(),second.close()]);
  for(const pipe of pipes)pipe?.destroy();
  for(const server of [local,demo,limits,waiting,connected]){server.close();server.closeAllConnections()}
  await db.close();
}
