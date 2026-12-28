import type {Database} from "../db/libsql.mjs";
import {configFor,fromSite,sessionSnapshot,SQL_TIME} from "./auth";
import {clean,compact,enrich,order,type Choice,type Standing} from "./catalog";
import {manualEvent} from "./manual";
import {controlState,getRole,isManual,keepOpeningLock,type Settings} from "./manual-control";
import {EVENT_ID,HOUR,MIDNIGHT,phaseAt,eventAt,type Tallies} from "./tournament";

type Row={key:string;name:string;art:string;steam_id:number|null;added:number;score:number;mine:number;avatars:string;tallies:string};

type ResolveGame=(title:string,id:number|null,art?:string)=>Choice;
type Input={ballot?:string;action?:string;match?:number;name?:string;key?:string;steamId?:number;art?:string};

// All opening eligibility checks count distinct voted games, not metadata.
export const qualifierCount="(SELECT count(DISTINCT game) FROM yrg26_votes WHERE battle=0)";

// The qualifier and each completed battle become immutable once their time
// window closes. Subsequent requests derive the same bracket after cold starts.
// Only the strip is sampled. Scores, vote ownership and seeds use every vote.
const standingsSQL=`SELECT g.key,g.name,g.art,g.steam_id,g.added,
 (SELECT count(*) FROM yrg26_votes WHERE game=g.key AND battle=0) AS score,
 EXISTS(SELECT 1 FROM yrg26_votes WHERE game=g.key AND battle=? AND voter=?) AS mine,
 (SELECT json_group_array(avatar) FROM (
   SELECT p.avatar FROM yrg26_votes v JOIN twitch_profiles p ON p.id=v.voter
   WHERE v.game=g.key AND v.battle=? ORDER BY v.at DESC,v.voter LIMIT 32
 )) AS avatars,
 (SELECT json_group_object(battle,n) FROM (
   SELECT battle,count(*) n FROM yrg26_votes WHERE game=g.key AND battle>0 GROUP BY battle
 )) AS tallies
 FROM yrg26_games g`;

function response(body:unknown,status=200){
 return Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}})
}
export async function snapshot(req:Request,db:Database,env:Settings,ses?:Awaited<ReturnType<typeof sessionSnapshot>>){
 const session=ses??await sessionSnapshot(req,db,env,isManual(env)?"manual":true);
 // Staging alone keeps the old ballot live. The one-shot SQL switches every
 // instance on the next read. Strict manual mode requires a completed handoff.
 const manual=isManual(env)&&(env.YRG_TOURNAMENT!=="handoff"||session.control!==null);
 const {account,serverNow,revision:base,opens,ready}=session;
 const ctl=manual?controlState(session):null;
 const timers=ctl?.timers;
 const role=manual?getRole(session,env):"voter";
 const manage=manual&&(role==="admin"||role==="owner");
 if(!Number.isSafeInteger(serverNow)||serverNow<=0)throw Error("Clock unavailable");
 const {match,extended,closes}=ctl?{match:ctl.phase.match,extended:false,closes:ctl.phase.ends}:phaseAt(serverNow,opens,ready);
 const revision=[env.YRG_TOURNAMENT,timers&&keepOpeningLock(session,timers,env)?1:0,ctl?.version,manage?1:0,opens??"standby",base,match,extended?1:0,closes].join(".");
 const user=account?{name:account.name,avatar:account.avatar}:null;
 const voter=account?.id||"";
 async function view(){
  const {results}=await db.prepare(standingsSQL).bind(match,voter,match).all<Row>();
  if(!manual&&opens===null&&results.length)throw Error("Unscheduled event contains prior results");
  const tallies:Tallies={};
  const rows=results.map(row=>{
   for(const [id,n] of Object.entries(JSON.parse(row.tallies) as Record<string,number>)){
    (tallies[Number(id)]??=Object.create(null))[row.key]=n;
   }
   return enrich({key:row.key,name:row.name,art:row.art,steamId:row.steam_id,added:row.added,
    mine:!!row.mine,score:row.score,avatars:JSON.parse(row.avatars) as string[]});
  }).sort(order);
  const event=timers?manualEvent(serverNow,timers.windows,rows,tallies,timers.legacyFinished,keepOpeningLock(session,timers,env)):eventAt(serverNow,opens,ready,rows,tallies);
  let games:Standing[]=[];
  if(event.phase==="open")games=rows.filter(g=>g.score>0);
  if(event.phase==="battle"){
   const b=event.battles[match-1];
   games=[b.left,b.right].map(seed=>{
    const entry=rows.find(row=>row.key===seed?.key);
    if(!entry)throw Error("Missing tournament game");
    return {...entry,score:tallies[match]?.[entry.key]??0};
   });
  }
  return {games,event,user,...(manual?{manage,readOnly:env.YRG_TOURNAMENT==="manual-readonly"}:{}),configured:!!configFor(req,env),revision,serverNow};
 }
 return {match,voter,serverNow,view,revision,session,ctl};
}

