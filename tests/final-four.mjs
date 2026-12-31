// Run in its own Node 24 process. No live credentials, providers or network.
// The writer races use independent SQLite connections and hold the handlers
// at the same point just before admission to BEGIN IMMEDIATE.
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const admin="/api/admin",poll="/api/poll",archive=poll+"?event=original";
const ownerID="860001",adminID="860002",voterID="860003",otherID="860004";
const sql=name=>readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8");
const priorNow=Date.now;
let now=workerData?.now??Date.parse("2026-12-30T15:09:00Z"),lockedAt;
Date.now=()=>now;
function connect(file){
 const app=openApp(file),db=app.fixture.db;
 db.function("unixepoch",{varargs:true},(...args)=>{
  const ms=db.isTransaction&&lockedAt!==undefined?lockedAt:now;
  return args.length?ms/1000:Math.floor(ms/1000);
 });
 return app;
}
function migrate(db){
 const parts=sql("final-four").split(/^-- split\s*$/m).map(s=>s.trim()).filter(Boolean);
 for(const part of parts){
  const statement=db.prepare(part);
  assert.equal(statement.sourceSQL.trim(),part,"Each migration segment is one complete statement");
  statement.run();
 }
}
async function worker(){
 const {file,gate,path,cookie,body}=workerData;
 const twitch=installTwitch(),app=connect(file);
 try{
  const batch=app.db.batch;
  app.db.batch=async statements=>{
   if(statements.some(s=>/\b(INSERT|UPDATE|DELETE)\b/i.test(s.stmt.sql))){
    app.db.batch=batch;
    if(Atomics.add(gate,0,1)===1)Atomics.notify(gate,0);
    else assert.notEqual(Atomics.wait(gate,0,1,10000),"timed-out","Writer missed transaction barrier");
   }
   return batch(statements);
  };
  const res=await twitch.browser(app).post(path,body,{cookie});
  assert.equal(twitch.calls.unexpected,0);
  parentPort.postMessage(res.status);
 }finally{app.close();twitch.restore()}
}
async function race(file,path,pairs){
 const gate=new Int32Array(new SharedArrayBuffer(4));
 const settled=await Promise.allSettled(pairs.map(([client,body])=>new Promise((resolve,reject)=>{
  const w=new Worker(new URL(import.meta.url),{workerData:{file,path,now,body,cookie:client.cookie,gate}});
  let status;
  w.on("message",value=>{status=value});
  w.on("error",reject);
  w.on("exit",code=>code?reject(Error("Worker exited "+code)):resolve(status));
 })));
 for(const r of settled)if(r.status==="rejected")throw r.reason;
 assert.equal(Atomics.load(gate,0),2);
 const statuses=settled.map(r=>r.value);
 assert.deepEqual([...statuses].sort(),[200,409],path+" accepts one writer");
 return statuses.indexOf(200);
}
async function ok(task){
 const res=await task,data=await res.json();
 assert.equal(res.status,200,JSON.stringify(data).slice(0,180));
 return data;
}
async function denied(task){
 const res=await task;
 assert([400,401,403,405,409,422].includes(res.status),"Unexpected HTTP "+res.status+" "+(await res.text()).slice(0,120));
}
const get=async client=>(await ok(client.get(admin))).control;
const four=(control,cmd)=>({event:"final-four",version:control.version,...cmd});
const send=(client,control,cmd)=>client.post(admin,four(control,cmd));
const act=async(client,control,cmd)=>(await ok(send(client,control,cmd))).control;
const start=(match,seconds=30)=>({action:"start",match,seconds});
const tiebreak=match=>({action:"tiebreak",match,seconds:12});
const rematch=(match,status)=>({action:"resetBattle",match,status,confirm:"REMATCH "+match});
const vote=(x,game,action="add")=>({action,match:x.event.match,ballot:x.event.ballot,
 key:game.key,name:game.name,art:game.art,steamId:game.steamId});
