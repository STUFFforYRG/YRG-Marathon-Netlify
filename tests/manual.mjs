// Run as its own process with Node 24. OAuth, browser sessions and libSQL
// traffic stay inside the local fixtures. The on-disk test DB is disposable.
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const sql=name=>readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8");
const prior=sql("tournament"), migration=sql("manual"), handoff=sql("handoff");
const scheduled="2026-12-26", oldMidnight=Date.parse("2026-12-27T05:00:00Z");
const opened=Date.parse("2026-12-26T20:00:00-05:00"), hour=3600000;
const OWNER="6300001", MOD="6300002", VIEWER="6300003", UNSEEN="6300999";
const env=["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"].map(k=>[k,process.env[k]]);
const dir=mkdtempSync(join(tmpdir(),"yrg-manual-")), file=join(dir,"scratch.sqlite");
const mock=installTwitch(), live=new Set(), realNow=Date.now;
const games=["Outer Wilds","Balatro","Hollow Knight","The Outer Worlds","Half-Life 2",
 "Elden Ring","Red Dead Redemption 2","God of War Ragnarök","Cyberpunk 2077",
 "Minecraft","Bloodborne","Fortnite","Portal","Super Mario Odyssey","Roblox",
 "Return of the Obra Dinn","The Case of the Golden Idol","Stardew Valley"];
const sources=[[1,16],[8,9],[4,13],[5,12],[3,14],[6,11],[2,15],[7,10],
 [1,2],[3,4],[5,6],[7,8],[9,10],[11,12],[13,14]];
const results={rejected:0,battles:0,reopens:0};
let now=opened, lockedAt;
Date.now=()=>now;
function create(filename=":memory:"){
 const app=openApp(filename), db=app.fixture.db;
 live.add(app);
 db.function("unixepoch",{varargs:true},(...args)=>{
  assert(args.length===0||args.length===1&&args[0]==="subsec");
  const t=db.isTransaction&&lockedAt!==undefined?lockedAt:now;
  return args.length?t/1000:Math.floor(t/1000);
 });
 db.exec(prior);
 return app;
}
function close(app){app.close();live.delete(app)}
function replay(app){
 close(app);
 const restored=create(file);
 restored.fixture.db.exec(migration);
 restored.fixture.db.exec(handoff);
 results.reopens++;
 return restored;
}
function originalRows(db){
 return ["games","twitch_votes","yrg26_games","yrg26_votes","yrg26_schedule"].map(table=>
  db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all());
}
function migrate(app){
 const db=app.fixture.db, previous=originalRows(db);
 db.exec(migration);
 db.exec(migration);
 db.exec(handoff);
 db.exec(handoff);
 assert.deepEqual(originalRows(db),previous,"Cutover and retries must preserve all poll and event ballots");
 process.env.YRG_TOURNAMENT="manual";
}
async function rejected(promise,allowed=[400,401,403,404,409,422]){
 const reply=await promise;
 assert(allowed.includes(reply.status),"Unexpected HTTP "+reply.status+": "+(await reply.text()).slice(0,125));
 results.rejected++;
 return reply.status;
}
async function ok(promise){
 const res=await promise;
 const json=await res.json();
 assert.equal(res.status,200,JSON.stringify(json).slice(0,140));
 return json;
}
const adminURL="/api/admin";
const control=c=>ok(c.get(adminURL));
const vote=async(c,match,pick,action="add",ballot)=>{
 const {name,key,steamId}=typeof pick==="string"?{name:pick}:pick;
 if(ballot===undefined&&process.env.YRG_TOURNAMENT==="manual")ballot=(await c.poll()).event.ballot;
 return c.post("/api/poll",{match,action,key,name,steamId,ballot});
};
async function nominate(app,from,count){
 for(let i=from;i<from+count;i++){
  const client=await mock.login(app,6330000+i);
  const chosen=await ok(vote(client,0,games[i]));
  assert.equal(chosen.games.length,i+1);
  assert.equal(chosen.games.find(g=>g.mine)?.score,1);
  now+=5;
 }
}

