// Offline regression. Uses the project mocks, no external accounts or database.
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {handle,mockEnv,openApp} from "./app.mjs";
import {connect} from "../db/libsql.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const mock=installTwitch(),app=openApp(":memory:"),db=app.fixture.db;
const warn=console.warn,logged=[];
const sha=s=>createHash("sha256").update(s).digest("hex");
const rnd=()=>randomBytes(32).toString("hex");
const loc=r=>r.headers.get("location");
const cb=mock.callback,who=mock.profile(78210);
const original=Date.now;
try{
 const sign=mock.browser(app);
 const state=await mock.start(sign);
 assert.equal(app.fixture.log.length,0);
 assert.match(state,/^v2[0-9]{13}[a-f0-9]{64}$/);
 const cookie=sign.cookie;
 const other=mock.browser(app);
 assert.equal(loc(await cb(other,state,who)),"/?auth=failed");
 assert.equal(loc(await cb(sign,state.slice(0,-1)+(state.endsWith("0")?"1":"0"),who)),"/?auth=failed");
 assert.equal(mock.calls.token,0);
 assert.equal(app.fixture.log.length,0);
 // Two independent clients holding the exact same login challenge race.
 function clone(){
  return mock.browser({handle:req=>{req.headers.set("cookie",cookie);return app.handle(req)}});
 }
 const race=await Promise.all([cb(clone(),state,who),cb(clone(),state,who)]);
 assert.deepEqual(race.map(loc).sort(),["/","/?auth=failed"]);
 assert.equal(mock.calls.token,1);
 assert.equal(db.prepare("SELECT count(*) n FROM auth_sessions").get().n,1);
 assert.equal(loc(await cb(clone(),state,who)),"/?auth=failed");
 assert.equal(mock.calls.token,1);
 // Old login challenges already issued when a deploy switches versions.
 for(const valid of [true,false]){
  const raw=rnd(),ticket=rnd(),u=mock.browser(app);
  u.cookies.set("yrg_login",{name:"yrg_login",value:raw,attrs:new Map([["path","/"]])});
  db.prepare("INSERT INTO auth_attempts VALUES(?,?,?)").run(sha(ticket),sha(raw),Date.now()+(valid?30_000:-1));
  assert.equal(loc(await cb(u,ticket,who)),valid?"/":"/?auth=failed");
  assert.equal(!!(await u.poll()).user,valid);
 }
 const frozen=Date.now();
 const exp=mock.browser(app);
 Date.now=()=>frozen;
 const ticket=await mock.start(exp);
 Date.now=()=>frozen+600000;
 assert.equal(loc(await cb(exp,ticket,who)),"/?auth=failed");
 Date.now=original;
 assert.equal(mock.calls.token,2);
 // A transport failure cannot bypass verification or be blindly retried.
 const env={...process.env,...mockEnv};
 let hits=0;
 const down=connect(mockEnv,async()=>{hits++;throw new DOMException("private-test","TimeoutError")});
 const failed=mock.browser({handle:req=>handle(req,env,down)});
 console.warn=(...v)=>logged.push(v.join(" "));
 const auth=await mock.start(failed);
 assert.equal(hits,0);
 assert.equal((await cb(failed,auth,who)).status,503);
 assert.equal(hits,1);assert.equal(mock.calls.token,2);
 assert.equal((await failed.get("/api/poll")).status,503);
 assert.equal(hits,2);
 assert.deepEqual(logged,["yrg-db timeout"]);
 assert.equal(db.prepare("SELECT count(*) n FROM auth_sessions").get().n,2);
 assert.deepEqual(mock.issues,[]);assert.equal(mock.calls.unexpected,0);
 console.log("PASS no database on start, cookie and MAC, duplicate callbacks, replay, legacy state, expiration, fail closed, no retry, redacted bounded warning.");
}finally{console.warn=warn;Date.now=original;app.close();mock.restore()}
