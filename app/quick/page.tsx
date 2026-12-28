"use client";
import {useEffect,useRef,useState,useCallback} from "react";
import {ArrowLeft, Check, Copy, Gamepad2, Search, Trophy, Undo2, X} from "lucide-react";
import {lookup} from "../../poll/client";
import {compact,sources,type Choice} from "../../poll/catalog";
import type {QuickCommand,QuickState,QuickGame} from "../../poll/quick-types";
import {VoterStrip,avatarFallback} from "../VoterStrip";
import "./quick.css";

const login="/api/auth/twitch?return=quick";
const count=(n:number)=>n.toLocaleString("en-US")+(n===1?" vote":" votes");
type Run=(cmd:QuickCommand)=>Promise<void>;
const same=(a:Choice,b:Choice)=>a.key===b.key||compact(a.name)===compact(b.name)||!!a.steamId&&a.steamId===b.steamId;

function Cover({game}:{game:Choice}){
 const [index,advance]=useState(0);
 const art=sources(game,true)[index];
 return art?<img className="qb-cover" alt="" src={art} referrerPolicy="no-referrer" onError={()=>advance(n=>n+1)}/>:
  <span className="qb-cover qb-fallback" aria-hidden="true"><Gamepad2 size={32}/></span>
}

function Picker({side,game,other,choose,locked}:{
 side:number;game:Choice|null;other:Choice|null;choose:(game:Choice|null)=>void;locked:boolean
}){
 const [query,type]=useState("");
 const [results,show]=useState<Choice[]>([]);
 const [note,message]=useState("");
 const input=useRef<HTMLInputElement>(null);
 const change=useRef<HTMLButtonElement>(null);
 const restore=useRef(false);
 const label="Game "+(side+1);
 useEffect(()=>{
  if(restore.current){restore.current=false;(game?change.current:input.current)?.focus()}
 },[game]);
 useEffect(()=>{
  const q=query.trim();
  if(game||!q)return;
  const controller=new AbortController();
  const timer=window.setTimeout(async()=>{
   try{
    const {games,limited}=await lookup(q,controller.signal);
    if(controller.signal.aborted)return;
    show(games.slice(0,8));
    message(games.length?"":limited?"Search is limited. Try the full title.":"No matches. Try another title or a Steam ID.");
   }catch{if(!controller.signal.aborted)message("Search failed. Change the title to try again.")}
  },240);
  return ()=>{controller.abort();window.clearTimeout(timer)}
 },[query,game]);
 function edit(value:string){
  type(value);show([]);message(value.trim()?"Searching...":"");
 }
 function select(value:Choice|null){
  if(locked)return;
  edit("");restore.current=true;choose(value)
 }
 return <div className="qb-pick">
  {game?<><strong>{label}</strong>
    <Cover game={game} key={game.key}/>
    <div className="qb-line"><h3>{game.name}</h3>
     <button type="button" ref={change} disabled={locked} onClick={()=>select(null)} aria-label={"Change "+label}>Change</button>
    </div>
   </>:<>
    <label htmlFor={"q-search-"+side}>{label}</label>
    <div className="qb-search">
     <Search size={18} aria-hidden="true"/>
     <input id={"q-search-"+side} type="search" autoComplete="off" placeholder="Title or Steam ID" value={query}
       onChange={e=>edit(e.currentTarget.value)} disabled={locked} aria-controls={"q-results-"+side}
       onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();edit("")}}}/>
    </div>
    <div role="status" className="qb-note">{note}</div>
    <div id={"q-results-"+side} className="qb-results">
     {results.map((item,i)=>{
      const taken=!!other&&same(item,other);
      return <button key={item.key+"-"+i} type="button" onClick={()=>select(item)} disabled={taken||locked}>
       <Cover game={item}/><span>{item.name}{taken&&<small>Already selected</small>}</span>
      </button>
     })}
    </div>
   </>}
 </div>
}

function Setup({previous,run,locked}:{previous:number;run:Run;locked:boolean}){
 const [pair,set]=useState<(Choice|null)[]>([null,null]);
 const ready=pair[0]&&pair[1]&&!same(pair[0],pair[1]);
 function start(){
  if(!ready||locked)return;
  void run({action:"start",battle:previous,games:pair.map(game=>({name:game!.name,steamId:game!.steamId??null,art:game!.art}))})
 }
 return <section className="qb-setup" aria-labelledby="q-matchup">
  <h3 id="q-matchup">{previous?"Next matchup":"Choose two games"}</h3>
  <p>Choose the matchup and press Start battle. Voting stays open until you end it.</p>
  <div className="qb-grid">
   {pair.map((game,i)=><Picker key={i} side={i} game={game} other={pair[1-i]} locked={locked}
    choose={picked=>set(list=>list.map((g,k)=>k===i?picked:g))}/>)}
  </div>
  <button type="button" className="qb-red" id="q-start" onClick={start} disabled={locked||!ready}>Start battle</button>
 </section>
}

