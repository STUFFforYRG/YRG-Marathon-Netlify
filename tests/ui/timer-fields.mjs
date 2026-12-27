// Admin UI, route handlers and the local libSQL fixture. All Twitch identities,
// browser events and database time are simulated. No remote provider calls.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {mount,root,activate,typeValue,keypress,tab} from "./component-dom.mjs";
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

 const d=app.d,all=s=>d.querySelectorAll(s);
 const editor=()=>all(".mc-editor input");
 const lookup=get(".mc-search input");
 const firstRound=()=>all(".mc-round input").slice(0,2);
 const msg=field=>d.getElementById(field.getAttribute("aria-describedby"));
 const focusIs=node=>assert(d.activeElement===node,"Wrong focus. Expected "+node.tagName+" "+node.id+", got "+d.activeElement?.id);
 function check(field,re){
   assert.equal(field.getAttribute("aria-invalid"),"true");
   const node=msg(field);
   assert(node,"Field must describe its own error");
   assert.equal(node.getAttribute("aria-live"),"polite");
   assert.match(node.textContent,re);
 }
 const run=async btn=>activate(button(btn),"Enter");
 const posted=()=>actions.length;
 const disabled=label=>assert(button(label).disabled,label+" should be disabled");
 const enabled=label=>assert(!button(label).disabled,label+" should be enabled");
 const start="Start timer",range=/seconds from 0 to 59/i,whole=/whole seconds/i;
 const [mm,ss]=editor();
 assert(!mm.hasAttribute("maxlength")&&!ss.hasAttribute("maxlength"));
 assert(!find("[role=timer]"));disabled(start);
 assert.equal(mm.getAttribute("aria-invalid"),"false");
 assert.equal(ss.getAttribute("aria-invalid"),"false");
 for(const [input,message] of [["60",range],["5.5",whole],["120",range],["100",range],["5,5",whole],["1e2",whole],["0",/at least/],["-1",range]]){
   await typeValue(ss,input);assert.equal(ss.value,input);check(ss,message);disabled(start);
   if(input!=="0")assert.equal(mm.getAttribute("aria-invalid"),"false");
 }
 await typeValue(ss,"59");enabled(start);assert.match(get(".mc-editor").textContent,/00:59/);
 assert(!ss.hasAttribute("aria-describedby"));
 await typeValue(mm,"1.5");check(mm,/whole minutes/);disabled(start);
 await typeValue(mm,"1440");check(ss,/24 hours/);check(mm,/24 hours/);disabled(start);
 await typeValue(ss,"00");enabled(start);assert.match(get(".mc-editor").textContent,/24:00:00/);
 await typeValue(mm,"1441");check(mm,/1440/);disabled(start);
 await typeValue(mm,"");await typeValue(ss,"1");enabled(start);
 assert.equal((await tab(d,true)).to,mm);
 assert.equal((await tab(d)).to,ss);assert.equal((await tab(d)).to,button(start));
 await typeValue(ss,"59");
 await keypress(ss,"Enter");
 assert.equal(posted(),0,"Only the Start button may start voting");
 const defaults="Save defaults",save="Save timer";
 const custom=get("#edit-battle-2");
 await activate(custom," ");
 let fields=all(".mc-inline input");
 focusIs(fields[0]);assert.equal(custom.getAttribute("aria-controls"),"editor-2");
 await typeValue(firstRound()[1],"5.5");disabled(defaults);check(firstRound()[1],whole);
 await typeValue(fields[1],"60");disabled(save);check(fields[1],range);
 assert.notEqual(msg(firstRound()[1]).id,msg(fields[1]).id);
 await typeValue(fields[1],"5.5");check(fields[1],whole);
 await keypress(fields[1],"Escape");focusIs(custom);assert(!find(".mc-inline"));
 await typeValue(firstRound()[1],"60");disabled(defaults);check(firstRound()[1],range);
 await typeValue(firstRound()[1],"59");enabled(defaults);
 await run("Discard");assert.equal(posted(),0);
 await activate(custom,"Enter");await typeValue(all(".mc-inline input")[1],"59");enabled(save);
 await run(save);focusIs(get("#edit-battle-2"));
 assert.equal((await state()).control.plan.overrides[2],959);
 const count=app.log.filter(([url])=>url.includes("?")).length;
 for(const id of ["32001","bad","1".repeat(33)]){
  await typeValue(lookup,id);disabled("Find account");
  await keypress(lookup,"Enter");
  if(id!=="32001")assert.equal(lookup.getAttribute("aria-invalid"),"true");
 }
 assert.equal(app.log.filter(([url])=>url.includes("?")).length,count);
 assert.equal(lookup.getAttribute("aria-describedby"),"lookup-status");
 const twin=await mock.login(app.backend,32003,{name:"SameLabel"});
 for(const id of ["32002","32003"]){
   await typeValue(lookup,id);await keypress(lookup,"Enter");
   assert(button("Grant admin access").getAttribute("aria-label").includes(id));
   await run("Grant admin access");focusIs(lookup);
 }
 const users=all(".mc-member .mc-danger");
 assert.equal(users.length,2);
 assert.deepEqual(users.map(b=>b.getAttribute("aria-label")).sort(),
    ["32002","32003"].map(id=>"Revoke admin access for SameLabel, ID "+id));
 const revoke=users.find(b=>b.getAttribute("aria-label").includes("32003"));
 await activate(revoke,"Enter");focusIs(button("Cancel"));
 assert.match(msg(button("Cancel")).textContent,/32003/);
 await keypress(button("Cancel"),"Escape");focusIs(all(".mc-member .mc-danger").find(b=>b.getAttribute("aria-label").includes("32003")));
 await activate(d.activeElement);await run("Revoke access");focusIs(get("#admin-roster"));
 assert.equal((await (await twin.get("/api/admin")).json()).role,"voter");
 await as(voter);assert(!find(".mc-access"));assert(!find("[href='#admin-access']"));assert(find(".mc-main"));
 // A role transition removes privileged controls while an editor has focus.
 await activate(get("#edit-battle-1"));
 async function command(action,body={}){
   const {control}=await (await owner.get("/api/admin")).json();
   const res=await owner.post("/api/admin",{action,version:control.version,...body});
   assert.equal(res.status,200,action);return (await res.json()).control;
 }
 await command("revoke",{id:"32002"});await app.refresh();
 focusIs(get("#access-gate"));assert(!find(".mc-main, .mc-access, .mc-history"));
 await as(owner);await typeValue(editor()[1],"59");await run(start);
 focusIs(get("#current-period"));
 assert.equal(get("[role=timer]").getAttribute("aria-label"),"Time left in open voting");
 assert.equal((await state()).control.event.ends,now+59000);
 await run("Adjust timer");focusIs(editor()[0]);
 await typeValue(editor()[1],"5.5");check(editor()[1],whole);disabled("Set time left");
 await typeValue(editor()[1],"60");check(editor()[1],range);
 await keypress(editor()[1],"Escape");focusIs(get("#adjust-timer"));assert(!find(".mc-editor"));
 assert.equal((await state()).control.event.ends,now+59000);
 await run("Adjust timer");await run("Cancel");focusIs(get("#adjust-timer"));
 await run("Adjust timer");await typeValue(editor()[1],"44");await run("Set time left");focusIs(get("#adjust-timer"));
 assert.equal((await state()).control.event.ends,now+44000);
 await run("Restart timer");focusIs(button("Cancel"));assert(msg(button("Cancel")));
 await run("Restart now");focusIs(get("#restart-timer"));
 assert.equal((await state()).control.event.ends,now+59000);
 // Prepare 16 nominees, then lock the round while its default is invalid.
 const ticket=(await state()).control.event.ballot;
 const rows=JSON.parse(readFileSync(new URL("../../poll/steam.json",import.meta.url),"utf8")).slice(0,16);
 for(const [i,[steamId,name]] of rows.entries()){
   const visitor=await mock.login(app.backend,43000+i);
   assert.equal((await visitor.post("/api/poll",{action:"add",name,steamId,match:0,ballot:ticket})).status,200);
 }
 await command("close",{match:0});
 for(let id=1;id<=7;id++){
  await command("start",{match:id,seconds:30});await command("close",{match:id});
 }
 await app.refresh();
 await typeValue(firstRound()[1],"5.5");disabled(defaults);
 const quarter=all(".mc-round input")[2];await typeValue(quarter,"12");
 await command("start",{match:8,seconds:30});await app.refresh();
 assert.equal(get("[role=timer]").getAttribute("aria-label"),"Time left in battle 8");
 assert(firstRound()[1].disabled);assert.equal(firstRound()[1].value,"00");
 assert.equal(firstRound()[1].getAttribute("aria-invalid"),"false");enabled(defaults);
 focusIs(quarter);await run(defaults);focusIs(get("#round-defaults"));
 assert.deepEqual((await state()).control.plan.defaults,[900,720,1200,2100]);
 assert.deepEqual(actions.map(a=>a[0]),["override","grant","grant","revoke","start","adjust","restart","defaults"]);
 assert.equal(app.offline.length,0);assert.equal(mock.calls.unexpected,0);
 const css=readFileSync(new URL("../../app/admin/admin.css",import.meta.url),"utf8");
 assert.match(css,/minmax\(0,1fr\) 80px/);
 assert.match(css,/@media\(max-width:440px\)[\s\S]*\.mc-round\{display:grid/);
 for(const item of all(".mc-time label"))assert.equal(item.querySelector("input").getAttribute("inputmode")??item.querySelector("input").getAttribute("inputMode"),"numeric");
 console.log("PASS simulated admin React + SQLite fixture. Full input, reason-specific messages and linked errors, 1s/24h bounds, Tab, Escape and focus, scoped ID lookup, same-name accounts, removal of revoked controls, frozen default on battle 8. CSS source checks only.");
}finally{
 app?.dispose();mock.restore();
 for(const [key,value] of Object.entries(original)){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
}