async function migrationEdges(){
 const check=sql("check-manual");
 const app=create(), db=app.fixture.db;
 const parts=migration.split(/^-- split\s*$/m).map(s=>s.trim());
 const run=s=>{
  const statement=db.prepare(s.trim());
  assert.equal(statement.sourceSQL.trim(),s.trim());
  statement.run();
 };
 for(const part of parts)if(!part.includes("yrg_manual_fence"))run(part);
 run(handoff);
 assert.equal(db.prepare(check).get().captured_utc,null,"Incomplete migrations must not switch clocks");
 for(const part of parts)run(part);
 assert.equal(db.prepare(check).get().required_triggers,6);
 now=opened-10000;
 db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(opened);
 run(handoff);
 const saved=db.prepare(check).get();
 assert(saved.captured_utc);
 now=opened+hour;
 run(handoff);
 assert.equal(db.prepare(check).get().captured_utc,saved.captured_utc);
 process.env.YRG_TOURNAMENT="manual";
 const waiting=(await mock.browser(app).poll()).event;
 assert.equal(waiting.last,-1);
 assert.equal(waiting.next,0,"A future scheduled start cannot auto-open after handoff");
 close(app);

 for(const scenario of ["extended","mid-battle","finished"]){
  const a=create();
  process.env.YRG_TOURNAMENT=scheduled;
  a.fixture.db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(opened);
  now=opened+5000;
  await nominate(a,0,scenario==="mid-battle"?16:2);
  now=opened+hour+3000;
  const guest=mock.browser(a);
  if(scenario==="mid-battle"){
   const b=(await guest.poll()).event.battles[0];
   const player=await mock.login(a,VIEWER);
   await ok(vote(player,1,b.right));
  }
  if(scenario==="finished")now=oldMidnight;
  const old=await guest.poll();
  migrate(a);
  const {event}=await guest.poll();
  if(scenario==="mid-battle"){
   assert.equal(event.match,1);
   assert.equal(event.ends,old.event.ends);
   assert.deepEqual(event.battles[0],old.event.battles[0]);
   now=oldMidnight+20000;
   const after=(await guest.poll()).event;
   assert.equal(after.next,2);
   assert.equal(after.battles[0].winner.key,event.battles[0].right.key);
   assert.equal(after.battles[1].start,0);
  }else if(scenario==="extended"){
   assert(old.event.extended);
   assert.equal(event.status,"waiting");
   assert.equal(event.last,0);
   assert.equal(event.next,0);
   assert.equal(event.count,2);
   assert.equal(event.closes,now);
  }else{
   assert.equal(event.status,"finished");
   assert.equal(event.next,null);
   assert.deepEqual(event.champion,old.event.champion);
  }
  close(a);
 }
}