function Finish({battle,locked,run}:{battle:number;locked:boolean;run:Run}){
 const [armed,ask]=useState(false);
 const cancel=useRef<HTMLButtonElement>(null),end=useRef<HTMLButtonElement>(null);
 const restore=useRef(false);
 useEffect(()=>{
  if(armed)cancel.current?.focus();
  else if(restore.current){restore.current=false;end.current?.focus()}
 },[armed]);
 function back(){restore.current=true;ask(false)}
 return <div className="qb-finish" onKeyDown={e=>{if(armed&&e.key==="Escape"){e.preventDefault();back()}}}>
  {armed?<><p id="q-lock">End battle {battle}? This closes voting and locks the final score. A tie stays a draw.</p>
   <div className="qb-flex">
    <button id="q-cancel" type="button" ref={cancel} onClick={back}>Cancel</button>
    <button id="q-confirm" className="qb-red" type="button" disabled={locked} aria-describedby="q-lock"
     onClick={()=>{ask(false);void run({action:"end",battle})}}>End voting now</button>
   </div></>:<>
    <p>No timer. End the battle when you&rsquo;re ready.</p>
    <button id="q-end" type="button" ref={end} onClick={()=>ask(true)} disabled={locked}>End battle</button>
   </>}
 </div>
}

function Card({game,side,total,state,locked,run}:{game:QuickGame;side:number;total:number;state:QuickState;locked:boolean;run:Run}){
 const battle=state.battle!;
 const winner=battle.winner===side;
 const other=battle.games[1-side].mine;
 const firstPercent=total?Math.round(battle.games[0].score*100/total):0;
 const percent=side===1&&total?100-firstPercent:firstPercent;
 return <article className={"qb-card"+(winner?" qb-winner":game.mine?" qb-picked":"")}>
  <Cover game={game}/>
  <div className="qb-body">
   <h3>{game.name}</h3>
   <div className="qb-line qb-points"><strong>{count(game.score)}</strong><span>{percent}%</span></div>
   <div className="qb-bar"><i style={{width:percent+"%"}}/></div>
   <div className="qb-strip"><VoterStrip avatars={game.avatars}/></div>
   {battle.open?state.user?<button id={"q-vote-"+side} type="button" className={game.mine?"qb-undo":"qb-vote"}
      aria-label={(game.mine?"Undo vote for ":"Vote for ")+game.name}
      disabled={locked||other} onClick={()=>void run({action:game.mine?"undo":"vote",battle:battle.id,side})}>
     {game.mine?<><Undo2 size={17}/>Voted &middot; Undo</>:other?"Vote":<><Check size={18}/>Vote</>}
    </button>:!state.configured||state.readOnly?<span className="qb-outcome">Voting unavailable</span>:<a className="qb-vote" aria-label={"Sign in to vote for "+game.name} href={login}>Sign in to vote</a>:
    <div className="qb-outcome">{winner&&<><Trophy size={18}/> Winner</>}{game.mine&&<span>Your vote</span>}</div>}
  </div>
 </article>
}

function Share(){
 const [text,set]=useState("Copy link");
 return <button className="qb-share" type="button" onClick={async()=>{
  try{await navigator.clipboard.writeText(window.location.origin+"/quick");set("Link copied")}
  catch{set("Copy the address bar link")}
 }}><Copy size={15} aria-hidden="true"/><span aria-live="polite">{text}</span></button>
}

