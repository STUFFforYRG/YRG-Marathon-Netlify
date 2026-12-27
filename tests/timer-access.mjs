// Server authorization matrix. Each command has a valid target and a fresh
// in-memory SQLite database. No browser, remote identity or database required.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const ownerId="99001",adminId="99002",viewerId="99003",path="/api/admin";
const titles=JSON.parse(readFileSync(new URL("../poll/local.json",import.meta.url),"utf8"));
const mock=installTwitch();
const original=new Map(["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"].map(k=>[k,process.env[k]]));
const start=match=>({action:"start",match,seconds:600});
const commands=match=>[
 {action:"defaults",seconds:[30,40,50,60]},
 {action:"override",match:2,seconds:45},
 start(match),
 {action:"adjust",match,seconds:500},
 {action:"restart",match},
 {action:"resetVotes",match,confirm:match?"RESET BATTLE "+match:"RESET OPEN"},
 {action:"close",match}
];
async function response(task,status=200){
 const r=await task;
 assert.equal(r.status,status,"Unexpected response for "+r.status+" (expected "+status+")");
 return r;
}
async function check(app,match,cmd){
 delete process.env.YRG_TOURNAMENT;
 const db=app.fixture.db;
 const owner=await mock.login(app,ownerId),viewer=await mock.login(app,viewerId);
 const guest=mock.browser(app);
 await response(viewer.post("/api/poll",{action:"add",name:"Celeste"}));
 for(const file of ["tournament","manual","handoff"])
  db.exec(readFileSync(new URL("../db/"+file+".sql",import.meta.url),"utf8"));
 process.env.YRG_TOURNAMENT="manual";
 process.env.YRG_OWNER_TWITCH_ID=ownerId;
 const state=async client=>(await response(client.get(path))).json();
 const control=async()=> (await state(owner)).control;
 const post=(client,version,data=cmd,headers)=>client.post(path,{version,...data},headers);
 const change=async data=>response(post(owner,(await control()).version,data));
 const vote=async(client,x,name)=>response(client.post("/api/poll",{
  action:"add",match:x.event.match,ballot:x.event.ballot,name
 }));
 const snapshot=()=>["yrg_manual","yrg_manual_audit","yrg26_votes","yrg26_games","twitch_votes"]
  .map(table=>db.prepare("SELECT * FROM "+table+" ORDER BY 1,2").all());

 let admin=await mock.login(app,adminId);
 await change({action:"grant",id:adminId});
 if(match===1){
  await change(start(0));
  const x=await control();
  for(let i=0;i<16;i++)await vote(await mock.login(app,92000+i),x,titles[i].title);
  await change({action:"close",match:0});
 }
 if(cmd.action!=="start"){
  await change(start(match));
  const x=await control();
  await vote(viewer,x,match?x.event.battles[0].left.name:"Balatro");
 }
 const {version}=await control();
 const before=snapshot();
 await response(post(guest,version),401);
 await response(post(viewer,version),403);
 await response(post(admin,version,cmd,{origin:"https://wrong.invalid"}),403);
 await response(post(admin,version,{action:"grant",id:viewerId}),403);
 await response(post(viewer,version,{action:"grant",id:viewerId}),403);
 process.env.YRG_TOURNAMENT="manual-readonly";
 await response(post(owner,version),403);
 process.env.YRG_TOURNAMENT="manual";
 assert.deepEqual(snapshot(),before);

 // Interleave a committed change between the session read and the command's
 // transaction. Logout and expiry deliberately leave control.version intact.
 async function pending(interrupt){
  const batch=app.db.batch;
  let afterInterrupt;
  app.db.batch=async statements=>{
   app.db.batch=batch;
   await interrupt();
   afterInterrupt=snapshot();
   return batch(statements);
  };
  try{
   await response(post(admin,version),409);
   assert.ok(afterInterrupt,"Expected an authorized request to reach the write batch");
   assert.deepEqual(snapshot(),afterInterrupt);
  }finally{app.db.batch=batch}
 }

 await pending(()=>response(admin.post("/api/auth/logout")));
 await response(post(admin,version),401);
 admin=await mock.login(app,adminId);
 await pending(()=>{
  assert.equal(db.prepare("UPDATE auth_sessions SET expires=1 WHERE user_id=?").run(adminId).changes,1);
 });
 await response(post(admin,version),401);
 assert.deepEqual(snapshot(),before);

 admin=await mock.login(app,adminId);
 const second=await mock.login(app,adminId);
 for(const client of [admin,second])assert.equal((await state(client)).role,"admin");
 await pending(()=>change({action:"revoke",id:adminId}));
 const afterRevoke=snapshot();
 const fresh=(await control()).version;
 assert.equal(fresh,version+1);
 for(const client of [admin,second]){
  const view=await state(client);
  assert.equal(view.role,"voter");assert.equal(view.control,undefined);
  await response(post(client,version),403);
  await response(post(client,fresh),403);
 }
 assert.deepEqual(snapshot(),afterRevoke);
 // Positive control. Prove the exact payload was valid, including confirmations.
 await change({action:"grant",id:adminId});
 const current=(await control()).version;
 await response(post(second,current));
 assert.equal((await control()).version,current+1);
 assert.equal(db.prepare("SELECT actor FROM yrg_manual_audit ORDER BY version DESC LIMIT 1").get().actor,adminId);
}
try{
 for(const match of [0,1])for(const cmd of commands(match)){
  const app=openApp(":memory:");
  try{await check(app,match,cmd)}
  catch(e){console.error("Authorization test failed",match,cmd.action);throw e}
  finally{app.close()}
 }
 assert.equal(mock.calls.unexpected,0);
 assert.deepEqual(mock.issues,[]);
 console.log("PASS 7 timer commands x open/battle 1. Guest, voter, wrong origin, read-only, two revoked sessions, 42 interrupted writes (logout/expiry/revoke), authorized replay.");
}finally{
 mock.restore();
 for(const [k,v] of original){if(v===undefined)delete process.env[k];else process.env[k]=v}
}
