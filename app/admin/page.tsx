"use client";

import {useState,useEffect,useCallback,useRef,useId} from "react";
import {ArrowLeft,Check,Play,ShieldCheck,Timer} from "lucide-react";
import type {Person,AdminState,Command,Control,Plan} from "../../poll/manual-types";
import type {Battle,Seed} from "../../poll/tournament";
import {readAdmin,sendAdmin} from "../../poll/admin-client";
import {asset} from "../../poll/client";
import {sources} from "../../poll/catalog";
import {AddressNotice,addressDenied,sampleTime} from "../SessionStatus";
import {parts,checkDuration,type Duration} from "./duration";
import "./admin.css";

type Intent<T> = T extends unknown ? Omit<T,"version"> : never;
type Run = (body:Intent<Command>,message:string)=>Promise<boolean>;
type Props = {control:Control;disabled:boolean;run:Run;isOwner:boolean};
type Notice={text:string;error?:boolean};
const rounds=["Round of 16","Quarterfinals","Semifinals","Final"];
const roundIndex=(plan:Plan,n:number)=>plan.defaults.length===2?(n<=2?0:1):n<=8?0:n<=12?1:n<=14?2:3;
const planned=(plan:Plan,n:number)=>n===0?0:plan.overrides[n]??plan.defaults[roundIndex(plan,n)];
const pad=(n:number)=>String(n).padStart(2,"0");
function format(n:number){
 return (n>=3600?Math.floor(n/3600)+":":"")+pad(Math.floor(n/60)%60)+":"+pad(n%60);
}
const seconds=(time:Duration)=>checkDuration(time).seconds;
type FieldProps={
 label:string;value:Duration;onChange:(time:Duration)=>void;disabled:boolean;
 prompt?:boolean;focusFirst?:boolean;
};
function DurationFields({label,value,onChange,disabled,prompt,focusFirst}:FieldProps){
 const id=useId();
 const first=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(focusFirst)first.current?.focus()},[focusFirst]);
 const result=checkDuration(value);
 const initial=prompt&&!value.min&&!value.sec;
 const message=initial?"":result.both||[result.min,result.sec].filter(Boolean).join(" ");
 return <div className="mc-fields">
  <div className="mc-time" role="group" aria-label={label}>
   {(["min","sec"] as const).map(key=>{
    const invalid=!initial&&!!(result.both||result[key]);
    return <label key={key}>
     <input ref={key==="min"?first:undefined} type="text" inputMode="numeric" autoComplete="off"
      aria-label={label+" "+(key==="min"?"minutes":"seconds")} placeholder="0"
      aria-invalid={invalid} aria-describedby={invalid?id:undefined}
      disabled={disabled} value={value[key]} onFocus={e=>e.currentTarget.select()}
      onChange={e=>onChange({...value,[key]:e.target.value})}/>
     <span>{key}</span>
    </label>;
   })}
  </div>
  <p id={id} className="mc-error mc-validation" aria-live="polite" aria-atomic="true">{message}</p>
 </div>;
}

function Profile({person}:{person:Person}){
 return <div className="mc-profile">
  <img width="36" height="36" alt="" referrerPolicy="no-referrer" src={asset(person.avatar)}
    onError={e=>{if(e.currentTarget.getAttribute("src")!==asset("/avatar.svg"))e.currentTarget.src=asset("/avatar.svg")}}/>
  <div><strong>{person.name}</strong><div>Twitch ID <b>{person.id}</b></div></div>
 </div>;
}
function Cover({game}:{game:Seed}){
 const [i,advance]=useState(0);
 const src=sources(game,true)[i];
 return src?<img src={asset(src)} referrerPolicy="no-referrer" onError={()=>advance(i+1)} alt=""/>:null;
}
function Team({game,points}:{game:Seed;points?:number}){
 return <div className="mc-team">
   <Cover game={game}/>
   <div><small>Seed #{game.seed}</small><strong>{game.name}</strong></div>
   {points!==undefined&&<b>{points}<span className="sr-only"> votes</span></b>}
 </div>;
}

