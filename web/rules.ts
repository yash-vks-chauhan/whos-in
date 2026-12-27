import type { Charge } from '../src/domain/plan.js';
import { list } from '../src/domain/wording.js';
import { cents,inNameOrder,InputError,money,who,type Change,type Item,type Plan,type Proposal } from './api.js';

// What the server accepts, so that a screen can say it before anything is sent.
// The originals in src/domain bring a validation library of 450 KB with them, so
// these few lines are written again. tests/web.test.ts compares both.

/** All names, also when there are many. Nobody who pays may hide behind "and 5 more". */
export const together=(plan:Plan,ids:string[])=>list(ids.map(id=>who(plan,id)),Infinity);

/** Who shares an equal split of this activity today, and what stands in the way of one. */
export function sharing(plan:Plan,activity:string){
  const replies=plan.activities[activity]?.attendance??{};
  const all=inNameOrder(plan,Object.keys(plan.participants));
  // Someone who was asked to confirm again keeps the place until the answer comes.
  const going=all.filter(id=>replies[id]?.status==='confirmed'||replies[id]?.reconfirm);
  return {
    going,guests:going.filter(id=>plan.participants[id]!.host),disputed:all.filter(id=>replies[id]?.disputed),
    silent:all.filter(id=>!replies[id]),unsure:all.filter(id=>replies[id]?.status==='tentative'&&!going.includes(id)),
  };
}
/** True when an equal split today gives the shares that were agreed for this bill. */
export function isEqual(plan:Plan,bill:Charge){
  const {going}=sharing(plan,bill.activity),each=Math.floor(bill.total/going.length);
  return going.length>0&&Object.keys(bill.shares).every(id=>!bill.shares[id]||going.includes(id))
    &&going.every(id=>[each,each+1].includes(bill.shares[id]??0));
}

/** An amount above zero from a form. The error says what is wrong with the text. */
export function positive(raw:string,currency:string){
  const value=cents(raw,currency);
  if(!value)throw new InputError('Enter an amount greater than zero.');
  return value;
}
/** The amount typed so far, or nothing while the text is not an amount yet. */
export function typed(raw:string,currency:string){
  try{return cents(raw,currency)}catch{return undefined}
}
/** What is missing in custom shares, in words. Empty until every amount can be read. */
export function leftToShare(total:string,shares:string[],currency:string){
  const bill=typed(total,currency),parts=shares.map(raw=>raw.trim()?typed(raw,currency):0);
  if(!bill||parts.includes(undefined))return '';
  const left=parts.reduce<number>((n,part)=>n-part!,bill);
  return left>0?money(left,currency)+' left to share':left<0?money(-left,currency)+' too much':'The shares add up to the bill.';
}
/** What a person has paid toward one bill, with reports that still wait for a receipt. */
export const paidToward=(plan:Plan,expense:string,person:string)=>plan.payments.reduce((sum,p)=>
  p.expense!==expense?sum:p.from===person?sum+p.amount:p.to===person?sum-p.amount:sum,0);

/** The person's own answer that this request would replace. */
export function overruled(plan:Plan,item:Item){
  if(item.kind!=='attendance')return;
  const row=plan.activities[item.activity]?.attendance[item.person];
  return row?.actor===item.person&&!row.reconfirm&&row.status!==item.after?row.status:undefined;
}
/** The plan already says this. The server refuses such a change, and the whole preview with it. */
export function recorded(plan:Plan,change:Change){
  if(change.kind==='task')return plan.tasks[change.task]?.owner===change.after;
  if(change.kind!=='attendance')return false;
  const row=plan.activities[change.activity]?.attendance[change.person];
  return row?.status===change.after&&!row.reconfirm&&!row.disputed;
}
/** The change behind a closed request, ready to be asked again. Nothing when it makes no sense any more. */
export function askAgain(plan:Plan,p:Proposal):Change|undefined{
  const {item}=p,activity=plan.activities[item.activity];
  const here=(ids:string[])=>ids.every(id=>plan.participants[id]);
  if(!activity)return;
  if(item.kind!=='split'){
    const change:Change=item.kind==='task'?{kind:'task',task:item.task,after:item.after}:{kind:'attendance',activity:item.activity,person:item.person,after:item.after};
    if(item.kind==='task'&&!plan.tasks[item.task])return;
    return here([item.kind==='task'?item.after:item.person])&&!recorded(plan,change)?change:undefined;
  }
  const bill=plan.expenses[item.expense];
  const paying=Object.keys(item.after).filter(id=>item.after[id]);
  if(!here([item.payer,...paying]))return;
  // An equal split is calculated again for the people of today. Equal amounts for only some of
  // them were chosen by hand, unless the replies changed since. With a guest it is always by hand.
  const {going,guests}=sharing(plan,item.activity);
  const amounts=paying.map(id=>item.after[id]!);
  const since=item.rosterVersion+p.dependencies.filter(id=>plan.proposals.some(x=>x.id===id&&x.state==='applied')).length;
  const same=paying.length===going.length&&paying.every(id=>going.includes(id));
  const equal=Math.max(...amounts)-Math.min(...amounts)<=1&&!guests.length&&(same||activity.rosterVersion!==since);
  if(equal&&!going.length)return;
  return {kind:'split',expense:item.expense,
    ...(bill?bill.total===item.total?{}:{newTotal:item.total}:{create:{title:item.title,currency:item.currency,payer:item.payer,activity:item.activity,total:item.total}}),
    ...(equal?{}:{shares:Object.fromEntries(paying.map(id=>[id,item.after[id]!]))})};
}

/** Says who pays when a closed bill request is asked again. */
export function sharesAgain(plan:Plan,activity:string,shares?:Record<string,number>){
  if(!shares)return 'If you ask again, the bill is split equally between '+together(plan,sharing(plan,activity).going)+'.';
  const absent=inNameOrder(plan,Object.keys(shares)).filter(id=>plan.activities[activity]?.attendance[id]?.status==='cancelled');
  return 'If you ask again, the shares stay the same'+(absent.length?', also for '+together(plan,absent)+', who '+(absent.length>1?'are':'is')+' not going':'')+'.';
}

/** The longest beginning that fits, without splitting an emoji or an accent. */
export function cut(text:string,max=120){
  if(text.length<=max)return text;
  // Firefox has no Segmenter before version 125. Whole code points are the next best thing.
  const characters=Intl.Segmenter?Array.from(new Intl.Segmenter().segment(text),part=>part.segment):Array.from(text);
  let end=0;
  for(const part of characters){
    if(end+part.length>max)break;
    end+=part.length;
  }
  return text.slice(0,end).trimEnd();
}
/** Why an analysis stopped, and what can help. */
export function failureHint(reason?:string){
  switch(reason){
    case 'timeout':return 'The model timed out. Wait for other runs to finish, then try a shorter selection.';
    case 'provider':return 'The local model did not respond. Check that Ollama and the selected model are running.';
    case 'context':case 'generation':case 'budget':return 'The run reached its size limit. Try a shorter exchange including the original invitation.';
    case 'lookup':return 'The model did not retrieve the source messages correctly. Check tool support before retrying.';
    case 'missed_burst':return 'Some replies could not be settled together. Choose 80 messages or fewer and try again.';
    case 'activity':case 'reference':case 'evidence':return 'A reply could not be matched to the source messages. Check the invitation and reply links.';
    case 'schema':return 'The model returned an unreadable attendance report. Retry a smaller selection.';
    case 'trace':return 'The run could not finish its trace. Check the trace settings.';
    default:return 'Check the selected messages and the model settings before you try again.';
  }
}
