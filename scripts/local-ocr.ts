import { execFile } from 'node:child_process';
import { tmpdir,homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ocrSource } from '../src/client/imports/parse.js';
import { Problem,requireThat } from '../src/domain/plan.js';

const image=z.strictObject({reviewed:z.literal(true),png:z.base64().min(16).max(8388608)});
let active=false;
const swift=fileURLToPath(new URL('../src/client/imports/vision.swift',import.meta.url));
const execute=(input:Buffer,fast:boolean)=>new Promise<string>((resolve,reject)=>{
  const worker=execFile('/usr/bin/swift',[swift,'-',...(fast?['--fast']:[])],{
    encoding:'utf8',timeout:fast?20_000:90_000,killSignal:'SIGKILL',maxBuffer:5_000_000,
    env:{PATH:'/usr/bin:/bin',TMPDIR:tmpdir(),HOME:homedir()},
  },(error,out)=>error?reject({timeout:error.killed}):resolve(out));
  worker.stdin?.on('error',()=>reject({timeout:false}));
  worker.stdin?.end(input);
});
export async function readScreenshot(body:unknown){
  requireThat(process.platform==='darwin','local_ocr_failed',503);
  requireThat(!active,'agent_busy',429);
  const bytes=Buffer.from(image.parse(body).png,'base64');
  requireThat(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),'expected_png',400);
  active=true;
  try{
    let transcript:string;
    let fast=false;
    try{transcript=await execute(bytes,false)}
    catch(e){
      if(!(e as {timeout?:boolean}).timeout)throw e;
      transcript=await execute(bytes,true);fast=true;
    }
    const source=ocrSource(JSON.parse(transcript));
    if(fast)source.warnings.push('fast-ocr-after-timeout');
    return source;
  }catch{throw new Problem(422,'local_ocr_failed')}
  finally{bytes.fill(0);active=false}
}