const fourRule="On any tie, including 0–0, the higher original seed wins (the smaller number).";
function Pairings({control,disabled,run,isOwner,cancel}:Props&{cancel:()=>void}){
 const {seeds,battles,finalFour}=control.event;
 const [chosen,setChosen]=useState<string[]>([]);
 const selected=chosen.map(key=>seeds.find(g=>g.key===key)!);
 const others=seeds.filter(g=>!chosen.includes(g.key));
 const complete=selected.length===2&&others.length===2;
 const unchanged=finalFour?.paired&&complete&&[battles[0].left,battles[0].right].every(g=>g&&chosen.includes(g.key));
 const first=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(finalFour?.paired)first.current?.focus()},[finalFour?.paired]);
 if(!isOwner)return <section className="mc-panel mc-main">
   <h2 id="current-period" tabIndex={-1}>Waiting for pairings</h2>
   <p>The owner picks the matchups. You can start the first timer once the pairings are saved.</p>
 </section>;
 return <section className="mc-panel mc-main mc-fixture" onKeyDown={e=>{
   if(finalFour?.paired&&e.key==="Escape"&&!disabled){e.preventDefault();cancel()}
 }}>
  <h2 id="current-period" tabIndex={-1}>Choose the semifinals</h2>
  <p id="pairing-help">Pick two games for semifinal 1. The other two play in semifinal 2. {fourRule}</p>
  <div className="mc-choices" role="group" aria-label="Semifinal 1" aria-describedby="pairing-help">
   {seeds.map((game,i)=>{
     const picked=chosen.includes(game.key);
     return <button type="button" key={game.key} data-game={game.key} className="mc-choice" ref={i===0?first:undefined}
       disabled={disabled||(!picked&&complete)} aria-pressed={picked}
       onClick={()=>setChosen(picked?chosen.filter(k=>k!==game.key):[...chosen,game.key])}>
       <Cover game={game}/><span>#{game.seed} {game.name}</span>{picked&&<Check size={18} aria-hidden="true"/>}
     </button>
   })}
  </div>
  <div role="status" aria-atomic="true">
   {complete?<div className="mc-pair-preview">
     {[selected,others].map(([a,b],i)=><div key={i}>
      <strong>Semifinal {i+1}</strong><p>{a.name} vs {b.name}</p>
     </div>)}
   </div>:<p>{chosen.length?"Choose one more game.":"No games selected."}</p>}
  </div>
  <p>{unchanged?"These pairings are already saved.":"Saving shows the bracket on the poll. Pairings lock when the first timer starts."}</p>
  <div className="mc-row">
   <button type="button" className="mc-primary" id="save-pairings" disabled={disabled||!complete||!!unchanged}
    onClick={()=>run({action:"pair",keys:[chosen[0],chosen[1],others[0].key,others[1].key]},"Pairings saved. Voting is still closed.")}>Save pairings</button>
   {finalFour?.paired&&<button type="button" disabled={disabled} onClick={cancel}>Cancel</button>}
  </div>
 </section>
}

