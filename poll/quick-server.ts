import {createHash} from "node:crypto";
import type {Database} from "../db/libsql.mjs";
import {fromSite,quickIdentity,sessionSnapshot,SQL_TIME} from "./auth";
import {isManual,ownerId,getRole,type Settings} from "./manual-control";
import {nomination,reply} from "./server";
import {compact,clean,type Choice} from "./catalog";
import type {QuickState} from "./quick-types";

// A single consistent, private read. Do not query tournament standings or use
// their revision. The card counts are maintained by quick-only SQL triggers.
const strip=(n:0|1)=>`(SELECT json_group_array(avatar) FROM (
 SELECT p.avatar FROM yrg_quick_votes v JOIN twitch_profiles p ON p.id=v.voter
 WHERE v.battle=b.id AND v.side=${n} ORDER BY v.at DESC,v.voter LIMIT 32
))`;
const latest="(SELECT COALESCE(MAX(id),0) FROM yrg_quick_battles)";
const counters=`(SELECT count(*) FROM sqlite_master WHERE type='trigger' AND tbl_name='yrg_quick_votes'
 AND name IN ('yrg_quick_add','yrg_quick_remove'))`;
const select=`SELECT ${counters} AS counters,b.id,b.games,b.score0,b.score1,b.closed_ms,
 ${strip(0)} AS avatars0,${strip(1)} AS avatars1,
 u.id AS viewer,u.name,u.avatar,m.singleton AS ready,v.side AS mine
 FROM (SELECT 1) anchor
 LEFT JOIN yrg_manual m ON m.singleton=1
 LEFT JOIN auth_sessions s ON s.digest=? AND s.client=? AND s.expires>${SQL_TIME}
 LEFT JOIN twitch_profiles u ON u.id=s.user_id
 LEFT JOIN yrg_quick_battles b ON b.id=${latest}
 LEFT JOIN yrg_quick_votes v ON v.battle=b.id AND v.voter=u.id`;
type Row={counters:number;id:number|null;games:string;closed_ms:number|null;score0:number;score1:number;
 avatars0:string;avatars1:string;viewer:string|null;name:string;avatar:string;ready:number|null;mine:number|null};
const enabled=(env:Settings)=>env.YRG_TOURNAMENT==="manual"||env.YRG_TOURNAMENT==="handoff";

async function view(req:Request,db:Database,env:Settings){
 const {digest,client,configured}=await quickIdentity(req,env);
 const {results:[row]}=await db.prepare(select).bind(digest,client).all<Row>();
 if(!row||row.counters!==2)throw Error("Quick schema incomplete");
 const readOnly=!enabled(env)||!row.ready||!ownerId(env);
 const user=row.viewer?{name:row.name,avatar:row.avatar}:null;
 const owner=!!user&&!readOnly&&row.viewer===ownerId(env);
 let battle:QuickState["battle"]=null;
 if(row.id!==null){
  const open=row.closed_ms===null;
  const games=(JSON.parse(row.games) as Choice[]).map((g,i)=>({
   ...g,score:i?row.score1:row.score0,mine:row.mine===i,
   avatars:JSON.parse(i?row.avatars1:row.avatars0) as string[]
  }));
  battle={id:row.id,open,games,winner:open||row.score0===row.score1?null:row.score0>row.score1?0:1};
 }
 const state={user,owner,configured,readOnly,battle};
 const revision=createHash("sha256").update(digest).update(JSON.stringify(state)).digest("hex");
 if(req.method==="GET"&&req.headers.get("x-yrg-revision")===revision)
  return new Response(null,{status:204,headers:{"Cache-Control":"private, no-store"}});
 return reply({...state,revision} satisfies QuickState)
}

