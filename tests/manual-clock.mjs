// A short smoke test using the actual SQLite database clock. No stubbed time.
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {readFileSync} from "node:fs";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";
const app=openApp(":memory:"),mock=installTwitch(),old={...process.env};
const db=app.fixture.db;
try{
 for(const name of ["tournament","manual","handoff"])db.exec(readFileSync(new URL("../db/"+name+".sql",import.meta.url),"utf8"));
 process.env.YRG_TOURNAMENT="manual";process.env.YRG_OWNER_TWITCH_ID="865001";
 const owner=await mock.login(app,865001);
 const pre=await owner.poll();
 const res=await owner.post("/api/admin",{action:"start",version:1,match:0,seconds:2});
 assert.equal(res.status,200);
 const initial=await res.json(),e=initial.control.event;
 assert.equal(e.status,"running");
 assert(e.opens>=pre.serverNow&&e.opens<=initial.serverNow);
 assert.equal(e.ends-e.opens,2000);
 const v={action:"add",name:"Balatro",match:0,ballot:e.ballot};
 assert.equal((await owner.post("/api/poll",v)).status,200);
 const live=await owner.poll();
 assert.equal(live.games[0].score,1);
 await sleep(2200);
 const end=await owner.poll();
 assert(end.serverNow>=e.ends);
 assert.equal(end.event.status,"waiting");assert.equal(end.event.count,1);
 assert.equal((await owner.post("/api/poll",{...v,action:"remove"})).status,409);
 assert.equal((await owner.post("/api/admin",{action:"adjust",version:2,match:0,seconds:20})).status,409);
 assert.equal(db.prepare("SELECT count(*) n FROM yrg26_votes").get().n,1);
 console.log("PASS native SQLite clock. Two-second opening, automatic cutoff, preserved ballot, denied undo and expired adjustment.");
}finally{
 app.close();mock.restore();
 for(const k of ["YRG_TOURNAMENT","YRG_OWNER_TWITCH_ID"])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
}