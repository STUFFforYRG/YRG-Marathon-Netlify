// Isolated Node process. Exercise the production handlers through mock provider
// sign-ins and the SQLite-backed database adapter, including commit ordering.
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const sql=name=>readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8");
const dir=mkdtempSync(join(tmpdir(),"yrg-clock-")),file=join(dir,"fixture.sqlite");
const master="99001",manager="99002",player="99003";
const prior=Date.now,mock=installTwitch();
const before=Object.fromEntries(["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"].map(k=>[k,process.env[k]]));
let now=Date.parse("2026-12-27T02:00:00Z"),lockedAt,app,db;
Date.now=()=>now;
function open(filename){
 app=openApp(filename);db=app.fixture.db;
 db.function("unixepoch",{varargs:true},()=>((db.isTransaction?lockedAt:null)??now)/1000);
 db.exec(sql("tournament"));
}
function migrate(){
 db.exec(sql("manual"));db.exec(sql("handoff"));
 process.env.YRG_TOURNAMENT="manual";process.env.YRG_OWNER_TWITCH_ID=master;
}
async function expect(task,status=200){
 const r=await task,data=await r.json();
 assert.equal(r.status,status,JSON.stringify(data).slice(0,170));
 return data;
}
const state=async c=>(await expect(c.get("/api/admin"))).control;
const send=(c,x,cmd)=>c.post("/api/admin",{...cmd,version:x.version});
const command=async(c,x,cmd)=>(await expect(send(c,x,cmd))).control;
const start=(match,seconds=80)=>({action:"start",match,seconds});
const restart=match=>({action:"restart",match});
const reset=match=>({action:"resetVotes",match,confirm:match?"RESET BATTLE "+match:"RESET OPEN"});
const vote=(c,x,name,action="add")=>c.post("/api/poll",{action,name,match:x.event.match,ballot:x.event.ballot});
const audit=()=>db.prepare("SELECT version,actor,operation FROM yrg_manual_audit ORDER BY version").all();
const ordinary=()=>db.prepare("SELECT * FROM twitch_votes ORDER BY voter").all();
const eventVotes=()=>db.prepare("SELECT * FROM yrg26_votes ORDER BY battle,voter").all();
const nominations=()=>db.prepare("SELECT * FROM yrg26_games ORDER BY key").all();
const windows=()=>JSON.parse(db.prepare("SELECT timers FROM yrg_manual").get().timers).windows;

// Let another transaction commit after authorization but before BEGIN IMMEDIATE.
async function pending(attempt,other){
 const batch=app.db.batch;let paused=false;
 app.db.batch=async statements=>{
  app.db.batch=batch;paused=true;await other();return batch(statements);
 };
 try{await expect(attempt(),409);assert(paused)}
 finally{app.db.batch=batch}
}

