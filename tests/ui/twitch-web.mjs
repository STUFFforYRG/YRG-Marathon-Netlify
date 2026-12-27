/**
 * Run with node tests/ui/twitch-web.mjs from the extracted website.
 * Real compiled React UI, in-memory poll database and session routes. The
 * provider, browser cookie jar, visibility and input events are simulated.
 * No browser, network access, app registration or credentials are required.
 */
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activate, keypress, mount, tab, typeValue} from "./component-dom.mjs";
import {installTwitch, origin} from "../twitch-fixture.mjs";

async function website(mock){
  let current;
  const writes=[];
  const app=await mount("website",undefined,new Map(),{
    origin,
    createClient(backend){
      current=mock.browser(backend);
      return {async request(path,options){
        const response=await current.request(path,options);
        if(path==="/api/poll"&&options.method==="POST")writes.push(response.status);
        return response;
      }};
    }
  });
  const find=(selector,parent=app.d)=>parent.querySelector(selector);
  const get=(selector,parent)=>{
    const node=find(selector,parent);
    assert(node,"Missing "+selector);
    return node;
  };
  async function login(id){
    current=await mock.login(app.backend,id);
    await app.refresh();
    get(".signout");
    assert(!find(".signin"));
    return current;
  }
  function board(expected,mine=null){
    const rows=app.d.querySelectorAll(".board [data-game]");
    assert.deepEqual(rows.map(el=>el.dataset.game),Object.keys(expected),"Incorrect ranking or duplicate row");
    assert.equal(!!find(".undo-vote"),!!mine,"Wrong Undo visibility");
    for(const row of rows){
      const key=row.dataset.game, voters=expected[key];
      assert.equal(Number(get(".score strong",row).textContent),voters.length,key+" total");
      assert.equal(get(".vote",row).getAttribute("aria-pressed"),String(key===mine),key+" ballot");
      const pics=row.querySelectorAll(".voter-strip img[data-avatar]").map(img=>img.getAttribute("src"));
      assert.deepEqual(pics.sort(),voters.map(v=>v.profile.avatar).sort(),key+" voter images");
      for(const v of voters)assert(!row.textContent.includes(v.profile.name),"Voter name on the public board");
    }
  }
  async function suggest(title){
    await activate(get(".suggest"),"Enter");
    const input=get("dialog[open] .searchbox input");
    await typeValue(input,title);
    const first=get("dialog .match");
    assert.equal(get("strong",first).textContent,title);
    assert(get("img",first).getAttribute("src"),"No game artwork");
    await activate(first);
  }
  return {app,find,get,login,board,suggest,writes,client:()=>current};
}

async function unconfigured(){
  const mock=installTwitch();
  let ui;
  try{
    for(const key of ["TWITCH_CLIENT_ID","TWITCH_CLIENT_SECRET","TWITCH_REDIRECT_URI"])delete process.env[key];
    ui=await website(mock);
    const {app,find,get,board}=ui;
    assert.equal((await ui.client().poll()).configured,false);
    board({});
    const open=get(".signin");
    await activate(open);
    get("dialog[open]");
    assert(!find(".twitch-link")&&!find(".demo-account"),"Unconfigured site offered an account");
    await activate(get("dialog .close")," ");
    assert(!find("dialog[open]")&&app.d.activeElement===open,"Guest close or focus failed");
    await ui.suggest("Balatro");
    get("dialog[open]");
    assert(!find(".twitch-link")&&!find(".demo-account"));
    assert.deepEqual(ui.writes,[],"Guest submission reached the write route");
    await activate(get("dialog .close"));
    board({});
    assert.equal(mock.calls.token,0);
    assert.equal(mock.issues.length,0);
  }finally{ui?.app.dispose();mock.restore()}
}

