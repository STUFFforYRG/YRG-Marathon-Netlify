// Run after building Next. Serve the actual production build only on loopback.
// Fake both upstream services in-process and fail closed on all other fetches.
import assert from "node:assert/strict";
import {createServer,request} from "node:http";
import {once} from "node:events";
import {readFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {installTwitch,origin} from "./twitch-fixture.mjs";
import {createFixture} from "./netlify-fixture.mjs";
import {applySchema} from "../scripts/schema.mjs";
import {applyTournament} from "../scripts/tournament.mjs";
import {connect} from "../db/libsql.mjs";

const dir=join(import.meta.dirname,"..");
assert(existsSync(join(dir,".next/BUILD_ID")),"Build with npm run build first");
delete process.env.YRG_FINAL_FOUR;
const manual=process.argv.includes("--manual")||process.argv.includes("--four");
const tournament=process.argv.includes("--tournament");
// A late launch on Dec 26 at 8:07 PM Eastern leaves 173 minutes for battles.
const openAt=Date.parse("2026-12-26T20:07:00-05:00");
const startAt=openAt+3600000;
const deadline=Date.parse("2026-12-27T05:00:00Z");
let eventClock=openAt-1;
Object.assign(process.env,{
 NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",PUBLIC_ORIGIN:origin,
 YRG_OWNER_TWITCH_ID:manual?"99001":"",
 YRG_TOURNAMENT:manual?"manual":tournament?"2026-12-26":"",
 TURSO_DATABASE_URL:"libsql://poll-test.turso.io",TURSO_AUTH_TOKEN:"fake-test-token"
});
const fixture=createFixture(":memory:");
const mock=installTwitch();
const fakeProvider=globalThis.fetch;
const database="https://poll-test.turso.io/v2/pipeline";
globalThis.fetch=async function(input,init){
 const dest=new Request(input,init);
 if(dest.url===database)return fixture.fetch(dest);
 return fakeProvider(dest);
};
await applySchema(connect(process.env,fixture.fetch));
if(tournament||manual){
 if(manual)eventClock=Date.now();
 // Change only the fixture's SQL clock. OAuth and the Next server keep real time.
 fixture.db.function("unixepoch",{varargs:true},()=>eventClock/1000);
 await applyTournament(connect(process.env,fixture.fetch));
 if(manual)for(const name of ["manual","handoff"])fixture.db.exec(readFileSync(join(dir,"db",name+".sql"),"utf8"));
}
let server,app;
const stats={routes:5,staticFiles:0,requests:0,logins:0};
const cookiePairs=[];
const wire={
 async handle(req) {
  const url=new URL(req.url);
  assert.equal(url.origin,origin);
  const body=req.method==="POST"?Buffer.from(await req.arrayBuffer()):null;
  stats.requests++;
  return new Promise((resolve,reject)=>{
   const call=request({hostname:"127.0.0.1",port:server.address().port,path:url.pathname+url.search,
    method:req.method,headers:{...Object.fromEntries(req.headers),host:req.headers.get("host")||url.host}},response=>{
    const chunks=[];
    response.on("data",chunk=>chunks.push(chunk));
    response.on("error",reject);
    response.on("end",()=>{
     const headers=new Headers();
     for(const [key,values] of Object.entries(response.headersDistinct))
       for(const value of values)headers.append(key,value);
     if(headers.has("set-cookie"))cookiePairs.push(response.headersDistinct["set-cookie"]);
     const data=req.method==="HEAD"||[204,304].includes(response.statusCode)?null:Buffer.concat(chunks);
     resolve(new Response(data,{status:response.statusCode,headers}));
    });
   });
   call.on("error",reject);
   call.end(body);
  });
 }
};
async function checkManual(guest,alice,other,bob){
 const path="/api/admin";
 const own=async(c,suffix="")=>{
  const res=await c.get(path+suffix);
  assert.equal(res.status,200);
  assert.match(res.headers.get("cache-control"),/no-store/);
  return res.json();
 };
 const post=async(c,body,version)=>{
  const res=await c.post(path,{version,...body});
  const data=await res.json();
  assert.equal(res.status,200,data.error);
  return data.control;
 };
 const page=await guest.get("/admin");
 assert.equal(page.status,200);
 const html=await page.text();
 assert.match(page.headers.get("x-frame-options"),/DENY/);
 const assets=[...new Set([...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(m=>m[1]))];
 let body=html;
 for(const file of assets){
  const res=await guest.get(file);
  assert.equal(res.status,200);
  body+=await res.text();
 }
 for(const key of ["TWITCH_CLIENT_SECRET","TURSO_AUTH_TOKEN","YRG_OWNER_TWITCH_ID","offlinefakesecret","fake-test-token","yrg_manual_audit"])assert(!body.includes(key));
 assert(body.includes("Manage admins"));
 stats.routes++;stats.staticFiles+=assets.length;
 const returned=mock.browser(wire);
 const first=await returned.get("/api/auth/twitch?return=admin");
 const state=new URL(first.headers.get("location")).searchParams.get("state");
 const callback=await mock.callback(returned,state,mock.profile(99003));
 assert.equal(new URL(callback.headers.get("location"),origin).pathname,"/admin");
 assert.equal((await own(returned)).role,"voter");
 assert.equal((await own(guest)).role,"guest");
 assert.equal((await own(alice)).role,"owner");
 assert.equal((await own(bob)).role,"voter");
 assert.equal((await own(alice,"?account=99002")).control.candidate.id,"99002");
 assert.equal((await bob.get(path+"?account=99001")).status,403);
 assert.equal((await guest.post(path,{action:"grant",id:"99002",version:1})).status,401);
 assert.equal((await bob.post(path,{action:"grant",id:"99002",version:1})).status,403);
 let ctl=await post(alice,{action:"grant",id:"99002"},1);
 assert.equal((await own(bob)).role,"admin");
 assert.equal((await bob.post(path,{action:"grant",id:"99003",version:ctl.version})).status,403);
 ctl=await post(bob,{action:"defaults",seconds:[30,40,50,60]},ctl.version);
 ctl=await post(alice,{action:"override",match:1,seconds:20},ctl.version);
 const start={action:"start",match:0,seconds:180,version:ctl.version};
 const duel=await Promise.all([alice.post(path,start),bob.post(path,start)]);
 assert.deepEqual(duel.map(x=>x.status).sort(),[200,409]);
 ctl=(await own(alice)).control;
 assert.equal(ctl.event.status,"running");
 ctl=await post(bob,{action:"adjust",match:0,seconds:120},ctl.version);
 assert.equal(ctl.event.ends,eventClock+120000);
 const entries=JSON.parse(readFileSync(join(dir,"poll/steam.json"),"utf8")).slice(0,16);
 const people=[];
 const cast=(c,e,g,action="add")=>c.post("/api/poll",{action,match:e.match,ballot:e.ballot,name:g.name,key:g.key,steamId:g.steamId});
 for(const [i,[steamId,name]] of entries.entries()){
  const person=i?await mock.login(wire,99010+i):alice;
  people.push(person);
  assert.equal((await cast(person,ctl.event,{steamId,name})).status,200);
  eventClock+=250;
 }
 const live=await other.poll();
 assert.equal(live.games.length,16);
 assert.equal((await cast(other,ctl.event,live.games[1])).status,409);
 // The admin can restart the original 180 seconds after an adjustment.
 assert.equal(ctl.restartSeconds,180);
 ctl=await post(bob,{action:"restart",match:0},ctl.version);
 assert.equal(ctl.event.ends,eventClock+180000);
 assert.deepEqual((await other.poll()).games,live.games);
 const opening=ctl.event;
 const reset={action:"resetVotes",match:0,confirm:"RESET OPEN",version:ctl.version};
 const race=await Promise.all([alice.post(path,reset),bob.post(path,reset)]);
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 ctl=(await own(alice)).control;
 assert.equal(ctl.event.ends,opening.ends);
 assert.notEqual(ctl.event.ballot,opening.ballot);
 const empty=await other.poll();
 assert.deepEqual([empty.games,empty.event.seeds,empty.event.count],[[],[],0]);
 assert.equal((await cast(other,opening,live.games[0])).status,409);
 assert.equal((await cast(other,ctl.event,live.games[0])).status,200);
 assert.equal((await guest.poll()).games.length,1);
 for(let i=1;i<16;i++)assert.equal((await cast(people[i],ctl.event,live.games[i])).status,200);
 assert.deepEqual((await guest.poll()).event.seeds,opening.seeds);
 eventClock=ctl.event.ends;
 const closed=await guest.poll();
 assert.equal(closed.event.next,1);
 assert.equal((await cast(alice,ctl.event,live.games[0],"remove")).status,409);
 ctl=await post(other,{action:"revoke",id:"99002"},ctl.version);
 assert.equal((await own(bob)).role,"voter");
 assert.equal((await bob.post(path,{action:"start",match:1,seconds:20,version:ctl.version})).status,403);
 for(let id=1;id<=15;id++){
  eventClock+=5000;
  const ready=await guest.poll();
  assert.equal(ready.event.status,"waiting");
  assert.equal(ready.event.next,id);
  const seconds=ctl.plan.overrides[id]??ctl.plan.defaults[id<=8?0:id<=12?1:id<=14?2:3];
  const command={action:"start",match:id,seconds,version:ctl.version};
  ctl=await post(alice,command,ctl.version);
  assert.equal((await other.post(path,command)).status,409);
  const e=ctl.event, b=e.battles[id-1];
  assert.equal(e.match,id);
  assert.equal(e.ends,eventClock+seconds*1000);
  assert.equal((await cast(bob,e,b.right)).status,200);
  if(id===1){
   assert.equal((await cast(bob,e,b.right,"remove")).status,200);
   assert.equal((await cast(bob,e,b.right)).status,200);
  }
  // Exercise the real HTTP route on each round boundary, including the final.
  if([1,9,13,15].includes(id)){
   const cmd={action:"resetVotes",match:id,confirm:"RESET BATTLE "+id};
   assert.equal((await bob.post(path,{...cmd,version:ctl.version})).status,403);
   assert.equal((await alice.post(path,{...cmd,version:ctl.version,confirm:"RESET OPEN"})).status,400);
   eventClock+=1000;
   ctl=await post(alice,{action:"restart",match:id},ctl.version);
   assert.equal(ctl.event.ends,eventClock+seconds*1000);
   assert((await bob.poll()).games[1].mine);
   ctl=await post(alice,cmd,ctl.version);
   assert.equal(ctl.event.ends,eventClock+seconds*1000);
   assert.deepEqual(ctl.event.seeds,e.seeds);
   assert.deepEqual(ctl.event.battles.slice(0,id-1),e.battles.slice(0,id-1));
   assert((await bob.poll()).games.every(g=>!g.score&&!g.mine&&!g.avatars.length));
   assert.equal((await cast(bob,e,b.left)).status,409);
   assert.equal((await cast(bob,ctl.event,b.right)).status,200);
  }
  const fresh=await bob.poll();
  assert.equal(fresh.games[1].mine,true);
  assert.equal(fresh.games[1].avatars[0],bob.profile.avatar);
  eventClock=ctl.event.ends;
  const res=await guest.get("/api/poll",{"x-yrg-revision":fresh.revision});
  const done=await res.json();
  assert.equal(done.event.status,id<15?"waiting":"finished");
  assert.equal(done.event.battles[id-1].winner.key,b.right.key);
  assert.equal((await cast(bob,e,b.right,"remove")).status,409);
  if(id===15)assert.equal(done.event.champion.key,b.right.key);
 }
 if(process.argv.includes("--four")){
  // Check the same HTTP handlers and rendered assets across a mode switch.
  const prior=await alice.poll();
  assert.equal(prior.event.status,"finished");
  const original=JSON.stringify(prior.event);
  const before=stats.requests;
  const db=fixture.db;
  db.exec(readFileSync(join(dir,"db","final-four.sql"),"utf8"));
  process.env.YRG_FINAL_FOUR="1";
  const read=async c=>(await own(c)).control;
  let f=await read(alice);
  assert.equal(f.event.finalFour.paired,false);
  const act=async (c,cmd)=>f=await post(c,{event:"final-four",...cmd},f.version);
  const deny=async(c,cmd,code)=>assert.equal((await c.post(path,{version:f.version,event:"final-four",...cmd})).status,code);
  const draw={action:"pair",keys:[3,1,0,2].map(i=>f.event.seeds[i].key)};
  await deny(bob,draw,403);
  await act(alice,draw);
  assert.equal((await alice.post(path,{action:"resetBattle",match:15,status:"finished",confirm:"REMATCH 15",version:f.accessVersion})).status,409);
  const unseen=await guest.poll();
  assert.equal((await guest.get("/api/poll",{"x-yrg-revision":unseen.revision})).status,204);
  assert.equal((await guest.get("/api/poll?event=original",{"x-yrg-revision":unseen.revision})).status,200);
  for(const match of [1,2,3]){
   assert.equal(f.event.next,match);
   await act(alice,{action:"start",match,seconds:32});
   let e=f.event,b=e.battles[match-1];
   assert.equal((await cast(guest,e,b.left)).status,401);
   const votes=await Promise.all([cast(alice,e,b.right),cast(other,e,b.left)]);
   assert.deepEqual(votes.map(r=>r.status).sort(),[200,409]);
   const mine=(await other.poll()).games.find(g=>g.mine);
   assert.equal((await cast(alice,e,mine,"remove")).status,200);
   assert.equal((await cast(bob,e,b.left)).status,200);
   if(match===1){
    assert.equal((await cast(alice,e,b.right)).status,200);
    await act(alice,{action:"close",match});
    const decided=f.event.battles[0];
    assert.deepEqual(decided.votes,[1,1]);
    assert.equal(decided.winner.seed,2);
    assert.equal(f.event.next,2);
    assert.equal(f.event.ends,0);
    await deny(alice,{action:"tiebreak",match,seconds:10},400);
    await deny(alice,{action:"start",match,seconds:10},409);
    assert.equal((await cast(other,e,b.right)).status,409);
    await act(alice,{action:"resetBattle",match,status:"waiting",confirm:"REMATCH 1"});
    assert.equal(f.event.next,1);
    assert.equal(f.event.battles[0].winner,null);
    await act(alice,{action:"start",match,seconds:10});
    assert.equal((await cast(other,e,b.left)).status,409);
    // The replay expires scoreless. Arkham (#2) again beats Skyrim (#10).
   }
   if(match===3)assert.equal((await cast(alice,e,b.right)).status,200);
   const current=await guest.poll();
   eventClock=f.event.ends;
   const closed=await guest.get("/api/poll",{"x-yrg-revision":current.revision});
   assert.equal(closed.status,200);
   const result=(await closed.json()).event.battles[match-1];
   assert.deepEqual(result.votes,match===1?[0,0]:match===2?[1,0]:[1,1]);
   assert.equal(result.tie,match!==2);
   assert.equal(result.winner.seed,match===2?5:2);
   f=await read(alice);
   assert.equal(f.event.status,match===3?"finished":"waiting");
   assert.equal(f.event.ends,0);
  }
  assert.equal(f.event.champion.key,draw.keys[1]);
  const {archived,...old}=(await (await guest.get("/api/poll?event=original")).json()).event;
  assert.equal(archived,true);
  assert.equal(JSON.stringify(old),original);
  delete process.env.YRG_FINAL_FOUR;
  assert.equal(JSON.stringify((await guest.poll()).event),original);
  Object.assign(stats,{finalFour:true,extraRequests:stats.requests-before,archived:true,higherSeedOnTies:true,resetAfterTie:true});
 }
 assert.equal(mock.calls.unexpected,0);
 assert.equal(mock.issues.length,0);
 Object.assign(stats,{manual:true,adminRoute:true,verifiedReturn:true,logins:mock.calls.token,
  grantRevoke:true,concurrentStarts:true,restartAndReset:[0,1,9,13,15],explicitBattles:15,automaticStarts:0});
}
async function checkTournament(guest,alice,other,bob){
 const path="/api/poll";
 const cast=(who,match,game,action="add")=>who.post(path,{action,match,name:game.name,key:game.key,steamId:game.steamId});
 async function refresh(previous,match){
  const res=await guest.get(path,{"x-yrg-revision":previous.revision});
  assert.equal(res.status,200,"New match must invalidate a browser's old revision");
  const current=await res.json();
  assert.equal(current.serverNow,eventClock);
  assert.equal(current.event.match,match);
  assert.notEqual(current.revision,previous.revision);
  const quiet=await guest.get(path,{"x-yrg-revision":current.revision});
  assert.equal(quiet.status,204);
  assert.equal(quiet.headers.get("x-yrg-time"),String(eventClock));
  return current;
 }
 const standby=await guest.poll();
 assert.equal(standby.event.phase,"standby");
 assert.equal(standby.event.match,-2);
 assert.equal((await cast(alice,0,{name:"Outer Wilds"})).status,409);
 fixture.db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(openAt);
 const pre=await refresh(standby,-1);
 assert.equal(pre.event.phase,"before");
 assert.equal(pre.event.ends,openAt);
 assert.equal(pre.event.opens,openAt);
 assert.equal((await cast(alice,0,{name:"Outer Wilds"})).status,409);
 eventClock=openAt;
 const opening=await refresh(pre,0);
 assert.equal(opening.event.phase,"open");
 assert.equal(opening.event.opens,openAt);
 assert.equal(opening.event.ends,startAt);
 assert.equal(opening.event.ends-opening.event.opens,3600000);
 assert.equal(opening.games.length,0);
 const entries=JSON.parse(readFileSync(join(dir,"poll/steam.json"),"utf8")).slice(0,16);
 for(const [i,[steamId,name]] of entries.entries()){
  const owner=i===0?alice:i===1?bob:await mock.login(wire,99700+i);
  const res=await cast(owner,0,{steamId,name});
  assert.equal(res.status,200,name);
  assert.equal((await res.json()).games.length,i+1);
  eventClock+=1000;
 }
 eventClock=startAt-1;
 let prior=await guest.poll();
 assert.equal(prior.event.phase,"open");
 assert.equal(prior.event.ends,startAt);
 assert.equal(prior.games.length,16);
 const seeds=prior.games.map(g=>g.key);
 const schedule=prior.event.battles.map(({id,start,end})=>({id,start,end}));
 assert.equal(schedule.length,15);
 assert.equal(new Set(schedule.map(b=>b.start)).size,15);
 let weight=0;
 for(let id=1;id<=15;id++){
  eventClock=prior.event.ends;
  const round=await refresh(prior,id);
  const battle=round.event.battles[id-1];
  assert.equal(round.event.phase,"battle");
  assert.equal(battle.id,id);
  assert.equal(battle.start,eventClock);
  assert.deepEqual(schedule[id-1],{id,start:battle.start,end:battle.end});
  assert(battle.end>battle.start);
  const share=id<=12?15:id<=14?20:35;
  weight+=share;
  assert(Math.abs(battle.end-battle.start-(deadline-startAt)*share/255)<=1000);
  assert(Math.abs(battle.end-(startAt+(deadline-startAt)*weight/255))<=1000);
  assert.equal(round.event.ends,battle.end);
  assert.deepEqual(round.event.seeds.map(s=>s.key),seeds);
  assert.deepEqual(round.games.map(g=>g.key),[battle.left.key,battle.right.key]);
  assert(round.games.every(g=>g.score===0&&g.avatars.length===0));
  assert.equal((await cast(alice,id-1,battle.left)).status,409);
  if(id===1||id===15){
   assert.equal((await cast(alice,id,{name:"Not in this matchup"})).status,409);
   assert.equal((await cast(alice,id,battle.left)).status,200);
   assert.equal((await cast(other,id,battle.right)).status,409);
   assert.equal((await cast(other,id,battle.left,"remove")).status,200);
  }
  eventClock=battle.end-1;
  assert.equal((await cast(alice,id,battle.right)).status,200);
  prior=await guest.poll();
  assert.equal(prior.serverNow,eventClock);
  assert.equal(prior.event.match,id);
  assert.equal(prior.event.ends,battle.end);
  assert.deepEqual(prior.games[1].avatars,[alice.profile.avatar]);
  assert.equal(prior.event.battles[id-1].winner,null);
 }
 assert.equal(prior.event.ends,deadline);
 eventClock=deadline;
 const final=await refresh(prior,16);
 assert.equal(final.event.phase,"finished");
 assert.equal(final.event.champion.key,prior.games[1].key);
 assert.equal((await cast(other,15,prior.games[1],"remove")).status,409);
 assert.equal((await cast(bob,15,prior.games[0])).status,409);
 assert.deepEqual((await guest.poll()).event,final.event);
 assert.equal((await alice.post("/api/auth/logout")).status,200);
 assert.equal((await alice.poll()).user,null);
 assert.equal(mock.issues.length,0);
 assert.equal(mock.calls.unexpected,0);
 Object.assign(stats,{logins:mock.calls.token,tournament:true,standby:true,qualifiers:16,battles:15,
  openedAt:new Date(openAt).toISOString(),openMinutes:(startAt-openAt)/60000,battleMinutes:(deadline-startAt)/60000,
  closedAt:new Date(deadline).toISOString(),champion:final.event.champion.name});
}
try{
 const next=(await import("next")).default;
 app=next({dev:false,dir,hostname:"localhost",port:4788});
 await app.prepare();
 const handler=app.getRequestHandler();
 server=createServer((req,res)=>handler(req,res));
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const guest=mock.browser(wire);
 const root=await guest.get("/");
 assert.equal(root.status,200);
 const html=await root.text();
 assert(html.includes("YRG")&&html.includes("Marathon")&&html.includes("Leaderboard"));
 assert(!html.includes("data-game="));
 const assetPaths=[...new Set([...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(x=>x[1]))];
 assert(assetPaths.length>1);
 let css="",js="";
 for(const path of [...assetPaths,"/yrg.png","/geist.woff2","/avatar.svg","/art/outerwilds.jpg"]){
  const res=await guest.get(path);
  assert.equal(res.status,200,path);
  const data=Buffer.from(await res.arrayBuffer());
  assert(data.length>50);
  if(path.includes(".css"))css+=data.toString();
  if(path.includes(".js"))js+=data.toString();
  stats.staticFiles++;
 }
 assert(css.includes("voter-strip")&&css.includes("voter-scroll")&&css.includes("prefers-reduced-motion"));
 assert(js.includes("data-avatar")&&js.includes("/api/auth/twitch"));
 for(const secret of ["TWITCH_CLIENT_SECRET","TURSO_AUTH_TOKEN","offlinefakesecret","fake-test-token","yrg-account-preview","demo-account"])assert(!(html+js).includes(secret),secret);
 const poll=await guest.get("/api/poll");
 assert.equal(poll.status,200);
 assert.match(poll.headers.get("cache-control"),/no-store/);
 assert.match(poll.headers.get("netlify-cdn-cache-control"),/no-store/);
 const first=await poll.json();
 assert.deepEqual(first.games,[]);
 if(tournament){
  assert.equal(first.event.phase,"standby");
  assert.equal(first.event.match,-2);
 }
 for(const path of ["/api/auth/twitch","/api/auth/twitch/callback"]){
  const head=await guest.request(path,{method:"HEAD"});
  assert.equal(head.status,405);assert(!head.headers.has("set-cookie"));
 }
 assert.equal((await guest.post("/api/poll",{action:"add",name:"Balatro"})).status,401);
 const result=await guest.get("/api/search?offline=1&q=Stardew%20Valley");
 assert.equal((await result.json()).games[0].steamId,413150);
 const alice=await mock.login(wire,99001);
 assert.equal(cookiePairs[0].length,1);
 assert.equal(cookiePairs[1].length,2,"Callback must clear login cookie and set session separately");
 const other=await mock.login(wire,99001);
 const bob=await mock.login(wire,99002);
 if(manual){await checkManual(guest,alice,other,bob)}else if(tournament){
  await checkTournament(guest,alice,other,bob);
 }else{
 const cast=(who,name,action="add")=>who.post("/api/poll",{action,name});
 assert.equal((await cast(alice,"Outer Wilds")).status,200);
 assert.equal((await cast(other,"Balatro")).status,409);
 assert.equal((await cast(bob,"outerwilds")).status,200);
 assert.equal((await other.poll()).games[0].mine,true);
 const both=await guest.poll();
 assert.equal(both.games.length,1);
 assert.deepEqual(both.games[0].avatars.toSorted(),[alice.profile.avatar,bob.profile.avatar].sort());
 const quiet=await guest.get("/api/poll",{"x-yrg-revision":both.revision});
 assert.equal(quiet.status,204);
 assert.equal((await other.get("/api/poll",{"x-yrg-revision":both.revision})).status,200);
 assert.equal((await cast(other,"Outer Wilds","remove")).status,200);
 assert.equal((await cast(alice,"Balatro")).status,200);
 const moved=await guest.get("/api/poll",{"x-yrg-revision":both.revision});
 assert.equal(moved.status,200);
 const games=(await moved.json()).games;
 assert.deepEqual(games.find(x=>x.name==="Balatro").avatars,[alice.profile.avatar]);
 assert.deepEqual(games.find(x=>x.name==="Outer Wilds").avatars,[bob.profile.avatar]);
 const out=await alice.post("/api/auth/logout");
 assert.equal(out.status,200);
 assert.equal(cookiePairs.at(-1).length,2);
 assert.equal((await alice.poll()).user,null);
 assert.equal((await other.poll()).user.name,other.profile.name);
 const catalog=JSON.parse(readFileSync(join(dir,"poll/steam.json"),"utf8"));
 let nextId=99003,count=games.length;
 const ids=new Set(games.map(x=>x.steamId));
 for(const [id] of catalog){
  if(count>=125)break;
  if(ids.has(id)||id===480)continue;
  const res=await guest.get("/api/search?offline=1&q=appid:"+id);
  const game=(await res.json()).games[0];
  if(!game||game.steamId!==id)continue;
  const owner=await mock.login(wire,nextId++);
  const vote=await owner.post("/api/poll",{action:"add",name:game.name,steamId:id,art:game.art});
  assert.equal(vote.status,200);
  const after=await vote.json();
  assert.equal(after.games.length,++count);
  assert.equal(after.games.filter(g=>g.mine).length,1);
  ids.add(id);
 }
 const full=await guest.poll();
 assert.equal(full.games.length,125);
 assert.equal(full.games.flatMap(g=>g.avatars).length,125);
 const last=full.games.at(-1);
 const extra=await mock.login(wire,99505);
 const up=await cast(extra,last.name);
 assert.equal((await up.json()).games[0].key,last.key);
 const down=await cast(extra,last.name,"remove");
 assert.deepEqual((await down.json()).games.map(g=>g.key),full.games.map(g=>g.key));
 assert.equal(mock.issues.length,0);
 assert.equal(mock.calls.unexpected,0);
 stats.logins=mock.calls.token;
 stats.games=full.games.length;
 stats.fullBodyBytes=Buffer.byteLength(JSON.stringify(full));
 stats.quietBodyBytes=(await quiet.arrayBuffer()).byteLength;
 stats.rankMovement=[125,1,125];
 if(process.argv.includes("--load")){
  // Read-only traffic on a stable 125-game board. No HTTP traffic leaves loopback.
  const people=[guest,other,bob,extra];
  const revisions=await Promise.all(people.map(async person=>(await person.poll()).revision));
  const times=[];
  const reads={full:0,idle:0,bytes:0};
  async function one(i,timed){
   const n=i%people.length;
   const idle=Math.floor(i/4)%2===0;
   const start=performance.now();
   const result=await people[n].get("/api/poll",idle?{"x-yrg-revision":revisions[n]}:{});
   assert.equal(result.status,idle?204:200);
   const body=await result.text();
   if(idle)assert(!body);else{
    const data=JSON.parse(body);
    assert.equal(data.games.length,125);
    assert.equal(data.revision,revisions[n]);
    assert.equal(data.games.filter(g=>g.mine).length,n===1||n===2?1:0);
   }
   if(timed){
    times.push(performance.now()-start);
    reads[idle?"idle":"full"]++;reads.bytes+=Buffer.byteLength(body);
   }
  }
  for(let i=0;i<32;i++)await one(i,false);
  const start=performance.now();
  await Promise.all(Array.from({length:8},async (_,i)=>{
   for(let j=0;j<125;j++)await one(i+j*8,true);
  }));
  const ms=performance.now()-start;
  times.sort((a,b)=>a-b);
  const fixed=n=>Number(n.toFixed(2));
  stats.load={...reads,timed:times.length,concurrency:8,ms:fixed(ms),requestsPerSecond:fixed(times.length*1000/ms),
   medianMs:fixed(times[499]),p95ms:fixed(times[949]),p99ms:fixed(times[989]),errors:0};
 }
 }
 console.log(JSON.stringify({passed:true,...stats,remoteRequests:0},null,2));
}finally{
 if(server?.listening)await new Promise(resolve=>server.close(resolve));
 await app?.close();fixture.close();mock.restore();
}
