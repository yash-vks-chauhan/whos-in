import { Component,type FormEvent,type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { codeDigits,codeOver,errorText,people,request,RequestError,type Session,type WebMode } from '../api.js';
import WhosIn from '../look/index.js';
import { still } from '../route.js';
import { listed,load,shortDates,toned,type Ready } from '../trip.js';
import { PlainBar,Screen } from './screen.js';
import { WaitButton } from '../waits.js';

const samples=['482913','607254','135860'] as const;
const address=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const wrongCode='This code is wrong or too old.';
type Mark='idle'|'success'|'error';
type Props={
  config:WebMode;after?:ReactNode;
  /** Opens the sample trip and returns it. */
  sample:()=>Promise<Ready|undefined>;
  /** Keeps the session. A new account can still be without a trip. */
  enter:(session:Session,ready?:Ready)=>void;
};
type State={
  step:'email'|'code'|'done';live:boolean;email:string;bad:boolean;sent:number;left:number;code:string;mark:Mark;
  /** Why the address or the code was refused. */
  wrong:string;sending:boolean;
  /** The trip that opens next. Null when the trips could not be read, undefined when there is none. */
  trip?:Ready|null;
};

/**
 * The three steps of the design. With email set up on the server the code is real. Otherwise the page
 * shows a sample code, says that no email was sent, and leads to the sample trip.
 */
export class SignIn extends Component<Props,State>{
  override state:State={step:'email',live:false,email:'',bad:false,sent:0,left:30,code:'',mark:'idle',wrong:'',sending:false};
  timers:ReturnType<typeof setTimeout>[]=[];
  check?:ReturnType<typeof setTimeout>;
  clock?:ReturnType<typeof setInterval>;
  field:HTMLInputElement|null=null;
  slot:HTMLInputElement|null=null;
  fresh=false;
  gone=false;
  sentAt=0;
  /** The address that the last code went to, and how often a code for it was tried. */
  sentTo='';
  tries=0;
  later(ms:number,f:()=>void){this.timers.push(setTimeout(f,ms))}
  override componentDidMount(){this.gone=false}
  override componentWillUnmount(){this.gone=true;this.timers.forEach(clearTimeout);clearTimeout(this.check);clearInterval(this.clock)}
  emailRef=(el:HTMLInputElement|null)=>{this.field=el};
  codeRef=(el:HTMLInputElement|null)=>{if(el&&el!==this.slot&&this.state.live)el.focus({preventScroll:true});this.slot=el};
  focusTitle=(el:HTMLHeadingElement|null)=>{if(el&&this.fresh){this.fresh=false;el.focus({preventScroll:true})}};
  get real(){return !!this.props.config.email}
  startClock(){
    this.sentAt=Date.now();this.tries=0;clearTimeout(this.check);
    return {sent:this.state.sent+1,code:'',mark:'idle' as const,wrong:'',left:this.tick()};
  }
  tick(){
    const wait=()=>Math.max(0,30-Math.floor((Date.now()-this.sentAt)/1000));
    clearInterval(this.clock);
    this.clock=setInterval(()=>{const left=wait();this.setState({left});if(!left)clearInterval(this.clock)},1000);
    return wait();
  }
  /** Asks the server for a code. The last one still works when it was sent less than 30 seconds ago. */
  async ask(to:string){
    if(!this.real)return this.startClock();
    this.setState({sending:true});
    try{
      await request('/api/auth/start',{body:{email:to}});
      this.sentTo=to;
      return this.startClock();
    }catch(e){
      if(e instanceof RequestError&&e.code==='wait_before_resend'&&this.sentTo===to)
        return {sent:this.state.sent,code:'',mark:'idle' as const,wrong:'',left:this.tick()};
      throw e;
    }finally{if(!this.gone)this.setState({sending:false})}
  }
  problem(e:unknown){
    return e instanceof RequestError&&e.code==='delivery_unavailable'?'The code could not be sent. Check the address and try again.':errorText(e);
  }
  send=async(e:FormEvent)=>{
    e.preventDefault();
    const to=this.state.email.trim();
    if(this.state.sending)return;
    if(!address.test(to)){this.setState({bad:true,wrong:''});this.field?.focus();return}
    if(!this.real){this.setState({step:'code',live:true,email:to,bad:false,...this.startClock()});return}
    try{
      const next=await this.ask(to);
      if(!this.gone)this.setState({step:'code',live:true,email:to,bad:false,...next});
    }catch(error){if(!this.gone){this.setState({wrong:this.problem(error)});this.field?.focus()}}
  };
  again=async()=>{
    if(this.state.sending)return;
    try{const next=await this.ask(this.state.email);if(!this.gone){this.setState(next);this.slot?.focus()}}
    catch(error){if(!this.gone)this.setState({wrong:this.problem(error)})}
  };
  toEmail=()=>{
    clearTimeout(this.check);clearInterval(this.clock);
    this.setState({step:'email',live:true,code:'',mark:'idle',wrong:''});
    this.later(60,()=>{this.field?.focus();this.field?.select()});
  };
  sample(){return samples[(Math.max(1,this.state.sent)-1)%samples.length]!}
  put(code:string){
    if(this.state.mark==='success')return;
    const one=code.length-this.state.code.length<2;
    clearTimeout(this.check);
    this.setState({code,mark:'idle',wrong:code?'':this.state.wrong});
    // The last marble has to land before the answer comes.
    if(code.length===6)this.check=setTimeout(()=>void this.judge(code),one?520:880);
  }
  fill=()=>{
    const all=this.sample();
    if(still()){this.put(all);return}
    this.setState({code:'',wrong:'',live:true});
    for(let i=1;i<=6;i++)this.later(60+i*130,()=>{
      // On a busy device two digits can be due in the same moment. Each one lands before the next is looked at.
      if(this.state.step==='code'&&this.state.code===all.slice(0,i-1))flushSync(()=>this.put(all.slice(0,i)));
    });
  };
  async judge(code:string){
    let session:Session|undefined;
    let trip:Promise<Ready|null|undefined>;
    const sent=this.state.sent;
    if(this.real){
      const over=codeOver(this.tries,Date.now()-this.sentAt);
      if(over)return this.refuse(over);
      try{
        const {token}=await request<{token:string}>('/api/auth/confirm',{body:{email:this.state.email,code}});
        session={token,id:'',demo:false};
      }catch(e){
        if(this.gone||this.state.code!==code||this.state.sent!==sent)return;
        const wrong=e instanceof RequestError&&e.code==='invalid_or_expired_code';
        if(wrong)this.tries++;
        return this.refuse(wrong?codeOver(this.tries,Date.now()-this.sentAt)??wrongCode:errorText(e));
      }
      if(this.gone)return;
      // The code is used up, so the session is kept even when the trips cannot be read yet.
      this.props.enter(session);
      trip=load(session).catch(()=>null);
    }else{
      if(code!==this.sample()||Date.now()-this.sentAt>=300000)return this.refuse(wrongCode);
      trip=this.props.sample();
    }
    this.setState({mark:'success',wrong:''});
    const landed=new Promise<void>(done=>this.later(420,done));
    try{
      const [ready]=await Promise.all([trip,landed]);
      if(this.gone||this.state.step!=='code'||this.state.mark!=='success')return;
      if(!session&&!ready)throw Error('No sample trip.');
      clearInterval(this.clock);
      this.fresh=true;
      this.props.enter(session??ready!.session,ready??undefined);
      this.setState({step:'done',live:true,trip:ready});
    }catch(e){if(!this.gone)this.refuse(errorText(e))}
  }
  refuse(wrong:string){
    this.setState({mark:'error',wrong});
    this.later(460,()=>{if(this.state.mark==='error')this.setState({code:'',mark:'idle'})});
  }
  override render(){
    const {config,after}=this.props;
    const {step,live,email,bad,left,code,mark,wrong,sending,trip}=this.state;
    const fresh=live?' si-fresh':'';
    const closed=config.mode==='connected'&&!config.email;
    const names=trip?people(trip.data.plan).map(p=>p.name):[];
    return <Screen className="sign" step={step}>
      <WhosIn.SignGlass step={step} email={email||(step==='email'?'':'you@example.com')} code={code} mark={mark}/>
      <PlainBar/>
      <main id="content" className="si-main">
        {step==='email'&&<div className={'si-pane is-email'+fresh}>
          <div className="si-words"><h1 className="si-title">Sign in</h1><p>{closed?'Email is not set up on this server yet, so it cannot open your own trips.':'We’ll email you a code. There is no password.'}</p></div>
          {!closed&&<form className="si-form" onSubmit={this.send} noValidate>
            <label className={'sign-label'+(bad||wrong?' is-wrong':'')} htmlFor="si-email" role={wrong?'alert':undefined}>{bad?'That address is not complete':wrong||'Email address'}</label>
            <div className={'pill'+(bad?' is-bad':'')}>
              <input id="si-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="off" enterKeyHint="send" spellCheck={false} placeholder="you@example.com" value={email} readOnly={sending}
                onChange={e=>this.setState({email:e.target.value,bad:false,wrong:''})} ref={this.emailRef} aria-invalid={bad}/>
              <WaitButton type="submit" busy={sending}>Send the code</WaitButton></div></form>}
          <p className="si-foot">Just looking? <a href="/sample">Open the sample trip</a></p></div>}
        {step==='code'&&<><div className={'si-pane is-code'+fresh}>
          <div className="si-words"><h1 className="si-title" tabIndex={-1}>Enter the code</h1><p className={wrong?'is-wrong':''} aria-live="polite">{wrong||(email?'Code for '+email:'Six digits, good for five minutes.')}</p></div>
          <div className="si-under"><button type="button" className="si-link" onClick={this.toEmail}>Use a different email</button>
            <button type="button" className="si-link" disabled={left>0} onClick={this.real?this.again:()=>{this.setState(this.startClock());this.slot?.focus()}}>{left>0?'New code in '+left+' s':'Send a new code'}</button></div>
          {!this.real&&<div className="sign-mail"><span>Sample, no email was sent.</span><b className="num" aria-live="polite">{this.sample().slice(0,3)+' '+this.sample().slice(3)}</b><button type="button" className="btn" onClick={this.fill}>Use it</button></div>}</div>
          <div className={'si-code'+(mark==='error'?' is-off':'')+fresh}>
            <input id="si-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>this.put(codeDigits(e.target.value))}
              onPaste={e=>{
                // "123 456" from an email is longer than the field.
                const text=codeDigits(e.clipboardData.getData('text'));
                if(text){e.preventDefault();this.put(text)}
              }} ref={this.codeRef} aria-label="Six-digit code"/>
            {[0,1,2,3,4,5].map(i=><span key={i} className={'si-digit'+(i===code.length?' is-next':'')} aria-hidden="true">{code[i]?<b>{code[i]}</b>:<i/>}</span>)}</div></>}
        {step==='done'&&<div className={'si-pane is-done'+fresh}><h1 className="si-title" tabIndex={-1} ref={this.focusTitle}>You’re in.</h1>
          <div className="si-trip"><div>
            {names.length>0&&<p className="si-who" aria-hidden="true">{toned(names).slice(0,4).map(({name,tone},i)=><span key={name+i} className={'gm gm-'+tone.toLowerCase()+' is-in'} style={{'--s':'38px'} as object}/>)}</p>}
            {trip?<p><b>{trip.data.plan.title}</b> {shortDates(trip.data.plan)}{names.length>0&&', with '+listed(names)}.</p>:trip===null?<p><b>Signed in</b> Your trips could not be loaded yet.</p>:<p><b>No trip yet</b> Start one with a name and the people who come.</p>}</div>
            <a className="btn" href="/plan">{trip?'Open '+trip.data.plan.title:trip===null?'Try again':'Start a trip'}</a></div></div>}
      </main>{after}
    </Screen>;
  }
}
