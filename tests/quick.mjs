// Isolated route tests. Real application code, simulated Twitch identities,
// disposable SQLite, two concurrent handles and a controlled database clock.
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const dir=mkdtempSync(join(tmpdir(),"yrg-quick-")),file=join(dir,"poll.sqlite");
const priorClock=Date.now,mock=installTwitch();
const env=["YRG_OWNER_TWITCH_ID","YRG_TOURNAMENT"].map(k=>[k,process.env[k]]);
const ownerID="81001",adminID="81002",playerID="81003";
let now=Date.parse("2026-12-28T03:10:00Z"),atCommit,app,peer;
Date.now=()=>now;
function open(){
 const handle=openApp(file),db=handle.fixture.db;
 db.function("unixepoch",{varargs:true},()=>((db.isTransaction?atCommit:null)??now)/1000);
 return handle;
}
const rows=q=>app.fixture.db.prepare(q).all();
const originalPolls=()=>["games","twitch_votes","poll_revision","yrg26_games","yrg26_votes",
 "yrg26_clock","yrg26_schedule","yrg_manual","yrg_manual_audit","twitch_profiles"]
 .map(name=>rows("SELECT * FROM "+name+" ORDER BY rowid"));
const path="/api/quick";
async function check(task,status=200){
 const response=await task;
 assert.equal(response.status,status);
 return response.json();
}
async function read(client){
 const r=await client.get(path);
 assert.match(r.headers.get("cache-control"),/private/);
 assert.match(r.headers.get("cache-control"),/no-store/);
 assert.equal(r.headers.get("netlify-cdn-cache-control"),"no-store");
 const result=await check(r);
 assert.doesNotMatch(JSON.stringify(result),/"(?:ownerId|voter|admins|digest|user_id|client|token)"\s*:/i);
 return result;
}
const start=(battle=0,names=["Balatro","Outer Wilds"])=>({action:"start",battle,games:names.map(name=>({name}))});
const end=battle=>({action:"end",battle});
const vote=(battle,side)=>({action:"vote",battle,side});
const undo=(battle,side)=>({action:"undo",battle,side});
const send=(client,body,status)=>check(client.post(path,body),status);
const scores=b=>b.games.map(g=>g.score);
const own=b=>b.games.map(g=>g.mine);
const closeRace=async requests=>{
 const replies=await Promise.all(requests);
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
};
async function admin(c,action){
 const {control}=await check(c.get("/api/admin"));
 return (await check(c.post("/api/admin",{...action,version:control.version}))).control.event;
}
// Interleave after the role/session read but before acquiring the write lock.
async function interleave(request,other){
 const batch=app.db.batch;
 let entered=false;
 app.db.batch=async stmts=>{
  app.db.batch=batch;entered=true;await other();return batch(stmts);
 };
 try{
  const result=await request();
  assert(entered,"Expected a guarded write");
  assert.equal(result.status,409,"Unexpected race status");
 }finally{app.db.batch=batch}
}

