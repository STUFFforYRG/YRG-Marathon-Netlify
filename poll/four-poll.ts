import type {Database} from "../db/libsql.mjs";
import {configFor,fromSite,sessionSnapshot,SQL_TIME} from "./auth";
import type {Standing} from "./catalog";
import {fourState} from "./final-four";
import {controlState,getRole,type Session,type Settings} from "./manual-control";
import {snapshot} from "./scheduled-server";

const send=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const reject=(error:string,status:number)=>send({error},status);
const unchanged=(now:number)=>new Response(null,{status:204,headers:{"X-YRG-Time":String(now)}});

async function archive(req:Request,db:Database,env:Settings){
 if(req.method!=="GET")return reject("The previous tournament is read-only.",405);
 const snap=await snapshot(req,db,env);
 if(!snap.ctl?.phase.finished)return reject("The previous tournament is still in progress.",409);
 const revision="archive."+snap.revision;
 if(req.headers.get("x-yrg-revision")===revision)return unchanged(snap.serverNow);
 const board=await snap.view();
 return send({...board,event:{...board.event,archived:true},revision,readOnly:true});
}

type Status=ReturnType<typeof fourState>;
type Strip={side:0|1;score:number;mine:number;avatars:string};
// Only the two live sides need avatar and voter lookups. Limit the strip,
// never the score. Each count, avatar set and personal pick shares a snapshot.
const stripSQL=`SELECT i.side,CASE i.side WHEN 0 THEN r.score0 ELSE r.score1 END AS score,
 EXISTS(SELECT 1 FROM yrg_four_vote v WHERE v.round_id=r.id AND v.voter=? AND v.side=i.side) AS mine,
 (SELECT json_group_array(avatar) FROM (
   SELECT p.avatar FROM yrg_four_vote v JOIN twitch_profiles p ON p.id=v.voter
   WHERE v.round_id=r.id AND v.side=i.side ORDER BY v.at DESC,v.voter LIMIT 32
 )) AS avatars
 FROM yrg_four_round r CROSS JOIN (SELECT 0 AS side UNION ALL SELECT 1) i
 WHERE r.id=? AND r.token=? AND r.retired=0 ORDER BY i.side`;

async function display(req:Request,db:Database,env:Settings,s:Session,state:Status,
  change?:{changed:boolean;key:string;error?:string},retry=true):Promise<Response>{
 const {event,current}=state;
 const role=getRole(s,env);
 const revision=["four",s.revision,s.control!.version,state.version,current?.revision,event.match].join(".");
 if(!change&&req.headers.get("x-yrg-revision")===revision)return unchanged(s.serverNow);
 const games:Standing[]=[];
 if(state.active&&current){
  const b=event.battles[current.match-1];
  const {results}=await db.prepare(stripSQL).bind(s.account?.id||"",current.id,current.token).all<Strip>();
  if(results.length!==2){
   if(!retry)throw Error("Ballot changed");
   const fresh=await sessionSnapshot(req,db,env,"manual",true);
   return display(req,db,env,fresh,fourState(fresh),change,false);
  }
  for(const row of results){
   const game=row.side===0?b.left!:b.right!;
   b.votes[row.side]=row.score;
   games.push({...game,added:row.side,mine:!!row.mine,avatars:JSON.parse(row.avatars),score:row.score});
  }
 }
 return send({games,event,user:s.account?{name:s.account.name,avatar:s.account.avatar}:null,
  configured:!!configFor(req,env),serverNow:s.serverNow,revision,manage:role==="owner"||role==="admin",
  readOnly:env.YRG_TOURNAMENT==="manual-readonly",...change},change?.error?409:200);
}

export async function fourPoll(req:Request,db:Database,env:Settings){
 if(new URL(req.url).searchParams.get("event")==="original")return archive(req,db,env);
 const s=await sessionSnapshot(req,db,env,"manual",true);
 if(!controlState(s).phase.finished)return reject("Finish the previous tournament before enabling Final Four.",409);
 const state=fourState(s);
 if(req.method==="GET")return display(req,db,env,s,state);
 if(!s.account)return reject("Sign in with Twitch to vote.",401);
 if(req.method!=="POST"||!fromSite(req)||env.YRG_TOURNAMENT==="manual-readonly")
  return reject("Voting is unavailable here.",403);
 if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
  return reject("Invalid request.",400);
 const input=await req.json().catch(()=>null);
 if(!input||!["add","remove"].includes(input.action)||typeof input.key!=="string")
  return reject("Choose a game in the current battle.",400);
 const {event,current}=state;
 const closed="This ballot has closed. Check the current matchup.";
 const conflict=(error:string)=>display(req,db,env,s,state,{changed:false,key:input.key,error});
 if(!current||!state.active||input.match!==event.match||input.ballot!==event.ballot)return conflict(closed);
 const battle=event.battles[current.match-1];
 const side=[battle.left,battle.right].findIndex(g=>g?.key===input.key);
 if(side<0)return conflict("Choose a game in the current battle.");
 // Recheck the session, ballot generation and database clock inside the
 // same write transaction. There is no write to any prior event or clock.
 const allowed=`EXISTS(SELECT 1 FROM yrg_four_round r WHERE r.id=? AND r.token=? AND r.retired=0
   AND r.start_ms<=${SQL_TIME} AND ${SQL_TIME}<r.end_ms)
   AND EXISTS(SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=? AND expires>${SQL_TIME})`;
 const args=[current.id,s.account.id,side,current.id,current.token,s.digest,s.client,s.account.id];
 const add=input.action==="add";
 const op=add?
  db.prepare(`INSERT INTO yrg_four_vote(round_id,voter,side,at)
   SELECT ?,?,?,${SQL_TIME} WHERE ${allowed} ON CONFLICT(round_id,voter) DO NOTHING`):
  db.prepare(`DELETE FROM yrg_four_vote WHERE round_id=? AND voter=? AND side=? AND ${allowed}`);
 // Same BEGIN IMMEDIATE as the vote. changes() is scoped to the immediately
 // preceding conditional insert/delete, so a duplicate cannot move the score.
 const delta=add?1:-1;
 const tally=db.prepare(`UPDATE yrg_four_round SET score0=score0+?,score1=score1+?,revision=revision+1
  WHERE id=? AND changes()=1`).bind(side===0?delta:0,side===1?delta:0,current.id);
 const [result]=await db.batch([op.bind(...args),tally]);
 const fresh=await sessionSnapshot(req,db,env,"manual",true);
 if(fresh.account?.id!==s.account.id)return reject("Sign in with Twitch to vote.",401);
 const next=fourState(fresh);
 const changed=result.meta.changes===1;
 const error=changed?undefined:next.event.ballot!==input.ballot?closed:
   add?"You already voted. Undo your vote before choosing again.":"Your vote has already changed.";
 return display(req,db,env,fresh,next,{changed,key:input.key,error});
}
