import type { Plan, Activity, Person, Proposal, Item } from '../src/domain/plan.js';
import type { Reference } from '../src/domain/evidence.js';
import type { Preview, simulate } from '../src/domain/proposals.js';
import type { personal } from '../src/server/workspace.js';
import type { analyze } from '../src/server/analysis.js';
import type { WebMode } from '../src/server/site.js';
import type { Chat } from '../src/chat.js';
import { activityLabel,attention,inOrder,type Attention } from '../src/domain/attention.js';
export type { Plan, Activity, Person, Proposal, Item, Preview, Reference, WebMode, Chat };
export type Change = Preview['changes'][number];
export type Simulation = ReturnType<typeof simulate>;
export type Result = Awaited<ReturnType<typeof analyze>>;
export type Guest = ReturnType<typeof personal>;
export type GuestProposal = Guest['proposals'][number];
export type ChargeVote = GuestProposal & { kind: 'split'; title:string; currency:string; amount:number; was:number; increase:number; total:number; sharing:number; payer:string };
export type Trip = { id:string; revision:number; title:string; demo:boolean };
export type Session = { id: string; token:string; expires?:number; demo:boolean };
export type Snapshot = {
  plan: Plan; readOnly: boolean; excerpts:Record<string,string|null>;
  balances:Record<string,Record<string,number>>;
  /** People with a saved address for codes, never the address itself. */
  contacts?:string[];
  /** The person whose saved address is the organizer's own sign-in address. */
  organizerContact?:string;
};
export type Run = { id:string; created:string; revision:number; summary:{trace?:string;model?:string;status:string;elapsed:number;calls?:number;mode?:'local'|'sentry';flushed?:boolean;reason?:string;spans?:Recorded['spans']} };
export type HistoryRow = { actor:string; revision:number; action:string; recorded:string };
export type Answer = { answer:string; sources:string[]; clarification:boolean; changes?:Change[]; preview?:Simulation; revision?:number };
export type Recorded = {
  traceId:string; model?:string; recordedAt?:string;
  spans:{name:string; op:string; durationMs:number;status?:string; usage?:{input:number;output:number}}[];
};
export type Hotel = {
  messages: Chat['messages'];
  recording:Recorded;
  preview:{ evidence:string[]; before:Record<string,number>; proposed:Record<string,number>; currency:string; total:number; expenseApprovals:string[]; warnings:string[]; attendanceConfirmation:string };
};
export type Method='GET'|'POST'|'DELETE';
export type RequestOptions={bearer?:string;body?:unknown;method?:Method;key?:string;signal?:AbortSignal};
/** New IDs that no saved plan contains yet. */
const fresh=new Set<string>();
export const uuid=()=>{
  const id=crypto.randomUUID();
  fresh.add(id);
  return id;
};
export const planURL=(id:string,action='')=>'/api/plans/'+id+(action?'/'+action:'');
/** What each error code means, in words that say what to do next. */
export const labels:Record<string,string>={
  access_unavailable:'This session has expired or the link has been revoked.',
  sign_in_required:'Sign in to do this. The example session cannot.',
  not_permitted:'This link does not allow that action.',
  not_financial:'This request needs no code. Refresh and decide directly.',
  plan_unavailable:'This plan is no longer available. It may have been reset.',
  reset_demo:'This demo reached its change limit. Start it again with “Reset Goa example” under Settings.',
  too_many_demos:'Too many open examples from this network. End one of them under Settings, or wait two hours.',
  demo_busy_use_replay:'Too many sample trips are open right now. Try again later, or look at “How it was tested”.',
  daily_analyses_used:'No more chats can be read today. Try again tomorrow, or change the plan by hand.',
  demo_operation_unavailable:'This action is unavailable in the public example.',
  // Codes
  invalid_or_expired_code:'This code is incorrect or expired. Check it or request a new one.',
  verification_required:'Please verify the exact amount first.',
  verification_expired:'The verification expired. Request a new code to continue.',
  wait_before_resend:'Wait 30 seconds before requesting another code.',
  too_many_wrong_codes:'Too many wrong codes. Wait an hour, then try again.',
  delivery_unavailable:'The code could not be sent. Ask the organizer to check the email address saved for you.',
  contact_unavailable:'An email address can only be saved for a person in one of your own plans.',
  contact_in_use:'This address already belongs to another person in this plan.',
  // The plan changed in the meantime
  refresh_plan:'The plan changed in the meantime. Check the details and save again.',
  refresh_preview:'The plan changed. Open a new preview to review the latest amounts.',
  review_activity:'This activity changed. Review the latest schedule and respond again.',
  proposal_closed:'This request is no longer active. Refresh to see the latest decision.',
  changed_amount:'The amount changed. Review the updated request.',
  already_decided:'Your decision was already recorded.',
  question_unavailable:'This question was already answered.',
  receipt_unavailable:'This payment was already confirmed or changed. Refresh to see it.',
  source_changed:'A saved source changed. Open the messages again before you propose this.',
  operation_reused:'This was already sent. Refresh to see the result.',
  wrong_plan:'These messages were reviewed for another plan.',
  // Attendance
  unchanged_attendance:'That reply is already recorded.',
  waiting_for_attendance:'Confirm attendance before deciding on the amount.',
  resolve_attendance_first:'Resolve the conflicting replies in People before going further.',
  review_direct_reply:'This person gave a different answer directly. Check with them before you replace it.',
  review_required:'There is no conflict to resolve. Refresh to see the latest replies.',
  invalid_task:'Choose a different task owner.',
  // Money
  guest_shares_require_review:'Choose a custom split to set a share for each guest.',
  empty_contributors:'Confirm at least one person or specify a custom split.',
  include_attendance_changes:'This cost depends on an attendance change. Select both.',
  invalid_reduction:'Shares can only go down when the bill goes down.',
  reprice_existing_expense_only:'Set the total of a new bill where you name it.',
  review_overpayment:'This is more than the person still owes for this bill. Check the amount.',
  review_refund:'This is more than the person has paid for this bill. Check the amount.',
  correction_too_large:'This correction is higher than what is left of the original payment.',
  review_possible_duplicate:'A similar payment is already recorded. Check the previous receipts.',
  duplicate_payment:'This payment is already recorded.',
  payment_confirmed:'This payment is already confirmed. Record a correction instead.',
  unknown_payment:'This payment is no longer in the plan.',
  unknown_payment_party:'Choose two people from this plan.',
  review_payment_target:'The bill, its currency or its payer does not match this payment.',
  invalid_payment_or_balance:'This payment does not fit the bill. Check the amount and the people.',
  // People, activities and requests
  duplicate_or_full:'This is already in the plan, or the plan reached its limit.',
  unknown_activity:'This activity is no longer in the plan.',
  unknown_attendance:'This person or activity is no longer in the plan.',
  unknown_person:'This person is no longer in the plan.',
  unknown_guest:'This guest already has a name.',
  unknown_request:'This request is no longer in the list.',
  // Analysis
  select_less:'This selection is too large. Choose fewer messages.',
  select_shorter_excerpt:'Choose a shorter conversation and try again.',
  review_source_mapping:'Check the participant matches and the message linked to each activity.',
  unknown_match:'A matched person or activity is no longer in the plan. Check the matches.',
  review_excerpts:'Select only new excerpts from the changes you are proposing.',
  review_redactions:'The excerpt may contain personal details. Review and mask them before continuing.',
  approve_cloud_text:'Allow cloud analysis of this selection first.',
  analysis_failed_retry:'Analysis stopped before any change was applied.',
  agent_unavailable:'Analysis is unavailable in this workspace. You can still review the messages locally.',
  agent_busy:'Another analysis is running. Wait for it to finish before trying again.',
  local_ocr_failed:'Could not read this screenshot here. Try a clearer crop or paste the text instead.',
  // Connection
  retry_later:'Too many requests. Wait a minute before trying again.',
  network:'Could not reach the planner. Check the connection and refresh to see the latest plan.',
};
export class RequestError extends Error {
  constructor(readonly code:string,readonly status:number) {
    super(labels[code] ?? (status===403?'This link does not allow that action.':status===409?'The plan changed. Refresh and review the latest version.':status>=500?'The planner is unavailable. Try again shortly.':'Check the details and try again.'));
  }
}
export function errorText(e:unknown) {
  return e instanceof RequestError || e instanceof InputError ? e.message : 'Something went wrong. Refresh and try again.';
}
export class InputError extends Error {}
export async function request<T=Record<string,unknown>>(path:string,opts:RequestOptions={}):Promise<T>{
  if(!/^\/(?:api\/[\w/?=&%-]+|client-config\.json)$/.test(path))throw new InputError('Invalid plan request.');
  const { bearer,body,key,signal }=opts;
  const init:RequestInit={
    method:opts.method ?? (body===undefined?'GET':'POST'),
    headers:{ ...(body!==undefined?{'Content-Type':'application/json'}:{}),
      ...(bearer?{Authorization:'Bearer '+bearer}:{}), ...(key?{'Idempotency-Key':key}:{}) },
    body:body===undefined?undefined:JSON.stringify(body),
    cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal,
  };
  for(let i=0;;i++){
    try{
      const res=await fetch(path,init);
      if(res.status===401)throw new RequestError('access_unavailable',401);
      const data=await res.json();
      if(!res.ok)throw new RequestError(typeof data?.error==='string'?data.error:'unknown',res.status);
      return data as T;
    }catch(e){
      if(e instanceof RequestError || signal?.aborted)throw e;
      // Only retry an operation the API deduplicates. Never repeat a code request.
      if(!key||i>0)throw new RequestError('network',0);
    }
  }
}

