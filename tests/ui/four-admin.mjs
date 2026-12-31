// Actual admin component and event projection in a simulated DOM. A scripted
// API supplies fictional users, time and votes, and captures the wire requests.
// No browser, live accounts, production settings or real provider traffic.
import assert from "node:assert/strict";
import {buildSync} from "esbuild";
import {mount,root,activate,typeValue,keypress} from "./component-dom.mjs";

const bundle=buildSync({
 stdin:{contents:'import {createRoot} from "react-dom/client";import Admin from "./app/admin/page.tsx";createRoot(document.getElementById("root")).render(<Admin/>);',resolveDir:root,loader:"tsx"},
 platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,loader:{".css":"empty"},
 minify:true,define:{"process.env.NODE_ENV":'"production"'}
}).outputFiles[0].text;
const projection=buildSync({entryPoints:[root+"/poll/final-four.ts"],platform:"node",format:"esm",target:"node24",bundle:true,write:false}).outputFiles[0].text;
const {fourState}=await import("data:text/javascript;base64,"+Buffer.from(projection).toString("base64"));
const owner={name:"Owner",id:"101",avatar:"/avatar.svg"},helper={name:"Admin",id:"102",avatar:"/avatar.svg"};
let accessVersion=67,version=1,role="admin",serverNow=1800000000000;
const settings={keys:[],locked:false,plan:{defaults:[120,240],overrides:{}}};
const ballots=[],sent=[];
function state(){
 const {control}=fourState({
  serverNow,control:{captured:1,version:accessVersion,timers:JSON.stringify({windows:[],legacyFinished:true})},
  four:{version,settings:JSON.stringify(settings),rounds:JSON.stringify(ballots)}
 });
 if(role==="owner")control.admins=[helper];
 return {serverNow,me:role==="owner"?owner:helper,role,configured:true,control:role==="voter"?undefined:control};
}
function simulate(body){
 sent.push(body);
 if(body.action==="revoke"){accessVersion++;return}
 if(body.action==="pair")settings.keys=body.keys;
 if(body.action==="defaults")settings.plan.defaults=body.seconds;
 if(body.action==="override")settings.plan.overrides[body.match]=body.seconds;
 if(body.action==="start"){
  settings.locked=true;
  ballots.push({id:version+1,token:version+1,revision:0,match:body.match,seconds:body.seconds,
   start:serverNow,end:serverNow+body.seconds*1000,votes:[0,0]});
 }
 version++;
}
const app=await mount("admin",undefined,new Map(),{bundle,createClient(){
 return {async request(url,options){
  assert.equal(url,"/api/admin");
  if(options.method==="POST")simulate(JSON.parse(options.body));
  return Response.json(state());
 }};
}});
const find=s=>app.d.querySelector(s);
const get=s=>{const n=find(s);assert(n,"Missing "+s);return n};
const named=label=>app.d.querySelectorAll("button").find(b=>b.textContent.trim()===label);
const button=label=>{const n=named(label);assert(n,"Missing "+label);return n};
const choose=i=>app.d.querySelectorAll(".mc-choice")[i];
const as=async who=>{role=who;await app.refresh()};
async function finish(votes){
 const last=ballots.at(-1);
 last.votes=votes;
 serverNow=last.end;
 await app.refresh();
 assert(!find(".mc-count"));
}
try{
 assert.match(get(".mc-main").textContent,/Waiting for pairings/);
 assert(!find(".mc-choice")&&!named("Start timer")&&!find(".mc-count"));
 await as("owner");
 assert.equal(app.d.querySelectorAll(".mc-choice").length,4);
 assert(!find(".mc-choice[aria-pressed=true]")&&!find(".mc-pair-preview"));
 assert(get("#save-pairings").disabled&&!named("Start timer"));
 const [a,b,c,d]=state().control.event.seeds;
 assert.deepEqual([a.seed,b.seed,c.seed,d.seed],[5,2,1,10]);
 for(const [i,game] of [a,b,c,d].entries())assert(choose(i).textContent.includes("#"+game.seed+" "+game.name));
 assert.match(get("#pairing-help").textContent,/higher original seed/);
 await activate(choose(3),"Enter");
 assert(get("#save-pairings").disabled);
 await activate(choose(0));
 assert(choose(2).disabled&&choose(1).disabled);
 assert(get(".mc-pair-preview").textContent.includes(d.name+" vs "+a.name));
 assert(get(".mc-pair-preview").textContent.includes(b.name+" vs "+c.name));
 await activate(choose(0)," ");
 assert(!find(".mc-pair-preview")&&get("#save-pairings").disabled);
 await activate(choose(0));
 await activate(get("#save-pairings"),"Enter");
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"pair",keys:[d.key,a.key,b.key,c.key],version:1});
 assert.equal(sent.length,1);
 assert(!find(".mc-count"));
 await activate(get("#change-pairings"));
 assert(!named("Start timer"));
 await keypress(choose(0),"Escape");
 assert(app.d.activeElement===get("#change-pairings"));
 await activate(get("#change-pairings")," ");
 await activate(get('[data-game="'+c.key+'"]'));await activate(get('[data-game="'+d.key+'"]'));
 await activate(get("#save-pairings"));
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"pair",keys:[c.key,d.key,a.key,b.key],version:2});
 await as("admin");
 assert(!find("#change-pairings")&&!find(".mc-choice"));
 assert.equal(app.d.querySelectorAll(".mc-round").length,2);
 assert.equal(get('[aria-label="Final minutes"]').value,"4");
 await typeValue(get('[aria-label="Semifinals minutes"]'),"3");
 await activate(button("Save defaults"),"Enter");
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"defaults",seconds:[180,240],version:3});
 await activate(get("#edit-battle-3"));
 await typeValue(get('[aria-label="Battle 3 custom timer seconds"]'),"5");
 await activate(button("Save timer"));
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"override",match:3,seconds:245,version:4});
 await activate(button("Start timer")," ");
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"start",match:1,seconds:180,version:5});
 assert.equal(get(".mc-count").textContent,"03:00");
 await as("owner");
 assert(!find("#change-pairings"));
 assert.match(get(".mc-teams").textContent,/Seed #1Red Dead Redemption 2/);
 assert.match(get(".mc-teams").textContent,/Seed #10The Elder Scrolls V: Skyrim/);
 await as("admin");
 await activate(button("Reset votes"));
 assert.match(get("#mc-effect").textContent,/higher original seed/);
 await keypress(get(".mc-phrase input"),"Escape");
 await activate(button("End voting early"));
 assert.match(get("#mc-effect").textContent,/higher original seed/);
 await keypress(button("Cancel"),"Escape");
 await finish([0,0]);
 assert.match(get("#current-period").textContent,/Semifinal 2/);
 assert(get(".mc-main").textContent.includes(c.name+" won battle 1"));
 assert(get(".mc-history").textContent.includes(c.name+" won on seed #1"));
 assert(named("Start timer")&&!named("Start tiebreak")&&find("#reset-battle"));
 assert.equal(sent.length,5);
 await activate(get("#reset-battle"),"Enter");
 assert(!find("#rematch-confirm").value);
 await keypress(get("#rematch-confirm"),"Escape");
 await activate(button("Start timer"),"Enter");
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"start",match:2,seconds:180,version:6});
 await finish([3,3]);
 assert(get(".mc-main").textContent.includes(b.name+" won battle 2"));
 assert(get(".mc-history").textContent.includes(b.name+" won on seed #2"));
 assert.equal(get('[aria-label="Battle 3 duration seconds"]').value,"05");
 assert(get(".mc-teams").textContent.includes(c.name)&&get(".mc-teams").textContent.includes(b.name));
 assert(!named("Start tiebreak")&&!find(".mc-count"));
 await activate(button("Start timer"));
 assert.deepEqual(sent.at(-1),{event:"final-four",action:"start",match:3,seconds:245,version:7});
 await finish([1,1]);
 assert(get(".mc-main").textContent.includes(c.name));
 assert.match(get(".mc-main").textContent,/Final tied 1.1. The higher original seed won/);
 assert(!named("Start timer")&&!named("Start tiebreak")&&!find(".mc-rounds"));
 assert(find("#reset-battle"));
 assert(sent.every(cmd=>cmd.action!=="tiebreak"));
 await as("owner");
 await activate(button("Revoke"));
 await activate(button("Revoke access"),"Enter");
 assert.deepEqual(sent.at(-1),{action:"revoke",id:helper.id,version:67});
 await as("voter");
 assert(!find(".mc-main")&&!find(".mc-access")&&!find(".mc-choice"));
 assert.equal(sent.length,8);
 assert.equal(app.offline.length,0);
 console.log("PASS Final Four admin component with simulated API. Unpaired owner picks, keyboard, cancel, changes, lock, round and battle timers, admin starts, 0-0 and scored ties by original seed, manual advancement, reset availability, final, distinct access revision and role loss.");
}finally{
 app.dispose();
}
