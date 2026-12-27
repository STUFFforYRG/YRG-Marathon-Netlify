"use client";

import {useState,useEffect,useCallback,useRef} from "react";
import {ArrowLeft,Check,Play,ShieldCheck,Timer} from "lucide-react";
import type {Person,AdminState,Command,Control,Plan} from "../../poll/manual-types";
import type {Battle,Seed} from "../../poll/tournament";
import {readAdmin,sendAdmin} from "../../poll/admin-client";
import {asset} from "../../poll/client";
import {sources} from "../../poll/catalog";
import "./admin.css";

type Intent<T> = T extends unknown ? Omit<T,"version"> : never;
type Run = (body:Intent<Command>,message:string)=>Promise<boolean>;
type Props = {control:Control;disabled:boolean;run:Run};
type Notice={text:string;error?:boolean};
const rounds=["Round of 16","Quarterfinals","Semifinals","Final"];
const index=(n:number)=>n<=8?0:n<=12?1:n<=14?2:3;
const planned=(plan:Plan,n:number)=>n===0?0:plan.overrides[n]??plan.defaults[index(n)];
const pad=(n:number)=>String(n).padStart(2,"0");
function format(n:number){
 return (n>=3600?Math.floor(n/3600)+":":"")+pad(Math.floor(n/60)%60)+":"+pad(n%60);
}
const parts=(n:number)=>({min:String(Math.floor(n/60)),sec:pad(n%60)});
type Duration=ReturnType<typeof parts>;
function seconds({min,sec}:Duration){
 if(!/^\d{0,4}$/.test(min)||!/^\d{0,2}$/.test(sec)||Number(sec)>=60)return 0;
 const total=Number(min)*60+Number(sec);
 return total<=86400?total:0;
}

function DurationFields({label,value,onChange,disabled}:{label:string;value:Duration;onChange:(time:Duration)=>void;disabled:boolean}){
 return <div className="mc-time" role="group" aria-label={label}>
  {(["min","sec"] as const).map(key=><label key={key}>
   <input type="text" inputMode="numeric" autoComplete="off" maxLength={key==="min"?4:2}
    aria-label={label+" "+(key==="min"?"minutes":"seconds")} placeholder="0" aria-invalid={!!(value.min||value.sec)&&!seconds(value)}
    disabled={disabled} value={value[key]} onFocus={e=>e.currentTarget.select()}
    onChange={e=>onChange({...value,[key]:e.target.value})}/>
   <span>{key}</span>
  </label>)}
 </div>;
}

function Profile({person}:{person:Person}){
 return <div className="mc-profile">
  <img width="36" height="36" alt="" referrerPolicy="no-referrer" src={asset(person.avatar)}
    onError={e=>{if(e.currentTarget.getAttribute("src")!==asset("/avatar.svg"))e.currentTarget.src=asset("/avatar.svg")}}/>
  <div><strong>{person.name}</strong><div>Twitch ID <b>{person.id}</b></div></div>
 </div>;
}
function Team({game,points}:{game:Seed;points?:number}){
 const [i,advance]=useState(0);
 const src=sources(game,true)[i];
 return <div className="mc-team">
   {src&&<img src={asset(src)} referrerPolicy="no-referrer" onError={()=>advance(i+1)} alt=""/>}
   <div><small>Seed #{game.seed}</small><strong>{game.name}</strong></div>
   {points!==undefined&&<b>{points}<span className="sr-only"> votes</span></b>}
 </div>;
}

