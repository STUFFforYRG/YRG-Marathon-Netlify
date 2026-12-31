// Real React page, poll client, and bracket models. Synthetic snapshots and DOM
// keep this test independent of browser layout, provider requests and credentials.
import assert from "node:assert/strict";
import {buildSync} from "esbuild";
import {activate,keypress,mount,root} from "./component-dom.mjs";

const code=buildSync({
 stdin:{resolveDir:root,contents:`
   export {fourState} from "./poll/final-four";
   export {manualEvent} from "./poll/manual";
 `},
 platform:"node",target:"node24",bundle:true,format:"esm",write:false
}).outputFiles[0].text;
const {fourState,manualEvent}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));

const origin="https://sample.invalid";
const control={version:10,captured:1,timers:JSON.stringify({legacyFinished:true,windows:[]})};
const rounds=[],plan={defaults:[30,45],overrides:{}};
let now=100000,keys=[],pick="";
const user={name:"Sample",avatar:"/avatar.svg"};
function snapshot(){
 const settings=JSON.stringify({locked:!!rounds.length,keys,plan});
 const four={version:rounds.length,settings,rounds:JSON.stringify(rounds)};
 const {event}=fourState({control,serverNow:now,four});
 const active=event.phase==="battle"?event.battles[event.match-1]:null;
 const games=active?[active.left,active.right].map((game,i)=>({
   ...game,score:active.votes[i],mine:pick===game.key,avatars:pick===game.key?[user.avatar]:[]
 })):[];
 return {event,games,manage:true,user,configured:true,serverNow:now};
}
function start(match){
 const id=rounds.length+1;
 pick="";
 rounds.push({id,match,start:now,end:now+30000,seconds:30,revision:1,token:id,votes:[0,0]});
}
function end(left,right){
 rounds.at(-1).votes=[left,right];
 now=rounds.at(-1).end;
}
const writes=[];
const app=await mount("website",undefined,new Map(),{origin,createClient(){return {async request(url,opts){
 assert.equal(url,"/api/poll");
 if(opts.method==="POST"){
   const post=JSON.parse(opts.body);
   writes.push(post);
   const before=snapshot();
   assert.equal(post.match,before.event.match);
   assert.equal(post.ballot,before.event.ballot);
   assert(before.games.some(g=>g.key===post.key));
   pick=post.action==="add"?post.key:"";
   rounds.at(-1).votes=before.games.map(g=>Number(g.key===pick));
   return Response.json({...snapshot(),key:post.key,changed:true});
 }
 return Response.json(snapshot());
}}}});
const one=s=>app.d.querySelector(s),all=s=>app.d.querySelectorAll(s),text=s=>one(s)?.textContent;
const title=s=>all(s).map(x=>x.textContent);
const stopped=()=>assert(!one(".yrg-time,.vote,button.bt-side,.bt-match.is-live,.suggest,.undo-vote"));
try{
 const field=snapshot().event.seeds;
 const [a,b,c,d]=[5,2,1,10].map(n=>field.find(g=>g.seed===n));
 assert.deepEqual([a,b,c,d].map(g=>g.name),["Yakuza 0","Batman: Arkham Asylum","Red Dead Redemption 2","The Elder Scrolls V: Skyrim"]);
 assert.deepEqual(title(".yrg-field strong"),field.map(g=>g.name));
 assert.deepEqual(title(".yrg-field small"),field.map(g=>"Seed #"+g.seed));
 assert.match(text("#battle-now"),/higher original seed/);
 assert.equal(all(".yrg-field li[data-key] img").length,4);
 assert(!one("#battle-schedule"));stopped();
 assert.equal(one('.yrg-events a[aria-current="page"]').getAttribute("href"),"/");
 assert(one('.yrg-events a[href="/?event=original"]'));
 keys=[a.key,c.key,d.key,b.key];await app.refresh();
 assert.deepEqual(all(".bt-round").map(r=>r.querySelectorAll(".bt-match").length),[2,1]);
 assert.equal(all(".bt-nav button").length,2);
 assert.deepEqual(title(".bt-name"),[a.name,c.name,d.name,b.name]);
 assert.deepEqual(title(".bt-empty"),["Winner of semifinal 1","Winner of semifinal 2"]);
 assert.deepEqual(all(".bt-side[data-seed]").map(n=>n.getAttribute("data-seed")),["5","1","10","2"]);
 assert.equal(all(".bt-seed").length,4);stopped();
 await keypress(one(".bt-nav button"),"ArrowRight");
 assert.equal(text('.bt-nav [aria-pressed="true"]'),"Final");
 start(1);await app.refresh();
 assert.equal(text(".yrg-time"),"00:30");
 assert.equal(all("button.bt-side").length,2);
 assert.deepEqual(title(".duel .position"),["Seed #5","Seed #1"]);
 assert.match(one("button.bt-side").getAttribute("aria-label"),/seed 5/);
 assert.match(text(".yrg-instructions"),/higher original seed/);
 await activate(one(".duel .entry img"));assert.equal(pick,a.key);
 assert.equal(all(".duel [data-avatar]").length,1);
 await activate(one("button.bt-side"),"Enter");assert.equal(pick,"");
 assert.deepEqual(writes.map(w=>w.action),["add","remove"]);
 end(0,0);await app.refresh();
 assert.equal(text("#yrg-event-name"),"Semifinal 2");
 assert.match(text("#battle-now"),/Red Dead Redemption 2 advances.*higher original seed \(#1\).*0\u20130 tie/);
 assert.equal(text(".bt-head b"),"Seed tiebreak");
 assert.equal(all(".bt-pts").length,2);stopped();
 assert.deepEqual(title("#round-1 .bt-name"),[c.name]);stopped();
 start(2);await app.refresh();
 assert.deepEqual(title(".duel h3"),[d.name,b.name]);
 end(3,1);await app.refresh();
 assert.deepEqual(title("#round-1 .bt-name"),[c.name,d.name]);stopped();
 start(3);await app.refresh();
 assert.equal(one(".bt-round[data-selected=true]").id,"round-1");
 end(2,2);await app.refresh();
 assert.equal(text("#yrg-winner"),c.name);
 assert.match(text(".yrg-win"),/Tied 2\u20132.*higher original seed \(#1 over #10\)/);
 assert.doesNotMatch(text(".yrg-win"),/Won 2/);
 assert.equal(all(".bt-match.is-done").length,3);
 assert.deepEqual(title(".bt-head b"),["Seed tiebreak","Final score","Seed tiebreak"]);
 assert.equal(all(".bt-seed").length,6);stopped();
 assert.deepEqual(app.offline,[]);
}finally{app.dispose()}

// The archive request and share link retain the old event selector.
const windows=Array.from({length:16},(_,match)=>({match,start:match*10,end:match*10+5}));
const seeds=windows.map(({match})=>({name:"Prior game "+match,key:"prior"+match,score:16-match,art:"",added:match}));
const archive={...manualEvent(now,windows,seeds,{}),archived:true};
const old=await mount("website",undefined,new Map(),{origin:origin+"/?event=original",createClient(){
 return {async request(url,opts){
   assert.equal(url,"/api/poll?event=original");assert.equal(opts.method,"GET");
   return Response.json({event:archive,games:[],user:null,configured:true,serverNow:now,readOnly:true});
 }};
}});
try{
 assert.equal(old.d.querySelectorAll(".bt-match").length,15);
 assert.equal(old.d.querySelector("#yrg-winner").textContent,archive.champion.name);
 assert.equal(old.d.querySelector('.yrg-events a[aria-current="page"]').getAttribute("href"),"/?event=original");
 assert(!old.d.querySelector(".vote,.yrg-outage,.yrg-time"));
 await activate(old.d.querySelector("button.share"));
 await activate(old.d.querySelector(".share-box button"));
 assert.deepEqual(old.copied,[origin+"/?event=original"]);
 assert.deepEqual(old.offline,[]);
 console.log("PASS Final Four public React simulated DOM with synthetic snapshots. No assumed pairs, round navigation, vote/Undo, 0-0 and scored ties settled by original seed, upset, winner, original bracket and archive link.");
}finally{old.dispose()}