/** The last save whose answer never arrived. The server may have stored it. */
let unanswered:{form:string;key:string;body:unknown}|undefined;
/** What was filled in, without the plan version and the IDs that every press creates anew. */
const formOf=(path:string,body:unknown)=>path+JSON.stringify(body,(name,value:unknown)=>name==='revision'?undefined:typeof value==='string'&&fresh.has(value)?'new':value);
/** Saves a change. The same form after a lost answer repeats the first request, so nothing is added twice. */
export async function save<T>(path:string,opts:{bearer?:string;body?:unknown;method?:Method}):Promise<T>{
  const form=formOf(path,opts.body),again=unanswered?.form===form?unanswered:undefined;
  const key=again?.key??uuid(),body=again?again.body:opts.body;
  unanswered=undefined;
  try{
    const result=await request<T>(path,{...opts,body,key});
    JSON.stringify(body,(_,value:unknown)=>{if(typeof value==='string')fresh.delete(value);return value});
    return result;
  }catch(e){
    if(e instanceof RequestError&&e.code==='network')unanswered={form,key,body};
    throw e;
  }
}

const credential=/^[\w-]{43}$/;
const guestKey='whos-in:guest', hostKey='whos-in:organizer', asideKey='whos-in:account';
function readSession(key:string){try{return sessionStorage.getItem(key)}catch{return null}}
function writeSession(key:string,value?:string){
  try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key)}catch{ /* in-memory session only */ }
}
export function takeInvite(){
  if(location.pathname!=='/invite')return;
  const hash=location.hash.slice(1);
  if(hash){
    history.replaceState(null,'','/invite');
    writeSession(guestKey,credential.test(hash)?hash:undefined);
    return credential.test(hash)?hash:null;
  }
  const token=readSession(guestKey);
  return token&&credential.test(token)?token:null;
}
export function inviteUrl(token:string){
  if(!credential.test(token))throw new InputError('Unable to create this private link.');
  return location.origin+'/invite#'+token;
}
export const forgetInvite=()=>writeSession(guestKey);
export const dismissedExample=()=>readSession('whos-in:dismissed')??'';
export const rememberDismissal=(id?:string)=>writeSession('whos-in:dismissed',id);
/** A signed-in organizer who looks at the sample trip comes back to their own session afterwards. */
export const setAccountAside=(session?:Session)=>writeSession(asideKey,session&&JSON.stringify(session));
export const accountAside=()=>readOrganizer(asideKey);
export function readOrganizer(key=hostKey):Session|undefined{
  try{
    const user=JSON.parse(readSession(key)??'null');
    if(user && credential.test(user.token) && (!user.id || credential.test(user.id)))return user;
  }catch{ /* an invalid tab session never grants access */ }
}
/** The last state of the open trip, kept in this tab. It helps when the connection is slow or gone. */
export type Copy={id:string;at:number;data:Snapshot;hotel?:Hotel;config?:WebMode};
export const keepCopy=(copy?:Copy)=>writeSession('whos-in:copy',copy&&JSON.stringify(copy));
export function lastCopy(id?:string):Copy|undefined{
  try{const copy=JSON.parse(readSession('whos-in:copy')??'null') as Copy|null;if(copy&&copy.id===id&&copy.data.plan.id===id)return copy}
  catch{ /* no copy */ }
}
export function saveOrganizer(session?:Session){writeSession(hostKey,session?JSON.stringify(session):undefined)}
/** Decimal places of a currency: two for INR, none for JPY. */
function places(currency:string){
  try{return new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2}
  catch{return 2}
}
/** "₹", "Rs", "$" or "USD" next to an amount in this currency. */
function fits(sign:string,currency:string){
  const typed=sign.replace(/[.\s]/g,'').toUpperCase();
  try{
    const known=new Intl.NumberFormat('en',{style:'currency',currency,currencyDisplay:'narrowSymbol'}).formatToParts(0).find(p=>p.type==='currency')?.value.toUpperCase();
    return !typed||typed===currency||typed===known||(typed==='RS'&&currency==='INR');
  }catch{return typed===currency}
}
/** Reads an amount as people write it: "6,000", "₹1,00,000.50", "6000/-", "6 000" or ".50". */
export const cents=(raw:string,currency='INR')=>{
  const digits=places(currency);
  const signs:string[]=[];
  const mark=(found:string)=>{signs.push(found);return ''};
  let text=raw.normalize('NFKC').trim().replace(/\s*\/-$/,'')
    .replace(/^(?:\p{Sc}|rs\.?(?=[\s\d.])|[a-z]{3}(?=[\s\d.]))\s*/iu,mark).replace(/\s*(?:\p{Sc}|\b[a-z]{3})$/iu,mark);
  if(/\d/.test(text)&&!signs.every(sign=>fits(sign,currency)))throw new InputError(`Enter the amount in ${currency}, without another currency.`);
  if(/^\d{1,3}(?:[, ]\d{2,3})*[, ]\d{3}(?:\.\d*)?$/.test(text))text=text.replace(/[, ]/g,'');
  const [,units='',fraction='']=/^(\d{0,11})(?:\.(\d*))?$/.exec(text)??[];
  if(!(units||fraction)||fraction.length>digits)
    throw new InputError(digits?`Enter an amount such as 1,250 or 1250.${'50'.padEnd(digits,'0')}.`:'Enter a whole amount such as 1,250.');
  return Number(units||0)*10**digits+Number(fraction.padEnd(digits,'0')||0);
};
/** An amount for an input field, without a currency sign. */
export const plainAmount=(minor:number,currency='INR')=>{
  const unit=10**places(currency);
  return minor%unit?(minor/unit).toFixed(places(currency)):String(minor/unit);
};
export function money(minor:number,currency='INR'){
  const digits=places(currency),unit=10**digits;
  try{return new Intl.NumberFormat(currency==='INR'?'en-IN':'en-US',{style:'currency',currency,minimumFractionDigits:minor%unit?digits:0,maximumFractionDigits:digits}).format(minor/unit)}
  catch{return currency+' '+(minor/unit).toFixed(digits)}
}
export const statusLabel={confirmed:'Going',tentative:'Maybe',cancelled:'Not going'};
/** Where a saved message came from. */
const apps:Record<Reference['app'],string>={whatsapp:'WhatsApp',telegram:'Telegram',instagram:'Instagram',messenger:'Messenger',paste:'Pasted text',screenshot:'Screenshot',manual:'Edited by the organizer'};
export const appLabel=(app:string)=>apps[app as Reference['app']]??app;
export const stateLabel={applied:'Applied',pending:'Pending',stale:'Out of date',declined:'Declined'};
/** What the organizer still has to look at. The planner's answers use the same list. */
export const todo=(plan:Plan)=>attention(plan,money);
export type Todo=Attention;
/** The history entry for each saved change. */
export const actionNames:Record<string,string>={
  create:'Created the plan',links:'Created a personal link',revoke:'Revoked personal links',contacts:'Updated a verified contact',
  participants:'Added a person',identify:'Named a guest',activities:'Added an activity',schedule:'Changed the schedule',
  attendance:'Updated attendance',tasks:'Added a task',questions:'Asked a question',proposals:'Created proposals',dismiss:'Settled an open point',
  decision_attendance:'Decided on attendance',decision_split:'Reviewed an expense',decision_task:'Reviewed a task',
  participant:'Updated a personal response',payments:'Reported a payment','import-payment':'Reported a payment from a chat',
  withdraw_payment:'Withdrew a payment report',receipt:'Confirmed a receipt',
  evidence:'Added a source',excerpts:'Saved a message excerpt',remove_excerpt:'Removed a message excerpt',proof:'Added payment evidence',
};
const byName=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
/** Everyone in the plan by name. Saved IDs are random, so their own order means nothing. */
export const people=(plan:Plan)=>Object.values(plan.participants).sort((a,b)=>byName.compare(a.name,b.name));
/** The same order for a list of IDs, such as the shares of a bill. */
export const inNameOrder=(plan:Plan,ids:Iterable<string>)=>[...ids].sort((a,b)=>byName.compare(who(plan,a),who(plan,b)));
export const who=(plan:Plan,id?:string)=>id==='organizer'?'Organizer':id?plan.participants[id]?.name??'Unknown person':'Unassigned';
export const statuses=(activity:Activity)=>Object.values(activity.attendance).filter(p=>p.status==='confirmed'&&!p.disputed&&!p.reconfirm).length;
export function dates(plan:Plan){
  const all=Object.values(plan.activities).map(a=>a.date).filter((v):v is string=>!!v).sort();
  const first=all[0],last=all.at(-1);
  if(!first||!last)return 'Dates open';
  if(!isDate(first)||!isDate(last))return first===last?first:first+' – '+last;
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).formatRange(new Date(first),new Date(last));
}
const isDate=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s));
export const displayDate=(d?:string)=>d&&isDate(d)?new Date(d).toLocaleDateString('en-GB',{day:'numeric',weekday:'short',month:'short',timeZone:'UTC'}):d;
export const displayTime=(t?:string)=>t&&/^\d\d:\d\d$/.test(t)?(Number(t.slice(0,2))%12||12)+t.slice(2)+(Number(t.slice(0,2))<12?' am':' pm'):t;
export const schedule=inOrder;
export const pending=(p:Plan)=>p.proposals.filter(x=>x.state==='pending');
export function required(p:Proposal){
  return p.item.required.filter(id=>!p.votes.some(v=>v.accept&&v.person===id));
}
export function waitsForOthers(plan:Plan,p:Proposal){
  return p.dependencies.some(id=>plan.proposals.find(prev=>prev.id===id)?.state!=='applied');
}
export function describe(plan:Plan,item:Item){
  if(item.kind==='attendance')return who(plan,item.person)+' · '+(plan.activities[item.activity]?activityLabel(plan,item.activity):'Activity');
  if(item.kind==='task')return (plan.tasks[item.task]?.title ?? 'Task')+' → '+who(plan,item.after);
  return item.title;
}
/** Names from a pasted list. List numbers and bullets go, everything else stays as typed. */
export const splitNames=(list:string)=>list.split(/[\n\r,;]+/)
  .map(part=>part.trim().replace(/^(?:(?:[-–—•·▪◦‣●○]\uFE0F?|\*(?=\s|$)|\(?\p{Nd}{1,3}\s*[.):–-]+(?!\p{Nd})|\d\uFE0F?\u20E3)\s*)+/u,'')).filter(Boolean);
