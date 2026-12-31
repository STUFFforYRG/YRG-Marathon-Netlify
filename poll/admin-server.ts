import {fourState} from "./final-four";
import {fourCommand} from "./four-control";
import type {Database,Input} from "../db/libsql.mjs";
import {sessionSnapshot,fromSite,configFor,SQL_TIME} from "./auth";
import {snapshot,qualifierCount} from "./scheduled-server";
import {controlState,getRole,isManual,keepOpeningLock,ownerId,validId,type Session,type Settings} from "./manual-control";
import type {AdminState,Person,Command,Window} from "./manual-types";

const respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const deny=(error:string,status=400)=>respond({error},status);
const stale=()=>deny("Controls changed or the timer expired. Refresh before trying again.",409);
const invalid=()=>deny("Check the action, battle and duration.");
const duration=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=1&&n<=86400;
// Imported windows didn't record a separate duration. Use only their valid
// stored span, rounded up to whole seconds, never today's plan or default.
function restartLength(w?:Window){
 if(!w||!Number.isSafeInteger(w.start)||!Number.isSafeInteger(w.end))return;
 const seconds=w.restartSeconds===undefined?Math.ceil((w.end-w.start)/1000):w.restartSeconds;
 if(duration(seconds))return seconds;
}
const battle=(n:number)=>Number.isInteger(n)&&n>=1&&n<=15;
// Only the last window can be unwound. A pending rematch seals every
// earlier result, even though the previous window is now last.
function resetTarget(timers:ReturnType<typeof controlState>["timers"]){
 const w=timers.windows.at(-1),prior=timers.windows.at(-2);
 if(timers.rematch!==undefined||!w||!battle(w.match)||!prior||
    prior.match!==w.match-1||prior.end>w.start||timers.legacyFinished&&w.match!==15)return;
 return w.match;
}
const fields=(v:object,names:string[])=>Object.keys(v).every(k=>k==="action"||k==="version"||names.includes(k));
const directorySQL=`SELECT p.id,p.name,p.avatar FROM twitch_profiles p JOIN yrg_manual m ON m.singleton=1
 WHERE m.version=? AND (p.id=? OR EXISTS(SELECT 1 FROM json_each(m.admins) WHERE value=p.id))
 AND EXISTS(SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})
 ORDER BY p.name,p.id`;

async function read(req:Request,db:Database,env:Settings,s:Session,lookup:string|null){
 const role=getRole(s,env),me=s.account;
 const state:AdminState={role,me,serverNow:s.serverNow||Date.now(),configured:!!configFor(req,env)};
 if(lookup!==null){
  if(!me)return deny("Sign in with Twitch.",401);
  if(role!=="owner"||!s.control)return deny("Owner access required.",403);
  if(!validId(lookup))return deny("Enter a numeric Twitch account ID.");
 }
 // Everyone can identify only their own verified sign-in. No directory,
 // roster or control snapshot is returned to viewers.
 if(!s.control||!me||role==="voter")return respond(state);
 const {version,timers}=controlState(s);
 const four=s.four?fourState(s):null;
 const event=four?four.event:(await (await snapshot(req,db,env,s)).view()).event;
 if(!event.manual)throw Error("Missing manual event");
 const extra:Pick<NonNullable<AdminState["control"]>,"admins"|"candidate">={};
 if(role==="owner"){
  const {results}=await db.prepare(directorySQL).bind(version,lookup||"",s.digest,s.client,me.id).all<Person>();
  const ids:string[]=JSON.parse(s.control.admins);
  extra.admins=results.filter(p=>ids.includes(p.id));
  extra.candidate=results.find(p=>p.id===lookup)??null;
 }
 // Do not serve a stale privileged snapshot after a concurrent revoke/logout.
 const latest=await sessionSnapshot(req,db,env,"manual",!!s.four);
 if(latest.account?.id!==me.id||getRole(latest,env)!==role)return deny("Sign in or check your access.",403);
 if(latest.control?.version!==version||latest.four?.version!==s.four?.version)return stale();
 state.control=four?{...four.control,...extra}:{version,event:event as NonNullable<AdminState["control"]>["event"],plan:timers.plan,
  resettable:resetTarget(timers),rematch:timers.rematch,
  restartSeconds:event.status==="running"?restartLength(timers.windows.at(-1)):undefined,...extra};
 return respond(state);
}

