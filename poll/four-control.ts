import type {Database,Input} from "../db/libsql.mjs";
import {SQL_TIME} from "./auth";
import {fourState,validDraw} from "./final-four";
import type {Command} from "./manual-types";
import {getRole,ownerId,type Session,type Settings} from "./manual-control";

const duration=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=86400;
const reject=(error:string,status=409)=>Response.json({error},{status});
const stale=()=>reject("The battle or your access changed. Check the latest controls.");
const invalid=()=>reject("Check the battle, action and duration.",400);

// Called only after the same origin, JSON, role and session checks as /api/admin.
// A successful control update grants only this batch its following writes.
export async function fourCommand(db:Database,env:Settings,s:Session,cmd:Command){
 const actor=s.account?.id,owner=ownerId(env),role=getRole(s,env);
 if(!actor||!owner||!s.control||!(role==="admin"||role==="owner"))return reject("Admin access required.",403);
 const {version,event,control,config,current,active}=fourState(s);
 if(cmd.event!=="final-four"||cmd.version!==version)return stale();
 const ownerOnly=cmd.action==="pair";
 if(ownerOnly&&role!=="owner")return reject("Owner access required.",403);
 const fields=(...names:string[])=>Object.keys(cmd).every(k=>["action","event","version",...names].includes(k));
 const writes:ReturnType<ReturnType<Database["prepare"]>["bind"]>[]=[];
 const guard:Input[]=[];
 let condition="";
 const {plan}=config;
 const nextId=version+1;
 switch(cmd.action){
  case "pair":
   if(!fields("keys")||!validDraw(cmd.keys))return invalid();
   if(config.locked||current)return stale();
   config.keys=cmd.keys;
   break;
  case "defaults":
   if(!fields("seconds")||!Array.isArray(cmd.seconds)||cmd.seconds.length!==2||!cmd.seconds.every(duration))return invalid();
   if(event.champion)return stale();
   plan.defaults=cmd.seconds;
   break;
  case "override":
   if(!fields("match","seconds")||![1,2,3].includes(cmd.match)||!(cmd.seconds===null||duration(cmd.seconds)))return invalid();
   if(cmd.match<=event.last)return stale();
   if(cmd.seconds===null)delete plan.overrides[cmd.match];else plan.overrides[cmd.match]=cmd.seconds;
   break;
  case "start":{
   if(!fields("match","seconds")||![1,2,3].includes(cmd.match)||!duration(cmd.seconds))return invalid();
   if(active||event.next!==cmd.match)return stale();
   const b=event.battles[cmd.match-1];
   if(!b.left||!b.right||config.rematch&&config.rematch!==cmd.match)return stale();
   condition=" AND "+SQL_TIME+">=?";
   guard.push(current?.end??0);
   config.locked=true;
   delete config.rematch;
   writes.push(db.prepare(`INSERT INTO yrg_four_round(id,match_no,start_ms,end_ms,seconds,token)
     SELECT ?,?,${SQL_TIME},${SQL_TIME}+?,?,? WHERE changes()=1`)
    .bind(nextId,cmd.match,cmd.seconds*1000,cmd.seconds,nextId));
   break;
  }
  case "resetBattle":
  case "resetVotes":
  case "restart":
  case "adjust":
  case "close":{
   const reset=cmd.action==="resetBattle",clear=cmd.action==="resetVotes";
   if(!fields("match",...(reset?["confirm","status"]:clear?["confirm"]:cmd.action==="adjust"?["seconds"]:[])))return invalid();
   if(!current||cmd.match!==current.match||(!active&&!reset))return stale();
   if(cmd.action==="resetBattle"){
    if(cmd.confirm!=="REMATCH "+cmd.match||cmd.status!==event.status||control.resettable!==cmd.match)return stale();
    config.rematch=cmd.match;
   }
   if(cmd.action==="resetVotes"&&cmd.confirm!=="RESET BATTLE "+cmd.match)return invalid();
   if(cmd.action==="adjust"&&!duration(cmd.seconds))return invalid();
   // Natural expiry does not change version. Check the same side of the
   // deadline again under the write lock before any destructive action.
   condition=active?` AND ${SQL_TIME}>=? AND ${SQL_TIME}<?`:` AND ${SQL_TIME}>=?`;
   if(active)guard.push(current.start,current.end);else guard.push(current.end);
   const seconds=cmd.action==="adjust"?cmd.seconds:cmd.action==="restart"?current.seconds:0;
   const clearCounts=",score0=0,score1=0,revision=revision+1";
   const assignment=reset?"retired=1"+clearCounts:clear?"token=?"+clearCounts:`end_ms=${SQL_TIME}+?`;
   writes.push(db.prepare("UPDATE yrg_four_round SET "+assignment+" WHERE id=? AND retired=0 AND changes()=1")
    .bind(...(reset?[]:[clear?nextId:seconds*1000]),current.id));
   if(reset||clear)writes.push(db.prepare("DELETE FROM yrg_four_vote WHERE round_id=? AND changes()=1").bind(current.id));
   break;
  }
  default:return invalid();
 }
 // A vote admitted a millisecond before expiry might commit while an
 // expired snapshot is being read. Never advance or replay a stale result.
 if(current&&!active&&["start","resetBattle"].includes(cmd.action)){
  condition+=" AND EXISTS(SELECT 1 FROM yrg_four_round WHERE id=? AND retired=0 AND revision=?)";
  guard.push(current.id,current.revision);
 }
 const operation=cmd.action+("match" in cmd?" "+cmd.match:"");
 // Read the shared roster without changing the completed tournament. Pin
 // its revision too, so a queued request cannot survive a revoke/regrant.
 const admit=db.prepare(`UPDATE yrg_four SET version=version+1,settings=?,actor=?,operation=?,changed_ms=${SQL_TIME}
  WHERE singleton=1 AND version=? AND EXISTS(
   SELECT 1 FROM yrg_manual m WHERE m.singleton=1 AND m.version=?
    AND (?=? OR (?=0 AND EXISTS(SELECT 1 FROM json_each(m.admins) WHERE value=?))))
  AND EXISTS(SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})
  ${condition}`).bind(JSON.stringify(config),actor,operation,version,s.control.version,
   actor,owner,ownerOnly?1:0,actor,s.digest,s.client,actor,...guard);
 const [result]=await db.batch([admit,...writes]);
 return result.meta.changes===1?null:stale();
}
