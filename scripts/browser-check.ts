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
const go=(stage:string)=>{step=stage;console.log('Checking '+stage)};
const cleanText=(v:string)=>v.replace(/\s+/g,' ').trim();
/** Waits for the fonts and for windows that are still moving. */
async function settled(page:Page){
  await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getTiming().iterations)).map(a=>a.finished.catch(()=>{})))});
}
async function screen(page:Page,name:string){
  await settled(page);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflows at '+name);
  const clipped=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>('dialog[open],.plan-nav nav,.cover-copy,.panel-title,.impact,.actions,.guest-page')).filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>el.className));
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
  return {visible,absent,click,link,theme,fill,row,select,close};
}

try{
  const origin=await listen(local),publicOrigin=await listen(demo),connectedOrigin=await listen(connected);
  const page=await makePage(origin);
  const {visible,absent,click,link,theme,fill,row,select,close}=controls(page);
  const resize=(width:number,height:number)=>page.setViewport({width,height});
  const at=(path:string)=>{lastAction='address '+path;return page.waitForFunction(p=>location.pathname+location.hash===p,{},path)};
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
  await link('Open Goa weekend');await at('/plan');await visible('Review changes');
  assert.equal(await page.title(),'Plan · Goa weekend · Who’s In?');
  await link('Costs');await at('/costs');await visible('Agreed shares and confirmed payments only');
  await link('Decisions');await at('/decisions');await page.waitForSelector('[aria-label="Filter decisions"]');
  await link('Ask');await at('/ask');await visible('Who owes what?');await screen(page,'ask-viewport');
  await page.goBack();await at('/decisions');await page.waitForSelector('[aria-label="Filter decisions"]');
  await page.goBack();await at('/costs');await visible('Agreed shares and confirmed payments only');
  await page.goForward();await at('/decisions');await page.waitForSelector('[aria-label="Filter decisions"]');
  assert.equal(await page.title(),'Decisions · Goa weekend · Who’s In?');
  go('responsive dashboard');
  await page.goto(origin+'/plan');
  await visible('₹2,000');
  await screen(page,'dashboard');
  await screen(page,'dashboard-viewport');
  await audit(page,'dashboard');
  for(const [w,h] of [[1280,800],[1024,768],[900,850],[820,1100],[721,920],[640,900],[430,932],[390,844],[375,812],[360,740],[320,650]] as const){
    await resize(w,h);await screen(page,'overview-'+w+'-viewport');
  }
  await resize(390,844);
  await audit(page,'mobile');
  go('source and Sentry spans');
  await click('View chat');await visible('Source conversation');
  await row('Inspect recorded Sentry trace');await visible('Model calls');
  await screen(page,'mobile-source-viewport');await close();
  go('price threshold, dependencies and split');
  await click('Review changes');await visible('Neha, Priya, Rahul');
  await select('dialog select','priya');
  await visible('Priya must accept');
  await fill('dialog input[inputmode=decimal]','4500');await visible('No one pays more');
  await fill('dialog input[inputmode=decimal]','4501');await visible('₹1,500.34');
  await fill('dialog input[inputmode=decimal]','6000');await visible('₹2,000');
  await page.click('dialog input[type=checkbox]');
  await visible('Create 1 proposal');
  await page.click('dialog .review-item:last-of-type input[type=checkbox]').catch(async()=>{
    const boxes=await page.$$('dialog .review-item input[type=checkbox]');await boxes.at(-1)!.click();
  });
  await visible('Create 3 proposals');
  await screen(page,'mobile-review-viewport');
  await audit(page,'review');
  await resize(1366,960);await screen(page,'review-viewport');
  await click('Create 3 proposals');await visible('Waiting for attendance');
  await page.reload();await visible('Waiting for attendance');
  go('pending approvals cannot be replaced accidentally');
  await click('Ask planner');await row('What if Aman comes Saturday');
  await click('Review scenario');await visible('Replace the pending requests');
  const createDisabled=()=>page.$eval('dialog .actions button.primary',el=>(el as HTMLButtonElement).disabled);
  assert(await createDisabled());
  const acknowledge=await page.$$('dialog .checkline input');
  await acknowledge.at(-1)!.click();
  assert(!(await createDisabled()));
  await page.click('dialog .review-item input');
  assert(await createDisabled());
  // The answer of the planner is still open below the review.
  await click('Close');await visible('Try another question');await close();
  await row('Ready for your review');await click('Confirm RSVP');await visible('Neha, Priya, Rahul to respond');
  await screen(page,'decisions-viewport');await audit(page,'decisions');
  go('individual decisions and simulated financial verification');
  const asPerson=async(name:string,scope:string)=>{
    await click('Invite');await visible('Invite a participant');
    await select('dialog label select',name.toLowerCase());
    await select('dialog .form-grid select',scope);
    await click('Create personal link');await click('Try as '+name);
    await visible('Hi, '+name);
  };
  const vote=async(name:string,accept:boolean)=>{
    await asPerson(name,'finance');
    await visible('Your agreed shares');await absent('Your RSVPs');
    await visible('Increase of ₹500');
    if(accept&&name==='Neha'){
      await resize(390,844);await screen(page,'participant');await audit(page,'participant');
      await resize(320,700);await screen(page,'participant-small-viewport');
      await resize(390,844);
    }
    await click(accept?'Review increase':'Decline');
    await click('Get demo code');await click('Use demo code');await click('Verify code');
    await visible('No decision has been saved yet.');
    if(accept&&name==='Neha'){await screen(page,'verified-viewport');await audit(page,'verified')}
    await click(accept?'Approve increase':'Decline increase');
    await visible(accept&&name!=='Rahul'?'Your response is saved.':'Past decisions');
    if(accept&&name!=='Rahul')await visible('₹1,500');
    await click('Organizer');await page.waitForSelector('[aria-label="Filter decisions"]');
  };
  await vote('Neha',true);await visible('Priya, Rahul to respond');
  await resize(1280,940);await vote('Priya',true);await visible('Rahul to respond');
  await vote('Rahul',true);await visible('Applied');
  await asPerson('Priya','routine');await visible('Your RSVPs');await absent('Your agreed shares');await click('Accept task');await visible('Your tasks');
  await click('Organizer');await visible('Check-in');await absent('to respond');
  await click('Expenses');await visible('Agreed shares and confirmed payments only');
  await row('Friday hotel');await visible('₹2,000');await absent('₹1,500');
  if(capture)await screen(page,'approved-room-viewport');
  await close();
  await screen(page,'expenses-viewport');await audit(page,'expenses');
  go('what-if, task and history');
  await click('Ask planner');await visible('Try a person’s name');await row('What if Neha skips');
  await visible('Review scenario');
  if(capture)await screen(page,'planner-viewport');
  await click('Review scenario');await visible('Review changes');
  await click('Close');await visible('Try another question');await close();
  await click('History');await visible('Created proposals');await row('Created the plan');await visible('No requests at this point');await close();
  go('Back button, unsaved text and a change on another device');
  await click('My plans');await visible('New plan');await page.goBack();await page.waitForSelector('dialog[open]',{hidden:true});
  await visible('Agreed shares and confirmed payments only');
  await click('Itinerary');await click('Add activity');await fill('dialog[open] input[data-focus]','Sunset walk');
  await page.goBack();await visible('lose what you typed');await click('Keep it open');
  await elsewhere('activities',{activity:{id:'swim',title:'Morning swim'}});
  await click('Add activity');await visible('The plan changed in the meantime');
  assert.equal(await page.$eval('dialog[open] input[data-focus]',node=>(node as HTMLInputElement).value),'Sunset walk');
  await click('Add activity');await visible('Activity added.');await visible('Morning swim');
  await row('Sunset walk');await click('Edit activity');
  await fill('dialog[open] input[placeholder^=Meeting]','Pier');await click('Save changes');await visible('Activity updated.');
  await row('Sunset walk');await click('Edit activity');
  await fill('dialog[open] input[placeholder^=Meeting]','');await click('Save changes');await visible('Activity updated.');await absent('Pier');
  go('limits and withdrawal of a payment');
  await click('Expenses');await row('Friday hotel');await click('Report a payment');
  await select('dialog[open] select[data-focus]','neha');await fill('dialog[open] input[inputmode=decimal]','9,000');
  await visible('more than Neha still owes');
  await fill('dialog[open] input[inputmode=decimal]','₹500');await absent('more than Neha still owes');
  await click('Record and request receipt');await visible('Invite a participant');await close();
  await click('Withdraw');await visible('Withdraw this payment');await screen(page,'withdraw-viewport');
  await click('Withdraw');await visible('Payment withdrawn.');
  go('Sentry examples');
  await click('Trace lab');await visible('Raj was counted twice');await screen(page,'traces');await audit(page,'traces');
  await click('After');await visible('Model answer · Revised');
  if(capture)await screen(page,'traces-after');
  await click('Clinic volunteers');await visible('Two clear replies');
  await click('Reply links');await visible('Same replies, different people');await click('Swapped');await visible('Model calls');
  await click('Missing');await visible('2 replies awaiting clarification');
  await click('Hotel split');await click('₹4,500');await visible('required from Organizer');
  await click('₹4,501');await visible('₹1,500.34');await link('Plan');await at('/plan');
  go('fresh demo and locally masked import');
  await click('Workspace settings');await row('Reset Goa example');await click('Reset example');await visible('Review changes');
  await click('Import chat');await visible('Private preview'.toUpperCase());
  await screen(page,'import-viewport');await audit(page,'import');
  await row('Use Aman');await click('Preview locally');await visible('Choose messages');await click('Review privacy');await visible('Masked messages');
  assert.equal(liveCalls,0);
  await select('dialog .mapping select','aman');
  if(capture)await screen(page,'privacy-viewport');
  await page.click('dialog input[type=checkbox]');
  if(realLocal)go('on-device Qwen using fictional messages');
  const resultReady=page.waitForResponse(r=>r.url().endsWith('/analyze')&&r.request().method()==='POST',{timeout:realLocal?2_000_000:15_000});
  await click('Analyze locally');
  const reply=await resultReady;
  assert.equal(reply.status(),200);
  await visible('Review the findings');
  if(realLocal){
    await visible('qwen3.5:4b');
    assert.equal(liveCalls,0);
    console.log('The on-device model completed the private preview.');
  }else assert.equal(liveCalls,2);
  await visible('Aman · Friday hotel');
  await page.keyboard.press('Escape');await visible('These findings will be lost');await click('Keep it open');
  await click('Preview impact');await visible('Review changes');await click('Cancel');await visible('Review the findings');
  await click('Preview impact');await visible('₹2,000');
  go('per-excerpt consent and removal');
  await visible('References only. No message text will be saved.');
  const excerpts='dialog .consent-box input';
  assert.equal(await page.$$eval(excerpts,boxes=>boxes.filter(box=>box.checked).length),0);
  await page.click(excerpts);await visible('1 selected for storage.');
  await page.click('dialog .review-item input');
  await page.waitForSelector(excerpts,{hidden:true});
  const rows=await page.$$('dialog .review-item input');
  await rows.at(-1)!.click();
  await visible('References only. No message text will be saved.');
  await page.click(excerpts);await visible('1 selected for storage.');
  await screen(page,'storage-viewport');await audit(page,'storage');
  await click('Create 2 proposals');await visible('Waiting for attendance');
  await click('History');await click('Sources & agent runs');await click('Remove excerpt');await click('Remove from all views');
  await page.waitForFunction(()=>!document.querySelector('dialog blockquote'));
  await visible('Reference only');
  await page.click('dialog .reply-row summary');await visible('Model calls');await screen(page,'history-trace-viewport');await close();
  await click('Workspace settings');await row('Reset Goa example');await click('Reset example');await visible('Review changes');
  go('dismissal and return to sample conversation');
  await click('Dismiss');await visible('Up to date');await page.reload();await visible('Up to date');
  await click('View chat');await visible('Source conversation');
  go('declined proposal and unchanged bill');
  await click('Review changes');await visible('Create 2 proposals');await click('Create 2 proposals');await visible('Waiting for attendance');
  await row('Ready for your review');await click('Confirm RSVP');await visible('Neha, Priya, Rahul to respond');
  await vote('Neha',false);await visible('Declined');
  await click('Expenses');await row('Friday hotel');await visible('₹1,500');await close();
  await resize(1280,920);
  go('new plan, activity, participant link and revocation');
  await click('My plans');await click('New plan');
  await fill('dialog input[placeholder="Sunday brunch"]','Brunch crew');
  await fill('dialog textarea','Sam, Alex');await fill('dialog input[placeholder="Meet for coffee"]','Coffee');
  await click('Create plan');await visible('Brunch crew');await visible('Coffee');
  await click('People');await row('Review Sam for Coffee');await click('Going');await click('Save RSVP only');await visible('1 of 2 going');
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
  await guest.visible('Your RSVPs');assert.equal(remote.url(),origin+'/invite');
  await remote.reload();await guest.visible('Your RSVPs');
  await guest.click('Maybe');await guest.visible('Organizer review');
  await page.bringToFront();await page.reload();await visible('Conflict');await row('Review Sam for Coffee');await click('Resolve conflicting replies');await absent('Conflict');
  await click('Invite');await select('dialog label select',sam);
  await click('Revoke links for Sam');await click('Revoke all for Sam');await visible('were revoked');
  await remote.reload();await guest.visible('Link unavailable');await remote.close();
  go('restricted example');
  const limited=await makePage(publicOrigin);
  const publicView=controls(limited);
  await limited.goto(publicOrigin);await publicView.link('Open the sample trip');
  await publicView.visible('Review changes');await publicView.absent('Import chat');
  await publicView.click('Sample chat');await publicView.visible('Source conversation');await publicView.close();
  await publicView.click('Review changes');await publicView.visible('Create 2 proposals');
  await publicView.click('Create 2 proposals');await publicView.visible('Waiting for attendance');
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
  await second.user.link('Open Sunday potluck');await second.user.visible('Import chat');
  await first.device.bringToFront();
  await first.user.click('Workspace settings');await first.user.row('Sign out');await first.user.click('End session');
  await first.user.visible('Send the code');await first.device.reload();await first.user.visible('Send the code');
  await second.device.reload();await second.user.visible('Sunday potluck');
  await first.device.close();await second.device.close();
  assert.deepEqual(browserErrors,[]);
  assert.deepEqual(violations,[]);
  console.log(checked+' layout checks passed. No browser errors, external requests or automated WCAG violations on audited screens.');
}catch(error){
  // Do not print invitation URLs, API request bodies or DOM snapshots on failure.
  console.error('Browser check stopped at '+step+'. Last action: '+lastAction);
  if(error instanceof Error)console.error(error.name+' '+error.message.replace(/[\w-]{36,}/g,'[redacted]').slice(0,260));
  if(violations.length)console.error(violations.join('\n').slice(0,1800));
  process.exitCode=1;
}finally{
  await browser.close();
  local.close();demo.close();connected.close();
  await db.close();
}
