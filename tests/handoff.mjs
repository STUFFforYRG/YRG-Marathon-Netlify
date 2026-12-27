// Real route handlers, the same signed-in sessions across the live clock switch.
// All HTTP, OAuth and SQLite traffic remains inside the local test fixture.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";
const sql=name=>readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8");
const mock=installTwitch(),app=openApp(":memory:"),db=app.fixture.db;
const originalNow=Date.now, start=Date.parse("2026-12-26T20:00:00-05:00");
let clock=start+2400000;
db.function("unixepoch",{varargs:true},()=>clock/1000);
Date.now=()=>clock;
const env={...process.env};
try{
 db.exec(sql("tournament"));
 db.prepare("INSERT INTO yrg26_schedule VALUES (1,?)").run(start);
 process.env.YRG_TOURNAMENT="2026-12-26";
 delete process.env.YRG_OWNER_TWITCH_ID;
 const owner=await mock.login(app,77111);
 const who=await (await owner.get("/api/admin")).json();
 assert.equal(who.me.id,"77111");
 assert.equal(who.role,"voter");assert(!who.control);
 const add={action:"add",name:"Outer Wilds",match:0};
 assert.equal((await owner.post("/api/poll",add)).status,200);
 const before=await owner.poll();
 db.exec(sql("manual"));db.exec(sql("manual"));
 process.env.YRG_TOURNAMENT="handoff";
 process.env.YRG_OWNER_TWITCH_ID=who.me.id;
 const staged=await (await owner.get("/api/admin")).json();
 assert.equal(staged.role,"owner");assert(!staged.control);
 assert.equal((await owner.post("/api/admin",{action:"start",match:0,seconds:60,version:1})).status,403);
 const second=await mock.login(app,77112);
 assert.equal((await second.post("/api/poll",{...add,name:"Balatro"})).status,200);
 const earlier=await owner.poll();
 assert.equal(earlier.games.length,2);
 assert.equal(earlier.event.ends,before.event.ends);
 assert(!earlier.event.manual);
 clock+=25000;
 // The switch is serialized before an old pending vote. That write must roll
 // back in full instead of changing a frozen tally or reopening voting.
 const save=app.db.batch;
 const third=await mock.login(app,77113);
 app.db.batch=async(...args)=>{
  app.db.batch=save;
  db.exec(sql("handoff"));
  return save(...args);
 };
 const delayed=await third.post("/api/poll",{...add,name:"Minecraft"});
 assert([409,503].includes(delayed.status));
 const changed=await owner.get("/api/poll",{"x-yrg-revision":earlier.revision});
 assert.equal(changed.status,200);
 const adopted=await changed.json();
 assert.equal(adopted.event.status,"running");
 assert.equal(adopted.event.ends,before.event.ends);
 assert.deepEqual(adopted.games,earlier.games);
 assert.equal(adopted.manage,true);
 assert.equal((await second.poll()).manage,false);
 assert.equal((await third.post("/api/poll",add)).status,409);
 assert.equal((await third.post("/api/poll",{...add,ballot:adopted.event.ballot})).status,200);
 const adjust={action:"adjust",match:0,seconds:120,version:1};
 const r=await owner.post("/api/admin",adjust);
 assert.equal(r.status,200);
 const dashboard=await r.json();
 assert.equal(dashboard.control.event.ends,clock+120000);
 const during=await owner.poll();
 assert.equal(during.event.ends,clock+120000);assert.equal(during.games[0].score,2);
 db.exec(sql("manual"));db.exec(sql("handoff"));
 process.env.YRG_TOURNAMENT="manual";
 const hardened=await owner.poll();
 assert.deepEqual(hardened.event,during.event);assert.deepEqual(hardened.games,during.games);
 clock+=120000;
 const expired=await owner.poll();
 assert.equal(expired.event.status,"waiting");assert.equal(expired.event.next,0);
 assert.equal((await third.post("/api/poll",{...add,action:"remove",ballot:during.event.ballot})).status,409);
 assert.equal(db.prepare("SELECT count(*) n FROM yrg26_votes").get().n,3);
 assert.equal(db.prepare("SELECT count(*) n FROM yrg_manual_audit").get().n,1);
 assert.equal(mock.calls.unexpected,0);
 console.log("PASS staged deployment: owner bootstrap, legacy ballot in progress, atomic switch under a delayed vote, manual control, strict mode and expiry.");
}finally{
 Date.now=originalNow;app.close();mock.restore();
 for(const k of ["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"])if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];
}
