// Exercise the actual React page and routes with a simulated DOM, Twitch
// identity and in-memory database. Only SQLite's event clock is overridden.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activate,mount,typeValue} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";

const migration=readFileSync(new URL("../../db/tournament.sql",import.meta.url),"utf8");
const opens=Date.parse("2026-12-26T21:09:00-05:00");
const cutoff=opens+3600000;
const midnight=Date.parse("2026-12-27T05:00:00Z");
const titles=["Outer Wilds","Balatro","Hollow Knight","Return of the Obra Dinn","Stardew Valley",
 "Hades","Elden Ring","Red Dead Redemption 2","Cyberpunk 2077","Portal","Minecraft",
 "Half-Life 2","Bloodborne","Fortnite","The Outer Worlds","Dark Souls III"];
const previous=process.env.YRG_TOURNAMENT;
process.env.YRG_TOURNAMENT="2026-12-26";

async function run(count){
 const mock=installTwitch();
 let clock=opens-120000,client,app;
 try{
  app=await mount("website",undefined,new Map(),{
   origin,
   createClient(backend){
    backend.fixture.db.function("unixepoch",{varargs:true},()=>clock/1000);
    backend.fixture.db.exec(migration);
    client=mock.browser(backend);
    return {request:(...args)=>client.request(...args)};
   }
  });
  const find=(selector,parent=app.d)=>parent.querySelector(selector);
  const all=selector=>app.d.querySelectorAll(selector);
  function get(selector,parent){
   const node=find(selector,parent);
   assert(node,"Missing "+selector);
   return node;
  }
  const move=async t=>{clock=t;await app.refresh()};
  const noVoting=()=>assert(!find(".suggest, .vote, .undo-vote, .board"));
  const timer=()=>get("#battle-now .yrg-time").textContent;
  assert.match(get("#battle-now h2").textContent,/waiting for a start time/i);
  assert.doesNotMatch(get("#battle-now").textContent,/8217/);
  assert(!find(".yrg-time, #battle-schedule"));
  noVoting();
  app.backend.fixture.db.prepare("INSERT INTO yrg26_schedule(singleton,opens_ms) VALUES(1,?)").run(opens);
  await app.refresh();
  assert.match(get(".yrg-remaining").textContent,/9:09 PM ET/);
  assert(!find(".yrg-time, [role=timer]"));
  assert.equal(all(".yrg-match").length,15);
  assert.match(get(".yrg-schedule-title p").textContent,/9:09 PM to 10:09 PM/);
  assert.match(all(".yrg-slot").at(-1).textContent,/Midnight/);
  noVoting();
  await move(opens);
  assert.equal(timer(),"1:00:00");
  get(".empty-board");get(".suggest");
  if(count){
   client=await mock.login(app.backend,88000);
   await app.refresh();
   await activate(get(".suggest"),"Enter");
   await typeValue(get("dialog .searchbox input"),titles[0]);
   await activate(get("dialog .match"));
   assert.equal(get(".entry h3").textContent,titles[0]);
   assert.equal(get(".entry .vote").getAttribute("aria-pressed"),"true");
   await activate(get(".undo-vote")," ");
   get(".empty-board");assert(!find(".entry"));
   await activate(get(".suggest"),"Enter");
   await typeValue(get("dialog .searchbox input"),titles[0]);
   await activate(get("dialog .match"));
   assert.equal(get(".entry .score strong").textContent,"1");
   for(let i=1;i<count;i++){
    clock+=1000;
    const other=await mock.login(app.backend,88000+i);
    const response=await other.post("/api/poll",{match:0,action:"add",name:titles[i]});
    assert.equal(response.status,200);
   }
  }
  await move(cutoff-3000);
  assert.equal(timer(),"00:03");
  assert.equal(all(".entry").length,count);
  let winner=count?titles[0]:"No winner";
  if(count===16){
   // A stale suggestion dialog must not allow adding a 17th game after lock.
   await activate(get(".suggest"));
   get("dialog[open]");
   const schedule=(await client.poll()).event.battles;
   assert.equal(schedule[0].start,cutoff);
   assert.equal(schedule.at(-1).end,midnight);
   for(const battle of schedule){
    await move(battle.start);
    assert(!find("dialog[open], .suggest, .undo-vote, .filter, img[data-avatar]"));
    assert.equal(all(".yrg-match.current").length,1);
    const active=get(".yrg-match.current");
    assert.equal(active.getAttribute("data-battle"),String(battle.id));
    assert.equal(all(".yrg-match.done").length,battle.id-1);
    assert.equal(timer(),get(".yrg-time",active).textContent);
    const duration=(battle.end-battle.start)/1000;
    const [minutes,seconds]=timer().split(":").map(Number);
    assert.equal(60*minutes+seconds,duration);
    const sides=all(".board.duel .entry");
    assert.equal(sides.length,2);
    assert.deepEqual(sides.map(row=>get("h3",row).textContent),all(".yrg-match.current .yrg-team").map(el=>el.textContent));
    winner=get("h3",sides[1]).textContent;
    const [a,b]=sides.map(row=>get(".vote",row));
    if(battle.id===1||battle.id===15){
     await activate(a,"Enter");
     assert.equal(b.getAttribute("aria-disabled"),"true");
     await activate(b);
     assert.equal(a.getAttribute("aria-pressed"),"true");
     await activate(get(".undo-vote")," ");
     assert(!find("img[data-avatar]"));
    }
    await activate(b,battle.id%2?"pointer":"Enter");
    assert.equal(b.getAttribute("aria-pressed"),"true");
    assert.equal(get(".score strong",sides[1]).textContent,"1");
    assert.equal(get("img[data-avatar]",sides[1]).getAttribute("src"),client.profile.avatar);
   }
  }else{
   await move(cutoff);
   assert.equal(get("#yrg-event-name").textContent,"Voting extended");
   assert.equal(all(".yrg-match.current").length,0);
   assert.equal(all(".yrg-slot time").length,0);
   get(".suggest");
   if(count){
    await activate(get(".undo-vote"));
    winner=titles[count-1];
    const row=all(".entry").find(el=>get("h3",el).textContent===winner);
    assert(row);
    await activate(get(".vote",row),"Enter");
    assert.equal(get(".entry h3").textContent,winner);
    assert.equal(get(".entry .score strong").textContent,"2");
   }
  }
  await move(midnight);
  noVoting();
  assert(!find(".yrg-time, .yrg-match.current"));
  assert.equal(get("#yrg-winner").textContent,winner);
  assert.equal(all(".yrg-match.done").length,count===16?15:0);
  assert.equal(mock.calls.unexpected,0);
  assert.deepEqual(mock.issues,[]);
  // Opening Suggest attempts catalog refresh. The fixture rejects those
  // requests locally, so the selection exercises bundled search and artwork.
  const feeds=readFileSync(new URL("../../poll/sync.ts",import.meta.url),"utf8");
  for(const url of app.offline)assert(feeds.includes('"'+url+'"'),"Unexpected blocked request");
 }finally{
  app?.dispose();mock.restore();
 }
}
try{
 for(const count of [16,2,0])await run(count);
 console.log("PASS scheduled React UI in simulated DOM: standby, 9:09 PM ET start, 60-minute ballot, 15 battles, vote, undo, avatars, winner and both midnight fallbacks.");
}finally{
 if(previous===undefined)delete process.env.YRG_TOURNAMENT;else process.env.YRG_TOURNAMENT=previous;
}
