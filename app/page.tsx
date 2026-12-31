"use client";

import { type KeyboardEvent, type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronUp, Copy, Gamepad2, LoaderCircle, LogOut, Plus, Search, Share2, X } from "lucide-react";
import { type Choice, type Standing, clean, compact, keyOf, library, match, sources, enrich, known, catalogSearch, mergeResults, steamNumber, bundledCount } from "../poll/catalog";

import {syncCatalog,retrySync,type SyncInfo} from "../poll/sync";
import {emptyBoard as initialBoard} from "../poll/catalog";
import { asset, lookup, ballot, logout, type Viewer, type PollState } from "../poll/client";
import {Bracket} from "./Bracket";
import {AddressNotice,addressDenied,sampleTime} from "./SessionStatus";
import {EventHeading,EventSchedule} from "./Tournament";
import type {EventState} from "../poll/tournament";
const fmt=new Intl.NumberFormat("en-US");
const count=(n:number)=>fmt.format(n)+(n===1?" vote":" votes");
type Panel="suggest"|"share"|"login"|null;
type Status="starting"|"on"|"down";
function Picture({item,small=false}:{item:Choice;small?:boolean}){
 const [attempt,setAttempt]=useState(0);
 const choices=sources(item,small);
 const src=choices[attempt];
 if(src)return <img className="art" loading={small?"lazy":"eager"} alt="" referrerPolicy="no-referrer" src={asset(src)} decoding="async" onError={()=>setAttempt(n=>n+1)}/>;
 const hue=[...item.key].reduce((sum,c)=>sum+(c.codePointAt(0)||0)*31,0)%360;
 return <div className="art missing" style={{backgroundColor:"hsl("+hue+" 56% 32%)"}} aria-hidden="true"><Gamepad2 strokeWidth={1.4}/><b>{item.name.split(" ").map(w=>w[0]).join("").slice(0,3)}</b></div>
}

function avatarFallback(e:{currentTarget:HTMLImageElement}){
 if(e.currentTarget.getAttribute("src")!=="/avatar.svg")e.currentTarget.src="/avatar.svg"
}
function VoterStrip({avatars}:{avatars?:string[]}){
 if(!avatars?.length)return null;
 return <div className="voter-strip" role="group" aria-label="Voter avatars">
   <div className="voter-track" style={{"--scroll-duration":Math.max(7,avatars.length*1.35)+"s"} as CSSProperties}>
    {avatars.map((url,i)=><img key={i} data-avatar="" src={url} alt="" width={22} height={22} loading="lazy" referrerPolicy="no-referrer"
     onError={avatarFallback}/>)}
   </div>
 </div>
}
function GameCard({game,rank,vote,busy,locked,signedIn,seed}:{game:Standing;rank:number;seed?:number;vote:(button:HTMLButtonElement)=>void;busy:boolean;locked:boolean;signedIn:boolean}){
 const contender=!!seed;
 const top=contender||rank<=3;
 const action=game.mine?"Voted. Undo vote for ": "Vote for ";
 const hint=locked?"Undo your current vote first.":!signedIn?"Sign in with Twitch to vote.":game.mine?"Undo vote":"Vote";
 return <li className={["entry",contender?"contender":top?"leader":"runner",game.mine?"voted":""].join(" ")} data-game={game.key} data-rank={rank} aria-label={(seed?"Seed "+seed:"Rank "+rank)+" · "+game.name} value={rank}
   onClick={contender ? e=>{
    // The labeled Vote button is also the keyboard control for the whole card.
    if(busy||(e.target as Element).closest("button"))return;
    const button=e.currentTarget.querySelector<HTMLButtonElement>(".vote");
    if(button)vote(button);
   }:undefined}>
  <div className="position"><span>{seed?"Seed #"+seed:rank}</span></div>
  <div className="cover"><Picture key={game.art+top} item={game} small={!top}/></div>
  <div className="game-title"><h3 title={game.name}>{game.name}</h3><VoterStrip avatars={game.avatars}/></div>
  <div className="score"><strong key={game.score}>{fmt.format(game.score)}</strong> {game.score===1?"vote":"votes"}</div>
  <button type="button" className="vote" onClick={e=>{if(!busy)vote(e.currentTarget)}} aria-disabled={busy||locked} aria-pressed={game.mine}
   aria-label={action+game.name+(signedIn?"":". Sign in with Twitch")} aria-describedby={locked?"vote-limit":undefined} title={hint}>
   {game.mine?<><span className="vote-status"><Check size={15} strokeWidth={3} aria-hidden="true"/>Voted</span>
     <span className="vote-undo">Undo</span></>:"Vote"}
  </button>
 </li>
}