// Keep confirmations next to the affected control. No hidden submit button
// or native popup can start another battle or grant access.
function Confirm({label,confirm,detail,disabled,commit}:{label:string;confirm:string;detail:string;disabled:boolean;commit:()=>Promise<boolean>}){
 const [asking,ask]=useState(false);
 const first=useRef<HTMLButtonElement>(null),action=useRef<HTMLButtonElement>(null);
 const restore=useRef(false);
 function cancel(){ask(false)}
 useEffect(()=>{
   if(asking)action.current?.focus();
   else if(restore.current)first.current?.focus();
   restore.current=asking;
 },[asking]);
 return <div className="mc-confirm" onKeyDown={e=>{if(asking&&e.key==="Escape"){e.preventDefault();cancel()}}}>
   {!asking?<button ref={first} type="button" className="mc-danger" disabled={disabled} onClick={()=>ask(true)}>{label}</button>:
    <><p role="status">{detail}</p><div className="mc-row">
     <button ref={action} type="button" disabled={disabled} onClick={cancel}>Cancel</button>
     <button type="button" className="mc-danger" disabled={disabled} onClick={async()=>{await commit();ask(false)}}>{confirm}</button>
    </div></>}
 </div>;
}
function ActivePanel({control,run,disabled,now}:{now:number}&Props){
 const {event,plan}=control;
 const running=event.status==="running",done=event.status==="finished";
 const id=running?event.match:event.next;
 const battle=id&&id>0?event.battles[id-1]:undefined;
 const remaining=Math.ceil(Math.max(event.ends-now,0)/1000);
 const [edit,toggle]=useState(false);
 const [duration,setDuration]=useState(()=>!running&&id===0?{min:"",sec:""}:parts(running?Math.max(1,remaining):planned(plan,id??0)));
 const total=seconds(duration);
 const numbers=event.count+" "+(event.count===1?"game":"games")+" nominated";
 const opening=id===0;
 const start=opening?(event.last===0?"Reopen voting":"Start open voting"):id===1?"Start tournament · Battle 1":"Start battle "+id;
 const title=done?"Tournament finished":opening?"Open voting":(battle?.round||"Battle")+" · "+id+" of 15";
 const label=running?"Time remaining":opening?"Voting duration":"Battle "+id+" duration";
 const locked=disabled||(running&&remaining===0);
 const previous=event.last>0?event.battles[event.last-1]:null;
 return <section className="mc-panel mc-main">
  <div className="mc-row mc-separated">
   <span className={"mc-state "+event.status}><i/>{running?(remaining?"Running":"Closing"):done?"Finished":"Waiting"}</span>
   <span className="mc-muted">{numbers}</span>
  </div>
  <h2>{title}</h2>
  {done?<>{event.champion?<Team game={event.champion}/>:<p>No winner.</p>}</>:<>
    {running&&remaining>0?<div role="timer" aria-label={label} className={"mc-count"+(remaining<=60?" urgent":"")}>{format(remaining)}</div>:
     previous?.winner?<p><strong>{previous.winner.name}</strong> won battle {previous.id}{previous.tie?" on the original seed tiebreak":""}.</p>:null}
    {battle?.left&&battle.right&&<div className="mc-teams">
      <Team key={battle.left.key} game={battle.left} points={running?battle.votes[0]:undefined}/>
      <Team key={battle.right.key} game={battle.right} points={running?battle.votes[1]:undefined}/>
    </div>}
    {opening&&<p>{running?"The top 16 qualify when voting closes.":event.last===0?
      "Voting closed. Reopen to collect "+Math.max(0,16-event.count)+" more distinct games. All votes carry over.":
      "Chat gets one vote per Twitch account. Nominating a game counts as that vote."}</p>}
    {id===1&&!running&&<p>The top 16 are locked in. Start battle 1 when chat is ready.</p>}
    {running&&!edit?<div className="mc-tools">
      <button type="button" disabled={locked} onClick={()=>{setDuration(parts(Math.min(86400,Math.max(1,remaining))));toggle(true)}}><Timer size={17}/>Adjust timer</button>
      <Confirm disabled={locked} label="End voting early" confirm="End now"
        detail={"Close "+(opening?"open voting":"battle "+id)+" now and keep the votes already cast?"}
        commit={()=>run({action:"close",match:event.match},"Voting closed.")}/>
    </div>:id!==null&&<div className="mc-editor">
      <div className="mc-row mc-separated"><strong>{running?"New time left":label}</strong>
        {!running&&id>0&&<span className="mc-muted">{plan.overrides[id]?"Custom timer":"Round default"} · {format(planned(plan,id))}</span>}
      </div>
      <div className="mc-row">
       <DurationFields label={running?"New time left":label} value={duration} onChange={setDuration} disabled={locked}/>
       <button type="button" className="mc-primary" disabled={locked||!total} onClick={async()=>{
        if(await run({action:running?"adjust":"start",match:id,seconds:total},running?"Time remaining updated.":(opening?"Open voting":"Battle "+id)+" started."))toggle(false)
       }}>{!running&&<Play size={15} fill="currentColor"/>}{running?"Set time left":start}</button>
       {running&&<button type="button" onClick={()=>toggle(false)} disabled={locked}>Cancel</button>}
      </div>
      {opening&&!running&&!duration.min&&!duration.sec?<p>Set the duration, then press {start}. The timer starts when you do.</p>:
       !total?<p className="mc-error">Enter 1 second to 24 hours, with seconds from 0 to 59.</p>:
       <p>{running?"This replaces the time left when the server accepts the change. Votes stay in place.":
        "At zero, voting closes. "+(id===15?"The winner is final.":"The next battle waits for an admin.")}</p>}
    </div>}
  </>}
 </section>
}
function DefaultPanel({control,run,disabled}:Props){
 const {plan,event}=control;
 const [times,setTimes]=useState(()=>plan.defaults.map(parts));
 const draft=times.map(seconds);
 const changed=draft.some((n,i)=>n!==plan.defaults[i]);
 return <section className="mc-panel mc-rounds"><h2>Round defaults</h2>
   <p>Time per battle. Saved changes apply to upcoming battles without custom timers.</p>
   {rounds.map((name,i)=><div className="mc-round" key={name}>
     <strong>{name}</strong>
     <DurationFields label={name} value={times[i]} disabled={disabled||[8,12,14,15][i]<=event.last}
       onChange={time=>setTimes(old=>old.map((v,k)=>k===i?time:v))}/>
   </div>)}
   {draft.includes(0)&&<p className="mc-error">Use 1 second to 24 hours. The seconds field goes up to 59.</p>}
   <div className="mc-row"><button type="button" disabled={disabled||!changed||draft.includes(0)}
     onClick={()=>run({action:"defaults",seconds:draft},"Round defaults saved.")}><Check size={16}/>Save defaults</button>
    {changed&&<button type="button" disabled={disabled} onClick={()=>setTimes(plan.defaults.map(parts))}>Discard</button>}
   </div>
 </section>;
}