async function configured(){
  const mock=installTwitch();
  let ui;
  try{
    ui=await website(mock);
    const {app,get,find,login,board,suggest}=ui;
    const guest=ui.client();
    assert.equal((await guest.poll()).configured,true);
    const share=get(".share");
    await activate(share);
    assert.equal(get(".share-box input").value,origin+"/");
    await activate(get(".share-box button"),"Enter");
    assert.deepEqual(app.copied,[origin+"/"]);
    await activate(get("dialog .close"));
    assert(!find("dialog[open]")&&app.d.activeElement===share);
    const opener=get(".signin");
    await activate(opener,"Enter");
    assert(!find(".demo-account"),"A website must never expose preview accounts");
    const link=get("dialog[open] a.twitch-link");
    assert.equal(link.getAttribute("href"),"/api/auth/twitch");
    const close=get("dialog .close");
    close.focus();
    assert((await tab(app.d,true)).to===link,"Reverse Tab must reach Twitch");
    assert((await tab(app.d)).to===close,"Tab must return to Close");
    await keypress(close,"Escape");
    assert(!find("dialog[open]")&&app.d.activeElement===opener);
    assert.equal(mock.calls.token,0,"Sign-in dialog alone started OAuth");
    const a=await login(86101);
    board({});
    await suggest("Outer Wilds");
    assert(!find("dialog[open]"));
    board({outerwilds:[a]},"outerwilds");
    assert.equal((await guest.poll()).games[0].score,1);
    await activate(get(".undo-vote"),"Enter");
    board({});
    assert(app.d.activeElement===get(".filter input"));
    await suggest("Outer Wilds");
    await activate(get(".vote")," ");
    board({});
    assert(app.d.activeElement===get(".filter input"));
    await suggest("Outer Wilds");
    board({outerwilds:[a]},"outerwilds");
    await suggest("Balatro");
    assert.match(get('dialog[open] [role="alert"]').textContent,/undo/i);
    await activate(get("dialog .close"),"Enter");
    board({outerwilds:[a]},"outerwilds");
    assert.equal((await guest.poll()).games.length,1);
    assert.equal(app.backend.fixture.db.prepare("SELECT count(*) n FROM games").get().n,1,"Blocked nomination created a row");

    const b=await mock.login(app.backend,86102);
    const vote=await b.post("/api/poll",{action:"add",name:"Outer Wilds"});
    assert.equal(vote.status,200);
    await app.refresh();
    board({outerwilds:[a,b]},"outerwilds");
    const second=await mock.login(app.backend,86101);
    const removed=await second.post("/api/poll",{action:"remove",name:"Outer Wilds"});
    assert.equal(removed.status,200);
    await app.refresh();
    board({outerwilds:[b]});
    await suggest("Stardew Valley");
    board({outerwilds:[b],stardewvalley:[a]},"stardewvalley");
    assert.equal((await second.poll()).games.filter(g=>g.mine).length,1);
    await activate(get(".signout"));
    get(".signin");
    assert(!find(".signout"));
    assert.equal((await a.poll()).user,null,"Session survived sign-out");
    board({outerwilds:[b],stardewvalley:[a]});
    await activate(get(".vote"));
    get("dialog[open] a.twitch-link");
    await activate(get("dialog .close"));
    board({outerwilds:[b],stardewvalley:[a]});
    assert.equal(app.log.filter(([url,method])=>url==="/api/auth/logout"&&method==="POST").length,1);
    // Invalidate the active session outside the UI. The stale tab must
    // handle HTTP 401 on its next click without losing an existing vote.
    const stale=await login(86102);
    board({outerwilds:[b],stardewvalley:[a]},"outerwilds");
    app.d.hidden=true;
    const revoke=await mock.browser(app.backend).post("/api/auth/logout",{},{cookie:stale.cookie});
    assert(revoke.ok);
    await activate(get(".undo-vote"));
    app.d.hidden=false;
    get("dialog[open] a.twitch-link");
    get(".signin");
    assert(!find(".signout"));
    board({outerwilds:[b],stardewvalley:[a]});
    assert.deepEqual(ui.writes,[200,200,200,200,200,409,200,401],"Unexpected vote API response sequence");
    assert.equal(mock.calls.token,4);
    assert.equal(mock.calls.unexpected,0);
    assert.equal(mock.issues.length,0);
    return {mockLogins:mock.calls.token,accounts:2,voteResponses:ui.writes,sharedLink:true};
  }finally{ui?.app.dispose();mock.restore()}
}

async function largeBoard(){
 const mock=installTwitch();
 let ui;
 try{
  ui=await website(mock);
  const {app,get,login}=ui;
  const list=JSON.parse(readFileSync(new URL("../../poll/steam.json",import.meta.url),"utf8"));
  app.d.hidden=true;
  let saved;
  for(const [steamId,name] of list.filter(([id])=>id!==480).slice(0,125)){
    const who=await mock.login(app.backend,150000+steamId);
    const res=await who.post("/api/poll",{action:"add",steamId,name});
    assert.equal(res.status,200);
    saved=(await res.json()).games;
  }
  assert.equal(saved.length,125);
  app.d.hidden=false;
  const player=await login(700000001);
  const rows=()=>app.d.querySelectorAll(".board [data-game]");
  assert.equal(rows().length,125);
  for(const [i,row] of rows().entries()){
   assert.equal(row.dataset.game,saved[i].key);
   assert.equal(row.getAttribute("data-rank"),String(i+1));
   assert.equal(row.querySelectorAll("img[data-avatar]").length,1);
  }
  const last=saved.at(-1);
  const key=last.key;
  await activate(get("#jump-last"));
  assert.equal(app.d.activeElement,get(".vote",rows().at(-1)));
  await activate(app.d.activeElement,"Enter");
  assert.equal(rows()[0].dataset.game,key);
  assert(rows()[0].querySelectorAll("img[data-avatar]").some(img=>img.getAttribute("src")===player.profile.avatar));
  await typeValue(get(".filter input"),last.name);
  assert.equal(rows()[0].dataset.game,key);
  await activate(get(".undo-vote"));
  assert.equal(get('[data-game="'+key+'"]').getAttribute("data-rank"),"125");
  await activate(get(".filter button"));
  assert.equal(rows().length,125);
  assert.equal(rows()[124].dataset.game,key);
  assert(!app.d.querySelectorAll("img[data-avatar]").some(img=>img.getAttribute("src")===player.profile.avatar));
  // Exercise a crowded strip and verify one image per account after remote updates.
  for(let i=0;i<8;i++){
   const other=await mock.login(app.backend,700000010+i);
   assert.equal((await other.post("/api/poll",{action:"add",name:last.name,steamId:last.steamId})).status,200);
  }
  await app.refresh();
  assert.equal(rows()[0].dataset.game,key);
  assert.equal(rows()[0].querySelectorAll(".voter-strip img[data-avatar]").length,9);
  assert(app.css.includes("voter-scroll")&&app.css.includes("animation-play-state:paused")&&app.css.includes("prefers-reduced-motion"));
  assert.equal(mock.calls.unexpected,0);
  return {rows:125,rankMovement:[125,1,125],crowdedStrip:9};
 }finally{ui?.app.dispose();mock.restore()}
}

await unconfigured();
const result=await configured();
console.log(JSON.stringify({passed:true,bundle:"website",configuredAndUnconfigured:true,...result,large:await largeBoard()},null,2));
