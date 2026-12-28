import type { ReactNode } from 'react';
import type { WebMode } from '../api.js';

const Part=({id,title,children}:{id:string;title:string;children:ReactNode})=>
  <section className="sect" aria-labelledby={id}><h2 id={id} className="h2">{title}</h2>{children}</section>;
const Points=({children}:{children:ReactNode})=><ul className="rows plain-rows">{children}</ul>;

/** What the site keeps. It says only what the server and the pages really do in this mode. */
export function Privacy({config}:{config:WebMode}){
  const open=config.mode==='public',hosted=open||config.mode==='connected',cloud=config.analysis==='cloud';
  return <div className="wrap plain-page"><div className="page-head"><div><h1 className="h1">Privacy</h1>
      <p className="sub1">{open?'This site is a sample. Please keep real messages and names out of it.':'What Who’s In? keeps, and who can see it.'}</p></div></div>
    <Part id="kept" title="What is kept"><Points>
      <li><b>The sample trip.</b> {hosted?'Everything you do in it closes after two hours and is deleted when the next sample trip is opened after that. Ending the session deletes it at once.':'It stays on this computer.'}</li>
      {!open&&<li><b>Your own trips.</b> The names, plans, costs, answers and history that you save, and the messages you choose to save with a change.</li>}
      {!open&&<li><b>Email addresses.</b> The one you sign in with is kept only as a code that cannot be read back. The address you save for a person in a trip is kept as it is, to send them a code. Friends never see it.</li>}
      {hosted&&<li><b>Your network address.</b> A scrambled form of it limits how often the site can be used. The company that runs our servers also sees it, as on every website.</li>}
    </Points></Part>
    <Part id="chats" title="Your chats"><Points>
      <li><b>A chat export</b> is opened in your browser. The file is not uploaded.</li>
      <li><b>Reading a chat with AI</b> {open?'is switched off on this site. The sample shows a saved answer.':cloud?'sends only the messages you choose, with the senders’ names hidden first, and only after you allow it. Anthropic or OpenAI reads them for us.':config.analysis?'happens on this computer.':'is switched off on this site.'}</li>
    </Points></Part>
    <Part id="seen" title="Who can see a trip"><Points>
      <li><b>The organizer</b> sees all of it.</li>
      <li><b>A friend with a private link</b> sees the plan and what it means for them. Anybody who has the link can open it, so share it only with that friend. Links end after seven days at the latest.</li>
    </Points></Part>
    <Part id="browser" title="In your browser"><Points>
      <li><b>No cookies, no adverts, no tracking.</b> The tab remembers your session and the last state of the open trip until you close it or sign out, and the browser remembers whether you like it light or dark.</li>
    </Points></Part>
    <Part id="where" title="Where it is, and how to have it deleted"><Points>
      {hosted&&<li><b>Vercel</b> runs the site and <b>Neon</b> stores the trips, both in Singapore.{!open&&' An email service delivers the codes.'}</li>}
      <li><b>To ask a question or have a trip deleted,</b> <a href="https://github.com/yash-vks-chauhan/whos-in/issues" rel="noopener noreferrer">open an issue on GitHub</a>. Issues are public, so leave out names, messages and links.</li>
    </Points></Part></div>;
}
/** An address that this site does not have. */
export const Lost=()=><div className="wrap"><div className="page-head"><div><h1 className="h1">This page is not here</h1><p className="sub1">The address may have a typing mistake.</p></div></div>
  <div className="hero-acts"><a className="btn" href="/">Go to the start</a><a className="btn plain" href="/sample">Open the sample trip</a></div></div>;
