import type { Plan, Activity, Person, Proposal, Item } from '../src/domain/plan.js';
import type { Reference } from '../src/domain/evidence.js';
import type { Preview, simulate } from '../src/domain/proposals.js';
import type { personal } from '../src/server/workspace.js';
import type { analyze } from '../src/server/analysis.js';
import type { WebMode } from '../src/server/site.js';
import type { Chat } from '../src/chat.js';
export type { Plan, Activity, Person, Proposal, Item, Preview, Reference, WebMode, Chat };
export type Change = Preview['changes'][number];
export type Simulation = ReturnType<typeof simulate>;
export type Result = Awaited<ReturnType<typeof analyze>>;
export type Guest = ReturnType<typeof personal>;
export type GuestProposal = Guest['proposals'][number];
export type ChargeVote = GuestProposal & { kind: 'split'; title:string; currency:string; amount:number; was:number; increase:number };
export type Trip = { id:string; revision:number; title:string; demo:boolean };
export type Session = { id: string; token:string; expires?:number; demo:boolean };
export type Snapshot = {
  plan: Plan; readOnly: boolean; excerpts:Record<string,string|null>;
  balances:Record<string,Record<string,number>>;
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
export const uuid=()=>crypto.randomUUID();
export const planURL=(id:string,action='')=>'/api/plans/'+id+(action?'/'+action:'');
const labels:Record<string,string>={
  access_unavailable:'This session has expired or the link has been revoked.',
  plan_unavailable:'This plan is no longer available. It may have been reset.',
  invalid_or_expired_code:'This code is incorrect or expired. Check it or request a new one.',
  verification_required:'Please verify the exact amount first.',
  delivery_unavailable:'No verified delivery channel is available. Check the contact with the organizer.',
  verification_unavailable:'The code expired. Request another code to continue.',
  refresh_plan:'Someone updated the plan. Close this window and refresh before trying again.',
  review_activity:'This activity changed. Review the latest schedule and respond again.',
  unchanged_attendance:'That reply is already recorded.',
  already_decided:'Your decision was already recorded.',
  waiting_for_attendance:'Confirm attendance before deciding on the amount.',
  invalid_task:'Choose a different task owner.',
  resolve_attendance_first:'Resolve the conflicting replies in People before going further.',
  guest_shares_require_review:'Choose a custom split to set a share for each guest.',
  empty_contributors:'Confirm at least one person or specify a custom split.',
  select_less:'This selection is too large. Choose fewer messages.',
  select_shorter_excerpt:'Choose a shorter conversation and try again.',
  review_source_mapping:'Check the participant matches and the message linked to each activity.',
  review_excerpts:'Select only new excerpts from the changes you are proposing.',
  review_redactions:'The excerpt may contain personal details. Review and mask them before continuing.',
  analysis_failed_retry:'Analysis stopped before any change was applied. Check History → Sources & agent runs for the failed step.',
  agent_unavailable:'Analysis is unavailable in this workspace. You can still review the messages locally.',
  agent_busy:'Another analysis is running. Wait for it to finish before trying again.',
  wait_before_resend:'Wait 30 seconds before requesting another code.',
  demo_busy_use_replay:'The demo is busy. Recorded examples are available in Trace lab.',
  reset_demo:'This demo reached its change limit. Start a fresh example from the plan menu.',
  proposal_closed:'This request is no longer active. Refresh to see the latest decision.',
  changed_amount:'The amount changed. Review the updated request.',
  retry_later:'Too many requests. Wait a minute before trying again.',
  demo_operation_unavailable:'This action is unavailable in the public example.',
  possible_duplicate_payment:'A similar payment already exists. Check the payment history.',
  network:'Could not reach the planner. Check the connection and refresh to see the latest plan.',
  local_ocr_failed:'Could not read this screenshot here. Try a clearer crop or paste the text instead.',
  review_possible_duplicate:'A similar payment is already recorded. Check the previous receipts.',
  refresh_preview:'The plan changed. Open a new preview to review the latest amounts.',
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

const credential=/^[\w-]{43}$/;
const guestKey='whos-in:guest', hostKey='whos-in:organizer';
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
export function readOrganizer():Session|undefined{
  try{
    const user=JSON.parse(readSession(hostKey)??'null');
    if(user && credential.test(user.token) && (!user.id || credential.test(user.id)))return user;
  }catch{ /* an invalid tab session never grants access */ }
}
export function saveOrganizer(session?:Session){writeSession(hostKey,session?JSON.stringify(session):undefined)}
export const cents=(raw:string)=>{
  const trimmed=raw.trim();
  if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(trimmed))throw new InputError('Use a positive amount with up to two decimal places.');
  const [units,fraction='']=trimmed.split('.');
  return Number(units)*100+Number(fraction.padEnd(2,'0'));
};
export function money(minor:number,currency='INR'){
  try{return new Intl.NumberFormat(currency==='INR'?'en-IN':'en-US',{style:'currency',currency,minimumFractionDigits:minor%100?2:0,maximumFractionDigits:2}).format(minor/100)}
  catch{return currency+' '+(minor/100).toFixed(2)}
}
export const statusLabel={confirmed:'Going',tentative:'Maybe',cancelled:'Not going'};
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
export const schedule=(p:Plan)=>Object.values(p.activities).sort((a,b)=>((a.date??'~')+(a.time??'')).localeCompare((b.date??'~')+(b.time??'')));
export const pending=(p:Plan)=>p.proposals.filter(x=>x.state==='pending');
export function required(p:Proposal){
  return p.item.required.filter(id=>!p.votes.some(v=>v.accept&&v.person===id));
}
export function waitsForOthers(plan:Plan,p:Proposal){
  return p.dependencies.some(id=>plan.proposals.find(prev=>prev.id===id)?.state!=='applied');
}
export function describe(plan:Plan,item:Item){
  if(item.kind==='attendance')return who(plan,item.person)+' · '+plan.activities[item.activity]?.title;
  if(item.kind==='task')return (plan.tasks[item.task]?.title ?? 'Task')+' → '+who(plan,item.after);
  return item.title;
}
export function readableWarning(plan:Plan,text:string){
  const id=text.match(/^Review owner of (.+)\.$/)?.[1];
  const task=id?plan.tasks[id]:undefined;
  return task?who(plan,task.owner)+' is responsible for '+task.title+'. Choose a new owner if needed.':text;
}