/** Names that are in the list more than once, each as it was typed first. */
export function repeated(names:string[]){
  const keys=names.map(n=>n.toLowerCase());
  return names.filter((_,i)=>keys.indexOf(keys[i]!)===i&&keys.lastIndexOf(keys[i]!)>i);
}
/** A link to one of these addresses opens only on the computer that runs the planner. */
export const onlyThisComputer=(hostname:string)=>['localhost','127.0.0.1','[::1]'].includes(hostname);
/** What waits for this person and is only visible with a link that includes expenses. */
export const waitingCosts=(plan:Plan,person:string)=>[
  ...(pending(plan).some(p=>p.item.kind==='split'&&required(p).includes(person))?['a cost to approve']:[]),
  ...(plan.payments.some(p=>p.status==='reported'&&p.to===person)?['a payment to confirm']:[]),
];
export type Details=Partial<Record<'title'|'date'|'time'|'venue'|'destination',string>>;
/** The typed details that differ from the saved ones. A null removes a saved detail. */
export const activityUpdate=(typed:Details,a?:Activity)=>Object.fromEntries(Object.entries(typed)
  .map(([k,v])=>[k,v.trim()||null] as const).filter(([k,v])=>v!==(a?.[k as keyof Details]??null))) as {[K in keyof Details]:string|null};