try{
 delete process.env.YRG_TOURNAMENT;
 app=open();
 const owner=await mock.login(app,ownerID,{name:"Same Label"});
 const adminUser=await mock.login(app,adminID,{name:"Same Label"});
 const player=await mock.login(app,playerID,{name:"Same Label"});
 const guest=mock.browser(app);
 await check(player.post("/api/poll",{action:"add",name:"Balatro"}));
 for(const name of ["tournament","manual","handoff","quick"]){
  app.fixture.db.exec(readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8"));
 }
 Object.assign(process.env,{YRG_OWNER_TWITCH_ID:ownerID,YRG_TOURNAMENT:"manual"});
 await admin(owner,{action:"grant",id:adminID});
 assert.equal((await check(adminUser.get("/api/admin"))).role,"admin");
 const opening=await admin(adminUser,{action:"start",match:0,seconds:600});
 const titles=JSON.parse(readFileSync(new URL("../poll/local.json",import.meta.url),"utf8"));
 for(let i=0;i<16;i++){
  const c=await mock.login(app,82000+i);
  await check(c.post("/api/poll",{action:"add",match:0,ballot:opening.ballot,name:titles[i].title}));
 }
 await admin(owner,{action:"close",match:0});
 const first=await admin(owner,{action:"start",match:1,seconds:600});
 await check(player.post("/api/poll",{action:"add",match:1,ballot:first.ballot,name:first.battles[0].right.name}));
 await admin(owner,{action:"close",match:1});
 const second=await admin(owner,{action:"start",match:2,seconds:600});
 await check(player.post("/api/poll",{action:"add",match:2,ballot:second.ballot,name:second.battles[1].left.name}));
 peer=open();
 const twin=await mock.login(peer,playerID,{name:"Same Label"});
 const owner2=await mock.login(peer,ownerID,{name:"Same Label"});
 const logoutOwner=await mock.login(app,ownerID,{name:"Same Label"});
 const preserved=originalPolls(),tournament=await player.poll();
 assert(tournament.event.battles[0].winner&&tournament.games.some(g=>g.mine));
 assert.equal(tournament.event.match,2);
 assert.equal(rows("SELECT * FROM twitch_votes").length,1);

 assert.equal((await read(owner)).owner,true);
 for(const c of [guest,player,adminUser]){
  const view=await read(c);assert.equal(view.owner,false);assert.equal(view.battle,null);
  await send(c,start(),c===guest?401:403);
 }
 await check(owner.post(path,start(),{origin:"https://other.invalid"}),403);
 await check(owner.post(path,start(),{"sec-fetch-site":"cross-site"}),403);
 await check(owner.get(path,{host:"other.invalid"}),403);
 await send(owner,start(0,["Elden Ring","ER"]),400);
 await send(owner,start(0,["Balatro","Balatro"]),400);
 await send(owner,start(0,["Hades"]),400);
 await send(owner,{...start(),battle:-1},400);
 process.env.YRG_TOURNAMENT="manual-readonly";
 await send(owner,start(),403);
 process.env.YRG_TOURNAMENT="manual";
 await interleave(()=>logoutOwner.post(path,start()),()=>check(logoutOwner.post("/api/auth/logout",{})));
 assert.equal((await read(logoutOwner)).owner,false);
 assert.equal((await read(owner)).battle,null);
 await closeRace([owner.post(path,start()),owner2.post(path,start())]);
 const b1=(await read(player)).battle,id=b1.id;
 assert(id>0&&b1.open);assert.equal(b1.winner,null);
 assert.deepEqual(scores(b1),[0,0]);
 assert.deepEqual(b1.games.map(g=>g.name),["Balatro","Outer Wilds"]);
 await send(owner,start(id),409);
 for(const c of [player,adminUser])await send(c,end(id),403);
 await send(guest,vote(id,0),401);
 await send(player,vote(id,2),400);
 await check(player.post(path,vote(id,0),{origin:"https://other.invalid"}),403);
 process.env.YRG_TOURNAMENT="manual-readonly";
 await send(player,vote(id,0),403);await send(owner,end(id),403);
 process.env.YRG_TOURNAMENT="manual";
 atCommit=now+46*60*1000;
 try{
  for(const [client,cmd] of [[player,vote(id,0)],[owner,end(id)]]){
   const expired=await client.post(path,cmd);
   assert.equal(expired.status,409,"Session expired at write lock");
  }
 }finally{atCommit=undefined}
 assert.deepEqual((await read(player)).battle,b1);

 await closeRace([player.post(path,vote(id,0)),twin.post(path,vote(id,1))]);
 const picked=(await read(player)).battle,side=own(picked).indexOf(true);
 assert(side>=0);assert.equal(scores(picked).reduce((a,b)=>a+b),1);
 assert.deepEqual(picked.games[side].avatars,[player.profile.avatar]);
 assert.deepEqual((await read(twin)).battle,picked);
 assert.deepEqual(own((await read(adminUser)).battle),[false,false]);
 assert.deepEqual(own((await read(guest)).battle),[false,false]);
 await send(player,vote(id,side),409);
 await send(twin,undo(id,1-side),409);
 const cleared=(await send(twin,undo(id,side))).battle;
 assert.deepEqual(scores(cleared),[0,0]);
 assert(cleared.games.every(g=>!g.mine&&g.avatars.length===0));
 await send(player,undo(id,side),409);
 await send(player,vote(id,0));
 await send(adminUser,vote(id,1));
 const draw=(await read(guest)).battle;
 assert.deepEqual(scores(draw),[1,1]);
 assert.equal(draw.open,true);
 // A vote arriving after the owner's close must be refused, never carried over.
 await interleave(()=>owner.post(path,vote(id,1)),()=>send(owner2,end(id)));
 const frozen=(await read(guest)).battle;
 assert(!frozen.open);assert.equal(frozen.winner,null);assert.deepEqual(scores(frozen),[1,1]);
 await send(twin,undo(id,0),409);await send(player,vote(id,0),409);
 await send(owner,end(id),409);await send(owner,start(0),409);
 const next=(await send(owner,start(id))).battle;
 assert(next.id>id&&next.open);assert.deepEqual(scores(next),[0,0]);
 await send(player,vote(id,1),409);await send(owner2,end(id),409);
 await send(player,vote(next.id,1));

 peer.close();app.close();app=open();peer=open();
 for(const c of [owner,adminUser,player,guest])c.app=app;
 for(const c of [twin,owner2])c.app=peer;
 const persisted=(await read(twin)).battle;
 assert.deepEqual(own(persisted),[false,true]);
 assert.equal(persisted.id,next.id);assert(persisted.open);
 await closeRace([owner.post(path,end(next.id)),owner2.post(path,end(next.id))]);
 const decided=(await read(guest)).battle;
 assert.deepEqual(scores(decided),[0,1]);assert.equal(decided.winner,1);assert(!decided.open);
 const zero=(await send(owner,start(next.id))).battle;
 assert.deepEqual(scores(zero),[0,0]);
 const nil=(await send(owner,end(zero.id))).battle;
 assert(!nil.open);assert.equal(nil.winner,null);
 assert.equal(rows("SELECT count(*) n FROM yrg_quick_battles")[0].n,3);
 assert.equal(rows("SELECT count(*) n FROM yrg_quick_votes")[0].n,3);
 assert.deepEqual(await player.poll(),tournament);
 assert.deepEqual(originalPolls(),preserved);

 // No timer, even if both tournament and current sessions later expire.
 const latest=(await send(owner,start(zero.id))).battle;
 now+=48*3600*1000;
 assert.equal((await read(owner)).owner,false);
 await send(owner,end(latest.id),401);
 const stillOpen=(await read(guest)).battle;
 assert(stillOpen.open);assert.equal(stillOpen.id,latest.id);
 assert.deepEqual(originalPolls(),preserved);
 assert.equal(rows("PRAGMA integrity_check")[0].integrity_check,"ok");
 assert.deepEqual(rows("PRAGMA foreign_key_check"),[]);
 assert.equal(mock.calls.unexpected,0);assert.deepEqual(mock.issues,[]);
 console.log("PASS quick battle. Owner vs admin, session expiry and logout at commit, concurrent starts/votes/ends, undo, stale requests, manual close, draws, reopen persistence, no time limit and tournament/regular isolation.");
}finally{
 peer?.close();app?.close();Date.now=priorClock;mock.restore();
 for(const [k,v] of env){if(v===undefined)delete process.env[k];else process.env[k]=v}
 unlinkSync(file);rmdirSync(dir);
}