export default function QuickPage(){
 const [data,set]=useState<QuickState|null>(null);
 const [offline,down]=useState(false),[saving,lock]=useState(false);
 const [error,warn]=useState("");
 const busy=useRef(false),reading=useRef<AbortController|null>(null),sequence=useRef(0),failures=useRef(0);
 const latest=useRef<QuickState|null>(null);
 const apply=useCallback((next:QuickState)=>{
  latest.current=next;set(next);failures.current=0;down(false)
 },[]);
 const refresh=useCallback(async()=>{
  if(document.hidden||reading.current||busy.current)return;
  const check=sequence.current;
  const controller=new AbortController();
  reading.current=controller;
  try{
   const previous=latest.current;
   const r=await fetch("/api/quick",{method:"GET",credentials:"same-origin",cache:"no-store",
    headers:previous?{"X-YRG-Revision":previous.revision}:{},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
   if(r.status===204&&previous){if(check===sequence.current)apply(previous);return}
   if(!r.ok)throw Error();
   const next=await r.json() as QuickState;
   if(check===sequence.current)apply(next);
  }catch{
   if(check===sequence.current){failures.current=Math.min(3,failures.current+1);down(true)}
  }finally{if(reading.current===controller)reading.current=null}
 },[apply]);
 useEffect(()=>{
  const auth=new URL(window.location.href).searchParams.get("auth");
  if(auth==="failed"||auth==="cancelled")warn(auth==="failed"?"Twitch sign-in failed. Please try again.":"Sign-in cancelled.");
  let timer:number|undefined,done=false;
  async function tick(){
   await refresh();
   const delay=failures.current?4000*2**failures.current:5000;
   if(!done)timer=window.setTimeout(tick,delay+Math.random()*2000);
  }
  void tick();document.addEventListener("visibilitychange",refresh);window.addEventListener("online",refresh);
  return ()=>{done=true;window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("online",refresh)}
 },[refresh]);
 const run:Run=async command=>{
  if(busy.current||offline||latest.current!==data)return;
  busy.current=true;sequence.current++;lock(true);warn("");
  // A read issued before the click cannot replace or delay the write result.
  reading.current?.abort();reading.current=null;
  try{
   const r=await fetch("/api/quick",{method:"POST",credentials:"same-origin",cache:"no-store",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(command),signal:AbortSignal.timeout(10000)});
   const next=await r.json();
   if(r.ok){apply(next);return}
   if(r.status>=500)throw Error();
   warn(next.error||"Check the current battle.");
  }catch{warn("Couldn't confirm the change. Check the updated score before trying again.")}
  finally{busy.current=false;lock(false)}
  // A timeout may follow a commit. Lock controls until a fresh read succeeds.
  down(true);void refresh()
 };
 const b=data?.battle;
 const total=b?b.games[0].score+b.games[1].score:0;
 const locked=saving||offline||!!data?.readOnly;
 return <div className="qb">
  <header className="top"><div className="wrap nav">
   <div className="identity"><div className="logo"><img alt="" src="/yrg.png"/></div><span className="divider"/><h1>YRG <em>Marathon</em></h1></div>
   <a className="qb-back" href="/"><ArrowLeft size={16}/>Main poll</a>
  </div></header>
  <main className="wrap qb-main">
   <div className="qb-line">
    <div className="heading"><h2>Quick battle</h2></div>
    <Share/>
   </div>
   <div className="qb-line qb-sub">
    <p>One vote per Twitch account. This won&rsquo;t affect the tournament.</p>
    {data?.user?<span className="qb-user"><img alt="" referrerPolicy="no-referrer" width={24} height={24} src={data.user.avatar} onError={avatarFallback}/>{data.user.name}</span>:
     data?.configured&&!data.readOnly?<a className="twitch-link" href={login}>Sign in with Twitch</a>:null}
   </div>
   {error&&<div className="qb-alert" role="alert">{error}<button type="button" aria-label="Dismiss" onClick={()=>warn("")}><X size={17}/></button></div>}
   {offline?<div className="qb-alert" role="alert">Quick battle unavailable. Voting is paused on this page.
    <button type="button" onClick={()=>void refresh()}>Retry</button></div>:
    !data?<p role="status">Loading matchup...</p>:data.readOnly?<p role="status">Voting is temporarily disabled.</p>:null}
   {b&&data?<section key={"match-"+b.id} className="qb-match" aria-label={"Battle "+b.id}>
    <div className="qb-line qb-round">
     <strong className={b.open&&!offline?"qb-live":""}>Battle {b.id} &middot; {offline?"Reconnecting":b.open?"Live":"Final"}</strong>
     <span>{count(total)}</span>
    </div>
    <div aria-live="polite" id="q-result">
     {!b.open?<h3>{b.winner===null?"Draw":b.games[b.winner].name+" wins"}</h3>:
      b.games.some(g=>g.mine)?<p>Your vote is in. Undo it to switch games.</p>:null}
    </div>
    <div className="qb-grid qb-duel">
     {b.games.map((game,side)=><Card key={game.key} {...{game,side,total,state:data,locked,run}}/>)}
    </div>
    {b.open&&data.owner&&<Finish battle={b.id} locked={locked} run={run}/>}
   </section>:data&&!data.owner&&!offline&&<section className="qb-empty">
    <Gamepad2 size={36} aria-hidden="true"/><h3>Waiting for a matchup</h3>
    <p>The two games will appear here when the owner starts voting.</p>
   </section>}
   {data?.owner&&!b?.open&&<Setup key={"setup-"+(b?.id??0)} previous={b?.id??0} locked={locked} run={run}/>}
  </main>
 </div>
}
