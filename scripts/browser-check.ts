// Exercise the built site in a disposable browser with an isolated database.
// No .env, cloud provider, system clipboard, real contact or existing profile.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import puppeteer, { type ElementHandle,type Page } from 'puppeteer';
import type { AxeResults } from 'axe-core';
import { database } from '../src/server/db.js';
import { createApi } from '../src/server/api.js';
import { webSite } from '../src/server/site.js';
import { token } from '../src/server/auth.js';
import { httpServer } from '../src/server/http.js';
import type { Provider } from '../src/contracts.js';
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
const browser=await puppeteer.launch({executablePath,headless:true,defaultViewport:{width:1440,height:1000},args:['--disable-background-networking']});
let step='Start',checked=0,lastAction='';
const violations:string[]=[],browserErrors:string[]=[];
const began=performance.now(),seconds=()=>Math.round((performance.now()-began)/1000)+' s';
const go=(stage:string)=>{step=stage;console.log(seconds()+': checking '+stage)};
const cleanText=(v:string)=>v.replace(/\s+/g,' ').trim();
/** Waits for the fonts, for a page that is still turning and for windows that are still moving. */
async function settled(page:Page){
  // A click during a page turn lands on the picture of the old page.
  await page.waitForFunction(()=>!CSS.supports('selector(:active-view-transition)')||!document.documentElement.matches(':active-view-transition'));
  await page.evaluate(async()=>{await document.fonts.ready});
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
  const clipped=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>('dialog[open],.panel-title,.actions,.page-head,.do,.do-row,.row,.acts,.bill,.chg-side,.chg-from,.dec-list>li,.wi-pop.is-card,.fr-head,.fr-do,.fr-code,.fr-sect,.imp-pane,.imp-more,.t-top,.t-tabs')).filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>el.className));
  assert.deepEqual(clipped,[],name+' has clipped controls: '+clipped.join(', '));
  if(capture)await page.screenshot({path:join(folder,name+'.png') as `${string}.png`,fullPage:!name.endsWith('-viewport')});
  checked++;
}
async function audit(page:Page,name:string){
  const result=await page.evaluate(async()=>{
    const axe=(window as unknown as {axe:{run:(options:object)=>Promise<AxeResults>}}).axe;
    const report=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
    return report.violations.map(v=>v.id+' '+v.nodes.map(n=>n.target.join(' ')).slice(0,3).join(', '));
  });
  for(const v of result)violations.push(name+' '+v);
}
async function makePage(origin:string){
  const p=await browser.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror',()=>browserErrors.push(step+': page exception'));
  p.on('console',msg=>{if(msg.type()==='error'&&!/Failed to load resource/.test(msg.text()))browserErrors.push(step+': console error')});
  p.on('request',req=>{if(!(req.url().startsWith(origin+'/')||req.url().startsWith('data:')))browserErrors.push(step+': external request')});
  await p.evaluateOnNewDocument(axeSource);
  return p;
}
function controls(page:Page){
  const visible=(text:string)=>{lastAction='visible '+text;return page.waitForFunction(q=>(document.querySelector<HTMLElement>('dialog[open]')??document.body).innerText.replace(/\s+/g,' ').includes(q),{},cleanText(text))};
  const absent=(text:string)=>{lastAction='absent '+text;return page.waitForFunction(q=>!document.body.innerText.replace(/\s+/g,' ').includes(q),{},cleanText(text))};
  const press=async(action:string,name:string,index:number,exact:boolean,tag:'button'|'a'='button')=>{
    lastAction=action+' '+name;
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
    lastAction='theme '+name;
    await page.click('.wi-theme .wi-drop-btn');await click(name);
    await page.waitForFunction(q=>document.querySelector('.app')?.getAttribute('data-theme')===q,{},name.split(' ')[0]!.toLowerCase());
    await page.waitForFunction(()=>!document.querySelector('.wi-theme [data-open=true],.wi-under'));
  };
  const fill=async(selector:string,value:string)=>{
    lastAction='fill '+selector;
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
    lastAction='trip menu';
    await page.waitForSelector('dialog[open]',{hidden:true});await settled(page);
    await page.click('.wi-trip .wi-drop-btn');await page.waitForSelector('.wi-trip a[href="/import"]',{visible:true});
  };
  return {visible,absent,click,link,theme,fill,row,select,close,tripMenu};
}

try{
  const origin=await listen(local),publicOrigin=await listen(demo),connectedOrigin=await listen(connected);
  const page=await makePage(origin);
  const {visible,absent,click,link,theme,fill,row,select,close,tripMenu}=controls(page);
  const resize=(width:number,height:number)=>page.setViewport({width,height});
  const at=(path:string)=>{lastAction='address '+path;return page.waitForFunction(p=>location.pathname+location.hash===p,{},path)};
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
  lastAction='the keyboard returns to the marble';
  await page.waitForFunction(q=>document.activeElement?.getAttribute('aria-label')===q,{},'Aman, Friday hotel: going, with a change waiting');
  await resize(1280,940);await row('Friday hotel');await visible('₹6,000, paid by Rahul');await settled(page);await audit(page,'plan card');
  await page.keyboard.press('Escape');await page.waitForSelector('.wi-pop.is-card',{hidden:true});await click('Board');
  go('source and Sentry spans');
  await resize(390,844);
  await click('Sample chat');await visible('Source conversation');
  await row('Inspect recorded Sentry trace');await visible('Model calls');
  await screen(page,'mobile-source-viewport');await close();
  go('price threshold, dependencies and split');
  const choose=async(option:string)=>{lastAction='choose '+option;await settled(page);await page.$eval('.chg-more .wi-pick button',b=>b.scrollIntoView({block:'center',behavior:'instant'}));await page.click('.chg-more .wi-pick button');await row(option)};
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
  await click('Waiting');await visible('Nothing is waiting.');await click('Decided');await visible('All three said yes.');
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
  const tick=async(box:string)=>{lastAction='tick '+box;await settled(page);await page.$eval(box,el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.click(box)};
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
  await link('Back to the plan');await at('/plan');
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
  await remote.reload();await guest.visible('This link has ended.');await remote.close();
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
  assert.deepEqual(browserErrors,[]);
  assert.deepEqual(violations,[]);
  console.log(seconds()+': '+checked+' layout checks passed. No browser errors, external requests or automated WCAG violations on audited screens.');
}catch(error){
  // Do not print invitation URLs, API request bodies or DOM snapshots on failure.
  console.error('Browser check stopped at '+step+'. Last action: '+lastAction);
  if(error instanceof Error)console.error(error.name+' '+error.message.replace(/[\w-]{36,}/g,'[redacted]').slice(0,260));
  if(violations.length)console.error(violations.join('\n').slice(0,1800));
  // A picture of the sample stays on this computer.
  const last=(await browser.pages()).at(-1);
  await last?.screenshot({path:join(folder,'stopped.png') as `${string}.png`}).then(()=>console.error('The page is in '+folder+'/stopped.png'),()=>{});
  process.exitCode=1;
}finally{
  await browser.close();
  for(const server of [local,demo,connected]){server.close();server.closeAllConnections()}
  await db.close();
}