try{
 delete process.env.YRG_TOURNAMENT;
 open(file);
 const owner=await mock.login(app,master),mod=await mock.login(app,manager);
 const user=await mock.login(app,player),same=await mock.login(app,player),guest=mock.browser(app);
 await expect(user.post("/api/poll",{action:"add",name:"Celeste"}));
 const regular=ordinary();assert.equal(regular.length,1);
 migrate();
 let x=await state(owner);
 for(const cmd of [restart(0),reset(0)])await expect(send(owner,x,cmd),409);
 x=await command(owner,x,{action:"grant",id:manager});
 x=await command(mod,x,start(0,137));assert.equal(x.restartSeconds,137);
 const picked=await expect(vote(user,x,"Balatro"));
 const initial=eventVotes(),names=nominations();
 assert.equal(initial.length,1);
 for(const cmd of [restart(0),reset(0)]){
  await expect(send(guest,x,cmd),401);await expect(send(user,x,cmd),403);
  await expect(owner.post("/api/admin",{...cmd,version:x.version},{origin:"https://wrong.invalid"}),403);
  await expect(send(mod,x,{...cmd,seconds:60}),400);
  process.env.YRG_TOURNAMENT="manual-readonly";
  await expect(send(owner,x,cmd),403);
  process.env.YRG_TOURNAMENT="manual";
 }
 for(const confirm of [undefined,"","RESET BATTLE 0","reset open",true])
  await expect(send(mod,x,{...reset(0),confirm}),400);
 await expect(send(mod,x,reset(1)),409);
 now+=7000;
 x=await command(mod,x,{action:"adjust",match:0,seconds:24});
 assert.equal(x.restartSeconds,137);
 const stale=x;
 now+=500;
 const race=await Promise.all([owner,mod].map(c=>send(c,x,restart(0))));
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 x=await state(owner);
 assert.equal(x.version,stale.version+1);assert.equal(x.event.ends,now+137000);
 assert.equal(windows().length,1);assert.deepEqual(eventVotes(),initial);
 assert.deepEqual((await same.poll()).games,picked.games);
 await expect(vote(same,x,"Hades"),409);

 // A failed role recheck must not run the DELETE.
 await pending(()=>send(mod,x,reset(0)),()=>command(owner,x,{action:"revoke",id:manager}));
 assert.deepEqual(eventVotes(),initial);
 x=await state(owner);
 for(const cmd of [restart(0),reset(0)])await expect(send(mod,x,cmd),403);
 x=await command(owner,x,{action:"grant",id:manager});

 // Force a database error at the final statement. Version, audit, clock,
 // ballot and votes must all roll back.
 const journal=audit();
 db.exec("CREATE TRIGGER stop_reset BEFORE DELETE ON yrg26_votes BEGIN SELECT RAISE(ABORT,'test'); END");
 await expect(send(mod,x,reset(0)),503);
 db.exec("DROP TRIGGER stop_reset");
 assert.deepEqual(audit(),journal);assert.deepEqual(eventVotes(),initial);
 assert.deepEqual(await state(owner),x);

 const old=x;
 await pending(()=>vote(user,x,"Balatro","remove"),async()=>{
  x=await command(mod,x,reset(0));
 });
 assert.equal(x.event.ends,old.event.ends);assert.notEqual(x.event.ballot,old.event.ballot);
 assert.deepEqual(eventVotes(),[]);assert.deepEqual(nominations(),names);assert.deepEqual(ordinary(),regular);
 const cleared=await same.poll();
 assert.deepEqual(cleared.games.map(g=>[g.name,g.mine,g.score,g.avatars]),[["Balatro",false,0,[]]]);
 await expect(vote(same,old,"Balatro"),409);await expect(vote(same,x,"Balatro"));
 // Same actor, same timestamp and same payload, with one new vote between commits.
 await pending(()=>send(mod,x,reset(0)),async()=>{
   x=await command(mod,x,reset(0));await expect(vote(user,x,"Balatro"));
 });
 assert.equal(eventVotes().length,1);
 assert.equal(audit().filter(a=>a.operation==="resetVotes 0").length,2);
 assert.equal(audit().at(-1).actor,manager);
 assert.equal(x.event.ends,old.event.ends);
 const persisted=await state(owner);
 app.close();open(file);migrate();
 for(const client of [owner,mod,user,same,guest])client.app=app;
 x=await state(owner);assert.deepEqual(x,persisted);
 assert.equal(x.restartSeconds,137);assert.equal((await user.poll()).games[0].mine,true);

 const titles=JSON.parse(readFileSync(new URL("../poll/local.json",import.meta.url),"utf8"));
 for(let i=0;i<15;i++){
  now+=10;await expect(vote(await mock.login(app,92000+i),x,titles[i].title));
 }
 const qualified=eventVotes();assert.equal(qualified.length,16);
 now=x.event.ends-1;lockedAt=x.event.ends;
 for(const cmd of [restart(0),reset(0)])await expect(send(mod,x,cmd),409);
 lockedAt=undefined;now=x.event.ends;
 assert.deepEqual(eventVotes(),qualified);
 x=await state(owner);assert.equal(x.event.next,1);
 for(const cmd of [restart(0),reset(0)])await expect(send(mod,x,cmd),409);
 const seeds=x.event.seeds;
 for(let id=1;id<=15;id++){
  const previous=eventVotes(),history=windows(),earlier=x.event.battles.slice(0,id-1);
  x=await command(mod,x,start(id,42));
  const b=x.event.battles[id-1];
  await expect(vote(user,x,b.right.name));
  await expect(vote(owner,x,b.left.name));
  if(id===1||id===9||id===15){
   const old=x;
   now+=3500;
   x=await command(owner,x,restart(id));assert.equal(x.event.ends,now+42000);
   assert.deepEqual(x.event.battles[id-1].votes,[1,1]);
   await expect(send(mod,x,reset(0)),409);
   const ends=x.event.ends;
   x=await command(mod,x,reset(id));
   assert.equal(x.event.ends,ends);assert.deepEqual(eventVotes(),previous);
   assert.deepEqual(x.event.seeds,seeds);assert.deepEqual(x.event.battles.slice(0,id-1),earlier);
   assert.deepEqual(windows().slice(0,-1),history);assert.deepEqual(ordinary(),regular);
   assert.deepEqual(x.event.battles[id-1].votes,[0,0]);
   assert((await user.poll()).games.every(g=>!g.mine&&!g.score&&!g.avatars.length));
   await expect(vote(same,old,b.left.name),409);
   await expect(vote(same,x,b.right.name));await expect(vote(user,x,b.left.name),409);
   await expect(vote(user,x,b.right.name,"remove"));await expect(vote(user,x,b.left.name));
  }
  now=x.event.ends; x=await state(mod);
  assert.equal(x.event.status,id===15?"finished":"waiting");
  if(id<15)assert.equal(x.event.next,id+1);
  for(const cmd of [restart(id),reset(id)])await expect(send(mod,x,cmd),409);
 }
 assert(x.event.champion);assert.deepEqual(ordinary(),regular);
 assert.equal(windows().length,16);assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);

 // A scheduled opening has no stored duration field. Handoff retains
 // its deadline. Only an explicit restart restores the original hour.
 app.close();open(":memory:");
 const startMs=Date.parse("2026-12-27T00:00:00Z");now=startMs+2400000;
 db.prepare("INSERT INTO yrg26_schedule VALUES(1,?)").run(startMs);migrate();
 const inherited=await mock.login(app,master);
 x=await state(inherited);assert.equal(x.restartSeconds,3600);assert.equal(x.event.ends,now+1200000);
 x=await command(inherited,x,{action:"adjust",match:0,seconds:30});
 assert.equal(x.restartSeconds,3600);
 x=await command(inherited,x,restart(0));assert.equal(x.event.ends,now+3600000);
 db.exec("UPDATE yrg_manual SET timers=json_set(timers,'$.windows[0].restartSeconds',86401)");
 x=await state(inherited);assert(!x.restartSeconds);await expect(send(inherited,x,restart(0)),409);
 assert.equal(mock.calls.unexpected,0);assert.deepEqual(mock.issues,[]);
 console.log("PASS active restart/reset. Auth, rollback, revocation, stale ballots, races, cutoff, reopen, inherited duration, all 15 battles and poll separation.");
}finally{
 app?.close();mock.restore();Date.now=prior;
 for(const [k,v] of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v}
 unlinkSync(file);rmdirSync(dir);
}