const cast=(c,x,game,action)=>c.post(poll,vote(x,game,action));
const score=(x,n)=>x.event.battles[n-1].votes;

async function completeOriginal(app,twitch,owner,mod,viewer){
 await ok(viewer.post(poll,{action:"add",name:"Celeste"}));
 const db=app.fixture.db;
 for(const name of ["tournament","manual","handoff"])db.exec(sql(name));
 process.env.YRG_TOURNAMENT="manual";
 const command=async (actor,cmd)=>{
  const {version}=await get(actor);
  return (await ok(actor.post(admin,{...cmd,version}))).control;
 };
 await command(owner,{action:"grant",id:adminID});
 let x=await command(mod,start(0,60));
 const titles=JSON.parse(readFileSync(new URL("../poll/local.json",import.meta.url),"utf8"));
 for(let i=0;i<16;i++){
  now+=2;
  const client=await twitch.login(app,860100+i);
  await ok(cast(client,x,{name:titles[i].title}));
 }
 now=x.event.ends;
 for(let n=1;n<=15;n++){
  x=await command(owner,start(n,8));
  await ok(cast(viewer,x,x.event.battles[n-1].right));
  now=x.event.ends;
 }
 const done=(await owner.poll()).event;
 assert.equal(done.status,"finished");
 assert.equal(done.battles.length,15);
 assert(done.champion);
 assert.equal(db.prepare("SELECT count(*) n FROM yrg26_votes").get().n,31);
 assert.equal(db.prepare("SELECT count(*) n FROM twitch_votes").get().n,1);
 return done;
}