/** What else happens when this update is saved. `seen` is the activity as it was when the form opened. */
export function updateWarnings(plan:Plan,a:Activity,update:ReturnType<typeof activityUpdate>,seen=a){
  const keys=Object.keys(update) as (keyof Details)[];
  const newer=keys.filter(k=>a[k]!==seen[k]).map(k=>{
    const value=k==='date'?displayDate(a.date):k==='time'?displayTime(a.time):a[k];
    return (k==='title'?'name':k)+(value?' “'+value+'”':' removed');
  });
  const moved=keys.some(k=>k!=='title');
  return [
    newer.length&&'Changed in the meantime: '+newer.join(', ')+'. Saving replaces that.',
    moved&&Object.values(a.attendance).some(r=>r.status==='confirmed'||r.disputed)&&'Existing confirmations will move to “Maybe” until each person confirms the new details.',
    moved&&pending(plan).some(p=>p.item.activity===a.id)&&'Related pending requests will expire.',
  ].filter(v=>!!v);
}
/** What the person answered, and what the organizer recorded. Both are there only while they conflict. */
export function replies(person:string,row?:Activity['attendance'][string]){
  return row?.actor===person?{own:row.status,recorded:row.disputed}:{own:row?.disputed,recorded:row?.status};
}
/** Tasks by due date and title. Tasks without a date come last. */
export const tasksInOrder=(plan:Plan)=>Object.values(plan.tasks).sort((a,b)=>
  Number(!a.due)-Number(!b.due)||byName.compare(a.due??'',b.due??'')||byName.compare(a.title,b.title));