async function command(client,action){
 const {version}=(await control(client)).control;
 const result=await ok(client.post(adminURL,{version,...action}));
 assert.equal(result.control.version,version+1,"A successful action advances one revision");
 return result.control;
}
const begin=(client,match,seconds)=>command(client,{action:"start",match,seconds});
const setting=[21,22,23,24];
async function together(a,b,action){
 const {version}=(await control(a)).control;
 const replies=await Promise.all([a,b].map(c=>c.post(adminURL,{version,...action})));
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
 const next=(await control(a)).control;
 assert.equal(next.version,version+1);
 await rejected(a.post(adminURL,{version,...action}),[409]);
 return next;
}
async function positiveOnly(){
 const app=create(), db=app.fixture.db;
 process.env.YRG_OWNER_TWITCH_ID=OWNER;
 const saved=process.env.YRG_FROZEN_OPENING;
 delete process.env.YRG_FROZEN_OPENING;
 try{
  now=oldMidnight+90000;
  migrate(app);
  const owner=await mock.login(app,OWNER);
  const a=await mock.login(app,VIEWER), b=await mock.login(app,VIEWER);
  const first=await begin(owner,0,90);
  const pick=async (who,id,action="add")=>{
   const search=await ok(who.get("/api/search?offline=1&q=appid:"+id));
   const item=search.games.find(game=>game.steamId===id);
   assert(item);return ok(vote(who,0,item,action));
  };
  const original=await pick(a,72850);
  const empty=await pick(b,72850,"remove");
  assert.deepEqual([empty.games,empty.event.count,empty.event.seeds],[[],0,[]]);
  assert.equal(empty.event.ends,first.event.ends);
  const special=await pick(b,489830);
  assert.deepEqual(special.games.map(g=>g.steamId),[489830]);
  assert.deepEqual(special.event.seeds.map(g=>g.steamId),[489830]);
  const other=await mock.login(app,740000);
  const back=await pick(other,72850);
  assert.equal(back.games.find(g=>g.steamId===72850).added,original.games[0].added);
  assert.equal(db.prepare("SELECT count(*) n FROM yrg26_games").get().n,2);
  await pick(other,72850,"remove");
  for(let i=0;i<14;i++)await ok(vote(await mock.login(app,740001+i),0,games[i]));
  await ok(vote(other,0,games[0]));
  assert.equal(db.prepare("SELECT count(*) n FROM yrg26_votes").get().n,16);
  now=first.event.ends;
  const waiting=await owner.poll();
  assert.deepEqual([waiting.event.count,waiting.event.next,waiting.event.seeds.length],[15,0,15]);
  assert(!waiting.event.battles[0].left);
  await rejected(owner.post(adminURL,{version:first.version,action:"start",match:1,seconds:45}),[409]);
  // Simulate the exact same data left by an OLD, already locked opening.
  const captured=db.prepare("SELECT captured_ms t FROM yrg_manual").get().t;
  process.env.YRG_FROZEN_OPENING=[captured,1,first.event.opens,first.event.ends].join(".");
  const legacy=await owner.poll();
  assert.equal(legacy.event.next,1);
  assert.equal(legacy.event.seeds[15].steamId,72850);
  await rejected(owner.post(adminURL,{version:first.version,action:"start",match:0,seconds:45}),[409]);
  delete process.env.YRG_FROZEN_OPENING;
  const more=await begin(owner,0,45);
  assert.equal(more.event.count,15);
  await ok(vote(other,0,games[0],"remove"));
  const qualified=await pick(other,72850);
  assert.equal(qualified.event.seeds.length,16);
  now=more.event.ends;
  const live=await begin(owner,1,10);
  const pair=await a.poll();
  assert.deepEqual(pair.event.seeds,qualified.event.seeds);
  assert.deepEqual(pair.games.map(g=>g.score),[0,0]);
  now=live.event.ends;
  const closed=await a.poll();
  assert.equal(closed.event.battles[0].winner.seed,1);
  assert.equal(closed.event.next,2);
 }finally{
  if(saved===undefined)delete process.env.YRG_FROZEN_OPENING;else process.env.YRG_FROZEN_OPENING=saved;
  close(app);
 }
}
async function accessAndQualification(){
 now=oldMidnight+4*86400000;
 const app=create(), db=app.fixture.db;
 migrate(app);
 delete process.env.YRG_OWNER_TWITCH_ID;
 const guest=mock.browser(app);
 const before=await control(guest);
 assert.equal(before.role,"guest");
 assert.equal(before.me,null);
 assert(!before.control);
 const voter=await mock.login(app,VIEWER,{name:"SameDisplayName"});
 const admin=await mock.login(app,MOD);
 const owner=await mock.login(app,OWNER,{name:"SameDisplayName"});
 const unclaimed=await control(owner);
 assert.equal(unclaimed.me.id,OWNER);
 assert.equal(unclaimed.role,"voter");
 assert(!unclaimed.control);
 await rejected(owner.post(adminURL,{action:"grant",id:OWNER,version:0}));
 process.env.YRG_OWNER_TWITCH_ID="SameDisplayName";
 assert.equal((await control(owner)).role,"voter");
 process.env.YRG_OWNER_TWITCH_ID=OWNER;
 const initial=await control(owner);
 assert.equal(initial.role,"owner");
 assert.equal(initial.me.id,OWNER);
 assert.deepEqual(initial.control.plan.defaults,[900,900,1200,2100]);
 const ordinary=await control(voter);
 assert.equal(ordinary.me.id,VIEWER);
 assert.equal(ordinary.role,"voter");
 assert(!ordinary.control);
 const publicBoard=await voter.poll();
 assert(!publicBoard.control&&!publicBoard.admins);
 assert.equal(publicBoard.event.status,"waiting");
 assert.equal(publicBoard.event.last,-1);
 assert.equal(publicBoard.event.match,-1);
 assert.equal(publicBoard.event.next,0);
 assert.equal(publicBoard.event.ends,0);
 const find=(client,id)=>client.get(adminURL+"?account="+encodeURIComponent(id));
 await rejected(find(guest,OWNER),[401]);
 await rejected(find(voter,MOD),[403]);
 // A failed identity match between Twitch validation and the profile API
 // must never introduce a candidate who can receive access.
 const invalid=mock.browser(app), loginState=await mock.start(invalid);
 await mock.callback(invalid,loginState,mock.profile(UNSEEN),{users:{id:VIEWER}});
 assert.equal((await control(invalid)).role,"guest");
 assert.equal((await ok(find(owner,UNSEEN))).control.candidate,null);
 assert.deepEqual((await ok(find(owner,MOD))).control.candidate,{id:MOD,name:admin.profile.name,avatar:admin.profile.avatar});
 const version=initial.control.version;
 const launch={version,action:"start",match:0,seconds:30};
 await rejected(guest.post(adminURL,launch),[401]);
 await rejected(voter.post(adminURL,launch),[403]);
 await rejected(voter.post(adminURL,{version,action:"grant",id:VIEWER,role:"owner",me:owner.profile}));
 await rejected(owner.post(adminURL,launch,{origin:"https://outside.invalid"}),[403]);
 await rejected(owner.post(adminURL,launch,{"sec-fetch-site":"cross-site"}),[403]);
 await rejected(owner.post(adminURL,{action:"start",match:0,seconds:30}));
 await rejected(owner.post(adminURL,{...launch,match:1}));
 for(const id of [OWNER,UNSEEN,"SameDisplayName","+6300002","006300002",Number(MOD)])
  await rejected(owner.post(adminURL,{version,action:"grant",id}));
 for(const seconds of [0,-1,1.25,86401,"300",null,[],{}]){
  await rejected(owner.post(adminURL,{...launch,seconds}));
 }
 for(const seconds of [[],[1,2,3],[10,0,20,25],[10,10,10,20,20]]){
  await rejected(owner.post(adminURL,{version,action:"defaults",seconds}));
 }
 for(const match of [0,16,-1,2.5,"1"]){
  await rejected(owner.post(adminURL,{version,action:"override",match,seconds:12}));
 }
 assert.equal((await control(owner)).control.version,version);
 const granted=await command(owner,{action:"grant",id:MOD});
 assert.deepEqual(granted.admins.map(p=>p.id),[MOD]);
 const same=await mock.login(app,MOD,{name:"ChangedDisplayName"});
 for(const client of [admin,same]){
  const state=await control(client);
  assert.equal(state.role,"admin");
  assert.equal(state.me.id,MOD);
  assert.equal(state.me.name,"ChangedDisplayName");
  assert(!state.control.admins&&!state.control.candidate);
  await rejected(find(client,VIEWER),[403]);
  for(const [action,id] of [["grant",VIEWER],["grant",MOD],["revoke",MOD],["revoke",OWNER]])
    await rejected(client.post(adminURL,{action,id,version:granted.version}),[403]);
 }
 const changed=await command(admin,{action:"defaults",seconds:setting});
 assert.deepEqual(changed.plan.defaults,setting);
 assert.equal((await command(same,{action:"override",match:4,seconds:123})).plan.overrides[4],123);
 assert.equal((await command(owner,{action:"override",match:4,seconds:null})).plan.overrides[4],undefined);
 const running=await together(owner,admin,{action:"start",match:0,seconds:30});
 assert.equal(running.event.ends,now+30000);
 assert.equal(running.event.status,"running");
 assert.equal(running.event.next,null);
 const voteToken=running.event.ballot;
 assert(voteToken);
 process.env.YRG_TOURNAMENT="manual-readonly";
 const blocked=await owner.poll();
 assert.equal(blocked.manage,false);assert.equal(blocked.readOnly,true);
 assert.equal(blocked.event.ballot,voteToken);
 await rejected(vote(voter,0,games[0],"add",voteToken),[403]);
 await rejected(owner.post(adminURL,{action:"close",match:0,version:running.version}),[403]);
 process.env.YRG_TOURNAMENT="manual";
 assert.deepEqual((await owner.poll()).event,blocked.event);
 await rejected(admin.post(adminURL,{...launch,version:running.version}));
 await rejected(admin.post(adminURL,{...launch,match:1,version:running.version}));
 await rejected(voter.post(adminURL,{action:"close",match:0,version:running.version}),[403]);
 await nominate(app,0,3);
 assert.equal((await control(owner)).control.version,running.version);
 now+=2000;
 const longer=await command(admin,{action:"adjust",match:0,seconds:60});
 assert.equal(longer.event.ends,now+60000);
 now+=500;
 const shorter=await command(owner,{action:"adjust",match:0,seconds:10});
 assert.equal(shorter.event.ends,now+10000);
 assert.equal((await voter.poll()).games.length,3);
 // Check the grant again at admission, after owner revocation in another session.
 const revoked=await command(owner,{action:"revoke",id:MOD});
 assert.deepEqual(revoked.admins,[]);
 for(const client of [admin,same]){
  const state=await control(client);
  assert.equal(state.role,"voter");assert(!state.control);
  await rejected(client.post(adminURL,{action:"close",match:0,version:revoked.version}),[403]);
 }
 now=shorter.event.ends-1;
 const penultimate=await voter.poll();
 assert.equal(penultimate.event.status,"running");
 lockedAt=shorter.event.ends;
 try{
  await rejected(vote(voter,0,games[3]),[409]);
  await rejected(owner.post(adminURL,{version:revoked.version,action:"adjust",match:0,seconds:60}),[409]);
 }finally{lockedAt=undefined}
 now=shorter.event.ends;
 const following=await ok(voter.get("/api/poll",{"x-yrg-revision":penultimate.revision}));
 assert.equal(following.event.status,"waiting");
 assert.equal(following.event.match,-1);
 assert.equal(following.event.last,0);
 assert.equal(following.event.next,0);
 assert.equal(following.event.ends,0);
 assert.equal(following.event.count,3);
 await rejected(owner.post(adminURL,{version:revoked.version,action:"start",match:1,seconds:37}));
 await rejected(owner.post(adminURL,{version:revoked.version,action:"adjust",match:0,seconds:37}));
 now+=1000;
 const reopened=await begin(owner,0,40);
 assert.notEqual(reopened.event.ballot,voteToken);
 await rejected(vote(voter,0,games[3],"add",voteToken),[409]);
 assert.equal((await voter.poll()).games.length,3);
 const priorOwner=await mock.login(app,6330000);
 await rejected(vote(priorOwner,0,games[3]),[409]);
 const added=await ok(vote(voter,0,games[3]));
 assert.equal(added.games.length,4);
 await ok(vote(voter,0,games[3],"remove"));
 assert.equal((await voter.poll()).event.count,3);
 // A ballot queued before the owner closes the poll must lose if the
 // close commits first. Neither the vote nor the extra nomination may land.
 let ended;
 await rejected(beforeWrite(app,()=>vote(voter,0,games[4]),async()=>{
  ended=await command(owner,{action:"close",match:0});
 }),[409]);
 assert.equal((await voter.poll()).event.count,3);
 assert.equal(ended.event.status,"waiting");assert.equal(ended.event.next,0);
 assert.equal(db.prepare("SELECT count(*) n FROM yrg26_games").get().n,4,"Undone game stored, rejected game absent");
 await rejected(vote(voter,0,games[3]),[409]);
 now+=hour;
 assert.equal((await control(owner)).role,"guest");
 await rejected(owner.post(adminURL,{...launch,version:ended.version}),[401]);
 assert.equal(db.prepare("SELECT count(*) AS n FROM yrg26_votes").get().n,3);
 close(app);
}

