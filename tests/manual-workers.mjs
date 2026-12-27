// Run with Node 24. Real handlers, overlapping workers, independent SQLite
// connections to one throwaway file. No external HTTP or deployed credentials.
import assert from "node:assert/strict";
import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const ownerId="7100001", adminId="7100002", voterId="7100003";
async function worker(){
 const {file,gate,path,cookie,body}=workerData;
 const mock=installTwitch(), app=openApp(file);
 try{
  const batch=app.db.batch;
  app.db.batch=async statements=>{
   // Both authenticated handlers have already checked the same current state.
   // Neither may enter its transaction until the other is also ready to write.
   if(statements.some(s=>/UPDATE\s+yrg_manual\b/i.test(s.stmt.sql))){
    const n=Atomics.add(gate,0,1)+1;
    if(n===2)Atomics.notify(gate,0);
    else assert.notEqual(Atomics.wait(gate,0,1,10000),"timed-out","Peer never reached the write barrier");
   }
   return batch(statements);
  };
  const response=await mock.browser(app).post(path,body,{cookie});
  assert.equal(mock.calls.unexpected,0);
  parentPort.postMessage(response.status);
 }finally{app.close();mock.restore()}
}
async function race(file,path,requests){
 const gate=new Int32Array(new SharedArrayBuffer(4));
 const pending=requests.map(([client,body])=>new Promise((resolve,reject)=>{
  const w=new Worker(new URL(import.meta.url),{workerData:{file,path,body,cookie:client.cookie,gate}});
  let error,status;
  w.on("message",value=>{status=value});
  w.on("error",reason=>{error=reason});
  w.on("exit",code=>code||error?reject(error||Error("Worker exited "+code)):resolve(status));
 }));
 // Wait for all SQLite handles to close even when one worker fails.
 const joined=await Promise.allSettled(pending);
 for(const result of joined)if(result.status==="rejected")throw result.reason;
 assert.equal(Atomics.load(gate,0),2,"Both writers reached their transaction");
 const statuses=joined.map(r=>r.value);
 assert.deepEqual([...statuses].sort(),[200,409],path+" must accept exactly one writer");
 return statuses;
}
async function main(){
 const directory=mkdtempSync(join(tmpdir(),"yrg-workers-")), file=join(directory,"race.sqlite");
 const env=["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"].map(k=>[k,process.env[k]]);
 const mock=installTwitch(), app=openApp(file), db=app.fixture.db;
 try{
  process.env.YRG_TOURNAMENT="manual";
  process.env.YRG_OWNER_TWITCH_ID=ownerId;
  for(const name of ["tournament","manual","handoff"])
   db.exec(readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8"));
  const owner=await mock.login(app,ownerId), admin=await mock.login(app,adminId);
  const a=await mock.login(app,voterId), b=await mock.login(app,voterId);
  assert(a.cookie&&b.cookie&&a.cookie!==b.cookie,"Two separate voter sessions required");
  const initial=await (await owner.get("/api/admin")).json();
  const grant=await owner.post("/api/admin",{version:initial.control.version,action:"grant",id:adminId});
  assert.equal(grant.status,200);
  const {version}=(await grant.json()).control;
  const start={action:"start",version,match:0,seconds:300};
  const starts=await race(file,"/api/admin",[[owner,start],[admin,start]]);
  const saved=db.prepare("SELECT actor,version,timers FROM yrg_manual").get();
  assert.equal(saved.version,version+1);
  assert.equal(saved.actor,starts[0]===200?ownerId:adminId);
  assert.equal(JSON.parse(saved.timers).windows.length,1);
  const {event}=await a.poll();
  assert.equal(event.status,"running");
  const base={action:"add",match:0,ballot:event.ballot};
  const votes=await race(file,"/api/poll",[[a,{...base,name:"Outer Wilds"}],[b,{...base,name:"Balatro"}]]);
  assert.equal(db.prepare("SELECT count(*) n FROM yrg26_games").get().n,1,"No losing nomination stored");
  const winning=votes[0]===200?"Outer Wilds":"Balatro";
  for(const client of [a,b]){
   const {games}=await client.poll();
   assert.equal(games.length,1,"A losing vote must not leave an extra nomination");
   assert.equal(games[0].name,winning);
   assert.equal(games[0].mine,true);
   assert.equal(games[0].score,1);
   assert.deepEqual(games[0].avatars,[a.profile.avatar]);
  }
  assert.equal(mock.calls.unexpected,0);
  console.log(JSON.stringify({passed:true,suite:"manual workers",independentConnections:2,
   starts,votes,windows:1,nominees:1,activeVotes:1,remoteRequests:0}));
 }finally{
  app.close();mock.restore();
  for(const [k,v] of env){if(v===undefined)delete process.env[k];else process.env[k]=v}
  for(const suffix of ["","-journal","-wal","-shm"])if(existsSync(file+suffix))unlinkSync(file+suffix);
  rmdirSync(directory);
 }
}
if(isMainThread)await main();else await worker();
