import { Unzip,UnzipInflate } from 'fflate';
import { decodeText,ImportError,parseSource,type ImportOptions,type Source } from '../src/client/imports/parse.js';
import { prepare,preview,type Draft } from '../src/client/imports/review.js';
import type { Plan,Reference } from './api.js';

export const maxFile=20*1024*1024;
// No archive paths are opened. Only one plain-text transcript may be decoded,
// with an independent bound on actual output even for a forged ZIP header.
export function readZip(bytes:Uint8Array){
  if(bytes.length>maxFile)throw new ImportError('Use a WhatsApp ZIP without media, up to 20 MB.');
  let found=0,entries=0,decoded=0;
  let ended=false;
  const parts:Uint8Array[]=[];
  const zip=new Unzip(file=>{
    if(++entries>2000)throw new ImportError('Export the chat without media.');
    if(!/\.txt$/i.test(file.name)||/(?:^|\/)(?:__MACOSX|\.|\.{2})(?:\/|$)|(?:^|\/)\._|\\/i.test(file.name))return;
    if(++found>1)throw new ImportError('This archive has several text files. Choose one chat TXT directly.');
    if((file.originalSize??0)>maxFile)throw new ImportError('The expanded transcript exceeds 20 MB.');
    file.ondata=(error,part,final)=>{
      if(error)throw error;
      if((decoded+=part.length)>maxFile)throw new ImportError('The expanded transcript exceeds 20 MB.');
      parts.push(part.slice());
      ended=final;
    };
    file.start();
  });
  zip.register(UnzipInflate);
  for(let pos=0;pos<bytes.length;pos+=8192)zip.push(bytes.subarray(pos,pos+8192),pos+8192>=bytes.length);
  if(found!==1||!ended||!decoded)throw new ImportError('Choose a WhatsApp ZIP containing a single chat TXT file.');
  const out=new Uint8Array(decoded);
  let offset=0;
  for(const chunk of parts){out.set(chunk,offset);offset+=chunk.length}
  return decodeText(out);
}
export async function readExport(files:File[],pasted:string,options:ImportOptions,screenshot?:Source){
  const sources:Source[]=[];
  if(screenshot)sources.push(screenshot);
  if(files.length>10||files.reduce((n,f)=>n+f.size,0)+new TextEncoder().encode(pasted).length>maxFile)
    throw new ImportError('Select up to ten files and 20 MB in total.');
  for(const file of files){
    if(!/\.(txt|json|zip)$/i.test(file.name))throw new ImportError('Choose TXT, JSON or a WhatsApp ZIP.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const zip=/\.zip$/i.test(file.name);
    const text=zip?readZip(bytes):decodeText(bytes);
    sources.push(parseSource(text,{...options,format:zip?'whatsapp':options.format}));
  }
  if(pasted.trim())sources.push(parseSource(pasted,{...options,pasted:true}));
  return prepare(sources);
}
/** Why a message needs a look, or why it is left out. */
const reasons:Record<string,string>={
  'verify-paste':'Check who wrote this',
  'unsupported-line':'The app cannot read the sender or the date of this line',
  'time-out-of-order':'The time does not fit. This may be a line of the message above, or the messages were copied in another order',
  'invalid-date':'This date or time does not exist',
  'unclear-date':'Day and month may be swapped',
  'another-name-inside':'This may contain the message of another person',
  'forwarded-text':'Forwarded. Somebody else may have written it',
  'ambiguous-sender':'Two people may have this name',
  'verify-content-or-sender':'The sender or the text is missing',
  'verify-ocr':'Compare this line with the picture',
  'low-confidence':'Hard to read. Compare this line with the picture',
  cropped:'Cut off at the edge of the picture',
  'conflicting-id':'This import has two versions of this message',
  'possible-duplicate':'The same message is in another file',
  'duplicate-id':'Already in this import',
  'repeated-export':'This chat was added twice',
  'media-only':'Photo or file without text',
  'system-media-or-deleted':'Notice, media or deleted message',
  'service-or-unsent':'Notice, call or deleted message',
};
export const why=(reason:string)=>reasons[reason]??reason.replaceAll('-',' ');
export type Masked=ReturnType<typeof preview>;
/** The selected messages without names. People of the plan are hidden too, also when they wrote nothing here. */
export function excerpt(draft:Draft,rows:string[],redact:string,links:Record<string,string>,people:Plan['participants']={}){
  const phonebook=new Map<string,string>();
  const participants=draft.participants.map(p=>{
    const id=links[p.id];
    if(!id)return p;
    if(!phonebook.has(id))phonebook.set(id,p.id);
    const main=phonebook.get(id)!;
    return {...p,aliasOf:main===p.id?null:main};
  });
  const phrases=redact.split('\n').map(s=>s.trim()).filter(Boolean);
  const planPeople=Object.values(people).map(({id,name})=>({name,sender:phonebook.get(id)}));
  return preview({...draft,participants,redact:phrases,aliasesReviewed:true},{rows,planPeople});
}
export function approvedPayload(draft:Draft,masked:Masked,links:Record<string,string>,mapping:Record<string,string>,batch:string,edited:string[]=[]){
  if(!masked.chat||masked.blocked.length)throw new ImportError('Review the highlighted rows before continuing.');
  const people:Record<string,string>={},activities:Record<string,string>={},provenance:Record<string,Reference[]>={};
  const byId=new Map(draft.messages.map(r=>[r.id,r]));
  const apps=new Map(draft.sources.map(s=>[s.id,s.platform]));
  const references=new Map(masked.reference.map(m=>[m.message,batch+'_'+m.row]));
  const parent=new Map(masked.chat.messages.map(m=>[m.id,m.replyTo]));
  for(const {row,sender,alias,message} of masked.reference){
    const entry=byId.get(row)!;
    const person=links[sender],activity=mapping[row];
    if(person)people[alias]=person;
    if(activity)activities[message]=activity;
    const reply=parent.get(message);
    provenance[message]=[{ref:references.get(message)!,app:edited.includes(row)?'manual':apps.get(entry.source)!,batch,...(reply&&references.has(reply)?{parent:references.get(reply)}:{})}];
  }
  return {chat:masked.chat,people,activities,provenance};
}
