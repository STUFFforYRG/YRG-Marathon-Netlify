// Local scheduled-tournament integration tests. No live authentication, network or poll data.
// Run with Node 24: node tests/tournament.mjs
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {buildSync} from "esbuild";
import {installTwitch} from "./twitch-fixture.mjs";
import {openApp} from "./app.mjs";
import {applyTournament} from "../scripts/tournament.mjs";

const migration=readFileSync(new URL("../db/tournament.sql",import.meta.url),"utf8");
// Reproduce the original on-time event as an explicitly scheduled regression fixture.
const opening=Date.parse("2026-12-26T23:45:00Z");
const qualifyingEnd=Date.parse("2026-12-27T00:45:00Z");
const midnight=Date.parse("2026-12-27T05:00:00Z");
const pairings=[[1,16],[8,9],[4,13],[5,12],[3,14],[6,11],[2,15],[7,10],
 [1,2],[3,4],[5,6],[7,8],[9,10],[11,12],[13,14]];
const minutes=[...Array(12).fill(15),20,20,35];
const names=["Outer Wilds","Balatro","Hollow Knight","The Outer Worlds","Half-Life 2",
 "Elden Ring","Red Dead Redemption 2","God of War Ragnarök","Cyberpunk 2077",
 "Minecraft","Bloodborne","Fortnite","Portal","Super Mario Odyssey","Roblox",
 "Return of the Obra Dinn","The Case of the Golden Idol","Stardew Valley"];
