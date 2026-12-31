"use client";

import {useState} from "react";
import {ArrowDown, ArrowUp, Check, Trophy} from "lucide-react";
import {asset} from "../poll/client";
import {sources} from "../poll/catalog";
import type {EventState} from "../poll/tournament";

type Battle=EventState["battles"][number];
type Seed=EventState["seeds"][number];
type Props={event:EventState;now:number};
const eastern=new Intl.DateTimeFormat("en-US",{
  hour:"numeric",minute:"2-digit",hour12:true,timeZone:"America/New_York"
});
const precise=new Intl.DateTimeFormat("en-US",{
  hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true,timeZone:"America/New_York"
});
const numbers=new Intl.NumberFormat("en-US");
const pad=(n:number)=>String(n).padStart(2,"0");
const clock=(at:number)=>(at%60000?precise:eastern).format(at).replace(/\s+/g," ");

export function remainingTime(end:number,now:number){
  const seconds=Math.max(0,Math.ceil((end-now)/1000));
  const hours=Math.floor(seconds/3600);
  const display=(hours?hours+":":"")+pad(Math.floor(seconds/60)%60)+":"+pad(seconds%60);
  return {seconds,display};
}

function Countdown({end,now,label}:{end:number;now:number;label:string}){
  const {seconds,display}=remainingTime(end,now);
  return <span role="timer" aria-live="off" aria-label={label} className="yrg-time" data-urgent={seconds<=60}>{display}</span>
}

function WinnerArt({game}:{game:Seed}){
  const [index,setIndex]=useState(0);
  const url=sources(game)[index];
  return url?<img className="yrg-win-art" alt="" referrerPolicy="no-referrer"
    onError={()=>setIndex(i=>i+1)} src={asset(url)}/>:null
}

