// Admin UI, route handlers and the local libSQL fixture. All Twitch identities,
// browser events and database time are simulated. No remote provider calls.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {mount,root,activate,typeValue,keypress} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";

const original={YRG_TOURNAMENT:process.env.YRG_TOURNAMENT,YRG_OWNER_TWITCH_ID:process.env.YRG_OWNER_TWITCH_ID};
const mock=installTwitch();
let current,app,now=Date.now();
const actions=[];
try{
 Object.assign(process.env,{YRG_TOURNAMENT:"manual",YRG_OWNER_TWITCH_ID:"32001"});
 const bundle=buildSync({
   stdin:{contents:'import {createRoot} from "react-dom/client";import Admin from "./app/admin/page.tsx";createRoot(document.getElementById("root")).render(<Admin/>);',resolveDir:root,loader:"tsx"},
   platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,loader:{".css":"empty"},
   minify:true,define:{"process.env.NODE_ENV":'"production"'}
 }).outputFiles[0].text;
 app=await mount("admin",undefined,new Map(),{bundle,origin,
   createClient(backend){
     const db=backend.fixture.db;
     db.function("unixepoch",{varargs:true},()=>now/1000);
     for(const name of ["tournament","manual","handoff"]){
       db.exec(readFileSync(new URL("../../db/"+name+".sql",import.meta.url),"utf8"));
     }
     current=mock.browser(backend);
     return {async request(url,options){
       const result=await current.request(url,options);
       if(options.method==="POST")actions.push([JSON.parse(options.body).action,result.status]);
       return result;
     }};
   }
 });
 const find=selector=>app.d.querySelector(selector);
 const get=selector=>{const n=find(selector);assert(n,"Missing "+selector);return n};
 const button=label=>{
   const node=app.d.querySelectorAll("button").find(b=>b.textContent.trim()===label);
   assert(node,"Missing button "+label);return node;
 };
 async function as(who){current=who;await app.refresh()}
 const state=async()=>await (await current.get("/api/admin")).json();
 assert.equal(get(".mc-twitch").getAttribute("href"),"/api/auth/twitch?return=admin");
 assert(!find(".mc-main"));
 const owner=await mock.login(app.backend,32001,{name:"SameLabel"});
 const voter=await mock.login(app.backend,32002,{name:"SameLabel"});
 await as(voter);
 assert.equal(get(".mc-profile b").textContent,"32002");
 assert(!find(".mc-access, .mc-main"));
 await as(owner);
 const lookup=get(".mc-search input");
 await typeValue(lookup,"32001");assert(button("Find account").disabled);
 await typeValue(lookup,"32099");await activate(button("Find account"));
 assert.match(get(".mc-access").textContent,/No matching sign-in/);
 await typeValue(lookup,"32002");await keypress(lookup,"Enter");
 assert.equal(get(".mc-result b").textContent,"32002");
 await activate(button("Grant admin access"));
 assert.equal(get(".mc-member b").textContent,"32002");
 await as(voter);
 assert(!find(".mc-access"));assert(find(".mc-main"));
 assert.equal((await state()).role,"admin");
 const draft=get(".mc-round input");
 await typeValue(draft,"2");
 await app.refresh();
 assert.equal(get(".mc-round input").value,"2");
 await activate(button("Save defaults"),"Enter");
 assert.equal((await state()).control.plan.defaults[0],120);
 await activate(get(".mc-slot button"));
 await typeValue(get(".mc-inline input"),"3");
 await activate(button("Save timer")," ");
 assert.equal((await state()).control.plan.overrides[1],180);
 await activate(get(".mc-slot button"));
 await activate(button("Use default · 02:00"),"Enter");
 assert.equal((await state()).control.plan.overrides[1],undefined);
 assert.equal(get(".mc-editor input").value,"");assert(button("Start open voting").disabled);
 assert(!find("[role=timer]"));
 await typeValue(get(".mc-editor input"),"0");assert(button("Start open voting").disabled);
 await typeValue(get(".mc-editor input"),"1");await activate(button("Start open voting"),"Enter");
 assert.equal(get(".mc-count").textContent,"01:00");
 await activate(button("Adjust timer"));
 await typeValue(get(".mc-editor input"),"4");
 await activate(button("Set time left")," ");
 assert.equal((await state()).control.event.ends,now+240000);
 await activate(button("End voting early"));await keypress(button("Cancel"),"Escape");
 assert(!find(".mc-main .mc-confirm p"));assert.equal((await state()).control.event.match,0);
 assert(app.d.activeElement===button("End voting early"),"Escape returns focus to the close action");
 await activate(button("End voting early"));await activate(button("End now"));
 assert(button("Reopen voting").disabled);assert(!find("[role=timer]"));
 await typeValue(get(".mc-editor input"),"60");
 await activate(button("Reopen voting"));
 const games=JSON.parse(readFileSync(new URL("../../poll/steam.json",import.meta.url),"utf8")).slice(0,16);
 const ticket=(await state()).control.event.ballot;
 for(const [i,[steamId,name]] of games.entries()){
   const visitor=await mock.login(app.backend,40000+i);
   const response=await visitor.post("/api/poll",{action:"add",name,steamId,match:0,ballot:ticket});
   assert.equal(response.status,200);
 }
 await activate(button("End voting early"));await activate(button("End now"),"Enter");
 await activate(button("Start tournament · Battle 1")," ");
 assert.equal(get(".mc-count").textContent,"02:00");
 now+=120000;await app.refresh();
 assert.equal(get(".mc-state").textContent,"Waiting");
 assert(button("Start battle 2"));assert(!find(".mc-count"));
 await as(owner);await activate(button("Revoke"));await activate(button("Revoke access"),"Enter");
 await as(voter);assert(!find(".mc-access, .mc-main"));assert.equal((await state()).role,"voter");
 assert.deepEqual(actions.map(([name])=>name),["grant","defaults","override","override","start","adjust","close","start","close","start","revoke"]);
 assert(actions.every(([,status])=>status===200));
 assert.equal(app.offline.length,0);assert.equal(mock.calls.unexpected,0);
 console.log("PASS admin page in simulated DOM. Guest and voter gates, verified ID lookup, grant, defaults, overrides, open, adjust, close, reopen, battle, wait, revoke.");
}finally{
 app?.dispose();mock.restore();
 for(const [key,value] of Object.entries(original)){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
}