// Keep confirmations next to the affected control. No hidden submit button
// or native popup can start another battle or grant access.
function Confirm({label,confirm,detail,account,disabled,commit}:{account:string;label:string;confirm:string;detail:string;disabled:boolean;commit:()=>Promise<boolean>}){
 const [asking,ask]=useState(false);
 const description=useId();
 const first=useRef<HTMLButtonElement>(null),action=useRef<HTMLButtonElement>(null);
 const restore=useRef(false);
 function cancel(){ask(false)}
 useEffect(()=>{
   if(asking)action.current?.focus();
   else if(restore.current)first.current?.focus();
   restore.current=asking;
 },[asking]);
 return <div className="mc-confirm" onKeyDown={e=>{if(asking&&e.key==="Escape"){e.preventDefault();cancel()}}}>
   {!asking?<button ref={first} type="button" aria-label={label+" admin access for "+account} className="mc-danger" disabled={disabled} onClick={()=>ask(true)}>{label}</button>:
    <><p id={description} role="status">{detail}</p><div className="mc-row">
     <button ref={action} type="button" aria-describedby={description} aria-label={"Cancel revocation for "+account} disabled={disabled} onClick={cancel}>Cancel</button>
     <button type="button" className="mc-danger" aria-label={confirm+" for "+account} aria-describedby={description} disabled={disabled} onClick={async()=>{await commit();ask(false)}}>{confirm}</button>
    </div></>}
 </div>;
}
// Only one action can be armed. ActivePanel remounts this form if the
// control revision changes or the session goes offline, locks or expires.
function RunningTools({control,run,disabled,adjust}:Props&{adjust:()=>void}){
 const {event,restartSeconds}=control;
 const match=event.match;
 const scope=match===0?"open voting":"battle "+match;
 const phrase=match===0?"RESET OPEN":"RESET BATTLE "+match;
 const canRestart=!!restartSeconds&&Number.isSafeInteger(restartSeconds)&&restartSeconds>0&&restartSeconds<=86400;
 const [intent,arm]=useState<"restart"|"resetVotes"|"close"|null>(null);
 const [typed,type]=useState("");
 const action=useRef<HTMLButtonElement>(null),field=useRef<HTMLInputElement>(null);
 const restart=useRef<HTMLButtonElement>(null),reset=useRef<HTMLButtonElement>(null),close=useRef<HTMLButtonElement>(null);
 const restore=useRef<typeof intent>(null);
 useEffect(()=>{
   if(intent==="resetVotes")field.current?.focus();
   else if(intent)action.current?.focus();
   else if(restore.current){
    const target=restore.current==="restart"?restart:restore.current==="resetVotes"?reset:close;
    target.current?.focus();
   }
   restore.current=intent;
 },[intent]);
 function cancel(){arm(null);type("")}
 const clearing=intent==="resetVotes",restarting=intent==="restart";
 const locked=disabled||(clearing&&typed!==phrase)||(restarting&&!canRestart);
 async function commit(){
   if(!intent||locked)return;
   if(intent==="resetVotes")await run({action:"resetVotes",match,confirm:typed},"Votes cleared for "+scope+". The timer is unchanged.");
   else if(intent==="restart")await run({action:"restart",match},"Timer restarted. Votes kept.");
   else await run({action:"close",match},"Voting closed.");
   cancel();
 }
 return <div className="mc-tools" onKeyDown={e=>{if(intent&&e.key==="Escape"){e.preventDefault();cancel()}}}>
   {!intent?<><div className="mc-row">
     <button id="adjust-timer" type="button" disabled={disabled} onClick={adjust}><Timer size={17}/>Adjust timer</button>
     <button ref={restart} id="restart-timer" type="button" disabled={disabled||!canRestart} onClick={()=>arm("restart")}>Restart timer</button>
     <button ref={close} type="button" disabled={disabled} onClick={()=>arm("close")}>End voting early</button>
    </div>
    <div className="mc-reset-row">
     <p>{canRestart?"Restart gives "+scope+" another "+format(restartSeconds!)+" and keeps votes.":"Use Adjust timer to set the time left."} Reset clears votes for {scope} only.</p>
     <button ref={reset} id="reset-votes" type="button" className="mc-danger" disabled={disabled} onClick={()=>arm("resetVotes")}>Reset votes</button>
    </div></>:
    <div className="mc-confirm mc-period-confirm">
     <p id="mc-effect" role="status">{clearing?
       <>Permanently clear all votes and voter avatars for <strong>{scope}</strong>, including votes received before the reset takes effect? Everyone can vote again. The timer keeps running. {event.finalFour?"Earlier battles and the previous tournament stay intact. "+fourRule:<>{match===0?"The standings and projected bracket clear. Games return when voted for again.":"Qualifying votes and earlier results stay."} The regular poll is untouched. {match===0?"At least 16 different games need a vote each.":"At 0-0 the higher original seed wins."}</>} Restart the timer first if voters need more time.</>:
       restarting?<><strong>Restart {scope} at {format(restartSeconds!)}?</strong> This replaces the remaining time. All votes stay. No other timer changes.</>:
       <>Close {scope} now and keep the votes already cast?{event.finalFour&&" "+fourRule}</>}</p>
     {clearing&&<label className="mc-phrase">Type <strong>{phrase}</strong> to confirm
      <input value={typed} onChange={e=>type(e.target.value)} ref={field} type="text" autoComplete="off"
        aria-describedby="mc-effect" disabled={disabled} spellCheck={false} maxLength={40}/>
     </label>}
     <div className="mc-row">
      <button type="button" ref={action} disabled={disabled} aria-describedby="mc-effect" onClick={cancel}>Cancel</button>
      <button type="button" className={restarting?"mc-primary":"mc-danger"} disabled={locked} aria-describedby="mc-effect" onClick={commit}>
       {clearing?"Clear current votes":restarting?"Restart now":"End now"}
      </button>
     </div>
    </div>}
 </div>;
}
function BattleReset({control,run,disabled,battle:b}:Props&{battle:Battle}){
 const {status}=control.event;
 const [armed,arm]=useState(false),[typed,type]=useState("");
 const field=useRef<HTMLInputElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const returning=useRef(false);
 const phrase="REMATCH "+b.id;
 const running=status==="running";
 const effect=useId();
 function cancel(){
  returning.current=true;arm(false);type("");
 }
 useEffect(()=>{
  if(armed)field.current?.focus();
  else if(returning.current){returning.current=false;trigger.current?.focus()}
 },[armed]);
 async function confirm(){
  if(disabled||typed!==phrase)return;
  await run({action:"resetBattle",match:b.id,status,confirm:typed},
    "Battle "+b.id+" cleared. Set the duration and start the rematch when ready.");
 }
 return <div className="mc-editor" onKeyDown={e=>{
  if(armed&&e.key==="Escape"&&!e.nativeEvent.isComposing){e.preventDefault();cancel()}
 }}>
  {!armed?<div className="mc-reset-row">
   <p id={effect}><strong>{matchup(b)}</strong><br/>
    {running?"Stop this battle and clear its votes.":"Clear the last result before another battle starts."} The rematch waits for you.</p>
   <button type="button" ref={trigger} id="reset-battle" className="mc-danger"
    disabled={disabled} aria-describedby={effect} onClick={()=>arm(true)}>Reset battle {b.id}</button>
  </div>:<div className="mc-confirm mc-period-confirm" role="group" aria-labelledby={effect}>
   <p id={effect}><strong>Reset battle {b.id} &middot; {matchup(b)}?</strong><br/>
    {running?"The timer stops. ":b.round==="Final"?"The champion is removed. ":"The winner loses this spot in the next round. "}
    This permanently clears the result, avatars and all votes for this battle, including votes received before confirmation takes effect.
    The same two games return at 0–0. Everyone can vote again once you press Start timer.
    {" "}{control.event.finalFour?"Earlier ballots and the previous tournament stay intact.":"Qualifying votes, earlier battles and the regular poll stay intact."}</p>
   <label className="mc-phrase">Type <strong>{phrase}</strong> to confirm
    <input ref={field} id="rematch-confirm" type="text" autoComplete="off" spellCheck={false} disabled={disabled}
     aria-describedby={effect} maxLength={32} value={typed} onChange={e=>type(e.target.value)}/>
   </label>
   <div className="mc-row">
    <button type="button" disabled={disabled} onClick={cancel}>Cancel</button>
    <button type="button" className="mc-danger" disabled={disabled||typed!==phrase}
     aria-describedby={effect} onClick={confirm}>Clear battle {b.id} and wait</button>
   </div>
  </div>}
 </div>
}
function ActivePanel({control,run,disabled,now,isOwner}:{now:number}&Props){
 const {event,plan}=control;
 const four=event.finalFour;
 const [editingPairs,editPairs]=useState(false);
 const reselect=useRef<HTMLButtonElement>(null);
 const returnToPairing=useRef(false);
 function cancelPairs(){returnToPairing.current=true;editPairs(false)}
 useEffect(()=>{if(!editingPairs&&reselect.current&&returnToPairing.current){
   reselect.current.focus();returnToPairing.current=false;
 }},[editingPairs]);
 const running=event.status==="running",done=event.status==="finished";
 const id=running?event.match:event.next;
 const battle=id&&id>0?event.battles[id-1]:undefined;
 const remaining=Math.ceil(Math.max(event.ends-now,0)/1000);
 const [edit,toggle]=useState(false);
 const returnToAdjust=useRef(false);
 function abandon(){
   returnToAdjust.current=true;
   toggle(false);
 }
 useEffect(()=>{
   if(!edit&&returnToAdjust.current){
     returnToAdjust.current=false;
     document.getElementById("adjust-timer")?.focus();
   }
 },[edit]);
 const [duration,setDuration]=useState(()=>!running&&id===0?{min:"",sec:""}:parts(running?Math.max(1,remaining):planned(plan,id??0)));
 const total=seconds(duration);
 if(four&&(!four.paired||editingPairs&&!four.locked&&isOwner))return <Pairings control={control} run={run} isOwner={isOwner} disabled={disabled} cancel={cancelPairs}/>;
 const numbers=four?"Final Four":event.count+" "+(event.count===1?"game":"games")+" nominated";
 const opening=id===0;
 const start="Start timer";
 const title=done?"Tournament finished":opening?"Open voting":four?
   (id===3?"Final":"Semifinal "+id):
   (battle?.round||"Tournament")+" · Battle "+id+" of 15";
 const label=running?"Time remaining":opening?"Voting duration":"Battle "+id+" duration";
 const locked=disabled||(running&&remaining===0);
 const previous=event.last>0?event.battles[event.last-1]:null;
 return <section className="mc-panel mc-main">
  <div className="mc-row mc-separated">
   <span role="status" className={"mc-state "+event.status}><i/>{running?(remaining?"Running":"Closing"):done?"Finished":"Waiting"}</span>
   <span className="mc-muted">{numbers}</span>
  </div>
  <h2 id="current-period" tabIndex={-1}>{title}</h2>
  {done?<>{event.champion?<Team game={event.champion}/>:<p>No winner.</p>}
    {four&&previous?.tie&&<p>Final tied {previous.votes.join("–")}. The higher original seed won.</p>}</>:<>
    {running&&remaining>0?<div role="timer" aria-label={opening?"Time left in open voting":"Time left in battle "+id} aria-live="off" className={"mc-count"+(remaining<=60?" urgent":"")}>{format(remaining)}</div>:
     previous?.winner?<p><strong>{previous.winner.name}</strong> won battle {previous.id}{previous.tie&&!four?" on the original seed tiebreak":""}.{previous.tie&&four&&" Seed #"+previous.winner.seed+" advanced on a "+previous.votes.join("–")+" tie."}</p>:null}
    {battle?.left&&battle.right&&<div className="mc-teams">
      <Team key={battle.left.key} game={battle.left} points={running?battle.votes[0]:undefined}/>
      <Team key={battle.right.key} game={battle.right} points={running?battle.votes[1]:undefined}/>
    </div>}
    {four&&!four.locked&&isOwner&&<div className="mc-row mc-fixture-edit">
     <button id="change-pairings" type="button" ref={reselect} disabled={disabled}
      onClick={()=>editPairs(true)}>Change pairings</button>
     <p>The first start locks both matchups.</p>
    </div>}
    {opening&&<p>{running?"Only games with votes qualify. At least 16 are needed.":event.last===0?
      "Voting closed. Reopen to collect "+Math.max(0,16-event.count)+" more games with votes. All votes carry over.":
      "Chat gets one vote per Twitch account. Nominating a game counts as that vote."}</p>}
    {four&&<p>{fourRule}</p>}
    {control.rematch===id?<p role="status"><strong>Rematch ready.</strong> Votes are cleared. Choose a duration and press Start timer to reopen battle {id}.</p>:!four&&id===1&&!running&&<p>The top 16 are locked in. Start battle 1 when chat is ready.</p>}
    {running&&!edit?<RunningTools key={[control.version,locked,event.ballot].join("-")}
      control={control} run={run} disabled={locked} isOwner={isOwner}
      adjust={()=>{setDuration(parts(Math.min(86400,Math.max(1,remaining))));toggle(true)}}/>:id!==null&&<div className="mc-editor" onKeyDown={e=>{
       if(edit&&e.key==="Escape"&&!e.nativeEvent.isComposing){e.preventDefault();abandon()}
     }}>
      <div className="mc-row mc-separated"><strong>{running?"New time left":label}</strong>
        {!running&&id>0&&<span className="mc-muted">{plan.overrides[id]?"Custom timer":"Round default"} · {format(planned(plan,id))}</span>}
      </div>
      <div className="mc-row">
       <DurationFields label={running?"New time left":label} prompt={opening&&!running} focusFirst={edit} value={duration} onChange={setDuration} disabled={locked}/>
       <button type="button" className="mc-primary" disabled={locked||!total} onClick={async()=>{
        if(await run({action:running?"adjust":"start",match:id,seconds:total},running?"Time remaining updated.":(opening?"Open voting":"Battle "+id)+" started."))toggle(false)
       }}>{!running&&<Play size={15} fill="currentColor"/>}{running?"Set time left":start}</button>
       {running&&<button type="button" onClick={abandon} disabled={locked}>Cancel</button>}
      </div>
      {opening&&!running&&!duration.min&&!duration.sec?<p>Set the duration, then press {start} to {event.last===0?"reopen":"start"} open voting.</p>:
       !total?null:
       <p>{running?"This replaces the time left when the server accepts the change. Votes stay in place.":
        four?"Voting lasts "+format(total)+". "+(id===3?"The winner takes the Final Four.":"The next battle starts manually."):
        "Start timer "+(opening?(event.last===0?"reopens voting":"opens voting"):"starts battle "+id)+" for "+format(total)+". At zero, voting closes. "+(id===15?"The winner is shown on the poll.":"The next battle waits for an admin.")}</p>}
    </div>}
  </>}
  {control.resettable!==undefined&&!edit&&<BattleReset
    key={[control.version,event.status,locked].join("-")}
    control={control} run={run} disabled={locked} isOwner={isOwner} battle={event.battles[control.resettable-1]}/>}
 </section>
}
function DefaultPanel({control,run,disabled}:Props){
 const {plan,event}=control;
 const [times,setTimes]=useState(()=>plan.defaults.map(parts));
 // A round can lock while another admin starts its last match. Never
 // validate or submit a stale draft from a row the user can no longer edit.
 const headings=event.finalFour?rounds.slice(2):rounds;
 const frozen=(i:number)=>(event.finalFour?[2,3]:[8,12,14,15])[i]<=event.last;
 const current=times.map((time,i)=>frozen(i)?parts(plan.defaults[i]):time);
 const draft=current.map(seconds);
 const changed=draft.some((n,i)=>n!==plan.defaults[i]);
 return <section className="mc-panel mc-rounds"><h2 id="round-defaults" tabIndex={-1}>Round defaults</h2>
   <p>Time per battle. Saved changes apply to upcoming battles without custom timers.</p>
   {headings.map((name,i)=><div className="mc-round" key={name}>
     <strong>{name}</strong>
     <DurationFields label={name} value={current[i]} disabled={disabled||frozen(i)}
       onChange={time=>setTimes(old=>old.map((v,k)=>k===i?time:v))}/>
   </div>)}
   <div className="mc-row"><button type="button" disabled={disabled||!changed||draft.includes(0)}
     onClick={()=>run({action:"defaults",seconds:draft},"Round defaults saved.")}><Check size={16}/>Save defaults</button>
    {changed&&<button type="button" disabled={disabled} onClick={()=>setTimes(plan.defaults.map(parts))}>Discard</button>}
   </div>
 </section>;
}