const oldEvent=process.env.YRG_TOURNAMENT;
const realNow=Date.now;
const mock=installTwitch();
const dir=mkdtempSync(join(tmpdir(),"yrg-scheduled-"));
const file=join(dir,"scratch.sqlite");
const live=new Set();
let time=opening-1;
let forcedTransactionTime;
Date.now=()=>time;
const at=when=>{time=when};
const summary={boundaries:0,qualifiers:0,battles:0,blocked:0};
const path="/api/poll";
async function checkClock(){
 const source=buildSync({entryPoints:[join(import.meta.dirname,"../poll/tournament.ts")],
  bundle:true,write:false,platform:"node",format:"esm"}).outputFiles[0].text;
 const {timeSlots,phaseAt}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
 for(const delay of [0,100,60000,3600000,6145697,14580000,15297000]){
  const start=qualifyingEnd+delay;
  const slots=timeSlots(opening,start);
  assert.equal(slots.length,15);
  assert.equal(slots[0].start,start);
  assert.equal(slots.at(-1).end,midnight);
  for(const slot of slots){
   assert.equal(phaseAt(slot.start-1,opening,slot.start===start?null:start).match,slot.id-1);
   assert.equal(phaseAt(slot.start,opening,start).match,slot.id);
   assert.equal(phaseAt(slot.end-1,opening,start).match,slot.id);
   assert.equal(phaseAt(slot.end,opening,start).match,slot.id+1);
  }
 }
 summary.clockAssertions=7*15*4;
 const day=midnight-86400000;
 let checked=0;
 for(let opens=day;opens<midnight-3600000;opens+=60000){
  const cutoff=opens+3600000;
  assert.equal(phaseAt(opens-1,opens,null).match,-1);
  assert.equal(phaseAt(opens,opens,null).ends,cutoff);
  assert.equal(phaseAt(cutoff-1,opens,opens+1).match,0);
  const slots=timeSlots(opens,opens+1);
  assert.equal(slots[0].start,cutoff);
  assert.equal(slots[14].end,midnight);
  for(const [idx,b] of slots.entries()){
   assert(b.end>b.start&&b.start%1000===0&&b.end%1000===0);
   if(idx>0)assert.equal(b.start,slots[idx-1].end);
   assert(Math.abs((b.end-b.start)-(midnight-cutoff)*minutes[idx]/255)<=1000);
   assert.equal(phaseAt(b.start,opens,opens+1).match,b.id);
   assert.equal(phaseAt(b.end,opens,opens+1).match,b.id+1);
  }
  checked++;
 }
 summary.fullSchedules=checked;
 assert.equal(checked,1380);
}
function create(filename=":memory:"){
 const app=openApp(filename);live.add(app);
 app.fixture.db.function("unixepoch",{varargs:true},()=>
  (app.fixture.db.isTransaction&&forcedTransactionTime!==undefined?forcedTransactionTime:time)/1000);
 app.fixture.db.exec(migration);
 app.fixture.db.prepare("INSERT OR IGNORE INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(opening);
 return app
}
function close(app){app.close();live.delete(app)}
function ballot(client,match,choice,action="add"){
 const {name,key,steamId,art}=typeof choice==="string"?{name:choice}:choice;
 return client.post(path,{match,action,name,key,steamId,art});
}
async function accept(...args){
 const res=await ballot(...args);
 const data=await res.json();
 assert.equal(res.status,200,"match "+args[1]+" at "+new Date(time).toISOString()+" "+(data.error||""));
 return data
}
async function reject(...args){
 const res=await ballot(...args);
 assert([400,401,403,409,410,422,423].includes(res.status),"Expected refused ballot for match "+args[1]+", got "+res.status);
 summary.blocked++;
}
async function phase(client,match,priorRevision){
 const response=await client.get(path,priorRevision?{"x-yrg-revision":priorRevision}:{});
 assert.equal(response.status,200,"Phase must invalidate previous revision at "+new Date(time).toISOString());
 const data=await response.json();
 assert(data.event,"Tournament response missing");
 assert.equal(data.serverNow,time,"Full responses must include the current server clock");
 const event=data.event;
 assert.equal(event.phase,match===-1?"before":match===0?"open":match===16?"finished":"battle");
 assert.equal(event.match,match);
 assert.equal(event.opens,opening);
 assert.equal(event.deadline,midnight);
 assert(data.revision,"Expected phase-aware revision");
 if(priorRevision)assert.notEqual(data.revision,priorRevision);
 const idle=await client.get(path,{"x-yrg-revision":data.revision});
 assert.equal(idle.status,204,"An unchanged phase should skip the full payload");
 assert.equal(idle.headers.get("x-yrg-time"),String(time),"Even idle clients must stay synchronized");
 return data;
}
function assertSchedule(event,start){
 assert.equal(event.battles.length,15);
 let edge=start;
 for(const [i,b] of event.battles.entries()){
  assert.equal(b.id,i+1);
  assert.equal(b.start,edge);
  assert(b.end>b.start);
  assert.deepEqual(b.source,pairings[i]);
  const expected=minutes[i]*(midnight-start)/255;
  assert(Math.abs(b.end-b.start-expected)<=1000,"Battle duration must scale with remaining time");
  if(start===qualifyingEnd)assert.equal(b.end-b.start,minutes[i]*60000);
  edge=b.end;
 }
 assert.equal(edge,midnight);
}
async function nominate(app,count){
 const result=[];
 for(let i=0;i<count;i++){
  const owner=await mock.login(app,450001+i);
  const state=await accept(owner,0,names[i]);
  assert.equal(state.games.length,i+1,names[i]+" should create one new entry");
  const game=state.games.find(g=>g.mine);
  assert(game&&game.score===1,"Each nomination is one vote");
  assert.deepEqual(game.avatars,[owner.profile.avatar]);
  result.push(game);
  time+=1000;
 }
 return result;
}
async function regularEvent(){
 const app=create(file);
 const guest=mock.browser(app);
 // A pre-existing ordinary poll remains available as-is after event mode is disabled.
 delete process.env.YRG_TOURNAMENT;
 const old=await mock.login(app,459999);
 await accept(old,undefined,"DayZ");
 const original=(await old.poll()).games;
 assert.equal(original.length,1);
 // Repeat the optional DDL over the same transport used by the setup tool.
 await applyTournament(app.db);
 assert.equal(app.fixture.db.prepare("SELECT count(*) n FROM yrg26_clock").get().n,1);
 process.env.YRG_TOURNAMENT="invalid-event";
 assert.equal((await guest.get(path)).status,503,"An invalid event must not silently open the ordinary poll");
 process.env.YRG_TOURNAMENT="2026-12-26";
 const before=await phase(guest,-1);
 assert.equal(before.event.ends,opening);
 await reject(old,0,names[0]);
 at(opening);
 const opened=await phase(guest,0,before.revision);
 assert.equal(opened.event.ends,qualifyingEnd);
 assert.equal(opened.games.length,0);
 await reject(guest,0,names[0]);
 const entries=await nominate(app,18);
 const boost=await mock.login(app,450101);
 const boosted=await accept(boost,0,"SDV");
 assert.equal(boosted.games.length,18);
 assert.equal(boosted.games[0].key,entries[17].key);
 assert.equal(boosted.games[0].score,2);
 await reject(boost,0,"DayZ");
 await accept(boost,0,entries[17],"remove");
 await accept(boost,0,entries[17]);
 at(qualifyingEnd-1);
 assert.equal((await ballot(boost,0,entries[17],"remove")).status,401,"An expired session cannot undo a valid selection");
 const fresh=await mock.login(app,450101);
 assert.equal((await fresh.poll()).games.find(g=>g.mine)?.key,entries[17].key);
 const endOpen=await phase(guest,0);
 assert.equal(endOpen.games.length,18);
 const keys=endOpen.games.slice(0,16).map(g=>g.key);
 assert.deepEqual(keys,[entries.at(-1).key,...entries.slice(0,15).map(g=>g.key)]);
 const outsider=endOpen.games[16];
 const winners=new Map(),scores=new Map();
 summary.qualifiers=keys.length;
 let previous=endOpen;
 let edge=qualifyingEnd;
 for(let id=1;id<=15;id++){
  at(edge);
  const round=await phase(guest,id,previous.revision);
  summary.boundaries++;
  assertSchedule(round.event,qualifyingEnd);
  assert.deepEqual(round.event.seeds.map(g=>g.key),keys);
  const b=round.event.battles[id-1];
  assert.equal(round.event.ends,b.end);
  const expected=pairings[id-1].map(x=>id<=8?keys[x-1]:winners.get(x));
  assert.deepEqual([b.left.key,b.right.key],expected);
  assert.deepEqual(round.games.map(g=>g.key).sort(),[...expected].sort());
  assert(round.games.every(g=>!g.mine&&g.score===0&&g.avatars.length===0));
  assert(!round.event.champion);
  assert(!b.winner);
  for(const [past,key] of winners){
   assert.equal(round.event.battles[past-1].winner.key,key);
   assert.deepEqual(round.event.battles[past-1].votes,scores.get(past));
   assert.equal(round.event.battles[past-1].tie,past===4||past===8);
  }
  const player=await mock.login(app,450001);
  const same=await mock.login(app,450001);
  const second=await mock.login(app,450002);
  await reject(guest,id,b.left);
  await reject(player,undefined,b.left);
  await reject(player,id-1,b.left);
  await reject(player,id-1,b.left,"remove");
  await reject(player,id+1,b.left);
  await reject(player,id,outsider);
  await reject(player,id,"An unlisted game");
  assert((await guest.poll()).games.every(g=>g.score===0));
  if(id===1){
   // Two windows race with the same account. Only one pick can win.
   const results=await Promise.all([ballot(player,id,b.left),ballot(same,id,b.right)]);
   assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
   const active=(await player.poll()).games.filter(g=>g.mine);
   assert.equal(active.length,1);
   await accept(same,id,active[0],"remove");
  }
  // Exercise an upset, a tied result and a scoreless battle. Each starts fresh.
  if(id!==8){
   const first=await accept(player,id,b.left);
   assert.equal(first.games.find(g=>g.key===b.left.key).score,1);
   const twice=await accept(same,id,b.left);
   assert.equal(twice.games.find(g=>g.key===b.left.key).score,1);
   await reject(same,id,b.right);
   const mine=(await same.poll()).games.filter(g=>g.mine);
   assert.deepEqual(mine.map(g=>g.key),[b.left.key]);
   assert.deepEqual(mine[0].avatars,[player.profile.avatar]);
   await accept(same,id,b.left,"remove");
   assert((await player.poll()).games.every(g=>!g.mine&&g.score===0));
   await accept(player,id,b.right);
   if(id===4)await accept(second,id,b.left);
  }
  const wanted=id===8?[0,0]:id===4?[1,1]:[0,1];
  at(b.end-1);
  if(id===1){
   // Simulate a vote admitted in the last millisecond, then held up waiting
   // for the database write lock until after the match has closed.
   forcedTransactionTime=b.end;
   try{await reject(second,id,b.left)}finally{forcedTransactionTime=undefined}
  }
  previous=await phase(guest,id);
  const done=previous.event.battles[id-1];
  assert.deepEqual(done.votes,wanted);
  assert(!done.winner);
  const left=previous.games.find(g=>g.key===b.left.key);
  const right=previous.games.find(g=>g.key===b.right.key);
  assert.deepEqual(left.avatars,id===4?[second.profile.avatar]:[]);
  assert.deepEqual(right.avatars,id===8?[]:[player.profile.avatar]);
  const tied=wanted[0]===wanted[1];
  const winner=tied&&b.left.seed<b.right.seed?b.left:b.right;
  winners.set(id,winner.key);scores.set(id,wanted);
  edge=b.end;summary.battles++;
 }
 at(midnight);
 const final=await phase(guest,16,previous.revision);summary.boundaries++;
 assert.equal(final.event.champion.key,winners.get(15));
 assert.equal(final.event.battles[14].winner.key,winners.get(15));
 assert.deepEqual(final.event.battles[14].votes,[0,1]);
 const player=await mock.login(app,450001);
 await reject(player,15,final.event.champion,"remove");
 await reject(player,15,final.event.battles[14].left);
 await reject(player,16,final.event.champion);
 await reject(player,0,"DayZ");
 assert.deepEqual((await guest.poll()).event,final.event);
 close(app);
 at(midnight+86400000);
 const again=create(file);
 const persisted=(await mock.browser(again).poll()).event;
 assert.deepEqual(persisted,final.event);
 delete process.env.YRG_TOURNAMENT;
 const rejoined=await mock.login(again,459999);
 assert.deepEqual((await rejoined.poll()).games,original);
 close(again);
}
async function lateEvent(){
 process.env.YRG_TOURNAMENT="2026-12-26";
 const app=create(),guest=mock.browser(app);
 at(opening);
 await nominate(app,15);
 at(qualifyingEnd-1);
 const last=await phase(guest,0);
 assert.equal(last.event.extended,false);
 at(qualifyingEnd);
 const overtime=await phase(guest,0,last.revision);
 assert.equal(overtime.event.extended,true);
 assert.equal(overtime.games.length,15);
 at(qualifyingEnd+3600000);
 const sixteenth=await mock.login(app,451000);
 const challenger=await mock.login(app,451001);
 // Two simultaneous nominations cannot both win the last spot in overtime.
 const race=await Promise.all([ballot(sixteenth,0,names[15]),ballot(challenger,0,names[16])]);
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 const match=await phase(guest,1,overtime.revision);
 assert.equal(match.event.seeds.length,16);
 assert.equal(match.event.count,16);
 assert.equal(match.event.extended,false);
 assertSchedule(match.event,time);
 await reject(sixteenth,0,"DayZ");
 assert.equal((await guest.poll()).event.seeds.length,16);
 at(midnight);
 const finish=await phase(guest,16);
 // No requests during the entire bracket. All 0-0 ties favor the higher seed.
 assert.equal(finish.event.champion.seed,1);
 close(app);
}
async function midnightFallback(count){
 const app=create(),guest=mock.browser(app);
 at(opening);
 const games=await nominate(app,count);
 // Move the latest nomination above the oldest so the result has a clear lead.
 if(count>0){
  const player=await mock.login(app,451003);
  await accept(player,0,games.at(-1));
 }
 at(midnight-1);
 const prior=await phase(guest,0);
 assert.equal(prior.event.extended,true);
 assert.equal(prior.event.ends,midnight);
 assert(!prior.event.champion);
 const challenger=await mock.login(app,451004);
 at(midnight);
 const closed=await phase(guest,16,prior.revision);
 if(count>0){
  assert.equal(closed.event.champion.seed,1);
  assert.equal(closed.event.champion.key,games.at(-1).key);
 }else assert.equal(closed.event.champion,null);
 await reject(challenger,0,names[count]);
 assert.deepEqual((await guest.poll()).event,closed.event);
 close(app);
}
try{
 await checkClock();
 await regularEvent();
 await lateEvent();
 await midnightFallback(15);
 await midnightFallback(0);
 assert.equal(mock.issues.length,0);
 assert.equal(mock.calls.unexpected,0);
 console.log(JSON.stringify({passed:true,...summary,openingNominations:18,isolatedPoll:true,lateBracket:true,
  simultaneousSessions:true,repeatMigration:true,afterMidnight:true,leaderFallback:true,emptyFallback:true,remoteRequests:0}));
}finally{
 for(const app of live)close(app);
 if(oldEvent===undefined)delete process.env.YRG_TOURNAMENT;else process.env.YRG_TOURNAMENT=oldEvent;
 Date.now=realNow;
 mock.restore();
 for(const suffix of ["","-journal","-wal","-shm"])if(existsSync(file+suffix))unlinkSync(file+suffix);
 rmdirSync(dir);
}