const matchup=(b:Battle)=>[b.left,b.right].map((game,i)=>game?.name||
 (b.id<=8?"Seed "+b.source[i]:"Winner of "+b.source[i])).join(" vs ");
function BattleLine({battle:b,control,disabled,run}:Props&{battle:Battle}){
 const {event,plan}=control;
 const [editing,edit]=useState(false);
 const n=planned(plan,b.id);
 const [draft,setDraft]=useState(()=>parts(n));
 const active=b.id===event.match,closed=!active&&b.id<=event.last;
 const next=b.id===event.next;
 const custom=!!plan.overrides[b.id];
 const label="Battle "+b.id;
 const save=async(value:number|null)=>{
   if(await run({action:"override",match:b.id,seconds:value},label+(value?" timer saved.":" uses its round default.")))edit(false);
 };
 return <li className={active?"is-active":next?"is-next":""}>
   <div className="mc-slot">
     <b className="mc-num">{pad(b.id)}</b>
     <div className="mc-pair"><strong>{matchup(b)}</strong>
      <small>{b.round} {b.winner?" · "+b.winner.name+" won":active?" · Running":closed?" · Closed":next?" · Up next":""}</small>
     </div>
     <div className="mc-slot-time">
       {closed||active?<span>{b.votes[0]} – {b.votes[1]}<span className="sr-only"> votes</span></span>:
        <><span>{format(n)}</span><small>{custom?"Custom":"Default"}</small></>}
     </div>
     {closed||active?<span className="mc-locked">{active?"Live":b.tie?"Tiebreak":"Final"}</span>:
      <button type="button" disabled={disabled} aria-expanded={editing} aria-label={(editing?"Cancel editing ":"Edit ")+label+" timer"}
       onClick={()=>{edit(!editing);setDraft(parts(n))}}>{editing?"Cancel":"Edit"}</button>}
   </div>
   {editing&&!closed&&!active&&<div className="mc-inline">
     <div className="mc-row">
       <DurationFields label={label+" custom timer"} value={draft} onChange={setDraft} disabled={disabled}/>
       <button type="button" className="mc-primary" disabled={disabled||!seconds(draft)||custom&&seconds(draft)===n} onClick={()=>save(seconds(draft))}>Save timer</button>
       {custom&&<button type="button" disabled={disabled} onClick={()=>save(null)}>Use default · {format(plan.defaults[index(b.id)])}</button>}
     </div>
     {!seconds(draft)&&<p className="mc-error">Use 1 second to 24 hours, with seconds from 0 to 59.</p>}
   </div>}
 </li>;
}