const matchup=(b:Battle)=>!b.left&&!b.right&&b.round==="Semifinal"&&b.id<=2?"Waiting for pairings":
 [b.left,b.right].map((game,i)=>game?.name||
 (b.round==="Round of 16"?"Seed "+b.source[i]:"Winner of "+b.source[i])).join(" vs ");
function BattleLine({battle:b,control,disabled,run}:Props&{battle:Battle}){
 const {event,plan}=control;
 const [editing,edit]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const returnToTrigger=useRef(false);
 function cancel(){
   returnToTrigger.current=true;
   edit(false);
 }
 useEffect(()=>{
   if(!editing&&returnToTrigger.current){
     returnToTrigger.current=false;
     trigger.current?.focus();
   }
 },[editing]);
 const n=planned(plan,b.id);
 const [draft,setDraft]=useState(()=>parts(n));
 const active=b.id===event.match,closed=!active&&b.id<=event.last;
 const next=b.id===event.next;
 const custom=!!plan.overrides[b.id];
 const label="Battle "+b.id;
 const save=async(value:number|null)=>{
   if(await run({action:"override",match:b.id,seconds:value},label+(value?" timer saved.":" uses its round default.")))edit(false);
 };
 return <li className={active?"is-active":next?"is-next":""} onKeyDown={e=>{
   if(editing&&e.key==="Escape"&&!e.nativeEvent.isComposing){e.preventDefault();cancel()}
 }}>
   <div className="mc-slot">
     <b className="mc-num">{pad(b.id)}</b>
     <div className="mc-pair"><strong>{matchup(b)}</strong>
      <small>{b.round} {b.winner?" · "+b.winner.name+" won"+(b.tie&&event.finalFour?" on seed #"+b.winner.seed:""):active?" · Running":closed?" · Closed":next?" · Up next":""}</small>
     </div>
     <div className="mc-slot-time">
       {closed||active?<span>{b.votes[0]} - {b.votes[1]}<span className="sr-only"> votes</span></span>:
        <><span>{format(n)}</span><small>{custom?"Custom":"Default"}</small></>}
     </div>
     {closed||active?<span className="mc-locked">{active?"Live":b.tie&&!event.finalFour?"Tiebreak":"Final"}</span>:
      <button type="button" ref={trigger} id={"edit-battle-"+b.id} disabled={disabled} aria-expanded={editing} aria-controls={editing?"editor-"+b.id:undefined} aria-label={(editing?"Cancel editing ":"Edit ")+label+" timer"}
       onClick={()=>{if(editing)cancel();else{setDraft(parts(n));edit(true)}}}>{editing?"Cancel":"Edit"}</button>}
   </div>
   {editing&&!closed&&!active&&<div className="mc-inline" id={"editor-"+b.id}>
     <div className="mc-row">
       <DurationFields focusFirst label={label+" custom timer"} value={draft} onChange={setDraft} disabled={disabled}/>
       <button type="button" className="mc-primary" aria-label={"Save timer for "+label} disabled={disabled||!seconds(draft)||custom&&seconds(draft)===n} onClick={()=>save(seconds(draft))}>Save timer</button>
       {custom&&<button type="button" aria-label={"Use default "+format(plan.defaults[roundIndex(plan,b.id)])+" for "+label} disabled={disabled} onClick={()=>save(null)}>Use default · {format(plan.defaults[roundIndex(plan,b.id)])}</button>}
     </div>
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
 const unavailable=busy||disabled||!valid||id===owner.id||exists;
 async function lookup(){
  if(unavailable)return;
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
   <p>Admins can start and restart timers, close voting, clear current votes and reset the latest battle. Only you can grant or revoke access.</p>
   {control.event.finalFour&&<p>Only you can set the semifinal pairings.</p>}
   <p>Ask them to sign in at <strong>/admin</strong> and send their numeric Twitch ID.</p>
   <form className="mc-search" onSubmit={e=>{e.preventDefault();void lookup()}}>
    <input placeholder="Twitch ID" aria-label="Twitch ID to verify" type="text" inputMode="numeric" autoComplete="off"
      id="admin-lookup" aria-invalid={!!id&&!valid} aria-describedby="lookup-status"
      value={id} readOnly={busy} disabled={disabled}
      onChange={e=>{setId(e.target.value.trim());show(undefined);warn("")}}/>
    <button type="submit" disabled={unavailable}>{busy?"Checking…":"Find account"}</button>
   </form>
   <div id="lookup-status" role="status">
    {problem?<p className="mc-error">{problem}</p>:id===owner.id?<p>Owner access is fixed.</p>:exists?<p>Already an admin.</p>:
     id&&!valid?<p>Enter a numeric Twitch ID of up to 32 digits, with no leading zero.</p>:result?<p>Found {result.name} (ID {result.id}). Check the account below.</p>:result===null?<p>No matching sign-in. Have them sign in first.</p>:null}
   </div>
   {result&&result.id===id&&!exists&&id!==owner.id&&<div className="mc-result">
      <Profile person={result}/>
      <p>Check this ID with {result.name} before granting access.</p>
      <button type="button" disabled={disabled||busy} aria-label={"Grant admin access to "+result.name+", ID "+result.id} className="mc-primary" onClick={async()=>{
        if(await run({action:"grant",id:result.id},result.name+" is now an admin.")){show(undefined);setId("")}
      }}>Grant admin access</button>
    </div>}
  </div>
  <div className="mc-roster">
    <h3 id="admin-roster" tabIndex={-1}>Admins ({admins.length})</h3>
    {!admins.length&&<p>You’re the only person who can run the tournament.</p>}
    {admins.map(person=><div className="mc-member" key={person.id}>
       <Profile person={person}/>
       <Confirm disabled={disabled} label="Revoke" confirm="Revoke access" account={person.name+", ID "+person.id}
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
 const [blocked,setBlocked]=useState(false);
 const stamp=useRef({server:0,local:0});
 const busy=useRef(false),reading=useRef(false),generation=useRef(0);
 const state=useRef<AdminState|null>(null);
 // Move focus only for a local action or loss of the previously focused controls.
 const focusNext=useRef("");
 useEffect(()=>{
   if(!saving&&focusNext.current){
     const target=focusNext.current;
     focusNext.current="";
     const node=document.getElementById(target);
     node?.focus();
   }
 },[data,saving]);
 const apply=useCallback((fresh:AdminState)=>{
   const previous=state.current;
   if(fresh.me?.id!==previous?.me?.id||fresh.role!==previous?.role){
     notify(null);
     if(previous&&document.activeElement?.closest(".mc-grid, .mc-access, .mc-history, .mc-topline, .mc-gate")){
       focusNext.current=fresh.control?"current-period":"access-gate";
     }
   }else if(previous?.control&&fresh.control&&document.activeElement?.closest(".mc-main")&&
      (previous.control.event.match!==fresh.control.event.match||previous.control.event.ends!==fresh.control.event.ends)){
     focusNext.current="current-period";
   }
   const local=performance.now();
   const estimate=stamp.current.server+Math.max(0,local-stamp.current.local);
   const server=sampleTime(state.current?.control?.event,fresh.control?.event,estimate,fresh.serverNow);
   stamp.current={server,local};
   setBlocked(false);
   state.current=fresh;
   setData(fresh);setNow(server);setOffline(false);
 },[]);
 const refresh=useCallback(async()=>{
   if(reading.current||busy.current||document.hidden)return;
   const request=generation.current;
   reading.current=true;
   try{
     const next=await readAdmin();
     if(request===generation.current)apply(next);
   }catch(error){
     if(request!==generation.current)return;
     setOffline(true);
     if(addressDenied(error))setBlocked(true);
   }
   finally{reading.current=false}
 },[apply]);
 useEffect(()=>{
   if(blocked)return;
   void refresh();
   const t=window.setInterval(refresh,2500);
   document.addEventListener("visibilitychange",refresh);
   window.addEventListener("online",refresh);
   return ()=>{clearInterval(t);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh)}
 },[refresh,blocked]);
 const control=data?.control,me=data?.me;
 const ends=control?.event.ends??0;
 useEffect(()=>{
   if(blocked||!ends)return;
   const clock=()=>stamp.current.server+Math.max(0,performance.now()-stamp.current.local);
   const update=()=>setNow(clock());
   const interval=window.setInterval(update,200);
   const boundary=window.setTimeout(()=>{update();void refresh()},Math.max(60,ends-clock()+30));
   return ()=>{clearInterval(interval);clearTimeout(boundary)}
 },[ends,refresh,blocked]);
 useEffect(()=>{
   if(!notice)return;
   const t=window.setTimeout(()=>notify(null),notice.error?9000:3400);
   return ()=>clearTimeout(t);
 },[notice]);
 const run:Run=async(body,message)=>{
   if(busy.current||!control||offline||state.current!==data)return false;
   const initiator=document.activeElement;
   busy.current=true;generation.current++;setSaving(true);notify(null);
   try{
    const access=body.action==="grant"||body.action==="revoke";
    const next=await sendAdmin({...body,...(control.event.finalFour&&!access?{event:"final-four" as const}:{}),
      version:access?control.accessVersion??control.version:control.version});
    apply(next);
    if(next.control&&(body.action==="resetBattle"||document.activeElement===initiator||document.activeElement===document.body)){
      focusNext.current=body.action==="override"?"edit-battle-"+body.match:
        body.action==="grant"?"admin-lookup":body.action==="revoke"?"admin-roster":
        body.action==="defaults"?"round-defaults":body.action==="restart"?"restart-timer":
        body.action==="resetVotes"?"reset-votes":body.action==="adjust"?"adjust-timer":"current-period";
    }
    notify({text:message});return true;
   }catch(error){
    // Always re-read before accepting another action. A network timeout
    // can happen after the database has already applied the operation.
    const text=error instanceof Error&&error.name==="Error"?error.message:"Couldn’t confirm that change. Check the latest status.";
    try{apply(await readAdmin())}catch(failure){
     setOffline(true);
     if(addressDenied(failure))setBlocked(true);
    }
    notify({text,error:true});
    return false;
   }finally{busy.current=false;setSaving(false)}
 };
 const role=data?.role;
 const canRun=role==="admin"||role==="owner";
 const disabled=saving||offline||!!(ends&&now>=ends&&control?.event.status==="running");
 const props=control?{control,disabled,run,isOwner:role==="owner"}:null;
 const event=control?.event;
 const next=event?.next??0;
 if(blocked)return <AddressNotice retry={()=>void refresh()}/>;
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
    {data&&(!canRun||!props||!event||!me)?<section className="mc-gate" id="access-gate" tabIndex={-1} aria-label="Tournament access" role="status">
       {!me?<><h2>Sign in with Twitch</h2><p>Check your account ID and tournament access.</p>
        {data.configured?<a className="mc-twitch" href="/api/auth/twitch?return=admin">Continue with Twitch</a>:
         <p>Twitch sign-in is unavailable.</p>}</>:
       canRun?<><h2>Waiting for setup</h2><p>The tournament controls will appear once the handoff is complete.</p></>:
        <><h2>Signed in as a voter</h2><p>Only the owner and approved admins can run the tournament.</p>
        <p>Share your Twitch ID <strong>{me.id}</strong> with the owner to request access.</p></>}
     </section>:!data&&!offline?<p className="mc-loading" role="status">Checking your Twitch session…</p>:null}
    {data&&me&&canRun&&props&&event&&<div key={me.id}>
     <div className="mc-topline">
      <div className="heading"><h2>{event.finalFour?"Final Four controls":"Tournament controls"}</h2></div>
      <nav aria-label="Tournament controls"><a href="#battle-times">Battle timers</a>{role==="owner"&&<a href="#admin-access">Admins</a>}</nav>
     </div>
     <div className={"mc-grid"+(event.status==="finished"?" mc-done":"")}>
      <ActivePanel {...props} now={now} key={[event.last,event.match,event.ends,event.next,planned(props.control.plan,next),
       event.finalFour&&[role,event.finalFour.locked,event.battles[0].left?.key,event.battles[0].right?.key].join("/")].join("-")}/>
      {event.status!=="finished"&&<DefaultPanel {...props} key={props.control.plan.defaults.join("-")}/>}
     </div>
     {role==="owner"&&<div id="admin-access" tabIndex={-1}><AccessPanel {...props} owner={me} refresh={refresh}/></div>}
     <section className="mc-panel mc-history" id="battle-times" tabIndex={-1}>
       <h2>Battle timers</h2>
       {event.last<event.battles.length&&<p>Set the time for any upcoming battle. Each one starts by hand.</p>}
       <ol>{event.battles.map(b=><BattleLine {...props} battle={b}
         key={[b.id,planned(props.control.plan,b.id),props.control.plan.overrides[b.id]??"default"].join("-")}/>)}</ol>
     </section>
    </div>}
    {notice&&<div className={"mc-notice"+(notice.error?" mc-failure":"")} role={notice.error?"alert":"status"}>{notice.text}</div>}
   </main>
 </div>
}