export async function scheduledPoll(req:Request,db:Database,env:Settings,resolveGame:ResolveGame){
 if(!isManual(env)&&env.YRG_TOURNAMENT!==EVENT_ID)return response({error:"Unknown event configuration."},503);
 const snap=await snapshot(req,db,env);
 if(req.method==="GET"){
  if(req.headers.get("x-yrg-revision")===snap.revision)
   return new Response(null,{status:204,headers:{"X-YRG-Time":String(snap.serverNow),"Cache-Control":"private, no-store"}});
  return response(await snap.view());
 }
 if(env.YRG_TOURNAMENT==="manual-readonly")return response({error:"Voting is temporarily disabled."},403);
 const {voter,match,ctl,session}=snap;
 if(!voter)return response({error:"Sign in with Twitch to vote."},401);
 if(!fromSite(req)||req.method!=="POST")return response({error:"Use the poll on this site."},403);
 if(!req.headers.get("content-type")?.startsWith("application/json"))return response({error:"Invalid request."},400);
 const input=await req.json().catch(()=>null) as Input|null;
 if(!input||typeof input.name!=="string"||(input.action!=="add"&&input.action!=="remove"))
  return response({error:"Choose a game first."},400);
 const current=await snap.view();
 const reject=(error:string)=>response({...current,changed:false,error},409);
 const {event}=current;
 if(ctl&&(!ctl.phase.active||typeof input.ballot!=="string"||input.ballot!==ctl.phase.ballot))
  return reject("That voting period has closed. Refresh for the current ballot.");
 if(match===-2)return reject("Waiting for a start time.");
 if(match===-1)return reject("Open voting hasn't started yet.");
 if(match===16||event.opens===null)return reject("Voting has ended.");
 if(input.match!==match)return reject("The ballot has changed. Check the current matchup.");
 const name=clean(input.name);
 if(!compact(name)||name.length>96||/(https?:|www\.|[<>])/i.test(name))return response({error:"Enter a valid game title."},400);
 const steamId=Number.isSafeInteger(input.steamId)&&input.steamId!>0&&input.steamId!<100000000?input.steamId!:null;
 const choice=resolveGame(name,steamId,input.art);
 const adding=input.action==="add";
 let game=choice.key;
 if(match>0){
  const side=current.games.find(g=>g.key===(input.key||choice.key));
  if(!side||name!==side.name&&choice.key!==side.key||steamId&&steamId!==side.steamId)
    return reject("Vote for one of the two games in this battle.");
  game=side.key;
 }else{
  game=current.games.find(g=>g.steamId&&g.steamId===choice.steamId)?.key||game;
 }
 // Admission is decided inside BEGIN IMMEDIATE using database time, never
 // a browser timestamp. The stamp is shared only by statements under this lock.
 const battle=event.battles[match-1];
 const clock=ctl?"yrg_manual":"yrg26_clock";
 const admission=ctl?
  db.prepare(`UPDATE yrg_manual SET admitted_ms=CASE WHEN version=? AND ${SQL_TIME}>=? AND ${SQL_TIME}<?
   AND EXISTS(SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})
   THEN ${SQL_TIME} ELSE 0 END WHERE singleton=1`)
   .bind(ctl.version,ctl.timers.windows.at(-1)!.start,ctl.phase.ends,session.digest,session.client,voter):
  match===0?
  db.prepare(`UPDATE yrg26_clock SET admitted_ms=CASE WHEN ${SQL_TIME}>=? AND ${SQL_TIME}<?
   AND (${SQL_TIME}<? OR ready_ms IS NULL)
   AND (SELECT opens_ms FROM yrg26_schedule WHERE singleton=1)=? THEN ${SQL_TIME} ELSE 0 END WHERE singleton=1`)
    .bind(event.opens,MIDNIGHT,event.opens+HOUR,event.opens):
  db.prepare(`UPDATE yrg26_clock SET admitted_ms=CASE WHEN ${SQL_TIME}>=? AND ${SQL_TIME}<?
   AND (SELECT opens_ms FROM yrg26_schedule WHERE singleton=1)=?
   THEN ${SQL_TIME} ELSE 0 END WHERE singleton=1`).bind(battle.start,battle.end,event.opens);
 const statements=[admission];
 const app=match===0?choice.steamId:null;
 const target=app?"COALESCE((SELECT key FROM yrg26_games WHERE steam_id=?),?)":"?";
 const params=app?[app,game]:[game];
 if(match===0&&adding){
  statements.push(db.prepare(`INSERT INTO yrg26_games (key,name,art,steam_id,added,author)
    SELECT ${target},?,?,?,admitted_ms,? FROM ${clock}
    WHERE singleton=1 AND admitted_ms>0
      AND NOT EXISTS(SELECT 1 FROM yrg26_votes WHERE battle=0 AND voter=?)
      AND (SELECT count(*) FROM yrg26_games WHERE author=? AND added>admitted_ms-300000)<20
    ON CONFLICT(key) DO UPDATE SET art=excluded.art,steam_id=excluded.steam_id
    WHERE (yrg26_games.art='' OR yrg26_games.steam_id IS NULL) AND excluded.art!=''`)
    .bind(...params,choice.name,choice.art,app||null,voter,voter,voter));
 }
 statements.push(adding?
  db.prepare(`INSERT INTO yrg26_votes (battle,voter,game,at)
    SELECT ?,?,g.key,c.admitted_ms FROM yrg26_games g CROSS JOIN ${clock} c
    WHERE c.singleton=1 AND c.admitted_ms>0 AND g.key=${target}
    ON CONFLICT(battle,voter) DO NOTHING`).bind(match,voter,...params):
  db.prepare(`DELETE FROM yrg26_votes WHERE battle=? AND voter=? AND game=${target}
    AND (SELECT admitted_ms FROM ${clock} WHERE singleton=1)>0`).bind(match,voter,...params));
 const voteIndex=statements.length-1;
 if(!ctl&&match===0){
  // Only the legacy scheduled writer uses ready_ms. Correct its old
  // row-count trigger inside this same batch, never on a read or after lock.
  statements.push(db.prepare(`UPDATE yrg26_clock SET ready_ms=
   CASE WHEN ${qualifierCount}>=16 THEN COALESCE(ready_ms,admitted_ms) ELSE NULL END
   WHERE singleton=1 AND admitted_ms>0`).bind());
 }
 // The last vote can disappear again before the post-commit snapshot.
 // Distinguish that race from the new-game quota at the time of the write.
 statements.push(db.prepare(`SELECT admitted_ms,EXISTS(
   SELECT 1 FROM yrg26_games WHERE key=${target}) AS recorded
   FROM ${clock} WHERE singleton=1`).bind(...params));
 const result=await db.batch<{admitted_ms:number;recorded:number}>(statements);
 const admitted=result.at(-1)!.results[0].admitted_ms;
 const changed=!!result[voteIndex].meta.changes;
 const next=await (await snapshot(req,db,env)).view();
 const conflict=(error:string)=>response({...next,changed:false,error},409);
 if(!admitted)return conflict(ctl&&next.event.ballot===event.ballot?
  "The controls or your session changed. Check your vote and try again.":"Voting for that matchup has closed.");
 if(next.event.match!==match)return response({...next,changed,key:game});
 const pick=next.games.find(g=>g.key===game||!!app&&g.steamId===app);
 const active=next.games.find(g=>g.mine);
 if(adding&&active&&active.key!==pick?.key)return conflict("Undo your current vote before picking another game.");
 if(adding&&!pick&&!result.at(-1)!.results[0].recorded)return conflict("Too many new games. Try again in a few minutes.");
 return response({...next,key:pick?.key??game,changed});
}
