// Hold a successful pre-cutoff GET *after* the route has answered. A stale
// response must not restart either clock. A real extension must still work.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {mount,root,settle,sleep} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";

const original={YRG_TOURNAMENT:process.env.YRG_TOURNAMENT,YRG_OWNER_TWITCH_ID:process.env.YRG_OWNER_TWITCH_ID};
const mock=installTwitch();
const adminBundle=()=>buildSync({
  stdin:{contents:'import {createRoot} from "react-dom/client";import Admin from "./app/admin/page.tsx";createRoot(document.getElementById("root")).render(<Admin/>);',resolveDir:root,loader:"tsx"},
  platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,loader:{".css":"empty"},
  minify:true,define:{"process.env.NODE_ENV":'"production"'}
}).outputFiles[0].text;

async function check(admin,extend,reset){
  const kind=admin?"admin":"public",path=admin?"/api/admin":"/api/poll";
  const hold=Promise.withResolvers();
  let app,viewer,delay=false,snapshot,now=Date.now();
  try{
    app=await mount(kind,undefined,new Map(),{origin,bundle:admin?adminBundle():undefined,createClient(backend){
      const db=backend.fixture.db;
      db.function("unixepoch",{varargs:true},()=>now/1000);
      for(const name of ["tournament","manual","handoff"]){
        db.exec(readFileSync(new URL("../../db/"+name+".sql",import.meta.url),"utf8"));
      }
      viewer=mock.browser(backend);
      return {async request(url,options){
        const res=await viewer.request(url,options);
        if(delay&&url===path&&options.method==="GET"){
          snapshot=res;
          await hold.promise;
        }
        return res;
      }};
    }});
    const owner=await mock.login(app.backend,75001);
    viewer=admin?owner:await mock.login(app.backend,75002);
    const control=async(action,seconds,version)=>{
      const res=await owner.post("/api/admin",{action,seconds,match:0,version});
      const data=await res.json();
      assert.equal(res.status,200,data.error);
      return data.control;
    };
    // Main can show 00:00 while closing. Neither revision may restore a positive countdown.
    const timer=()=>{
      const label=app.d.querySelector('[role="timer"]')?.textContent;
      return label==="00:00"?undefined:label;
    };
    const locked=()=>{
      const control=admin?app.d.querySelector(".mc-tools button"):app.d.querySelector(".suggest");
      return !control||control.disabled;
    };
    const initial=await (await owner.get("/api/admin")).json();
    const started=await control("start",1,initial.control.version);
    await app.refresh();
    assert.equal(timer(),"00:01");
    assert(!locked());
    // The tab still knows the original ballot. Capture a reply with a new
    // token but the same deadline, and hold it until the old clock expires.
    let latest=started;
    if(reset){
      const res=await owner.post("/api/admin",{action:"resetVotes",match:0,confirm:"RESET OPEN",version:started.version});
      assert.equal(res.status,200);
      latest=(await res.json()).control;
      assert.notEqual(latest.event.ballot,started.event.ballot);
      assert.equal(latest.event.ends,started.event.ends);
    }
    delay=true;
    await app.refresh();
    assert(snapshot?.ok,kind+" GET did not succeed");
    const timestamp=snapshot.status===204?Number(snapshot.headers.get("X-YRG-Time")):(await snapshot.clone().json()).serverNow;
    assert.equal(timestamp,now);
    assert(timestamp<started.event.ends);
    if(reset){
      assert.equal(snapshot.status,200);
      const body=await snapshot.clone().json();
      assert.equal((admin?body.control:body).event.ballot,latest.event.ballot);
    }
    // Another tab can genuinely change the deadline before the cutoff.
    if(extend){
      now=started.event.ends-500;
      const extended=reset?await control("restart",undefined,latest.version):await control("adjust",120,latest.version);
      assert.equal(extended.event.ends,now+(reset?1000:120000));
    }
    now=started.event.ends;
    const current=await (await owner.get("/api/admin")).json();
    assert.equal(current.control.event.status,extend?"running":"waiting");
    const limit=performance.now()+2500;
    while(timer()&&performance.now()<limit)await settle();
    assert(!timer()&&locked(),kind+" did not lock at the old deadline");
    // Suppress further periodic reads while observing this one response.
    app.d.hidden=true;
    delay=false;
    hold.resolve();
    await sleep(100);
    const stale={timer:timer()??null,locked:locked()};
    app.d.hidden=false;
    await app.refresh();
    if(extend){
      assert.equal(timer(),reset?"00:01":"02:00",kind+" ignored a legitimate restart or extension");
      assert(!locked(),kind+" controls did not reopen after extension");
    }else{
      assert(!timer()&&locked(),kind+" failed to stay closed after a fresh GET");
    }
    assert.deepEqual(app.offline,[]);
    console.log(kind,reset?"after vote reset":"original ballot","delayed GET",snapshot.status,"after cutoff",stale,"after fresh GET",timer()??"closed");
    return {kind,extend,reset,...stale};
  }finally{
    hold.resolve();
    app?.dispose();
  }
}

try{
  Object.assign(process.env,{YRG_TOURNAMENT:"manual",YRG_OWNER_TWITCH_ID:"75001"});
  const results=[];
  for(const reset of [false,true])for(const extend of [false,true])for(const admin of [false,true])results.push(await check(admin,extend,reset));
  assert.equal(mock.calls.unexpected,0);
  assert.deepEqual(mock.issues,[]);
  assert.deepEqual(results.filter(row=>row.timer!==null||!row.locked),[],"A stale GET restored an expired timer or controls");
  console.log("PASS public and admin React clocks in a simulated DOM. Stale GETs stay closed across vote resets and real restarts or extensions reopen voting.");
}finally{
  mock.restore();
  for(const [key,value] of Object.entries(original)){
    if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
}
