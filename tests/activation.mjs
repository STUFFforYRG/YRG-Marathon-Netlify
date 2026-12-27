// Run with Node 24. Only the disposable SQLite fixture receives SQL.
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {applyTournament} from "../scripts/tournament.mjs";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const sql=name=>readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8");
const migration=sql("tournament"), activation=sql("activate");
const legacy=migration.split(/^-- split\s*$/m).filter(s=>!s.includes("yrg26_schedule")).join("\n");
const eventId="2026-12-26", hour=3600000, midnight=Date.parse("2026-12-27T05:00:00Z");
const eastern=hm=>Date.parse(eventId+"T"+hm+":00-05:00");
const dir=mkdtempSync(join(tmpdir(),"yrg-activation-")), file=join(dir,"event.sqlite");
const initialEnv=process.env.YRG_TOURNAMENT, mock=installTwitch(), live=new Set();
const games=["Hollow Knight","Outer Wilds","Balatro","Elden Ring","Stardew Valley","Roblox",
 "Minecraft","Portal","Half-Life 2","The Outer Worlds","Cyberpunk 2077","Bloodborne",
 "Fortnite","Red Dead Redemption 2","Return of the Obra Dinn","The Case of the Golden Idol"];
let now=eastern("21:15"), rejected=0;
function open(name=":memory:"){
 const app=openApp(name);
 live.add(app);
 app.fixture.db.function("unixepoch",{varargs:true},(...args)=>{
  assert(args.length===0||args.length===1&&args[0]==="subsec");
  return args.length?now/1000:Math.floor(now/1000);
 });
 return app;
}
function close(app){app.close();live.delete(app)}
const getStart=app=>app.fixture.db.prepare("SELECT opens_ms FROM yrg26_schedule WHERE singleton=1").get()?.opens_ms;
function schedule(app,hm,expected){
 app.fixture.db.exec(activation.replace("'HH:MM'","'"+hm+"'"));
 assert.equal(getStart(app),expected,"Unexpected schedule after "+hm);
}
function webConsole(){
 const app=open(),db=app.fixture.db;
 const preflight=sql("preflight"), check=sql("check-tournament");
 const before=db.prepare(preflight).get();
 assert.equal(before.base_tables,6);
 assert.equal(before.revision_rows,1);
 // One complete statement per Run, including BEGIN...END in each trigger.
 const parts=migration.split(/^-- split\s*$/m).map(s=>s.trim());
 assert.equal(parts.length,11);
 function run(block){
  const statement=db.prepare(block);
  assert.equal(statement.sourceSQL.trim(),block.trim());
  statement.run();
 }
 for(const part of parts)if(!part.includes("yrg26_on_game"))run(part);
 assert.equal(db.prepare(check).get().event_objects,9);
 schedule(app,"21:30",undefined);
 for(const part of parts)run(part);
 const ready=db.prepare(check).get();
 assert.equal(ready.event_objects,10);assert.equal(ready.clock_rows,1);
 assert.equal(ready.regular_votes,before.regular_votes);
 assert.equal(ready.opens_et,"UNSET");assert.equal(ready.bracket_et,"UNSET");
 run(activation.replace("'HH:MM'","'21:30'"));
 for(const part of parts)run(part);
 const verified=db.prepare(check).get();
 assert.equal(verified.opens_et,"2026-12-26 21:30");
 assert.equal(verified.first_hour_ends_et,"22:30");
 assert.equal(verified.bracket_et,"Waiting for 16");
 assert.equal(verified.event_votes,0);
 close(app);
}
function checkAllMinutes(){
 // Verify every candidate on the event date, including the UTC date rollover.
 const app=open(),db=app.fixture.db,prior=now;
 db.exec(migration);
 now=eastern("00:00")-1;
 for(let i=0;i<1440;i++){
  const hm=String(Math.floor(i/60)).padStart(2,"0")+":"+String(i%60).padStart(2,"0");
  db.exec("SAVEPOINT candidate");
  schedule(app,hm,i<23*60?eastern(hm):undefined);
  db.exec("ROLLBACK TO candidate; RELEASE candidate");
 }
 close(app);
 now=prior;
}
async function vote(client,match,name,status=200){
 const response=await client.post("/api/poll",{action:"add",match,name});
 const data=await response.json();
 assert.equal(response.status,status,data.error||"Expected HTTP "+status);
 return data;
}
async function upgrade(){
 process.env.YRG_TOURNAMENT=eventId;
 const app=open(),db=app.fixture.db;
 db.exec(legacy);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='yrg26_schedule'").get().n,0);
 db.exec("INSERT INTO twitch_profiles VALUES('880001','test','test')");
 db.prepare("INSERT INTO yrg26_games VALUES('portal','Portal','',NULL,?,'880001')").run(eastern("19:10"));
 db.prepare("INSERT INTO yrg26_votes VALUES(0,'880001','portal',?)").run(eastern("19:10"));
 const previous=()=>["yrg26_clock","yrg26_games","yrg26_votes"].map(t=>db.prepare("SELECT * FROM "+t).all());
 const before=previous();
 await applyTournament(app.db);
 db.exec(migration);
 schedule(app,"21:30",undefined);
 assert.equal((await mock.browser(app).get("/api/poll")).status,503,"Do not reuse an earlier tournament");
 assert.deepEqual(previous(),before,"The new schedule must leave older event votes untouched");
 close(app);
}
async function lateStart(){
 // Begin after the original 7:45 PM qualification cutoff and preserve an ordinary poll vote.
 delete process.env.YRG_TOURNAMENT;
 let app=open(file), client=await mock.login(app,980001);
 await vote(client,undefined,"DayZ");
 const regular=(await client.poll()).games;
 assert.equal(regular[0].score,1);
 app.fixture.db.exec(legacy);
 await applyTournament(app.db);
 await applyTournament(app.db);
 process.env.YRG_TOURNAMENT=eventId;
 const standby=await client.poll();
 assert.equal(standby.event.phase,"standby");
 assert.equal(standby.event.match,-2);
 assert.deepEqual(standby.games,[]);
 await vote(client,0,"Portal",409);
 const direct=app.fixture.db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)");
 for(const ms of [eastern("21:30")+1,eastern("23:00"),eastern("00:00")-60000]){
  assert.throws(()=>direct.run(ms),/CHECK constraint failed/);
 }
 for(const bad of ["HH:MM","21:14","21:15","21:60","22:6","22:590","23:00","23:59","24:00","00:01","aa:bb"]){
  schedule(app,bad,undefined);
  rejected++;
 }
 const start=eastern("21:30");
 schedule(app,"21:30",start);
 schedule(app,"21:30",start);
 schedule(app,"21:45",start);
 now=start-1;
 const before=await client.poll();
 assert.equal(before.event.phase,"before");
 assert.equal(before.event.ends,start);
 assert.notEqual(before.revision,standby.revision);
 await vote(client,0,"Portal",409);
 now=start;
 const opening=await client.poll();
 assert.equal(opening.event.phase,"open");
 assert.equal(opening.event.opens,start);
 assert.equal(opening.event.ends,start+hour);
 assert.deepEqual(opening.games,[]);
 for(let i=0;i<15;i++){
  const voter=i?await mock.login(app,980001+i):client;
  const ballot=await vote(voter,0,games[i]);
  assert.equal(ballot.games.length,i+1);
  if(i===14){
   const extra=await mock.login(app,989899);
   const temporary=await vote(extra,0,games[15]);
   assert.equal(temporary.event.seeds.length,16);
   const response=await extra.post("/api/poll",{action:"remove",name:games[15],match:0});
   assert.equal(response.status,200);
   const restored=await response.json();
   assert.deepEqual([restored.event.count,restored.event.seeds.length],[15,15]);
   assert.equal(app.fixture.db.prepare("SELECT ready_ms FROM yrg26_clock").get().ready_ms,null);
  }
  now+=1000;
 }
 close(app);
 now=start+hour-1;
 app=open(file);
 app.fixture.db.exec(migration);
 await applyTournament(app.db);
 schedule(app,"22:51",start);
 client=await mock.login(app,980001);
 const resumed=await client.poll();
 assert.equal(resumed.event.phase,"open");
 assert.equal(resumed.event.extended,false);
 assert.equal(resumed.event.ends,start+hour);
 assert.equal(resumed.games.length,15);
 assert.equal(resumed.games.find(g=>g.mine).name,games[0]);
 await vote(client,0,games[15],409);
 now=start+hour;
 assert.equal((await client.poll()).event.extended,true);
 now=eastern("22:43")+237;
 const last=await mock.login(app,980016);
 const {event}=await vote(last,0,games[15]);
 assert.equal(event.match,1);
 assert.equal(event.battles.length,15);
 let edge=now;
 for(const b of event.battles){
  assert.equal(b.start,edge);
  const weight=b.id<=12?15:b.id<=14?20:35;
  assert(b.end>b.start&&Math.abs(b.end-b.start-(midnight-now)*weight/255)<=1000);
  edge=b.end;
 }
 assert.equal(edge,midnight);
 const checked=app.fixture.db.prepare(sql("check-tournament")).get();
 assert.equal(checked.bracket_et,"22:43:00");
 assert.equal(checked.event_games,16);
 assert.equal(checked.regular_votes,1);
 const winner=event.battles[0].right;
 await vote(client,1,winner.name);
 close(app);
 app=open(file);
 await applyTournament(app.db);
 now=event.battles[0].end;
 const next=(await mock.browser(app).poll()).event;
 assert.equal(next.match,2);
 assert.equal(next.battles[0].winner.key,winner.key);
 assert.equal(next.battles[0].start,event.battles[0].start);
 now=midnight;
 const result=(await mock.browser(app).poll()).event;
 assert.equal(result.phase,"finished");
 assert(result.champion);
 delete process.env.YRG_TOURNAMENT;
 assert.deepEqual((await (await mock.login(app,980001)).poll()).games,regular);
 close(app);
}
async function lastMinute(){
 process.env.YRG_TOURNAMENT=eventId;
 now=eastern("22:59")-1;
 const app=open();
 app.fixture.db.exec(migration);
 schedule(app,"22:59",eastern("22:59"));
 const guest=mock.browser(app);
 now++;
 const {event}=await guest.poll();
 assert.equal(event.ends,midnight-60000);
 assert.equal(event.battles[0].start,event.ends);
 assert.equal(event.battles[14].end,midnight);
 assert(event.battles.every(b=>b.end>b.start));
 now=midnight;
 const final=(await guest.poll()).event;
 assert.equal(final.phase,"finished");
 assert.equal(final.champion,null);
 close(app);
}
try{
 webConsole();
 checkAllMinutes();
 await upgrade();
 await lateStart();
 await lastMinute();
 assert.deepEqual(mock.issues,[]);
 assert.equal(mock.calls.unexpected,0);
 console.log(JSON.stringify({passed:true,activation:"21:30 ET",consoleBlocks:11,partialMigrationBlocked:true,minuteChecks:1440,invalidStarts:rejected,openMinutes:60,
  lateSixteenth:true,compressedBattles:15,reopens:2,ordinaryVotePreserved:true,
  legacyUpgrade:true,latestStart:"22:59 ET",remoteRequests:0}));
}finally{
 for(const app of live)close(app);
 mock.restore();
 if(initialEnv===undefined)delete process.env.YRG_TOURNAMENT;
 else process.env.YRG_TOURNAMENT=initialEnv;
 for(const suffix of ["","-journal","-wal","-shm"])if(existsSync(file+suffix))unlinkSync(file+suffix);
 rmdirSync(dir);
}
