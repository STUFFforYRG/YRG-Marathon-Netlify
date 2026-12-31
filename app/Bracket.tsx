"use client";

import {useLayoutEffect,useRef,useState,type KeyboardEvent} from "react";
import {remainingTime} from "./Tournament";
import {ArrowUp, Check, Gamepad2, Trophy} from "lucide-react";
import {asset} from "../poll/client";
import {sources, type Standing} from "../poll/catalog";
import type {Battle, EventState, Seed} from "../poll/tournament";

const original={
 rounds:["Round of 16","Quarterfinals","Semifinals","Final"],
 shortNames:["Top 16","Quarters","Semis","Final"],
 first:[1,9,13,15]
};
const four={rounds:["Semifinals","Final"],shortNames:["Semis","Final"],first:[1,3]};
const fmt=new Intl.NumberFormat("en-US");
type Pick=(game:Standing,button:HTMLButtonElement)=>void;
type Props={
 event:EventState;now:number;games:Standing[];signedIn:boolean;busy:boolean;expired:boolean;onPick:Pick;
};

function Thumbnail({game}:{game:Seed}){
 const [attempt,retry]=useState(0);
 const url=sources(game,true)[attempt];
 return <span className="bt-art">{url?
   <img alt="" referrerPolicy="no-referrer" decoding="async" src={asset(url)} onError={()=>retry(n=>n+1)}/>:
   <Gamepad2 size={18} aria-hidden="true"/>}</span>
}

// React removes the pick buttons when voting closes. Move focus only when
// the disappearing control owns it, including a jump straight to another round.
function trackPick(button:HTMLButtonElement|null){
 if(!button)return;
 return ()=>{
   const doc=button.ownerDocument;
   if(doc.activeElement===button)doc.getElementById("yrg-schedule-title")?.focus();
 };
}

function Side({battle,index,game,standing,busy,hasPick,signedIn,onPick,finalFour}:{
 battle:Battle;index:0|1;game:Seed|null;standing?:Standing;busy:boolean;hasPick:boolean;signedIn:boolean;onPick:Pick;finalFour:boolean;
}){
 const source=battle.source[index];
 if(!game)return <div className="bt-side bt-empty">
   {finalFour?"Winner of semifinal "+source:battle.id<=8?"Seed #"+source:"Winner of battle "+source}
 </div>;
 const won=battle.winner?.key===game.key;
 const mine=!!standing?.mine;
 const locked=busy||hasPick&&!mine;
 const score=fmt.format(battle.votes[index]);
 const props={
   className:"bt-side"+(won?" has-won":"")+(mine?" is-picked":""),
   "data-key":game.key,"data-seed":game.seed,title:game.name
 };
 const content=<>
   <span className="bt-seed"><span className="sr-only">Seed </span>{game.seed}</span>
   <Thumbnail key={game.key} game={game}/>
   <span className="bt-label">
    <span className="bt-name">{game.name}</span>
    {standing&&<span className="bt-action">{mine?"Voted · Undo":locked?"":"Vote"}</span>}
   </span>
   {won&&<span className="bt-check"><Check size={14} strokeWidth={3} aria-hidden="true"/><span className="sr-only">Winner</span></span>}
   {(standing||battle.winner||battle.tie)&&<strong className="bt-pts">{score}<span className="sr-only"> votes</span></strong>}
 </>;
 if(!standing)return <div {...props}>{content}</div>;
 return <button {...props} ref={trackPick} type="button" aria-pressed={mine} aria-disabled={locked}
   aria-label={(mine?"Voted · Undo vote for ":"Vote for ")+game.name+", seed "+game.seed+", "+score+(score==="1"?" vote":" votes")+(signedIn?"":". Sign in with Twitch")}
   aria-describedby={hasPick&&!mine?"vote-limit":undefined}
   onClick={e=>{if(!locked)onPick(standing,e.currentTarget)}}>
   {content}
 </button>
}