async function test(){
 const dir=mkdtempSync(join(tmpdir(),"yrg-four-")),file=join(dir,"fixture.sqlite");
 const before=["YRG_OWNER_TWITCH_ID","YRG_TOURNAMENT","YRG_FINAL_FOUR","YRG_FROZEN_OPENING"].map(k=>[k,process.env[k]]);
 for(const [k] of before)delete process.env[k];
 process.env.YRG_OWNER_TWITCH_ID=ownerID;
 const twitch=installTwitch();
 let app=connect(file),db=app.fixture.db;
 try{
  const owner=await twitch.login(app,ownerID),mod=await twitch.login(app,adminID);
  const a=await twitch.login(app,voterID),same=await twitch.login(app,voterID),b=await twitch.login(app,otherID);
  const guest=twitch.browser(app);
  assert.notEqual(a.cookie,same.cookie);
  const original=await completeOriginal(app,twitch,owner,mod,a);
  const oldState=await get(owner),oldReset={...rematch(15,"finished"),version:oldState.version};
  const tables=["games","twitch_votes","twitch_profiles","auth_sessions","auth_attempts","yrg26_games",
    "yrg26_votes","yrg26_schedule","yrg26_clock","yrg_manual","yrg_manual_audit"];
  const originals=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
  const prior=originals();
  migrate(db);migrate(db);
  assert.deepEqual(originals(),prior);
  assert.deepEqual((await a.poll()).event,original,"migration alone cannot switch events");
  process.env.YRG_FINAL_FOUR="1";
  delete process.env.YRG_TOURNAMENT;
  assert.equal((await a.post(poll,{action:"add",name:"Wrong event"})).status,503);
  process.env.YRG_TOURNAMENT="manual";
  const history=async()=>{
   const r=await ok(a.get(archive));
   assert.equal(r.event.archived,true);
   const {archived,...event}=r.event;
   assert.deepEqual(event,original);
  };
  await history();
  await denied(owner.post(admin,oldReset));
  await denied(a.post(archive,{action:"remove",match:15,ballot:"old",name:original.champion.name}));
  assert.deepEqual(originals(),prior);
  let x=await get(owner);
  assert.equal(x.event.finalFour.paired,false);
  assert.equal(x.event.next,null);
  assert.equal(x.event.ends,0);
  assert.equal(x.event.battles.length,3);
  assert(x.event.battles.every(b=>!b.left&&!b.right&&!b.winner));
  const games=x.event.seeds;
  assert.deepEqual(games.map(g=>g.name).sort(),[
   "Batman: Arkham Asylum","Red Dead Redemption 2","The Elder Scrolls V: Skyrim","Yakuza 0"]);
  assert.deepEqual(Object.fromEntries(games.map(g=>[g.name,g.seed])),{
   "Yakuza 0":5,"Batman: Arkham Asylum":2,"Red Dead Redemption 2":1,"The Elder Scrolls V: Skyrim":10
  });
  const order=[2,0,3,1].map(i=>games[i].key),pair={action:"pair",keys:order};
  for(const client of [a,guest]){
   assert(!(await ok(client.get(admin))).control);
   await denied(send(client,x,pair));
  }
  await denied(send(mod,x,pair));
  await denied(owner.post(admin,four(x,pair),{origin:"https://invalid.example"}));
  await denied(send(owner,x,start(1)));
  for(const keys of [order.slice(1),[order[0],...order.slice(0,3)],["unknown",...order.slice(1)],[...order,order[0]]]){
   await denied(send(owner,x,{action:"pair",keys}));
  }
  const stale=x;
  x=await act(owner,x,{action:"pair",keys:[...order].reverse()});
  await denied(send(owner,stale,pair));
  x=await act(owner,x,pair);
  assert.deepEqual(x.event.battles.slice(0,2).flatMap(b=>[b.left.key,b.right.key]),order);
  assert.equal(x.event.next,1);
  assert.equal(x.event.status,"waiting");
  assert.equal(x.event.ends,0);
  assert(!x.event.finalFour.locked);
  x=await act(mod,x,{action:"defaults",seconds:[29,40]});
  x=await act(mod,x,{action:"override",match:2,seconds:18});
  assert.deepEqual(x.plan.defaults,[29,40]);
  assert.equal(x.plan.overrides[2],18);
  for(const cmd of [start(0),start(2),start(3),start(1,0),start(1,86401),tiebreak(1)])await denied(send(mod,x,cmd));
  await denied(send(a,x,start(1)));
  const begin=four(x,start(1,29));
  await race(file,admin,[[owner,begin],[mod,begin]]);
  x=await get(owner);
  assert.equal(x.event.ends,now+29000);
  assert(x.event.finalFour.locked);
  await denied(send(owner,x,pair));
  await denied(send(owner,x,start(2)));
  const {left,right}=x.event.battles[0];
  await denied(cast(guest,x,left));
  process.env.YRG_TOURNAMENT="manual-readonly";
  await denied(cast(a,x,left));
  await denied(send(owner,x,{action:"close",match:1}));
  process.env.YRG_TOURNAMENT="manual";
  await denied(a.post(poll,vote(x,left),{origin:"https://invalid.example"}));
  await denied(cast(a,x,x.event.battles[1].left));
  // A failed tally must roll back the associated ballot too.
  db.exec("CREATE TRIGGER fail_tally BEFORE UPDATE OF score0 ON yrg_four_round BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal((await cast(a,x,left)).status,503);
  db.exec("DROP TRIGGER fail_tally");
  assert.equal(db.prepare("SELECT count(*) n FROM yrg_four_vote").get().n,0);
  const winning=await race(file,poll,[[a,vote(x,left)],[same,vote(x,right)]]);
  const chosen=[left,right][winning];
  for(const c of [a,same]){
   const view=await c.poll();
   assert.equal(view.games.filter(g=>g.mine).length,1);
   const pick=view.games.find(g=>g.mine);
   assert.equal(pick.key,chosen.key);
   assert.equal(pick.score,1);
   assert.deepEqual(pick.avatars,[a.profile.avatar]);
  }
  assert(!(await b.poll()).games.some(g=>g.mine));
  const undone=await ok(cast(same,x,chosen,"remove"));
  assert(undone.games.every(g=>!g.mine&&!g.score&&!g.avatars.length));
  await ok(cast(a,x,left));
  await denied(cast(same,x,right));
  x=await act(mod,x,{action:"adjust",match:1,seconds:5});
  assert.equal(x.event.ends,now+5000);
  now+=100;
  x=await act(mod,x,{action:"restart",match:1});
  assert.equal(x.event.ends,now+29000);
  assert.deepEqual(score(x,1),[1,0]);
  const previous=x;
  x=await act(mod,x,{action:"resetVotes",match:1,confirm:"RESET BATTLE 1"});
  assert.deepEqual(score(x,1),[0,0]);
  assert.equal(x.event.ends,previous.event.ends);
  assert.notEqual(x.event.ballot,previous.event.ballot);
  await denied(cast(a,previous,left));
  assert.deepEqual(originals(),prior);
  // A role can be revoked after the initial read and before the guarded mutation.
  const access=async(action,id)=>{
   const ctl=await get(owner);
   assert(Number.isSafeInteger(ctl.accessVersion));
   return ok(owner.post(admin,{action,id,version:ctl.accessVersion}));
  };
  const batch=app.db.batch;
  let intervened=false;
  app.db.batch=async statements=>{
   app.db.batch=batch;
   await access("revoke",adminID);
   intervened=true;
   return batch(statements);
  };
  try{await denied(send(mod,x,{action:"close",match:1}))}
  finally{app.db.batch=batch}
  assert(intervened);
  assert(!(await ok(mod.get(admin))).control);
  assert.equal((await get(owner)).event.ends,x.event.ends);
  await denied(send(mod,x,{action:"close",match:1}));
  await access("grant",adminID);
  x=await get(mod);
  const postAccess=originals();
  for(const t of tables)if(!["yrg_manual","yrg_manual_audit"].includes(t))assert.deepEqual(postAccess[t],prior[t]);
  assert.equal(postAccess.yrg_manual[0].timers,prior.yrg_manual[0].timers);
  assert.equal(postAccess.yrg_manual[0].admins,prior.yrg_manual[0].admins);
  assert.deepEqual(postAccess.yrg_manual_audit.slice(0,-2),prior.yrg_manual_audit);

  // A request arriving before expiry cannot commit at or beyond its deadline.
  now=x.event.ends-1;lockedAt=x.event.ends;
  try{
   await denied(cast(a,x,left));
   await denied(send(mod,x,{action:"restart",match:1}));
  }finally{lockedAt=undefined}
  now=x.event.ends;
  await denied(cast(b,x,right));
  x=await get(owner);
  assert.deepEqual(score(x,1),[0,0]);
  assert.deepEqual([left.seed,right.seed],[1,5]);
  assert(x.event.battles[0].tie);
  assert.equal(x.event.status,"waiting");
  assert.equal(x.event.next,2);
  assert.equal(x.event.ends,0);
  assert.equal(x.event.battles[0].winner.key,left.key);
  assert.equal(x.event.battles[2].left.key,left.key);
  assert(!x.event.champion);
  assert.equal(x.resettable,1);
  await denied(send(mod,x,tiebreak(1)));
  await denied(send(owner,x,tiebreak(1)));
  await denied(send(owner,x,start(1)));
  await denied(send(mod,x,rematch(1,"running")));
  now+=15*60*1000; // No new timer, including after 0-0.
  x=await get(owner);
  assert.equal(x.event.next,2);
  assert.equal(x.event.ends,0);
  assert.equal((await guest.poll()).event.battles[0].winner.seed,1);
  // A pre-deadline writer may finish after a stale snapshot was read.
  // Advance just the tally revision as if two votes had committed at once.
  for(const cmd of [start(2),rematch(1,"waiting")]){
   app.db.batch=async statements=>{
    app.db.batch=batch;
    db.exec("UPDATE yrg_four_round SET revision=revision+2 WHERE match_no=1");
    return batch(statements);
   };
   await denied(send(owner,x,cmd));
   assert.equal((await get(owner)).version,x.version);
   x=await get(owner);
  }
  // Only explicit, confirmed resets may undo a seed result. No runoff ballot.
  x=await act(mod,x,rematch(1,"waiting"));
  assert.equal(x.event.next,1);
  assert(!x.event.battles[0].winner&&!x.event.battles[2].left);
  x=await act(owner,x,start(1));
  assert.deepEqual(score(x,1),[0,0]);
  assert.notEqual(previous.event.ballot,x.event.ballot);
  await ok(cast(a,x,left));
  await ok(cast(b,x,right));
  const firstTieVote=x;
  assert(!(await get(owner)).event.battles[0].winner);
  x=await act(mod,x,{action:"close",match:1});
  assert(x.event.battles[0].tie);
  assert.deepEqual(score(x,1),[1,1]);
  assert.equal(x.event.battles[0].winner.key,left.key);
  assert.equal(x.event.next,2);
  await denied(send(owner,x,tiebreak(1)));
  x=await act(owner,x,rematch(1,"waiting"));
  assert(!x.event.battles[2].left);
  assert.deepEqual(score(x,1),[0,0]);
  x=await act(mod,x,start(1));
  await denied(cast(same,firstTieVote,left,"remove"));
  await ok(cast(a,x,right));
  assert.equal((await same.poll()).games.find(g=>g.mine)?.key,right.key);
  now=x.event.ends;
  x=await get(mod);
  assert.equal(x.event.next,2);
  assert.equal(x.event.battles[0].winner.key,right.key);
  assert.equal(x.event.battles[2].left.key,right.key);
  assert(!x.event.battles[2].right);
  const semifinal=x.event.battles[0];
  x=await act(mod,x,start(2,18));
  await denied(send(owner,x,rematch(1,"waiting")));
  const {left:lower,right:side}=x.event.battles[1];
  assert.deepEqual([lower.seed,side.seed],[10,2]);
  await ok(cast(a,x,lower));
  const priorRun=x;
  x=await act(owner,x,rematch(2,"running"));
  assert.equal(x.event.status,"waiting");
  assert.equal(x.event.next,2);
  assert.deepEqual(x.event.battles[0],semifinal);
  assert.deepEqual(score(x,2),[0,0]);
  x=await act(mod,x,start(2,10));
  await denied(cast(a,priorRun,lower));
  x=await act(owner,x,{action:"close",match:2});
  assert(x.event.battles[1].tie);
  assert.deepEqual(score(x,2),[0,0]);
  assert.equal(x.event.battles[1].winner.seed,2);
  assert.equal(x.event.ends,0);
  await denied(send(owner,x,tiebreak(2)));
  assert.equal(x.event.next,3);
  assert.equal(x.event.battles[2].right.key,side.key);
  assert(!x.event.champion);
  x=await act(mod,x,start(3,40));
  await ok(cast(b,x,right));
  await ok(cast(owner,x,side));
  assert.deepEqual(score(await get(owner),3),[1,1]);

  // Reopen the physical database and replay installation during a running final.
  const beforeRestart=await get(owner);
  app.close();app=connect(file);db=app.fixture.db;migrate(db);
  for(const c of [owner,mod,a,same,b,guest])c.app=app;
  x=await get(owner);
  assert.deepEqual(x,beforeRestart);
  assert.equal((await b.poll()).games.find(g=>g.mine)?.key,right.key);
  await history();
  now=x.event.ends;
  x=await get(owner);
  assert(x.event.battles[2].tie);
  assert.deepEqual(score(x,3),[1,1]);
  assert.equal(x.event.status,"finished");
  assert.equal(x.event.next,null);
  assert.equal(x.event.champion.seed,2);
  assert.equal(x.resettable,3);
  assert.equal((await guest.poll()).event.champion.key,side.key);
  await denied(send(mod,x,tiebreak(3)));
  await denied(send(owner,x,tiebreak(3)));
  await denied(send(owner,x,start(3)));
  const semis=x.event.battles.slice(0,2);
  const reset=four(x,rematch(3,"finished"));
  await race(file,admin,[[owner,reset],[mod,reset]]);
  x=await get(owner);
  assert(!x.event.champion);
  assert.equal(x.event.status,"waiting");
  assert.equal(x.event.next,3);
  assert.equal(x.event.ends,0);
  assert.deepEqual(x.event.battles.slice(0,2),semis);
  assert.deepEqual(score(x,3),[0,0]);
  assert.equal(db.prepare("SELECT count(*) n FROM yrg_four_vote v JOIN yrg_four_round r ON v.round_id=r.id WHERE r.match_no=3").get().n,0);
  x=await act(owner,x,start(3));
  await denied(cast(b,beforeRestart,right));
  x=await act(mod,x,{action:"close",match:3});
  assert.deepEqual(score(x,3),[0,0]);
  assert(x.event.battles[2].tie);
  assert.equal(x.event.champion.seed,2);
  x=await act(mod,x,rematch(3,"finished"));
  x=await act(mod,x,start(3));
  await ok(cast(b,x,right));
  x=await act(owner,x,{action:"close",match:3});
  assert(!x.event.battles[2].tie);
  assert.equal(x.event.champion.seed,5,"More votes beat a higher original seed");
  assert.deepEqual(x.event.battles.slice(0,2),semis);
  assert.equal(x.event.status,"finished");
  assert.equal(x.event.champion.key,right.key);
  assert.equal(x.event.next,null);
  assert.equal((await guest.poll()).event.champion.key,right.key);
  assert.equal((await owner.get(admin+"?event=original")).status,200);
  assert.equal((await ok(owner.get(admin+"?event=original"))).control.event.champion.key,right.key);
  for(const cmd of [start(1),start(3),start(4),pair,tiebreak(3),rematch(2,"finished")])await denied(send(owner,x,cmd));
  assert.deepEqual(originals(),postAccess,"All historical rows unchanged after playing Final Four");
  await history();
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.equal(db.prepare("SELECT count(*) n FROM yrg_four_round WHERE score0<>(SELECT count(*) FROM yrg_four_vote WHERE round_id=id AND side=0) OR score1<>(SELECT count(*) FROM yrg_four_vote WHERE round_id=id AND side=1)").get().n,0);
  delete process.env.YRG_FINAL_FOUR;
  assert.deepEqual((await a.poll()).event,original,"Flag off restores the original board");
  process.env.YRG_FINAL_FOUR="1";
  assert.equal((await b.poll()).event.champion.key,right.key);
  now+=60*60*1000;
  assert.equal((await ok(owner.get(admin))).role,"guest");
  await denied(send(owner,x,rematch(3,"finished")));
  assert.equal((await guest.poll()).event.champion.key,right.key);
  assert.equal(twitch.calls.unexpected,0);
  assert.deepEqual(twitch.issues,[]);
  console.log("PASS Final Four. Preserved 31 original votes + regular ballot, owner pairings, two-worker start/vote/reset races, revoke at admission, timers, Undo, reset, seed wins on both sides at 0-0 and 1-1, no runoffs, final upset, DB restart and archive.");
 }finally{
  app.close();twitch.restore();Date.now=priorNow;
  for(const [k,v] of before){if(v===undefined)delete process.env[k];else process.env[k]=v}
  for(const suffix of ["","-journal","-wal","-shm"])if(existsSync(file+suffix))unlinkSync(file+suffix);
  rmdirSync(dir);
 }
}

if(isMainThread)await test();else await worker();
