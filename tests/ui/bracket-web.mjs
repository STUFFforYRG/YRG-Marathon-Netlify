// Actual React page + manual routes in the component DOM. Twitch users,
// button events and SQLite time are simulated. No external network or data.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activate,keypress,mount,settle,sleep} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";

const original={YRG_TOURNAMENT:process.env.YRG_TOURNAMENT,YRG_OWNER_TWITCH_ID:process.env.YRG_OWNER_TWITCH_ID};
const catalog=JSON.parse(readFileSync(new URL("../../poll/local.json",import.meta.url),"utf8")).slice(0,18);
const pairs=[[1,16],[8,9],[4,13],[5,12],[3,14],[6,11],[2,15],[7,10],[1,2],[3,4],[5,6],[7,8],[9,10],[11,12],[13,14]];
const writes=[],winners=[null];
const mock=installTwitch();
let client,app,delayedRead,now=Date.now();
try{
 Object.assign(process.env,{YRG_TOURNAMENT:"manual",YRG_OWNER_TWITCH_ID:"81001"});
 app=await mount("website",undefined,new Map(),{origin,createClient(backend){
   const db=backend.fixture.db;
   db.function("unixepoch",{varargs:true},()=>now/1000);
   for(const name of ["tournament","manual","handoff"]){
     db.exec(readFileSync(new URL("../../db/"+name+".sql",import.meta.url),"utf8"));
   }
   client=mock.browser(backend);
   return {async request(url,options){
     if(delayedRead&&url==="/api/poll"&&options.method==="GET")await delayedRead;
     const res=await client.request(url,options);
     if(url==="/api/poll"&&options.method==="POST")writes.push({...JSON.parse(options.body),status:res.status});
     return res;
   }};
 }});
 const find=(selector,parent=app.d)=>parent.querySelector(selector);
 const all=(selector,parent=app.d)=>parent.querySelectorAll(selector);
 function get(selector,parent){
   const node=find(selector,parent);assert(node,"Missing "+selector);return node;
 }
 const move=async t=>{now=t;await app.refresh()};
 const match=id=>get('.bt-match[data-battle="'+id+'"]');
 const choices=()=>all("button.bt-side");
 const cards=()=>all(".board.duel .entry");
 const owner=await mock.login(app.backend,81001),voter=await mock.login(app.backend,81002);
 // A prior vote for the same Twitch ID belongs exclusively to the regular poll.
 const db=app.backend.fixture.db;
 db.prepare("INSERT INTO games(key,name,art,added,author) VALUES('eldenring','Elden Ring','/art/eldenring.jpg',?,'81002')").run(now);
 db.prepare("INSERT INTO twitch_votes(voter,game,at) VALUES('81002','eldenring',?)").run(now);
 const regular=()=>[db.prepare("SELECT * FROM games ORDER BY key").all(),db.prepare("SELECT * FROM twitch_votes ORDER BY voter").all()];
 const qualifying=()=>[db.prepare("SELECT * FROM yrg26_games ORDER BY key").all(),db.prepare("SELECT * FROM yrg26_votes WHERE battle=0 ORDER BY voter").all()];
 const prior=regular();
 async function post(who,url,body){
   const response=await who.post(url,body),data=await response.json();
   assert.equal(response.status,200,data.error);return data;
 }
 const add=(who,event,name)=>post(who,"/api/poll",{action:"add",match:event.match,name,ballot:event.ballot});
 function clock(seconds){
   const pad=n=>String(n).padStart(2,"0");
   assert.equal(all('[role="timer"]').length,1);
   assert.equal(get("#battle-now .yrg-time").textContent,pad(Math.floor(seconds/60))+":"+pad(seconds%60));
 }
 function closed(done){
   assert(!find('[role="timer"], .yrg-time, .bt-battle-time, .bt-match.is-live, button.bt-side, .vote, .suggest, .undo-vote'));
   assert.doesNotMatch(get("#battle-now").textContent,/\d+:\d\d/);
   assert.equal(all(".bt-match.is-done").length,done);
 }
 async function start(id,seconds){
   const {control}=await (await owner.get("/api/admin")).json();
   assert.equal(control.event.status,"waiting");assert.equal(control.event.next,id);
   const {control:{event}}=await post(owner,"/api/admin",{action:"start",match:id,seconds,version:control.version});
   assert.equal(event.ends,now+seconds*1000);
   await app.refresh();clock(seconds);
   return event;
 }
 function bracket(seeds){
   assert.deepEqual(all("#battle-schedule .bt-round").map(r=>all(".bt-match",r).length),[8,4,2,1]);
   for(const [i,pair] of pairs.entries()){
     const expected=pair.map(n=>i<8?seeds[n-1]:winners[n]).filter(Boolean);
     const shown=all(".bt-side[data-key]",match(i+1));
     assert.equal(shown.length,expected.length,"Known sides for battle "+(i+1));
     shown.forEach((el,j)=>{
       const {key,name,seed,art}=expected[j];
       assert.equal(el.getAttribute("data-key"),key);
       assert.equal(el.getAttribute("data-seed"),String(seed));
       assert.equal(get(".bt-name",el).textContent,name);
       assert.equal(get("img",el).getAttribute("src"),art);
       assert.equal(el.className.includes("has-won"),winners[i+1]?.key===key);
     });
   }
 }
 function selection(picked){
   assert.equal(choices().length,2);assert.equal(cards().length,2);
   for(const [i,side] of choices().entries()){
     const card=cards()[i],mine=picked===i;
     for(const button of [side,get(".vote",card)]){
       assert.equal(button.getAttribute("aria-pressed"),String(mine));
       assert.equal(button.getAttribute("aria-disabled"),String(picked!==null&&!mine));
       if(picked!==null&&!mine)assert.equal(button.getAttribute("aria-describedby"),"vote-limit");
     }
     assert.equal(get(".score strong",card).textContent,mine?"1":"0");
     assert.equal(get(".bt-pts",side).textContent.trim().split(" ")[0],mine?"1":"0");
     if(mine)assert.match(get(".bt-action",side).textContent,/undo/i);
     assert.equal(find("img[data-avatar]",card)?.getAttribute("src"),mine?voter.profile.avatar:undefined);
   }
 }
 // The DOM helper yields briefly after dispatch. A local SQLite write plus
 // React's commit can take longer when the build is running. Wait on both
 // outcomes without sending another vote or loosening the request count.
 async function waitForVote(before,picked){
   const deadline=performance.now()+2500;
   while(performance.now()<deadline){
     if(writes.length>before&&choices().length===2&&Array.from(choices()).every((el,i)=>
       el.getAttribute("aria-pressed")===String(i===picked)&&
       el.getAttribute("aria-disabled")===String(picked!==null&&i!==picked)))break;
     await settle();
   }
   assert.equal(writes.length,before+1,"One request per action");
   selection(picked);
 }
 async function click(event,target,mode,picked){
   const before=writes.length;
   await activate(target,mode);
   await waitForVote(before,picked);
   const {status,ballot,match,action}=writes.at(-1);
   assert.deepEqual([status,ballot,match,action],[200,event.ballot,event.match,picked===null?"remove":"add"]);
 }

 closed(0);bracket([]);
 await move(now+90000);closed(0);
 const open=await start(0,93);
 assert(!find("button.bt-side"));get(".suggest");
 for(const [i,{title,image}] of catalog.entries()){
   now+=100;
   assert.equal(readFileSync(new URL("../../public/art/"+image,import.meta.url)).readUInt16BE(),0xffd8);
   await add(await mock.login(app.backend,82000+i),open,title);
   if(i===3){
     await app.refresh();bracket((await client.poll()).event.seeds);
     assert.equal(all(".bt-side[data-key]").length,4);
   }
 }
 await app.refresh();
 const initial=(await client.poll()).event.seeds;
 assert.deepEqual(initial.map(s=>s.name),catalog.slice(0,16).map(x=>x.title));
 bracket(initial);
 // Boost the last nomination above the cut line. The projection must change
 // immediately without removing either nonqualifier from open voting.
 await add(voter,open,catalog[17].title);await app.refresh();
 const {games,event:{seeds}}=await client.poll();
 assert.equal(games.length,18);assert.equal(all(".entry").length,18);
 assert.deepEqual(seeds.map(s=>[s.name,s.art]),[catalog[17],...catalog.slice(0,15)].map(x=>[x.title,"/art/"+x.image]));
 bracket(seeds);assert(!find("button.bt-side"));
 await move(open.ends-3000);clock(3);
 await move(open.ends);closed(0);bracket(seeds);
 const locked=qualifying();assert.equal(locked[0].length,18);assert.equal(locked[1].length,19);

 for(let id=1;id<=15;id++){
   await move(now+15000);closed(id-1);
   const battle=await start(id,60+id);
   bracket(seeds);
   assert.equal(all(".bt-match.is-live").length,1);
   assert.equal(get(".bt-match.is-live").getAttribute("data-battle"),String(id));
   assert.equal(choices().length,2);assert.equal(all("button.bt-side",match(id)).length,2);
   assert.equal(cards().length,2);
   const currentRound=id<=8?0:id<=12?1:id<=14?2:3;
   assert.equal(get('.bt-round[data-selected="true"]').getAttribute("id"),"round-"+currentRound);
   assert.equal(get('.bt-round[data-live="true"]').getAttribute("id"),"round-"+currentRound);
   const activeClock=get('.yrg-round-heading [role="timer"]');
   assert.equal(activeClock.getAttribute('aria-label'),"Time left in battle "+id);
   assert.equal(all('.bt-battle-time').length,1);
   const echo=get('.bt-round[data-live="true"] h3 .bt-battle-time');
   assert.equal(echo.getAttribute('aria-hidden'),"true");
   assert.equal(echo.textContent,"Battle "+String(id).padStart(2,"0")+" · "+activeClock.textContent);
   const later=[8,12,14,15][currentRound]-id;
   assert.equal(get('#battle-now .yrg-eyebrow').textContent,later?
     later+" more "+(later===1?"battle":"battles")+" in this round":"Last battle in this round");
   if(id===1){
     const mode=get(".bt-mode");
     assert.equal(mode.getAttribute("aria-pressed"),"false");
     await activate(mode,"Enter");assert(get(".bt-wide #bracket-tree"));
     assert.equal(mode.getAttribute("aria-pressed"),"true");
     assert.equal(all(".bt-wide .bt-match").length,15);
     await activate(mode,"pointer");assert(!find(".bt-wide"));
     // Exercise the round switcher used on narrow screens. DOM only, no layout.
     for(const round of [1,2,3,0]){
       const control=get('.bt-nav [aria-controls="round-'+round+'"]');
       await activate(control,round%2?"Enter":"pointer");
       assert.equal(control.getAttribute("aria-pressed"),"true");
       assert.equal(all('.bt-round[data-selected="true"]').length,1);
       assert.equal(get('.bt-round[data-selected="true"]').getAttribute("id"),"round-"+round);
     }
   }
   const pair=pairs[id-1].map(n=>id<=8?seeds[n-1]:winners[n]);
   for(const [i,card] of cards().entries()){
     assert.equal(get(".game-title h3",card).textContent,pair[i].name);
     assert.equal(get(".cover img",card).getAttribute("src"),pair[i].art);
   }
   selection(null);
   if(id===1){
     for(const target of [get("img",choices()[0]),get(".game-title h3",cards()[1])]){
       await activate(target);
       assert.equal(get("dialog[open] .twitch-link").getAttribute("href"),"/api/auth/twitch");
       await keypress(get("dialog .close"),"Escape");
       assert(!find("dialog[open]"));assert.equal(writes.length,0);
     }
     client=voter;await app.refresh();
     await click(battle,get("img",choices()[0]),"pointer",0);
     await activate(choices()[1],"Enter");await activate(get(".cover img",cards()[1]));
     assert.equal(writes.length,1);selection(0);
     await click(battle,get(".bt-name",choices()[0]),"pointer",null);
     await click(battle,choices()[1],"Enter",1);
     await click(battle,choices()[1]," ",null);
     await click(battle,get(".cover img",cards()[0]),"pointer",0);
     await click(battle,get(".game-title h3",cards()[0]),"pointer",null);
     await click(battle,get(".vote",cards()[1])," ",1);
     await click(battle,get(".vote",cards()[1]),"Enter",null);
     const resume=app.pauseVotes(),before=writes.length;
     try{
       await activate(choices()[0]);await activate(get(".game-title h3",cards()[0]));
     }finally{resume()}
     await waitForVote(before,0);
     assert.match(get(".undo-vote").getAttribute("aria-label"),/^Undo vote for /);
     await click(battle,get(".undo-vote")," ",null);
     assert.equal(app.d.activeElement,get(".vote",cards()[0]),"Summary Undo returns to the corresponding card");
   }
   // Battle 1 ends 0–0. Two 1–1 quarterfinals test the original
   // qualifying seed on each side. Other battles advance the right side.
   const tied=id===1||id===9||id===10;
   if(id!==1){
     await click(battle,choices()[1],id%2?"Enter":"pointer",1);
     await app.refresh();selection(1);
     if(tied)await add(owner,battle,pair[0].name);
   }
   winners[id]=tied&&pair[0].seed<pair[1].seed?pair[0]:pair[1];
   if(id===2){
     // Keep results in flight across the cutoff. The local display should
     // stop ticking and accepting clicks before the fresh snapshot arrives.
     await move(battle.ends-200);
     const hold=Promise.withResolvers(),before=writes.length;
     delayedRead=hold.promise;
     try{
       now=battle.ends;
       await sleep(500);
       assert(!find('[role="timer"], .yrg-time, .bt-battle-time'),"Expired timer visible while waiting for results");
       assert.equal(choices().length,0);
       const target=get(".vote",cards()[1]);
       assert.equal(target.getAttribute("aria-disabled"),"true");
       await activate(target);
       assert.equal(writes.length,before);
     }finally{delayedRead=null;hold.resolve()}
     await settle();
   }
   await move(battle.ends);closed(id);bracket(seeds);
   const result=(await voter.poll()).event.battles[id-1];
   assert.deepEqual(result.votes,id===1?[0,0]:tied?[1,1]:[0,1]);
   assert.equal(result.tie,tied);assert.equal(result.winner.key,winners[id].key);
   assert.equal(get(".bt-head b",match(id)).textContent,tied?"Seed tiebreak":"Final score");
 }
 assert.equal(get("#yrg-winner").textContent,winners[15].name);
 assert(get(".bt-winner").textContent.includes(winners[15].name));
 assert.equal(get(".bt-winner img").getAttribute("src"),winners[15].art);
 assert.deepEqual(regular(),prior);assert.deepEqual(qualifying(),locked);
 assert.equal(app.offline.length,0);assert.equal(mock.calls.unexpected,0);assert.deepEqual(mock.issues,[]);
 console.log("PASS manual public React UI in simulated DOM. Idle without timer, 18 nominations, top-16 images, 15 explicit battles, sign-in, pointer and keyboard vote/undo, locking, avatars, expiry, ties, advancement, winner and separate poll preservation.");
}finally{
 app?.dispose();mock.restore();
 for(const [key,value] of Object.entries(original)){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
 }
}