function Winner({event}:{event:EventState}){
  const game=event.champion,final=event.battles.at(-1);
  const opponent=final?.left?.key===game?.key?final?.right:final?.left;
  const result=final?.left?.key===game?.key?final?.votes:final?.votes.slice().reverse();
  return <section id="battle-now" className="yrg-win" aria-labelledby="yrg-winner">
    {game&&<WinnerArt key={game.key} game={game}/>}
    <div>
      <p className="yrg-eyebrow"><Trophy size={17} aria-hidden="true"/>{game?(event.finalFour?"Final Four winner":"Marathon winner"):"Voting closed"}</p>
      <h2 id="yrg-winner">{game?.name||"No winner"}</h2>
      {event.finalFour&&game&&opponent&&result?<p>{final?.tie?
        <>Tied {result.map(n=>numbers.format(n)).join("–")} against {opponent.name}. Won on the higher original seed (#{game.seed} over #{opponent.seed}).</>:
        <>Won {result.map(n=>numbers.format(n)).join("–")} against {opponent.name}.</>}</p>:
        event.count>=16&&game&&opponent&&result?<p>Seed #{game.seed} · Final against {opponent.name} · {result.map(n=>numbers.format(n)).join("–")}{final?.tie?" · Won on tiebreak":""}</p>:
        <p>{game?"Fewer than 16 games qualified. The leader in open voting won.":"No games had votes when voting closed."}</p>}
    </div>
  </section>
}

function Faceoff({battle,showSeeds=false}:{battle:Battle;showSeeds?:boolean}){
  if(!battle.left||!battle.right)return null;
  return <div className="yrg-faceoff">
    <div><WinnerArt key={battle.left.key} game={battle.left}/><strong>{showSeeds&&<small>Seed #{battle.left.seed}</small>}{battle.left.name}</strong></div>
    <b>VS</b>
    <div><WinnerArt key={battle.right.key} game={battle.right}/><strong>{showSeeds&&<small>Seed #{battle.right.seed}</small>}{battle.right.name}</strong></div>
  </div>
}

const fourRound=(id:number)=>id===3?"Final":"Semifinal "+id;

function FourWaiting({event,offline}:{event:EventState;offline:boolean}){
  const next=event.next?event.battles[event.next-1]:null;
  const previous=event.last?event.battles[event.last-1]:null;
  return <section className="yrg-break" id="battle-now" aria-labelledby="yrg-event-name">
    <p className="yrg-eyebrow" role="status">{offline?"Reconnecting":!next?"Waiting for pairings":"Up next"}</p>
    <h2 id="yrg-event-name">{next?fourRound(next.id):"Final Four"}</h2>
    {next?<Faceoff battle={next} showSeeds/>:<ul className="yrg-field" aria-label="Final Four games">
      {event.seeds.map(game=><li key={game.key} data-key={game.key}>
        <WinnerArt game={game}/><small>Seed #{game.seed}</small><strong>{game.name}</strong>
      </li>)}
    </ul>}
    <p className="yrg-note">{!next?"The owner will choose the semifinal matchups. "+event.tieRule:<>
      {previous?.winner&&<>{previous.winner.name} advances to the final{previous.tie?
        " on the higher original seed (#"+previous.winner.seed+") after a "+previous.votes.map(n=>numbers.format(n)).join("–")+" tie":""}. </>}
      Voting opens when the timer starts.</>}</p>
  </section>
}

function Intermission({event,offline}:{event:EventState;offline:boolean}){
  const id=event.next??0;
  const upcoming=id>0?event.battles[id-1]:null;
  const previous=event.last?event.battles[event.last-1]:null;
  const first=event.last===-1;
  return <section className="yrg-break" id="battle-now" aria-labelledby="yrg-event-name">
    <p className="yrg-eyebrow" role="status">{offline?"Reconnecting":first?"Waiting for open voting":id===0?"Open voting closed":id===1?"Open voting finished":"Battle "+pad(id-1)+" finished"}</p>
    <h2 id="yrg-event-name">{upcoming?"Up next · "+upcoming.round+" · Battle "+pad(id):first?"Pick Rage’s next marathon":"Waiting for more nominations"}</h2>
    {upcoming&&<Faceoff battle={upcoming}/>}
    <p className="yrg-note">{first?"Voting will open here. The top 16 games make the bracket.":id===0?
      event.count+" of 16 games have votes. Your picks are saved while we wait for voting to reopen.":
      (previous?.winner?previous.winner.name+" advances. ":"")+"Waiting for the next battle to start."}</p>
  </section>
}

export function EventHeading({event,now,offline}:Props&{offline:boolean}){
  if(event.phase==="waiting"&&event.finalFour)return <FourWaiting event={event} offline={offline}/>;
  if(event.phase==="waiting")return <Intermission event={event} offline={offline}/>;
  if(event.phase==="finished")return <Winner event={event}/>;
  if(event.phase==="standby")return <section id="battle-now" className="yrg-clock" aria-live="polite">
    <div>
      <h2>{offline?"Reconnecting":now>=event.deadline-3600000?"Voting didn’t open":"Waiting for a start time"}</h2>
      <p className="yrg-instructions">{now>=event.deadline-3600000?
        "There’s less than an hour left before midnight.":
        "You’ll have an hour to nominate games. The top 16 go head to head."}</p>
    </div>
  </section>;
  const current=event.battles.find(b=>b.id===event.match);
  const before=event.phase==="before";
  const cutoff=event.ends;
  const waiting=now>=cutoff;
  const status=offline?"Reconnecting":"Updating results";
  const stage=event.finalFour&&current?fourRound(current.id):current?.round==="Final"?"Grand final":current?.round;
  // Only this ballot has a deadline. Later starts and breaks are manual.
  const manualBattle=event.manual&&current;
  const later=current?event.battles.filter(b=>b.id>current.id&&b.round===current.round).length:0;
  const missing=Math.max(0,16-event.count);
  const instructions=current?"Pick a game to vote. One vote per battle.":event.extended?
    "Suggest "+missing+" more "+(missing===1?"game":"games")+" to start the bracket.":"Only games with votes count. The top 16 qualify.";
  return <section id="battle-now" className={"yrg-clock"+(current?" in-battle":"")} aria-labelledby="yrg-event-name">
    <div>
      {current&&<p className="yrg-eyebrow" aria-live="polite">
        <span className="yrg-led" aria-hidden="true"/>{manualBattle?
          waiting?"Voting closed":offline?"Reconnecting":event.finalFour?"Voting open":later?later+" more "+(later===1?"battle":"battles")+" in this round":"Last battle in this round":
          "Battle "+pad(current.id)+" of "+event.battles.length}
      </p>}
      {manualBattle?<div className="yrg-round-heading">
        <h2 id="yrg-event-name">{stage}</h2>
        {waiting?<span role="status">{status}</span>:
         <span className="yrg-battle-time">Battle {pad(manualBattle.id)} · {" "}
           <Countdown now={now} end={cutoff} label={"Time left in battle "+manualBattle.id}/> left
         </span>}
      </div>:<h2 id="yrg-event-name">{stage||(event.extended?"Voting extended":before?"Open voting starts soon":"Open voting")}</h2>}
      <p className="yrg-instructions">{manualBattle?(waiting?"Voting is closed.":offline?"Voting is unavailable until you reconnect.":event.finalFour?"One vote per battle. "+event.tieRule:"One vote per battle. Each battle starts manually."):instructions}{" "}
        <a href="#battle-schedule">{event.manual?"Bracket":"Schedule"} <ArrowDown size={13} aria-hidden="true"/></a>
      </p>
    </div>
    {!manualBattle&&<div className="yrg-remaining">
      <span>{offline||waiting?status:event.manual?"Time left":event.extended?"Until midnight ET":(before?"Starts":"Ends")+" at "+clock(cutoff)+" ET"}</span>
      {!before&&!waiting&&<Countdown now={now} end={cutoff} label={event.extended?"Time until midnight":"Time left in "+(stage||"open voting")}/>}
    </div>}
  </section>
}

function Side({battle,index,showScore}:{battle:Battle;index:0|1;showScore:boolean}){
  const game=index===0?battle.left:battle.right;
  const won=!!game&&battle.winner?.key===game.key;
  const source=battle.source[index];
  const fromSeed=battle.round==="Round of 16";
  const fallback=fromSeed?"Seed "+source:"Winner of #"+source;
  return <span className={"yrg-side"+(won?" won":"")+(game?"":" placeholder")}>
    {game&&<small>#{game.seed}</small>}
    <span className="yrg-team">{game?.name||fallback}</span>
    {won&&<><Check size={14} strokeWidth={3} aria-hidden="true"/><span className="sr-only">Winner</span></>}
    {showScore&&<strong>{numbers.format(battle.votes[index])}<span className="sr-only"> votes</span></strong>}
  </span>
}

function MatchRow({event,battle,now}:Props&{battle:Battle}){
  const {id,start,end,left,right}=battle;
  const open=event.phase==="battle"&&event.match===id;
  const cancelled=event.phase==="finished"&&event.count<16;
  const complete=!cancelled&&event.match>id;
  const next=id===Math.max(1,event.match+1);
  const both=!!left&&!!right;
  const seconds=Math.max(0,Math.round((end-start)/1000));
  const length=seconds%60===0?seconds/60+" min":Math.floor(seconds/60)+"m "+seconds%60+"s";
  const result=battle.tie?"Tiebreak":"Finished";
  return <li data-battle={id} className={"yrg-match"+(open?" current":"")+(complete?" done":"")}
    aria-current={open?"step":undefined}>
    <span className="yrg-number"><span className="sr-only">Battle </span>{pad(id)}</span>
    {event.extended||cancelled?<span className="yrg-slot">{cancelled?"No battle":id===1?"After game 16":"After battle "+(id-1)}</span>:
    <span className="yrg-slot">
      <time dateTime={new Date(start).toISOString()}>{clock(start).replace(/ (AM|PM)$/,"")}</time>–
      <time dateTime={new Date(end).toISOString()}>{end===event.deadline?"Midnight":clock(end)}</time>
    </span>}
    <span className="yrg-pair">
      <Side battle={battle} index={0} showScore={both&&(open||complete)}/>
      <span className="yrg-versus">vs</span>
      <Side battle={battle} index={1} showScore={both&&(open||complete)}/>
    </span>
    <span className="yrg-match-status">
      {open?<Countdown end={end} now={now} label={"Time left in battle "+id}/>:complete?result:
        cancelled?"Closed":event.extended?"Pending":next?"Up next":length}
    </span>
  </li>
}

export function EventSchedule({event,now}:Props){
  if(event.opens===null||event.manual)return null;
  const rounds=[...new Set(event.battles.map(b=>b.round))];
  return <section id="battle-schedule" className="yrg-schedule" aria-labelledby="yrg-schedule-title">
    <div className="yrg-schedule-title">
      <div>
        <h2 id="yrg-schedule-title">Battle schedule</h2>
        <p>All times Eastern · {event.extended?"Times lock in when the 16th game is suggested.":
           event.phase==="finished"&&event.count<16?"Open voting ended at midnight. No battles took place.":
           "Open voting from "+clock(event.opens!)+" to "+clock(event.closes)}</p>
      </div>
      <a href="#battle-now">{event.phase==="battle"?"Current battle":"Back to top"} <ArrowUp size={14} aria-hidden="true"/></a>
    </div>
    <p className="yrg-tie-rule">{event.phase==="before"||event.phase==="open"?
      "If fewer than 16 games enter, voting stays open and battles shorten. At midnight the top game wins if the bracket never starts. ":""}{event.tieRule}</p>
    {rounds.map(round=>{
      const battles=event.battles.filter(b=>b.round===round);
      return <section className="yrg-round" key={round}>
        <h3>{round==="Round of 16"?round:round==="Final"?"Grand final":round+"s"}</h3>
        <ol start={battles[0].id}>
          {battles.map(b=><MatchRow key={b.id} event={event} battle={b} now={now}/>)}
        </ol>
      </section>
    })}
  </section>
}