function resolve(raw:unknown):Choice|null{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const {name,steamId,art}=raw as Partial<Choice>;
 if(typeof name!=="string"||!compact(name)||clean(name).length>96||
    (steamId!=null&&(!Number.isSafeInteger(steamId)||steamId<1||steamId>99999999))||
    (art!==undefined&&typeof art!=="string"))return null;
 const item=nomination(clean(name),steamId??null,art);
 // Only accept canonical catalog covers or vetted search-provider artwork.
 if(!item.art||!item.key)return null;
 return item;
}
const invalid=()=>reply({error:"Check the matchup and try again."},400);
const denied=()=>reply({error:"Only the owner can run a quick battle."},403);

export async function quick(req:Request,db:Database,env:Settings){
 if(!isManual(env))return reply({error:"Quick battles are unavailable."},503);
 if(req.method==="GET")return view(req,db,env);
 if(req.method!=="POST")return reply({error:"Use POST."},405);
 if(!fromSite(req))return reply({error:"Use the configured poll address."},403);
 if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return invalid();
 const session=await sessionSnapshot(req,db,env,"manual");
 const actor=session.account?.id,owner=ownerId(env);
 if(!actor)return reply({error:"Sign in again to continue."},401);
 if(!enabled(env)||!owner||!session.control)return reply({error:"Quick battles are read-only."},403);
 const cmd=await req.json().catch(()=>null);
 if(!cmd||typeof cmd!=="object"||Array.isArray(cmd))return invalid();
 const {action,battle,side}=cmd;
 const managing=action==="start"||action==="end";
 if(managing&&getRole(session,env)!=="owner")return denied();
 if(!Number.isSafeInteger(battle)||battle<0||(!battle&&action!=="start"))return invalid();
 const only=(...keys:string[])=>Object.keys(cmd).every(k=>k==="action"||k==="battle"||keys.includes(k));

 // All transactions recheck identity and expiry under BEGIN IMMEDIATE.
 // For management, the verified session must still belong to the owner ID.
 const guard=`${counters}=2 AND EXISTS(SELECT 1 FROM auth_sessions
   WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})`;
 const params=[session.digest,session.client,managing?owner:actor];
 const active=`id=? AND id=${latest} AND closed_ms IS NULL`;
 let write;
 if(action==="start"){
  if(!only("games")||!Array.isArray(cmd.games)||cmd.games.length!==2)return invalid();
  const [a,b]=cmd.games.map(resolve) as (Choice|null)[];
  if(!a||!b||a.key===b.key||compact(a.name)===compact(b.name)||(a.steamId&&a.steamId===b.steamId))
   return reply({error:"Choose two different games from the search results."},400);
  write=db.prepare(`INSERT INTO yrg_quick_battles(games,created_by,opened_ms)
   SELECT ?,?,${SQL_TIME} WHERE ${latest}=? AND ${guard}
    AND NOT EXISTS(SELECT 1 FROM yrg_quick_battles WHERE closed_ms IS NULL)`)
   .bind(JSON.stringify([a,b]),actor,battle,...params);
 }else if(action==="end"){
  if(!only())return invalid();
  write=db.prepare(`UPDATE yrg_quick_battles SET closed_ms=${SQL_TIME},closed_by=?
   WHERE ${active} AND ${guard}`).bind(actor,battle,...params);
 }else if(action==="vote"||action==="undo"){
  if(!only("side")||(side!==0&&side!==1))return invalid();
  write=action==="vote"?
   db.prepare(`INSERT INTO yrg_quick_votes(battle,voter,side,at)
    SELECT id,?,?,${SQL_TIME} FROM yrg_quick_battles WHERE ${active} AND ${guard}
    ON CONFLICT(battle,voter) DO NOTHING`).bind(actor,side,battle,...params):
   db.prepare(`DELETE FROM yrg_quick_votes WHERE battle=? AND voter=? AND side=?
    AND EXISTS(SELECT 1 FROM yrg_quick_battles WHERE ${active}) AND ${guard}`)
    .bind(battle,actor,side,battle,...params);
 }else return invalid();
 const [changed]=await db.batch([write]);
 if(changed.meta.changes!==1)return reply({error:"This battle, vote or session changed. Check the latest result."},409);
 return view(req,db,env)
}