/** The digits of a code, also when it was typed or pasted as "123 456". */
export const codeDigits=(raw:string)=>raw.normalize('NFKC').replace(/\D/g,'').slice(0,6);
/** The last code that was sent. The server allows five tries in five minutes, and a new code after 30 seconds. */
export type SentCode={
  at:number;tries:number;again?:boolean;destination?:string;expires?:number;
  /** Only the example shows its code. */
  code?:string;verified?:boolean;
  /** Why this code no longer works. */
  over?:string;
};
export const codeOver=(tries:number,age:number)=>
  tries>=5?'Too many wrong codes. Request a new one.':age>=300000?'This code has expired. Request a new one.':undefined;
export const codeWait=({at,over}:SentCode,now:number)=>{
  const seconds=Math.max(1,Math.ceil((at+30000-now)/1000));
  return (over?'':'The last code still works. ')+`You can request a new one in ${seconds} second${seconds===1?'':'s'}.`;
};
type Visible=Pick<NonNullable<Guest['activities']>[number],'title'|'date'|'time'|'venue'|'destination'>;
/** A reply from somebody else also changes the version of an activity. These are the details that people see. */
export const sameDetails=(a:Visible,b:Visible)=>(['title','date','time','venue','destination'] as const).every(k=>a[k]===b[k]);
/** A closed request in the words of the person who was asked. */
export function pastRequest(p:GuestProposal){
  const state=p.state==='applied'?'Approved':p.state==='declined'?'Declined':'Expired';
  if(p.kind==='split'){
    const {title,was,amount,currency}=p as ChargeVote;
    return {title,state,detail:(was?'Changed':'New')+' cost: '+money(amount,currency)+' for you'+(state==='Approved'?'':'. Nothing was agreed.')};
  }
  return 'task' in p&&p.task?{title:p.task,state,detail:'Task'}:
    {title:p.activity,state,detail:'RSVP'+('after' in p&&p.after?': '+statusLabel[p.after]:'')};
}