// Pause one pending write after the handler has done its initial reads.
// Another operation can now commit first, as with independent server workers.
async function beforeWrite(app,attempt,intervene){
 const db=app.db, priorBatch=db.batch;
 const writesControl=s=>/\bUPDATE\s+yrg_manual\b/i.test(s);
 let interrupted=false;
 const pause=async()=>{
  if(interrupted)return;
  interrupted=true;
  await intervene();
 };
 db.batch=async statements=>{
  if(statements.some(s=>writesControl(s.stmt.sql)))await pause();
  return priorBatch(statements);
 };
 try{
  const reply=await attempt();
  assert(interrupted,"Test did not reach the write boundary");
  return reply;
 }finally{db.batch=priorBatch}
}
async function sessionRaces(){
 now=opened;
 const app=create(), db=app.fixture.db;
 migrate(app);
 process.env.YRG_OWNER_TWITCH_ID=OWNER;
 for(const [path,expected] of [["admin","/admin"],["https://elsewhere.invalid/","/"]]){
  const browser=mock.browser(app);
  const start=await browser.get("/api/auth/twitch?return="+encodeURIComponent(path));
  const state=new URL(start.headers.get("location")).searchParams.get("state");
  const done=await mock.callback(browser,state,mock.profile(VIEWER));
  assert.equal(done.headers.get("location"),expected);
  assert.equal((await control(browser)).role,"voter","Destination cannot grant privileges");
 }
 const owner=await mock.login(app,OWNER), admin=await mock.login(app,MOD);
 const granted=await command(owner,{action:"grant",id:MOD});
 const start={action:"start",match:0,seconds:30,version:granted.version};
 // Logout leaves the control version alone. A stale session must still fail.
 await rejected(beforeWrite(app,()=>admin.post(adminURL,start),async()=>{
  await ok(admin.post("/api/auth/logout"));
 }),[401,403,409]);
 const again=await mock.login(app,MOD);
 assert.equal((await control(owner)).control.version,granted.version);
 await rejected(beforeWrite(app,()=>again.post(adminURL,start),async()=>{
  await command(owner,{action:"revoke",id:MOD});
 }),[401,403,409]);
 const snapshot=(await control(owner)).control;
 assert.equal(snapshot.version,granted.version+1);
 assert.equal(snapshot.event.status,"waiting");
 await rejected(beforeWrite(app,()=>owner.post(adminURL,{...start,version:snapshot.version}),async()=>{
  now+=hour;
 }),[401,403,409]);
 assert.equal((await mock.browser(app).poll()).event.status,"waiting");
 const audit=db.prepare("SELECT version,actor,operation FROM yrg_manual_audit ORDER BY version").all();
 assert.equal(audit.length,2,"Only the two valid operations appear in the event history");
 assert(audit.every(r=>r.actor===OWNER));
 close(app);
}