function Suggest({games,submit,busy,error,initial=""}:{games:Standing[];submit:(choice:Choice)=>void;busy:boolean;error:string;initial?:string}){
 const [query,setQuery]=useState(initial);
 const [network,setNetwork]=useState<{term:string;games:Choice[];limited?:boolean}>({term:"",games:[]});
 const [info,setInfo]=useState<SyncInfo>({state:"loading",size:bundledCount});
 const [highlighted,selectKey]=useState("");
 const term=clean(query),exact=keyOf(term),app=steamNumber(term);
 const url=term.toLowerCase().includes("store.steampowered.com/");
 const input=useRef<HTMLInputElement>(null);
 const local=useMemo(()=>term?catalogSearch(term):[],[term,info.size]);
 const waiting=term.length>=2&&network.term!==term&&!known(term)&&!(app&&known("",app));
 useEffect(()=>{
  let active=true;
  syncCatalog().then(next=>{if(active)setInfo(next)});
  return ()=>{active=false}
 },[]);
 useEffect(()=>{
   if(!waiting)return;
   const controller=new AbortController();
   const debounce=window.setTimeout(async()=>{
    try{
     const data=await lookup(term,controller.signal);
     if(!controller.signal.aborted)setNetwork({term,games:data.games||[],limited:data.limited})
    }catch{if(!controller.signal.aborted)setNetwork({term,games:[],limited:true})}
   },250);
   return ()=>{clearTimeout(debounce);controller.abort()}
 },[term,waiting]);
 const found=useMemo(()=>{
  if(!term){
   const picks=new Set(["outerwilds","balatro","stardewvalley"]);
   const ranked=new Set(games.map(g=>g.key));
   const unranked=library.filter(item=>!ranked.has(item.key)).sort((a,b)=>Number(picks.has(b.key))-Number(picks.has(a.key)));
   return (unranked.length?unranked:games).slice(0,12)
  }
  return mergeResults(term,games,local,network.term===term?network.games:[])
 },[games,network,term,local]);
 const identical=found.find(x=>x.key===exact||compact(x.name)===compact(term)||!!app&&x.steamId===app);
 const custom:Choice={name:term,key:exact,art:""};
 const allowCustom=!!exact&&!identical&&!waiting&&term.length<=96&&!url&&!/https?:|www\.|[<>]/i.test(term)&&(!app||!/^\d{5,}$/.test(term));
 const choices=allowCustom?[...found,custom]:found;
 const highlight=choices.findIndex(x=>x.key===highlighted);
 function choose(item:Choice){if(!busy)submit(enrich(item))}
 function retry(){input.current?.focus();setInfo(v=>({...v,state:"loading"}));retrySync().then(setInfo)}
 return <>
  <p>{games.some(g=>g.mine)?"Undo your vote to pick a different game.":"Suggesting a game uses your vote."}</p>
  <form onSubmit={e=>{e.preventDefault();const item=choices[highlight]||identical||(found.length?found[0]:allowCustom?custom:undefined);if(item&&(term||highlight>=0))choose(item)}}>
   <div className="searchbox"><Search size={21}/><input ref={input} aria-label="Game title" placeholder="Game title, Steam link or App ID" value={query} maxLength={180} autoComplete="off" onChange={e=>{setQuery(e.target.value);selectKey("")}} onKeyDown={e=>{
    if(e.nativeEvent.isComposing)return;
    if((e.key==="ArrowDown"||e.key==="ArrowUp")&&choices.length){e.preventDefault();const next=highlight<0?(e.key==="ArrowDown"?0:choices.length-1):(highlight+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length;selectKey(choices[next].key);document.getElementById("option-"+next)?.scrollIntoView({block:"nearest"})}
   }}/>{waiting&&<LoaderCircle className="spin" size={17}/>}{query?<button aria-label="Clear" type="button" onClick={()=>{setQuery("");selectKey("");input.current?.focus()}}><X size={18}/></button>:null}</div>
   {error&&<p role="alert" className="error">{error}</p>}
   <div className="results-label"><span>{!term?"Suggestions":found.length?"Matches":waiting?"Searching Steam…":info.state==="loading"?"Checking catalog…":"No matches"}</span>
    <span className="size">{fmt.format(info.size)} titles{info.state==="loading"?" · Updating":info.state==="local"?" · Offline":info.state==="cached"?" · Saved":""}</span>
   </div>
   <div className="results" key={term}>{choices.map((item,i)=>{
    const index=games.findIndex(g=>g.key===item.key||!!item.steamId&&g.steamId===item.steamId),existing=games[index],isCustom=item===custom;
    return <button className={"match "+(highlight===i?"selected":"")} id={"option-"+i} type="button" key={item.key} onClick={()=>choose(item)} aria-disabled={busy}>
     <div className="mini"><Picture key={item.art} item={item} small/></div>
     <div><strong>{item.name}</strong><span>{existing?"#"+(index+1)+" · "+count(existing.score):isCustom?"Add without cover art":item.steamId?"Steam · "+item.steamId:"Game"}</span></div>
     {existing?<b className="match-check">{existing.mine?<><Check aria-hidden="true" size={16}/>Voted</>:"Vote"}</b>:<b><Plus size={17}/>Add</b>}
    </button>
   })}</div>
   {!identical&&term&&info.state==="local"&&!found.length&&!waiting&&<p className="hint">The extended catalog is offline. <button type="button" onClick={retry}>Try again</button></p>}
   {term&&!exact&&<p className="hint">Enter a game title or Steam ID.</p>}
   {term&&!found.length&&!waiting&&(url||!!app)&&<p className="hint">Steam ID not found. Try the full game title.</p>}
   <button type="submit" className="sr-only" tabIndex={-1}>Submit suggestion</button>
  </form>
 </>
}
function Share({archived}:{archived?:boolean}){
 const [copied,setCopied]=useState(false),[manual,setManual]=useState(false);
 const url=window.location.origin+window.location.pathname+(archived?"?event=original":"");
 const field=useRef<HTMLInputElement>(null);
 async function copy(){
  try {await navigator.clipboard.writeText(url);setManual(false);setCopied(true)}
  catch{field.current?.select();try { if(document.execCommand?.("copy")){setCopied(true);return} } catch{} setManual(true)}
 }
 return <>
 <p>{["localhost","127.0.0.1"].includes(location.hostname)?"This link only works on this computer.":"Copy this link to share the poll with chat."}</p>
 <div className="share-box"><input aria-label="Poll link" ref={field} readOnly value={url} onFocus={e=>e.target.select()}/><button className="primary" onClick={copy}>{copied?<Check size={18}/>:<Copy size={18}/>}{copied?"Copied":"Copy"}</button></div>
 {manual&&<p>Select the link and press Ctrl+C or ⌘C.</p>}</>
}
export default function Marathon(){
 const [games,setGames]=useState<Standing[]>(initialBoard),[state,setState]=useState<Status>("starting");
 const [modal,setModal]=useState<Panel>(null),[filter,setFilter]=useState("");
 const [toast,setToast]=useState<{message:string;item?:Choice}|null>(null);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [blocked,setBlocked]=useState(false);
 const epoch=useRef(0),locking=useRef(false),reading=useRef(false);
 const panel=useRef<HTMLDialogElement>(null),container=useRef<HTMLOListElement>(null);
 const previous=useRef(new Map<string,DOMRect>()),lastFilter=useRef("");
 const latest=useRef(games);
 const [user,setUser]=useState<Viewer|null>(null),[configured,setConfigured]=useState(false);
 const [manage,setManage]=useState(false),[readOnly,setReadOnly]=useState(false);
 const signOutFocus=useRef(false);
 const summaryUndoFocus=useRef("");
 const [event,setEvent]=useState<EventState|undefined>(undefined);
 const [now,setNow]=useState(0);
 const clock=useRef({time:0,at:0});
 const eventRef=useRef<EventState|undefined>(undefined);
 const syncedNow=useCallback(()=>clock.current.time+Math.max(0,performance.now()-clock.current.at),[]);
 const apply=useCallback((data:PollState)=>{
  setBlocked(false);
  setManage(!!data.manage);setReadOnly(!!data.readOnly);
  setUser(current=>current?.avatar===data.user?.avatar&&current?.name===data.user?.name?current:data.user);
  if(data.event&&data.serverNow){
   const at=performance.now();
   const estimate=clock.current.time+Math.max(0,at-clock.current.at);
   const time=sampleTime(eventRef.current,data.event,estimate,data.serverNow);
   clock.current={time,at};
   setNow(time);
  }
  if(eventRef.current?.match!==data.event?.match||eventRef.current?.ballot!==data.event?.ballot){
   setFilter("");setToast(null);setError("");
   if(panel.current?.open)panel.current.close();
   setModal(null);
  }
  eventRef.current=data.event;
  setEvent(data.event);
  setConfigured(data.configured);
  setState("on");
  if(JSON.stringify(latest.current)!==JSON.stringify(data.games)){
   latest.current=data.games;setGames(data.games)
  }
 },[]);
 const readFailures=useRef(0);
 const refresh=useCallback(async()=>{
  if(reading.current||locking.current||document.hidden)return;
  reading.current=true;
  const token=epoch.current;
  try{
   const data=await ballot();
   if(epoch.current!==token)return;
   readFailures.current=0;
   apply(data)
  }catch(error){
   if(epoch.current!==token)return;
   readFailures.current=Math.min(3,readFailures.current+1);
   setState("down");
   if(addressDenied(error)){setBlocked(true);setModal(null);setToast(null)}
  }
  finally{reading.current=false}
 },[apply]);
 useEffect(()=>{
  if(blocked)return;
  {
   const auth=new URL(window.location.href).searchParams.get("auth");
   if(auth==="failed"||auth==="cancelled"){
    setToast({message:auth==="cancelled"?"Sign-in cancelled.":"Twitch sign-in failed. Try again."});
    window.history.replaceState(null,"",window.location.pathname)
   }
  }
  // Stagger background reads. Never replay a vote, undo or login.
  let cancelled=false,timer:number|undefined;
  async function pollAgain(){
   await refresh();
   if(cancelled)return;
   const delay=readFailures.current
    ? 3000*2**readFailures.current+Math.random()*3000
    : eventRef.current?4000+Math.random()*2000:2000;
   timer=window.setTimeout(pollAgain,delay);
  }
  void pollAgain();
  window.addEventListener("online",refresh);document.addEventListener("visibilitychange",refresh);
  return ()=>{cancelled=true;clearTimeout(timer);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh)}
 },[refresh,blocked]);
 useEffect(()=>{
  if(blocked||!event||event.phase==="finished"||event.phase==="waiting")return;
  // The server determines the window. This clock only paints the countdown.
  const tick=()=>setNow(prior=>{
   const actual=syncedNow();
   return Math.ceil((event.ends-actual)/1000)===Math.ceil((event.ends-prior)/1000)?prior:actual;
  });
  const interval=window.setInterval(tick,250);
  const boundary=window.setTimeout(()=>{tick();void refresh()},Math.max(100,event.ends-syncedNow()+20+Math.random()*800));
  return ()=>{clearInterval(interval);clearTimeout(boundary)}
 },[event?.ends,event?.phase,refresh,syncedNow,blocked]);
 useEffect(()=>{if(toast){const t=window.setTimeout(()=>setToast(null),3700);return()=>clearTimeout(t)}},[toast]);
 const opener=useRef<HTMLElement|null>(null),search=useRef<HTMLInputElement>(null);
 const generation=useRef(0);
 function openPanel(next:NonNullable<Panel>,from:HTMLElement){
  generation.current++;
  opener.current=from;
  setError("");
  setModal(next)
 }
 function closePanel(){
  if(panel.current?.open)panel.current.close();
  setModal(null)
 }
 // Chrome may send focus to its toolbar at either end of a modal, even with showModal().
 // Re-read the controls on every Tab, as search results, retry and clear can change.
 function handleDialogKey(e:KeyboardEvent<HTMLDialogElement>){
  if(e.nativeEvent.isComposing||e.defaultPrevented)return;
  if(e.key==="Escape"){
   e.preventDefault();closePanel();return
  }
  if(e.key!=="Tab"||e.altKey||e.ctrlKey||e.metaKey)return;
  const dialog=e.currentTarget;
  const stops=Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled]),a[href],[tabindex]"))
   .filter(node=>node.tabIndex>=0&&!node.hasAttribute("disabled")&&!node.closest("[hidden],[inert]"));
  e.preventDefault();
  const current=stops.indexOf(dialog.ownerDocument.activeElement as HTMLElement);
  const next=current===-1?(e.shiftKey?stops.length-1:0):(current+(e.shiftKey?-1:1)+stops.length)%stops.length;
  (stops[next]??dialog).focus()
 }
 function jumpToLast(){
  const button=container.current?.querySelector<HTMLButtonElement>('[data-rank="'+games.length+'"] .vote');
  button?.focus({preventScroll:true});button?.scrollIntoView({block:"center"})
 }
 function backToTop(){
  const button=document.getElementById("jump-last");
  button?.focus({preventScroll:true});document.querySelector(".top")?.scrollIntoView({block:"start"})
 }
 function clearSearch(){
  setFilter("");
  search.current?.focus()
 }
 useLayoutEffect(()=>{
  const dialog=panel.current;
  if(!dialog)return;
  if(!modal){
   const target=opener.current;
   opener.current=null;
   if(target)(target.isConnected===false?(document.querySelector<HTMLElement>(".signout")||search.current):target)?.focus({preventScroll:true});
   return
  }
  const overflow=document.body.style.overflow;
  document.body.style.overflow="hidden";
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  dialog.querySelector<HTMLElement>(modal==="suggest"?".searchbox input":".close")?.focus({preventScroll:true});
  return ()=>{document.body.style.overflow=overflow}
 },[modal]);
 useLayoutEffect(()=>{
  const root=container.current;if(!root)return;
  const next=new Map<string,DOMRect>();
  const animated=!matchMedia("(prefers-reduced-motion: reduce)").matches&&lastFilter.current===filter;
  for(const child of root.querySelectorAll<HTMLElement>("[data-game]")){
   const key=child.dataset.game!;

   const box=new DOMRect(child.offsetLeft,child.offsetTop,child.offsetWidth,child.offsetHeight);
   next.set(key,box);
   const prior=previous.current.get(key);
   if(animated&&prior&&(prior.x!==box.x||prior.y!==box.y)){
    child.getAnimations().forEach(a=>a.cancel());
    const from="translate("+(prior.x-box.x)+"px,"+(prior.y-box.y)+"px) scale("+(prior.width/box.width)+","+(prior.height/box.height)+")";
    child.animate([{transform:from,opacity:.72},{transform:"none",opacity:1}],{duration:500,easing:"cubic-bezier(.2,.72,.17,1)"});
   }else if(animated&&!prior&&previous.current.size)child.animate([{opacity:0,transform:"translateY(16px)"},{opacity:1,transform:"none"}],{duration:350})
  }
  previous.current=next;lastFilter.current=filter
 },[games,filter]);
 useLayoutEffect(()=>{
  if(signOutFocus.current&&!user){
   signOutFocus.current=false;
   document.querySelector<HTMLElement>(".signin")?.focus({preventScroll:true})
  }
 },[user]);
 // Undo can remove the summary or the final card. Return to its Vote
 // control, or the filter if it hid that game. Don't steal focus on refresh.
 useLayoutEffect(()=>{
   const key=summaryUndoFocus.current;
   if(!key)return;
   summaryUndoFocus.current="";
   const card=Array.from(container.current?.querySelectorAll<HTMLElement>("[data-game]")??[])
    .find(el=>el.dataset.game===key);
   (card?.querySelector<HTMLButtonElement>(".vote")??search.current)?.focus();
 },[games,busy]);
 async function signOut(){
  if(locking.current)return;
  locking.current=true;epoch.current++;setBusy(true);setError("");
  try{
   const next=await logout();
   signOutFocus.current=true;
   apply(next);
   setToast(null)
  }catch{
   setToast({message:"Couldn’t update your sign-in. Refresh and try again."})
  }finally{locking.current=false;setBusy(false)}
 }
 function requireLogin(from?:HTMLElement){
  if(modal==="suggest"){setModal("login");setError("");return}
  openPanel("login",from||search.current!)
 }
 async function cast(choice:Choice,remove=false,suggest=false,from?:HTMLElement){
  if(readOnly||event&&(event.phase==="waiting"||event.phase==="standby"||event.phase==="before"||event.phase==="finished"||event.ends<=syncedNow()||state!=="on")){
   void refresh();return
  }
  if(!user){requireLogin(from);return}
  if(locking.current)return;
  locking.current=true;epoch.current++;setBusy(true);setError("");
  const started=generation.current;
  const existing=latest.current.find(g=>g.key===choice.key);
  try{
   const result=await ballot(choice,remove,event?.match,event?.ballot);
   apply(result);
   if(result.event?.match!==event?.match||result.event?.ballot!==event?.ballot)return;
   if(result.error){
    if(!result.user&&started===generation.current)requireLogin(from);
    else if(suggest&&started===generation.current&&panel.current?.open)setError(result.error);
    else setToast({message:result.error});
    return
   }
   // Another session may have voted between the write and its response.
   // Keep the summary focused while it still represents a current pick.
   const currentPick=result.games.find(g=>g.mine);
   const item=result.games.find(g=>g.key===result.key);
   if(remove&&from&&document.activeElement===from&&
     (from.className==="undo-vote"?!currentPick:!item))
     summaryUndoFocus.current=choice.key;
   if(suggest&&started===generation.current){
    closePanel();setFilter("");
    if(!modal)search.current?.focus({preventScroll:true})
   }
   if(currentPick&&(remove||!item?.mine)){
    setToast({message:"Your current vote",item:currentPick});
   }else if(remove){
    setToast({message:result.changed?"Vote removed":"Vote already removed",item});
   }else if(!currentPick){
    setToast({message:"You have no active vote."});
   }else if(suggest){
    setToast({message:!result.changed?"Already voted":existing?"Vote counted":"Added with your vote",item:currentPick});
   }else setToast(null)
  }catch(e){
   if(addressDenied(e)){setBlocked(true);setModal(null);setToast(null);return}
   const message=e instanceof Error&&/Too many|Enter a game|Refresh this/.test(e.message)?e.message:"Could not save your vote. Please try again.";
   if(suggest&&started===generation.current&&panel.current?.open)setError(message);else setToast({message});
   if(message.startsWith("Could not"))setState("down")
  }finally{locking.current=false;setBusy(false)}
 }
 const suggestions=useMemo(()=>filter.trim()?catalogSearch(filter,4).filter(g=>!games.some(x=>x.key===g.key)).slice(0,3):[],[filter,games]);
 const mine=games.find(g=>g.mine);
 const inBattle=event?.phase==="battle";
 const expired=!!event&&now>=event.ends;
 const canBrowse=!event||event.phase==="open";
 const lockedWindow=readOnly||!!event&&(expired||state!=="on");
 const showBoard=canBrowse||inBattle;
 function pick(game:Standing,button:HTMLButtonElement){
  if(busy||lockedWindow)return;
  if(mine&&!game.mine){setToast({message:"Undo your current vote first.",item:mine});return}
  void cast(game,game.mine,false,button);
 }
 const heading=modal==="suggest"?"Suggest a game":modal==="login"?"Sign in to vote":"Share poll";
 const total=games.reduce((sum,game)=>sum+game.score,0);
 const showJump=!filter.trim()&&games.length>20;
 // Rank the full response before filtering. Suggestion limits never apply to the board.
 const visible=games.map((game,i)=>({game,rank:i+1})).filter(({game})=>inBattle||!filter.trim()||match(game,filter));
 if(blocked)return <AddressNotice retry={()=>void refresh()}/>;
 return <>
  <header className="top"><div className="wrap nav">
   <div className="identity"><div className="logo"><img src={asset("/yrg.png")} alt=""/></div><span className="divider"/><h1>YRG <em>Marathon</em></h1></div>
   <div className="nav-actions">
    <button type="button" className="share" aria-label="Share poll" title="Share poll" onClick={e=>openPanel("share",e.currentTarget)}><Share2 size={17}/><span>Share poll</span></button>
    {user?<button type="button" className="signout" title={"Sign out · "+user.name} aria-label={"Sign out "+user.name} aria-disabled={busy} onClick={()=>signOut()}>
      <img alt="" width={26} height={26} referrerPolicy="no-referrer" src={user.avatar} onError={avatarFallback}/><span>{user.name}</span><LogOut size={16}/>
    </button>:<button type="button" className="signin" aria-label="Sign in with Twitch" onClick={e=>openPanel("login",e.currentTarget)}>
     <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M5 1 1 5v15h5v4l4-4h4l8-8V1H5zm2 2h13v8l-3 3h-4l-3 3v-3H7V3zm4 2h2v6h-2V5zm5 0h2v6h-2V5z"/></svg>
     <span>Sign in with Twitch</span><b>Sign in</b>
    </button>}
   </div>
  </div></header>
  <main className="wrap">
   {event?.finalFour||event?.archived?<nav className="yrg-events" aria-label="Tournaments">
     <a href="/" aria-current={event.finalFour?"page":undefined}>Final Four</a>
     <a href="/?event=original" aria-current={event.archived?"page":undefined}>Original tournament</a>
     {manage&&user&&<a className="yrg-controls-link" href="/admin">Manage Final Four</a>}
   </nav>:manage&&user&&<div className="yrg-manage"><a href="/admin">{event?.manual&&event.next===0?"Set voting timer":"Manage tournament"}</a></div>}
   {readOnly&&!event?.archived&&<p className="yrg-outage" role="status">Voting is temporarily disabled.</p>}
   {event&&<EventHeading event={event} now={now} offline={state==="down"}/>}
   {canBrowse&&<div className="actions">
    <div className="board-label">
     <div className="heading">
      <span role="status" className={"status "+state}><i aria-hidden="true"/>{state==="on"?(expired?"Updating":"Live"):state==="down"?"Reconnecting":"Connecting"}</span>
      <h2>Leaderboard</h2>
     </div>
     <div className="board-intro"><p>Chat, pick Rage’s next marathon.</p>
      {showJump&&<button type="button" className="jump" id="jump-last" onClick={jumpToLast}>Jump to #{fmt.format(games.length)}<ChevronUp size={15}/></button>}
     </div>
    </div>
    <div className="tools">
     <div className="filter"><Search size={19}/><input disabled={lockedWindow} ref={search} type="search" placeholder="Search games" aria-label="Search games" value={filter} onKeyDown={e=>{if(e.key==="Enter"&&filter.trim()&&!e.nativeEvent.isComposing){e.preventDefault();openPanel("suggest",e.currentTarget)}}} onChange={e=>setFilter(e.target.value)}/>{filter&&<button type="button" aria-label="Clear search" onClick={clearSearch}><X size={17}/></button>}</div>
     <div className="suggest-action">
      <p id="suggest-hint">If you don't like any games on this list, suggest another one by clicking this</p>
      <button className="primary suggest" disabled={lockedWindow} type="button" aria-describedby="suggest-hint" onClick={e=>openPanel("suggest",e.currentTarget)}>or suggest a new game</button>
     </div>
    </div>
   </div>}
   {showBoard&&<>
   {mine&&<div className="my-choice"><span>Your vote</span><strong>{mine.name}</strong>
    <button className="undo-vote" type="button" aria-disabled={busy||lockedWindow} aria-label={"Undo vote for "+mine.name} onClick={e=>cast(mine,true,false,e.currentTarget)}>Undo</button>
    <span id="vote-limit">Undo to pick another game.</span></div>}
   {!games.length&&!filter.trim()&&<section className="empty-board" aria-live="polite">
    {state==="on"?<>
     <div className="empty-icon" aria-hidden="true"><Gamepad2 size={46} strokeWidth={1.7}/></div>
     <h3>No games yet</h3><p>The first suggestion goes straight to #1.</p>
    </>:<p>{state==="down"?"Trying to reconnect to the poll…":"Loading standings…"}</p>}
   </section>}
   <ol key={event?.match??"regular"} className={"board"+(inBattle?" duel":filter.trim()?" filtered":"")} ref={container} aria-label={inBattle?"Current battle":"Game standings"} data-count={games.length} style={{"--rank-digits":String(games.length).length} as CSSProperties}>
    {visible.map(({game,rank})=><GameCard key={game.key} rank={rank} game={game} busy={busy||lockedWindow}
      seed={inBattle?event?.seeds.find(item=>item.key===game.key)?.seed:undefined}
      signedIn={!!user} locked={!!mine&&!game.mine}
      vote={button=>pick(game,button)}/>)}
   </ol>
   {canBrowse&&!!filter.trim()&&(!visible.length||suggestions.length>0)&&<section className="also"><div className="also-header"><h3>{visible.length?"More games":"Suggest a game"}</h3><button type="button" onClick={e=>openPanel("suggest",e.currentTarget)}>Search full catalog</button></div>
   {suggestions.map(g=><button className="match" key={g.key} disabled={busy} onClick={e=>cast(g,false,true,e.currentTarget)}><div className="mini"><Picture item={g} small/></div><div><strong>{g.name}</strong><span>{g.steamId?"Steam · "+g.steamId:"New suggestion"}</span></div><b><Plus size={17}/>Add</b></button>)}
   {!suggestions.length&&<p>No game on the board matches that search.</p>}</section>}
   <footer><span>{fmt.format(games.length)} {games.length===1?"game":"games"}</span><i/> <span>{count(total)}</span>{showJump&&<button type="button" className="jump" onClick={backToTop}>Back to top<ChevronUp size={15}/></button>}{filter&&<button type="button" onClick={clearSearch}>Clear search</button>}</footer>
   </>}
   {event?.manual?(event.finalFour&&!event.finalFour.paired?null:<Bracket event={event} now={now} games={games} signedIn={!!user} busy={busy||lockedWindow} expired={expired} onPick={pick}/>):
    event&&<EventSchedule event={event} now={now}/>}
  </main>
  {!!toast&&<div role="status" className="toast">{toast.item&&<div className="mini"><Picture key={toast.item.key} item={toast.item} small/></div>}<div>{toast.message}{toast.item&&<strong>{toast.item.name}</strong>}</div><button type="button" aria-label="Dismiss" onClick={()=>setToast(null)}><X size={17}/></button></div>}
  <dialog ref={panel} aria-labelledby="dialog-title" onKeyDown={handleDialogKey}
   onCancel={e=>{e.preventDefault();closePanel()}}
   onClose={e=>{if(!e.currentTarget.open)setModal(null)}}
   onClick={e=>{if(e.target===e.currentTarget)closePanel()}}>
   {modal&&<>
    <div className="dialog-top">
     <h2 id="dialog-title">{heading}</h2>
     <button className="close" type="button" aria-label="Close" onClick={closePanel}><X aria-hidden="true" size={23}/></button>
    </div>
    <div className="inner">
     {modal==="suggest"?<Suggest initial={filter} games={games} submit={game=>cast(game,false,true)} busy={busy} error={error}/>:
       modal==="login"?<>
        {configured?<><p>One vote per Twitch account on the current ballot. Your avatar appears under your pick. Undo to change it before voting closes.</p>
         <a className="twitch-link" href="/api/auth/twitch">Continue with Twitch</a></>:
         <p>{state==="starting"?"Checking sign-in…":state==="down"?"Waiting for the poll to reconnect…":"Twitch sign-in hasn’t been set up yet. You can still browse the games."}</p>}
       </>:<Share archived={event?.archived}/>}
    </div>
   </>}
  </dialog>
 </>
}