async function write(req:Request,db:Database,env:Settings,s:Session){
 const role=getRole(s,env),actor=s.account?.id,owner=ownerId(env);
 if(!actor)return deny("Sign in with Twitch.",401);
 if(!fromSite(req)||!owner||!s.control||!(env.YRG_TOURNAMENT==="manual"||env.YRG_TOURNAMENT==="handoff")||!(role==="owner"||role==="admin"))
  return deny("Admin access required.",403);
 if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return invalid();
 const cmd=await req.json().catch(()=>null) as Command|null;
 if(!cmd||typeof cmd!=="object"||Array.isArray(cmd))return invalid();
 if((cmd.action==="grant"||cmd.action==="revoke")&&role!=="owner")return deny("Owner access required.",403);
 if(s.four&&cmd.action!=="grant"&&cmd.action!=="revoke"){
  const error=await fourCommand(db,env,s,cmd);
  if(error)return error;
  return read(req,db,env,await sessionSnapshot(req,db,env,"manual",true),null);
 }
 const {version,timers,phase}=controlState(s);
 if(!Number.isSafeInteger(cmd.version)||cmd.version!==version)return stale();
 const admins:string[]=JSON.parse(s.control.admins);
 const {plan,windows}=timers;
 const current=windows.at(-1);
 let expression="?",operation:string=cmd.action;
 const args:Input[]=[],guards:Input[]=[];
 let condition="";
 switch(cmd.action){
  case "grant":
  case "revoke":{
   if(!fields(cmd,["id"])||!validId(cmd.id))return invalid();
   if(cmd.id===owner||cmd.id===actor)return deny("The owner cannot be changed here.",403);
   const index=admins.indexOf(cmd.id);
   if(cmd.action==="grant"){
    if(index>=0)return deny("Already an admin.",409);
    const target=await db.prepare("SELECT id FROM twitch_profiles WHERE id=?").bind(cmd.id).all();
    if(!target.results.length)return deny("This account needs to sign in with Twitch first.",404);
    condition=" AND EXISTS(SELECT 1 FROM twitch_profiles WHERE id=?)";
    guards.push(cmd.id);admins.push(cmd.id);
   }else{
    if(index<0)return deny("That account is not an admin.",409);
    admins.splice(index,1);
   }
   operation+=" "+cmd.id;
   break;
  }
  case "defaults":{
   if(!fields(cmd,["seconds"])||!Array.isArray(cmd.seconds)||cmd.seconds.length!==4||!cmd.seconds.every(duration))return invalid();
   if(phase.finished)return stale();
   plan.defaults=cmd.seconds;
   break;
  }
  case "override":{
   if(!fields(cmd,["seconds","match"])||!battle(cmd.match)||!(cmd.seconds===null||duration(cmd.seconds)))return invalid();
   if(phase.finished||cmd.match<=phase.last)return stale();
   if(cmd.seconds===null)delete plan.overrides[cmd.match];else plan.overrides[cmd.match]=cmd.seconds;
   operation+=" "+cmd.match;
   break;
  }
  case "start":{
   if(!fields(cmd,["match","seconds"])||!(cmd.match===0||battle(cmd.match))||!duration(cmd.seconds))return invalid();
   if(phase.active||phase.finished)return stale();
   if(timers.rematch!==undefined&&cmd.match!==timers.rematch)return stale();
   const reopening=phase.last===0&&cmd.match===0;
   if(!reopening&&cmd.match!==phase.last+1)return deny("Start only the next ballot in order.",409);
   // Both the displayed and committed bracket are constrained by the same
   // immutable earlier votes. The count and old deadline are checked under lock.
   condition=` AND ${SQL_TIME}>=?`;guards.push(current?.end??0);
   if(cmd.match<=1){
    // Version protects the window identity. Recount the live qualifying
    // ballot under the same write lock as Start, including for Reopen.
    const count=keepOpeningLock(s,timers,env)?"(SELECT count(*) FROM yrg26_games)":qualifierCount;
    condition+=" AND "+count+(cmd.match===1?">=16":"<16");
   }
   // Even a same-millisecond replay must reject votes from the old ballot.
   const replay=timers.rematch!==undefined;
   delete timers.rematch;
   expression=`json_set(?, '$.windows[#]',json_object('match',?,'start',${SQL_TIME},'end',${SQL_TIME}+?,'restartSeconds',?${replay?",'resetVersion',?":""}))`;
   args.push(cmd.match,cmd.seconds*1000,cmd.seconds);
   if(replay)args.push(version+1);
   operation+=" "+cmd.match;
   break;
  }
  case "resetBattle":{
   if(!fields(cmd,["match","status","confirm"])||!battle(cmd.match)||
      cmd.confirm!=="REMATCH "+cmd.match||!["running","waiting","finished"].includes(cmd.status))return invalid();
   const status=phase.active?"running":phase.finished?"finished":"waiting";
   if(!current||cmd.match!==resetTarget(timers)||cmd.status!==status||s.serverNow<current.start)return stale();
   // Natural expiry does not increment the control version. Bind the
   // confirmation to the observed side of the deadline under the write lock.
   condition=phase.active?` AND ${SQL_TIME}>=? AND ${SQL_TIME}<?`:` AND ${SQL_TIME}>=?`;
   if(phase.active)guards.push(current.start,current.end);else guards.push(current.end);
   // A later vote would indicate an inconsistent history. Never orphan it.
   condition+=" AND NOT EXISTS(SELECT 1 FROM yrg26_votes WHERE battle>?)";
   guards.push(cmd.match);
   windows.pop();
   timers.legacyFinished=false;
   timers.rematch=cmd.match;
   operation+=" "+cmd.match+" "+status;
   break;
  }
  case "restart":
  case "resetVotes":
  case "close":
  case "adjust":{
   if(!fields(cmd,cmd.action==="resetVotes"?["match","confirm"]:cmd.action==="adjust"?["match","seconds"]:["match"])||
      !(cmd.match===0||battle(cmd.match))||
      (cmd.action==="resetVotes"&&cmd.confirm!==(cmd.match===0?"RESET OPEN":"RESET BATTLE "+cmd.match))||
      (cmd.action==="adjust"&&!duration(cmd.seconds)))return invalid();
   if(!phase.active||!current||cmd.match!==current.match)return stale();
   condition=` AND ${SQL_TIME}>=? AND ${SQL_TIME}<?`;
   guards.push(current.start,current.end);
   if(cmd.action==="resetVotes"){
    current.resetVersion=version+1;
   }else{
    const original=restartLength(current);
    if(cmd.action==="restart"&&!original)return deny("No valid restart duration. Set the time left instead.",409);
    if(cmd.action!=="close")current.restartSeconds=original??null;
    expression=`json_set(?, '$.windows[#-1].end',${SQL_TIME}+?)`;
    const seconds=cmd.action==="close"?0:cmd.action==="adjust"?cmd.seconds:original!;
    args.push(seconds*1000);
   }
   operation+=" "+cmd.match;
   break;
  }
  default:return invalid();
 }
 // A single conditional write linearizes commands. Read the session again
 // under BEGIN IMMEDIATE, and bind the actor to the exact role and revision
 // that authorized this action. The audit trigger commits or rolls back with it.
 const ownerOnly=cmd.action==="grant"||cmd.action==="revoke";
 const roleGuard=ownerOnly?"?=?":"(?=? OR EXISTS(SELECT 1 FROM json_each(yrg_manual.admins) WHERE value=?))";
 const update=db.prepare(`UPDATE yrg_manual SET timers=${expression},admins=?,actor=?,operation=?,
  changed_ms=${SQL_TIME},version=version+1
  WHERE singleton=1 AND version=? AND ${roleGuard}
  AND EXISTS(SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})
  ${condition}`).bind(JSON.stringify(timers),...args,JSON.stringify(admins),actor,operation,version,
   actor,owner,...(ownerOnly?[]:[actor]),s.digest,s.client,actor,...guards);
 const writes=[update];
 if(cmd.action==="resetVotes"||cmd.action==="resetBattle"){
  // Same BEGIN IMMEDIATE batch. changes() refers to the immediately
  // preceding guarded UPDATE, excluding its audit trigger. A duplicate
  // with a stale version must never clear votes cast after the first reset.
  writes.push(db.prepare("DELETE FROM yrg26_votes WHERE battle=? AND changes()=1").bind(cmd.match));
 }
 const [result]=await db.batch(writes);
 if(result.meta.changes!==1)return stale();
 const fresh=await sessionSnapshot(req,db,env,"manual",!!s.four);
 return read(req,db,env,fresh,null);
}

export async function admin(req:Request,db:Database,env:Settings){
 const s=await sessionSnapshot(req,db,env,isManual(env)?"manual":false,env.YRG_FINAL_FOUR==="1"&&isManual(env));
 if(req.method==="GET")return read(req,db,env,s,new URL(req.url).searchParams.get("account"));
 if(req.method==="POST")return write(req,db,env,s);
 return deny("Use GET or POST.",405);
}
