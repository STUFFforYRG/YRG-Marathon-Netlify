// Actual React quick page and route handlers. The DOM, users and upstreams
// are simulated. Image URLs are checked but images are never fetched.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {mount,root,activate,typeValue,keypress,settle} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";

const env={YRG_TOURNAMENT:process.env.YRG_TOURNAMENT,YRG_OWNER_TWITCH_ID:process.env.YRG_OWNER_TWITCH_ID};
const mock=installTwitch(),writes=[];
let app,current,guest;
try{
 Object.assign(process.env,{YRG_TOURNAMENT:"manual",YRG_OWNER_TWITCH_ID:"55001"});
 const bundle=buildSync({
   stdin:{contents:'import {createRoot} from "react-dom/client";import Quick from "./app/quick/page.tsx";createRoot(document.getElementById("root")).render(<Quick/>);',resolveDir:root,loader:"tsx"},
   platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,loader:{".css":"empty"},
   minify:true,define:{"process.env.NODE_ENV":'"production"'}
 }).outputFiles[0].text;
 app=await mount("quick",undefined,new Map(),{bundle,origin:origin+"/quick",
   createClient(backend){
     for(const name of ["tournament","manual","handoff","quick"]){
       backend.fixture.db.exec(readFileSync(new URL("../../db/"+name+".sql",import.meta.url),"utf8"));
     }
     guest=current=mock.browser(backend);
     return {async request(url,opts){
       const result=await current.request(url,opts);
       if(opts.method==="POST")writes.push([url,JSON.parse(opts.body).action,result.status]);
       return result;
     }};
   }
 });
 const find=selector=>app.d.querySelector(selector);
 const get=selector=>{const node=find(selector);assert(node,"Missing "+selector);return node};
 const ready=selector=>find(selector)&&!find(selector).disabled;
 const noControls=()=>!find("#q-start,#q-search-0,#q-end,#q-confirm");
 const signIn=()=>app.d.querySelectorAll("a").some(a=>a.getAttribute("href")==="/api/auth/twitch?return=quick");
 async function wait(check,reason){
   const end=performance.now()+3500;
   while(!check()&&performance.now()<end)await settle();
   assert(check(),reason);
 }
 const battle=async()=>(await (await current.get("/api/quick")).json()).battle;
 async function as(who){current=who;await app.refresh()}
 async function choose(i,name,mode){
   const query="#q-search-"+i;
   await wait(()=>ready(query),"Picker "+i);
   await typeValue(get(query),name);
   const match=()=>app.d.querySelectorAll("#q-results-"+i+" button").find(n=>n.textContent.includes(name));
   await wait(match,"Missing search result for "+name);
   await activate(match(),mode);
 }
 async function start(){
   await choose(0,"Balatro","pointer");
   await choose(1,"Outer Wilds","Enter");
   await wait(()=>ready("#q-start"),"Two valid choices enable Start");
   await activate(get("#q-start")," ");
   await wait(()=>ready("#q-end")&&ready("#q-vote-0"),"Waiting for open matchup");
   assert.equal(app.d.querySelectorAll("#q-result").length,1,"One matchup only");
   assert.equal(get("#q-result").textContent,"","No winner from a previous battle");
   const b=await battle();assert(b.open);
   assert.deepEqual(b.games.map(g=>g.name),["Balatro","Outer Wilds"]);
   assert.deepEqual(b.games.map(g=>g.score),[0,0]);
   for(const [i,file] of ["balatro.jpg","outerwilds.jpg"].entries()){
     const card=get("#q-vote-"+i).closest(".qb-card");assert(card);
     assert(card.textContent.includes(b.games[i].name));
     assert(card.querySelectorAll("img").some(img=>img.getAttribute("src")==="/art/"+file));
   }
   return b.id;
 }
 async function end(){
   await activate(get("#q-end"));
   await activate(get("#q-confirm"),"Enter");
   await wait(()=>!!find("#q-result")&&!find("#q-end"),"Waiting for closed result");
   assert.equal((await battle()).open,false);
   assert.equal(app.d.querySelectorAll("#q-result").length,1);
   assert.equal(app.d.querySelectorAll(".qb-card").length,2);
 }
 await wait(signIn,"Guest Twitch return to /quick");
 assert(noControls());
 const owner=await mock.login(app.backend,55001,{name:"SameName"});
 const player=await mock.login(app.backend,55002,{name:"SameName"});
 await as(player);assert(noControls());
 await as(owner);
 const first=await start();
 await as(guest);await wait(()=>signIn()&&noControls(),"Guest access while open");
 await as(player);await wait(()=>ready("#q-vote-0")&&noControls(),"Voter actions");
 await activate(get("#q-vote-0"),"Enter");
 await wait(()=>/undo/i.test(get("#q-vote-0").textContent),"Selected vote has Undo");
 assert(get("#q-vote-1").disabled||get("#q-vote-1").getAttribute("aria-disabled")==="true");
 assert.deepEqual((await battle()).games.map(g=>g.mine),[true,false]);
 await activate(get("#q-vote-0"));
 await wait(()=>ready("#q-vote-1")&&!/undo/i.test(get("#q-vote-0").textContent),"Undo releases the other game");
 assert.deepEqual((await battle()).games.map(g=>g.score),[0,0]);
 await activate(get("#q-vote-1")," ");
 await wait(()=>/undo/i.test(get("#q-vote-1").textContent),"Vote moved after Undo");
 await as(owner);await wait(()=>ready("#q-end"),"Owner controls restored");
 assert(!/undo/i.test(get("#q-vote-1").textContent));
 await activate(get("#q-end"),"Enter");
 await keypress(get("#q-cancel"),"Escape");
 assert(!find("#q-confirm")&&(await battle()).open);
 await activate(get("#q-end"));
 await activate(get("#q-cancel")," ");
 assert(!find("#q-confirm")&&(await battle()).open);
 await activate(get("#q-end"));get("#q-confirm");
 await as(player);await wait(noControls,"Changing to a voter must dismiss owner controls");
 assert((await battle()).open);
 await as(owner);await wait(()=>ready("#q-end"),"Owner can end manually");
 await end();
 assert.match(get("#q-result").textContent,/Outer Wilds/);
 assert.equal((await battle()).winner,1);
 const second=await start();assert(second>first);
 await end();assert.match(get("#q-result").textContent,/draw/i);
 assert.equal((await battle()).winner,null);
 assert.deepEqual(writes,["start","vote","undo","vote","end","start","end"].map(name=>["/api/quick",name,200]));
 assert.equal(app.offline.length,0);assert.equal(mock.calls.unexpected,0);
 console.log("PASS quick React UI in simulated DOM. Owner and guest controls, two catalog choices and artwork paths, keyboard and pointer vote, undo, switch, cancel, Escape, account refresh, manual winner and next draw.");
}finally{
 app?.dispose();mock.restore();
 for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v}
}