function AccessPanel({control,owner,run,disabled,refresh}:Props&{owner:Person;refresh:()=>void}){
 const [id,setId]=useState(""),[busy,checking]=useState(false);
 const [result,show]=useState<Person|null>();
 const [problem,warn]=useState("");
 const admins=control.admins??[];
 const valid=/^[1-9]\d{0,31}$/.test(id);
 const exists=admins.some(a=>a.id===id);
 async function lookup(){
  if(busy||disabled||!valid)return;
  checking(true);show(undefined);warn("");
  try{
   const data=await readAdmin(id);
   if(data.role!=="owner"||owner.id!==data.me?.id||!data.control){refresh();return}
   const found=data.control.candidate;
   show(found?.id===id?found:null);
  }catch{warn("Couldn’t verify that account. Try again.");refresh()}
  finally{checking(false)}
 }
 return <section className="mc-panel mc-access">
  <div>
   <h2><ShieldCheck size={20}/>Manage admins</h2>
   <p>Admins run timers. Only you can grant or revoke access.</p>
   <p>Ask them to sign in at <strong>/admin</strong> and send their numeric Twitch ID.</p>
   <form className="mc-search" onSubmit={e=>{e.preventDefault();void lookup()}}>
    <input placeholder="Twitch ID" aria-label="Twitch ID to verify" type="text" inputMode="numeric" autoComplete="off"
      maxLength={32} value={id} disabled={busy||disabled}
      onChange={e=>{setId(e.target.value.trim());show(undefined);warn("")}}/>
    <button type="submit" disabled={!valid||busy||disabled||id===owner.id||exists}>{busy?"Checking…":"Find account"}</button>
   </form>
   <div role="status">
    {problem?<p className="mc-error">{problem}</p>:id===owner.id?<p>Owner access is fixed.</p>:exists?<p>Already an admin.</p>:
     id&&!valid?<p>Enter their numeric Twitch ID.</p>:result===null?<p>No matching sign-in. Have them sign in first.</p>:null}
   </div>
   {result&&result.id===id&&!exists&&id!==owner.id&&<div className="mc-result">
      <Profile person={result}/>
      <p>Check this ID with {result.name} before granting access.</p>
      <button type="button" disabled={disabled||busy} className="mc-primary" onClick={async()=>{
        if(await run({action:"grant",id:result.id},result.name+" is now an admin.")){show(undefined);setId("")}
      }}>Grant admin access</button>
    </div>}
  </div>
  <div className="mc-roster">
    <h3>Admins ({admins.length})</h3>
    {!admins.length&&<p>You’re the only person who can run the tournament.</p>}
    {admins.map(person=><div className="mc-member" key={person.id}>
       <Profile person={person}/>
       <Confirm disabled={disabled} label="Revoke" confirm="Revoke access"
        detail={"Remove "+person.name+" (ID "+person.id+") from the admin list?"}
        commit={()=>run({action:"revoke",id:person.id},"Admin access revoked.")}/>
    </div>)}
  </div>
 </section>;
}
export default function AdminPage(){
 const [data,setData]=useState<AdminState|null>(null),[now,setNow]=useState(0);
 const [saving,setSaving]=useState(false),[offline,setOffline]=useState(false);
 const [notice,notify]=useState<Notice|null>(null);
 const stamp=useRef({server:0,local:0});
 const busy=useRef(false),reading=useRef(false),generation=useRef(0);
 const state=useRef<AdminState|null>(null);
 const apply=useCallback((fresh:AdminState)=>{
   if(fresh.me?.id!==state.current?.me?.id||fresh.role!==state.current?.role)notify(null);
   stamp.current={server:fresh.serverNow,local:performance.now()};
   state.current=fresh;
   setData(fresh);setNow(fresh.serverNow);setOffline(false);
 },[]);
 const refresh=useCallback(async()=>{
   if(reading.current||busy.current||document.hidden)return;
   const request=generation.current;
   reading.current=true;
   try{
     const next=await readAdmin();
     if(request===generation.current)apply(next);
   }catch{if(request===generation.current)setOffline(true)}
   finally{reading.current=false}
 },[apply]);
 useEffect(()=>{
   void refresh();
   const t=window.setInterval(refresh,2500);
   document.addEventListener("visibilitychange",refresh);
   window.addEventListener("online",refresh);
   return ()=>{clearInterval(t);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh)}
 },[refresh]);
 const control=data?.control,me=data?.me;
 const ends=control?.event.ends??0;
 useEffect(()=>{
   if(!ends)return;
   const clock=()=>stamp.current.server+Math.max(0,performance.now()-stamp.current.local);
   const update=()=>setNow(clock());
   const interval=window.setInterval(update,200);
   const boundary=window.setTimeout(()=>{update();void refresh()},Math.max(60,ends-clock()+30));
   return ()=>{clearInterval(interval);clearTimeout(boundary)}
 },[ends,refresh]);
 useEffect(()=>{
   if(!notice)return;
   const t=window.setTimeout(()=>notify(null),notice.error?9000:3400);
   return ()=>clearTimeout(t);
 },[notice]);
 const run:Run=async(body,message)=>{
   if(busy.current||!control||offline||state.current!==data)return false;
   busy.current=true;generation.current++;setSaving(true);notify(null);
   try{
    const next=await sendAdmin({...body,version:control.version});
    apply(next);notify({text:message});return true;
   }catch(error){
    // Always re-read before accepting another action. A network timeout
    // can happen after the database has already applied the operation.
    const text=error instanceof Error&&error.name==="Error"?error.message:"Couldn’t confirm that change. Check the latest status.";
    try{apply(await readAdmin())}catch{setOffline(true)}
    notify({text,error:true});
    return false;
   }finally{busy.current=false;setSaving(false)}
 };
 const role=data?.role;
 const canRun=role==="admin"||role==="owner";
 const disabled=saving||offline||!!(ends&&now>=ends&&control?.event.status==="running");
 const props=control?{control,disabled,run}:null;
 const event=control?.event;
 const next=event?.next??0;
 return <div className="mc">
   <header className="top"><div className="wrap nav">
     <div className="identity"><div className="logo"><img alt="" src={asset("/yrg.png")}/></div><span className="divider"/><h1>YRG <em>Marathon</em></h1></div>
     <a href="/" className="mc-back"><ArrowLeft size={16}/>View poll</a>
   </div></header>
   <main className="wrap">
    {me&&<div className="mc-user">
      <Profile person={me}/><strong>{role==="owner"?"Owner":role==="admin"?"Admin":"Voter"}</strong>
    </div>}
    {offline&&<div role="alert" className="mc-offline">Connection lost. Controls are locked until you reconnect.
     <button type="button" onClick={()=>void refresh()}>Retry</button></div>}
    {data&&(!canRun||!props||!event||!me)?<section className="mc-gate">
       {!me?<><h2>Sign in with Twitch</h2><p>Check your account ID and tournament access.</p>
        {data.configured?<a className="mc-twitch" href="/api/auth/twitch?return=admin">Continue with Twitch</a>:
         <p>Twitch sign-in is unavailable.</p>}</>:
       canRun?<><h2>Waiting for setup</h2><p>The tournament controls will appear once the handoff is complete.</p></>:
        <><h2>Signed in as a voter</h2><p>Only the owner and approved admins can run the tournament.</p>
        <p>Share your Twitch ID <strong>{me.id}</strong> with the owner to request access.</p></>}
     </section>:!data&&!offline?<p className="mc-loading" role="status">Checking your Twitch session…</p>:null}
    {data&&me&&canRun&&props&&event&&<div key={me.id}>
     <div className="mc-topline">
      <div className="heading"><h2>Tournament controls</h2></div>
      <nav aria-label="Tournament controls"><a href="#battle-times">Battle timers</a>{role==="owner"&&<a href="#admin-access">Admins</a>}</nav>
     </div>
     <div className={"mc-grid"+(event.status==="finished"?" mc-done":"")}>
      <ActivePanel {...props} now={now} key={[event.last,event.match,event.ends,event.next,planned(props.control.plan,next)].join("-")}/>
      {event.status!=="finished"&&<DefaultPanel {...props} key={props.control.plan.defaults.join("-")}/>}
     </div>
     {role==="owner"&&<div id="admin-access"><AccessPanel {...props} owner={me} refresh={refresh}/></div>}
     <section className="mc-panel mc-history" id="battle-times">
       <h2>Battle timers</h2>
       {event.last<15&&<p>Set the time for any upcoming battle. Each one starts by hand.</p>}
       <ol>{event.battles.map(b=><BattleLine {...props} battle={b}
         key={[b.id,planned(props.control.plan,b.id),props.control.plan.overrides[b.id]??"default"].join("-")}/>)}</ol>
     </section>
    </div>}
    {notice&&<div className={"mc-notice"+(notice.error?" mc-failure":"")} role={notice.error?"alert":"status"}>{notice.text}</div>}
   </main>
 </div>
}