export function Bracket({event,now,games,signedIn,busy,expired,onPick}:Props){
 const field=event.finalFour;
 const {rounds,shortNames,first}=field?four:original;
 const last=event.battles.length;
 const active=event.phase==="battle"&&!expired?event.match:0;
 const target=event.phase==="battle"?event.match:event.next||(event.last===last?last:1);
 const current=first.filter(n=>n<=target).length-1;
 // On narrow screens follow the current matchup until the viewer selects a round.
 const [wide,setWide]=useState(false);
 const [view,setView]=useState<{target:number;round:number;phase:string}|null>(null);
 const selected=view?.target===target&&view.phase===event.phase?view.round:current;
 const tree=useRef<HTMLDivElement>(null);
 // Only move the bracket's own scroll position. Don't scroll the page or
 // rewind a viewer's horizontal browsing when the timer or scores change.
 useLayoutEffect(()=>{
   const el=tree.current;
   if(!wide||!el)return;
   const column=el.querySelector<HTMLElement>('[data-selected="true"]');
   if(column)el.scrollLeft=(el.scrollLeft||0)+column.getBoundingClientRect().left-el.getBoundingClientRect().left;
 },[wide,selected]);
 function roundKey(e:KeyboardEvent<HTMLButtonElement>,i:number){
   if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.nativeEvent.isComposing)return;
   const n=rounds.length;
   const dest=e.key==="ArrowRight"?(i+1)%n:e.key==="ArrowLeft"?(i+n-1)%n:
     e.key==="Home"?0:e.key==="End"?n-1:null;
   if(dest===null)return;
   e.preventDefault();
   setView({target,round:dest,phase:event.phase});
   e.currentTarget.ownerDocument.getElementById("bt-switch-"+dest)?.focus();
 }
 const projected=event.phase==="open"||event.next===0;
 const champion=event.champion;
 const hasPick=games.some(g=>g.mine);
 const note=event.phase==="finished"?"Final results":projected?
   event.seeds.length?"Projected seeds · At close, at least 16 games need votes to lock the bracket.":"The top 16 will appear here.":
   active?"Select a game in the live battle to vote.":event.phase==="battle"?"Updating results…":field?"4 games · Single elimination":"16 games · Single elimination";
 return <section id="battle-schedule" tabIndex={-1} className={"yrg-schedule bt"+(field?" bt-four":"")+(wide?" bt-wide":"")} aria-labelledby="yrg-schedule-title">
   <div className="yrg-schedule-title">
    <div>
     <h2 id="yrg-schedule-title" tabIndex={-1}>{field?"Final Four bracket":"Tournament bracket"}</h2>
     <p>{note}</p>
    </div>
    <a href="#battle-now">{active?"Current battle":"Back to top"} <ArrowUp size={14} aria-hidden="true"/></a>
   </div>
   <p className="yrg-tie-rule">{event.tieRule}</p>
   <div className="bt-layout">
    <button className="bt-mode" type="button" aria-controls="bracket-tree" aria-pressed={wide}
      onClick={()=>setWide(v=>!v)}>{wide?"View one round":"View full bracket"}</button>
    {wide&&<span>Scroll sideways to see all rounds</span>}
   </div>
   <nav className="bt-nav" aria-label="Bracket rounds">
    {rounds.map((name,i)=><button key={name} id={"bt-switch-"+i} type="button" aria-pressed={selected===i}
     aria-controls={"round-"+i} aria-label={shortNames[i]+(name===shortNames[i]?"":", "+name)+(active&&i===current?", live":"")}
     onKeyDown={e=>roundKey(e,i)}
     onClick={()=>setView({target,round:i,phase:event.phase})}>
     {shortNames[i]}
     {active>0&&i===current&&<span className="bt-live-label" aria-hidden="true"><span className="yrg-led"/>Live</span>}
    </button>)}
   </nav>
   <div id="bracket-tree" ref={tree} className="bt-tree" role="region" aria-label="Tournament matchups" tabIndex={wide?0:undefined}>
    {rounds.map((name,r)=><section key={name} className="bt-round" id={"round-"+r}
      aria-labelledby={"bt-title-"+r} data-selected={r===selected} data-live={!!active&&current===r}>
      <h3 id={"bt-title-"+r}>{name}
       {active>0&&current===r&&now<event.ends&&<span aria-hidden="true" className="bt-battle-time" data-urgent={event.ends-now<=60000}>
        Battle {String(active).padStart(2,"0")} · {remainingTime(event.ends,now).display}
       </span>}
      </h3>
      <ol start={first[r]}>
       {event.battles.slice(first[r]-1,(first[r+1]??last+1)-1).map(b=>{
        const live=b.id===active;
        const next=b.id===event.next;
        const done=!!b.winner;
        const state=live?"Live":b.tie?"Seed tiebreak":done?"Final score":next?"Up next":projected&&b.id<=8?"Projected":"";
        return <li key={b.id} data-advanced={done}>
         <div data-battle={b.id} aria-current={live?"step":undefined}
          className={"bt-match"+(live?" is-live":done?" is-done":next?" is-next":"")}>
          <div className="bt-head">
           <span>Battle {String(b.id).padStart(2,"0")}</span>
           {state&&<b>{state}</b>}
          </div>
          {([0,1] as const).map(i=>{
           // Preview the server's seed order only in round one. Later slots always
           // come from a resolved upstream winner, never a provisional vote lead.
           const game=(i===0?b.left:b.right)??(!field&&b.id<=8?event.seeds[b.source[i]-1]:null)??null;
           const standing=live&&game?games.find(g=>g.key===game.key):undefined;
           return <Side key={i} battle={b} index={i} game={game} standing={standing} finalFour={!!field}
            signedIn={signedIn} busy={busy} hasPick={hasPick} onPick={onPick}/>
          })}
         </div>
         {b.id<last&&b.id%2===1&&<span className="bt-feed"><span className="sr-only">Advance to battle </span>#{field?last:(b.id+17)/2}</span>}
        </li>
       })}
      </ol>
      {r===rounds.length-1&&champion&&<div className="bt-winner">
       <span><Trophy size={16} aria-hidden="true"/>{field?"Final Four winner":"Marathon winner"}</span>
       <Thumbnail key={champion.key} game={champion}/><strong>{champion.name}</strong>
      </div>}
    </section>)}
   </div>
 </section>
}