async function cutoverAndBracket(){
 // Start with a real regular-poll submission in the isolated fixture, then 18
 // distinct event nominations, including another vote by that same account.
 now=opened+600000;
 delete process.env.YRG_TOURNAMENT;
 process.env.YRG_OWNER_TWITCH_ID=OWNER;
 let app=create(file);
 const regular=await mock.login(app,VIEWER);
 const original=(await ok(vote(regular,undefined,"DayZ"))).games;
 assert.equal(original[0].score,1);
 process.env.YRG_TOURNAMENT=scheduled;
 let db=app.fixture.db;
 db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(opened);
 await nominate(app,0,17);
 // The additive schema preparation must allow the current scheduled poll to continue.
 db.exec(migration);
 const identity=await control(regular);
 assert.equal(identity.me.id,VIEWER);
 assert(!identity.control,"The verified ID bootstrap must not expose controls");
 await rejected(regular.post(adminURL,{action:"grant",id:VIEWER,version:1}),[403]);
 await nominate(app,17,1);
 const legacy=await ok(vote(regular,0,"SDV"));
 assert.equal(legacy.games.length,18);
 assert.equal(legacy.games[0].score,2);
 assert.equal(legacy.event.ends,opened+hour);
 const before=originalRows(db);
 migrate(app);
 const adopted=await regular.poll();
 assert.equal(adopted.event.manual,true);
 assert.equal(adopted.event.match,0);
 assert.equal(adopted.event.status,"running");
 assert.equal(adopted.event.ends,legacy.event.ends,"No new hour on migration");
 assert.deepEqual(adopted.games,legacy.games);
 assert.throws(()=>db.prepare("UPDATE yrg26_clock SET admitted_ms=? WHERE singleton=1").run(now));
 assert.deepEqual(originalRows(db),before);
 await rejected(vote(regular,0,"DayZ"),[409]);
 await rejected(regular.post("/api/poll",{action:"remove",name:"SDV",match:0}));
 now+=15000;
 app=replay(app);
 db=app.fixture.db;
 const newTab=await mock.login(app,VIEWER);
 const restored=await newTab.poll();
 assert.equal(restored.event.ends,legacy.event.ends);
 assert.deepEqual(restored.games,legacy.games);
 assert.equal(restored.event.ballot,adopted.event.ballot);
 assert.deepEqual(originalRows(db),before);
 await ok(vote(newTab,0,restored.games[0],"remove"));
 const nominations=await ok(vote(newTab,0,"SDV"));
 assert.equal(nominations.games.length,18);
 assert.equal(nominations.games[0].score,2);
 const top=nominations.games.slice(0,16).map(g=>g.key);
 const outsider=nominations.games[17];
 now=legacy.event.ends;
 const paused=await mock.browser(app).poll();
 assert.equal(paused.event.match,-1);
 assert.equal(paused.event.next,1);
 assert.equal(paused.event.status,"waiting");
 assert(paused.event.battles.every(b=>!b.start&&!b.end&&!b.winner));
 now=oldMidnight+86400000;
 assert.deepEqual((await mock.browser(app).poll()).event,paused.event,"No automatic countdown or midnight advance");
 let owner=await mock.login(app,OWNER), mod=await mock.login(app,MOD);
 const given=await command(owner,{action:"grant",id:MOD});
 assert(given.admins.some(p=>p.id===MOD));
 const planned=await command(mod,{action:"defaults",seconds:setting});
 await rejected(mod.post(adminURL,{version:planned.version,action:"start",match:2,seconds:20}));
 await command(mod,{action:"override",match:3,seconds:39});
 const victors=[],finalScores=[];
 for(let id=1;id<=15;id++){
  const pending=(await control(owner)).control;
  assert.equal(pending.event.next,id);
  assert.equal(pending.event.status,"waiting");
  assert.equal(pending.event.last,id-1);
  const seconds=id===3?39:setting[id<=8?0:id<=12?1:id<=14?2:3];
  const action={action:"start",match:id,seconds};
  const current=await together(owner,mod,action);
  const {event}=current;
  const match=event.battles[id-1];
  assert.equal(event.ends,now+seconds*1000);
  assert.equal(match.start,now);assert.equal(match.end,event.ends);
  assert.equal(event.status,"running");
  assert.equal(event.phase,"battle");
  assert.equal(event.match,id);
  assert.equal(event.next,null);
  assert(event.battles.slice(id).every(b=>!b.start&&!b.end&&!b.winner));
  assert.deepEqual(event.seeds.map(g=>g.key),top);
  assert.deepEqual(match.source,sources[id-1]);
  const pair=match.source.map(i=>id<=8?top[i-1]:victors[i-1]);
  assert.deepEqual([match.left.key,match.right.key],pair);
  assert.deepEqual(match.votes,[0,0]);
  for(let j=0;j<id-1;j++){
   assert.equal(event.battles[j].winner.key,victors[j]);
   assert.deepEqual(event.battles[j].votes,finalScores[j]);
  }
  const voter=await mock.login(app,VIEWER), same=await mock.login(app,VIEWER);
  const guest=mock.browser(app), round=await voter.poll();
  assert.equal(round.event.ballot,event.ballot);
  assert.deepEqual(round.games.map(g=>g.key),pair);
  assert(round.games.every(g=>!g.mine&&g.score===0&&g.avatars.length===0));
  assert.equal(round.event.battles[id-1].winner,null);
  await rejected(guest.post("/api/poll",{action:"add",match:id,name:match.left.name,ballot:event.ballot}),[401]);
  await rejected(vote(voter,id-1,match.left),[409]);
  await rejected(vote(voter,id+1,match.left),[409]);
  await rejected(vote(voter,id,outsider),[409]);
  await rejected(mod.post(adminURL,{...action,version:current.version}),[409]);
  await rejected(mod.post(adminURL,{action:"override",match:id,seconds:30,version:current.version}));
  if(id===1){
   // Same Twitch account, two cookie jars, opposite choices racing.
   const competing=await Promise.all([vote(voter,id,match.left),vote(same,id,match.right)]);
   assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
   const active=(await voter.poll()).games.filter(g=>g.mine);
   assert.equal(active.length,1);
   await ok(vote(same,id,active[0],"remove"));
   assert((await voter.poll()).games.every(g=>g.score===0&&g.avatars.length===0));
  }
  // The first match is an upset. Two scoreless ties plus two scored ties
  // include a quarterfinal where the better original seed is on the right.
  const none=id===4||id===8, tied=id===9||id===15;
  if(!none){
   await ok(vote(voter,id,match.right));
   const duplicate=await ok(vote(same,id,match.right));
   assert.equal(duplicate.games[1].score,1);
   assert.deepEqual(duplicate.games[1].avatars,[voter.profile.avatar]);
   await rejected(vote(same,id,match.left),[409]);
   if(tied)await ok(vote(owner,id,match.left));
  }
  const score=none?[0,0]:tied?[1,1]:[0,1];
  const victor=(none||tied)&&match.left.seed<match.right.seed?match.left:match.right;
  now=event.ends-1;
  const last=await guest.poll();
  assert.deepEqual(last.event.battles[id-1].votes,score);
  assert.equal(last.event.status,"running");
  if(id===3){
   app=replay(app);
   db=app.fixture.db;
   owner=await mock.login(app,OWNER);mod=await mock.login(app,MOD);
   const after=await control(mod);
   assert.equal(after.role,"admin");
   assert.deepEqual(after.control.event,last.event);
   assert.deepEqual(after.control.plan.defaults,setting);
   assert.equal(after.control.plan.overrides[3],39);
  }
  now=event.ends;
  const stopped=await ok(mock.browser(app).get("/api/poll",{"x-yrg-revision":last.revision}));
  const done=stopped.event.battles[id-1];
  assert.equal(done.winner.key,victor.key);
  assert.equal(done.tie,none||tied);
  assert.deepEqual(done.votes,score);
  assert.equal(stopped.event.status,id===15?"finished":"waiting");
  assert.equal(stopped.event.match,id===15?16:-1);
  assert.equal(stopped.event.ends,0);
  assert.equal(stopped.event.next,id===15?null:id+1);
  await rejected(vote(mod,id,match.right,"add",event.ballot),[409]);
  await rejected(vote(owner,id,match.left,"remove",event.ballot),[409]);
  now+=5000;
  assert.deepEqual((await owner.poll()).event,stopped.event);
  victors.push(victor.key);finalScores.push(score);results.battles++;
 }
 const after=(await control(owner)).control;
 assert.equal(after.event.champion.key,victors[14]);
 await rejected(owner.post(adminURL,{version:after.version,action:"start",match:0,seconds:100}));
 await rejected(owner.post(adminURL,{version:after.version,action:"start",match:15,seconds:100}));
 now+=7*86400000;
 app=replay(app);
 assert.deepEqual((await mock.browser(app).poll()).event,after.event);
 delete process.env.YRG_TOURNAMENT;
 const back=await mock.login(app,VIEWER);
 assert.deepEqual((await back.poll()).games,original);
 assert.deepEqual(originalRows(app.fixture.db).slice(0,2),before.slice(0,2));
 close(app);
}

try{
 await migrationEdges();
 await sessionRaces();
 await positiveOnly();
 await accessAndQualification();
 await cutoverAndBracket();
 assert.deepEqual(mock.issues,[]);
 assert.equal(mock.calls.unexpected,0);
 console.log(JSON.stringify({passed:true,suite:"manual",...results,standby:true,cutover:true,
  repeatedMigration:true,priorVotes:true,legacyFence:true,readOnly:true,owner:true,revocation:true,
  sessionRaces:3,queuedVoteClosed:true,sameNameDifferentIDs:true,adjust:true,expiry:true,manualReopen:true,
  concurrentStarts:true,concurrentVoting:true,seedTies:true,afterMidnight:true,remoteRequests:0}));
}finally{
 for(const app of live)close(app);
 Date.now=realNow;
 mock.restore();
 for(const [key,value] of env){
  if(value===undefined)delete process.env[key];
  else process.env[key]=value;
 }
 for(const suffix of ["","-journal","-wal","-shm"])if(existsSync(file+suffix))unlinkSync(file+suffix);
 rmdirSync(dir);
}
