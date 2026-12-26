// Run after building Next. Serve the actual production build only on loopback.
// Fake both upstream services in-process and fail closed on all other fetches.
import assert from "node:assert/strict";
import {createServer,request} from "node:http";
import {once} from "node:events";
import {readFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {installTwitch,origin} from "./twitch-fixture.mjs";
import {createFixture} from "./netlify-fixture.mjs";
import {applySchema} from "../scripts/schema.mjs";
import {connect} from "../db/libsql.mjs";

const dir=join(import.meta.dirname,"..");
assert(existsSync(join(dir,".next/BUILD_ID")),"Build with npm run build first");
Object.assign(process.env,{
 NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",PUBLIC_ORIGIN:origin,
 TURSO_DATABASE_URL:"libsql://poll-test.turso.io",TURSO_AUTH_TOKEN:"fake-test-token"
});
const fixture=createFixture(":memory:");
const mock=installTwitch();
const fakeProvider=globalThis.fetch;
const database="https://poll-test.turso.io/v2/pipeline";
globalThis.fetch=async function(input,init){
 const dest=new Request(input,init);
 if(dest.url===database)return fixture.fetch(dest);
 return fakeProvider(dest);
};
await applySchema(connect(process.env,fixture.fetch));
let server,app;
const stats={routes:5,staticFiles:0,requests:0,logins:0};
const cookiePairs=[];
const wire={
 async handle(req) {
  const url=new URL(req.url);
  assert.equal(url.origin,origin);
  const body=req.method==="POST"?Buffer.from(await req.arrayBuffer()):null;
  stats.requests++;
  return new Promise((resolve,reject)=>{
   const call=request({hostname:"127.0.0.1",port:server.address().port,path:url.pathname+url.search,
    method:req.method,headers:{...Object.fromEntries(req.headers),host:req.headers.get("host")||url.host}},response=>{
    const chunks=[];
    response.on("data",chunk=>chunks.push(chunk));
    response.on("error",reject);
    response.on("end",()=>{
     const headers=new Headers();
     for(const [key,values] of Object.entries(response.headersDistinct))
       for(const value of values)headers.append(key,value);
     if(headers.has("set-cookie"))cookiePairs.push(response.headersDistinct["set-cookie"]);
     const data=req.method==="HEAD"||[204,304].includes(response.statusCode)?null:Buffer.concat(chunks);
     resolve(new Response(data,{status:response.statusCode,headers}));
    });
   });
   call.on("error",reject);
   call.end(body);
  });
 }
};
try{
 const next=(await import("next")).default;
 app=next({dev:false,dir,hostname:"localhost",port:4788});
 await app.prepare();
 const handler=app.getRequestHandler();
 server=createServer((req,res)=>handler(req,res));
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const guest=mock.browser(wire);
 const root=await guest.get("/");
 assert.equal(root.status,200);
 const html=await root.text();
 assert(html.includes("YRG")&&html.includes("Marathon")&&html.includes("Leaderboard"));
 assert(!html.includes("data-game="));
 const assetPaths=[...new Set([...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(x=>x[1]))];
 assert(assetPaths.length>1);
 let css="",js="";
 for(const path of [...assetPaths,"/yrg.png","/geist.woff2","/avatar.svg","/art/outerwilds.jpg"]){
  const res=await guest.get(path);
  assert.equal(res.status,200,path);
  const data=Buffer.from(await res.arrayBuffer());
  assert(data.length>50);
  if(path.includes(".css"))css+=data.toString();
  if(path.includes(".js"))js+=data.toString();
  stats.staticFiles++;
 }
 assert(css.includes("voter-strip")&&css.includes("voter-scroll")&&css.includes("prefers-reduced-motion"));
 assert(js.includes("data-avatar")&&js.includes("/api/auth/twitch"));
 for(const secret of ["TWITCH_CLIENT_SECRET","TURSO_AUTH_TOKEN","offlinefakesecret","fake-test-token","yrg-account-preview","demo-account"])assert(!(html+js).includes(secret),secret);
 const poll=await guest.get("/api/poll");
 assert.equal(poll.status,200);
 assert.match(poll.headers.get("cache-control"),/no-store/);
 assert.match(poll.headers.get("netlify-cdn-cache-control"),/no-store/);
 assert.deepEqual((await poll.json()).games,[]);
 for(const path of ["/api/auth/twitch","/api/auth/twitch/callback"]){
  const head=await guest.request(path,{method:"HEAD"});
  assert.equal(head.status,405);assert(!head.headers.has("set-cookie"));
 }
 assert.equal((await guest.post("/api/poll",{action:"add",name:"Balatro"})).status,401);
 const result=await guest.get("/api/search?offline=1&q=Stardew%20Valley");
 assert.equal((await result.json()).games[0].steamId,413150);
 const alice=await mock.login(wire,99001);
 assert.equal(cookiePairs[0].length,1);
 assert.equal(cookiePairs[1].length,2,"Callback must clear login cookie and set session separately");
 const other=await mock.login(wire,99001);
 const bob=await mock.login(wire,99002);
 const cast=(who,name,action="add")=>who.post("/api/poll",{action,name});
 assert.equal((await cast(alice,"Outer Wilds")).status,200);
 assert.equal((await cast(other,"Balatro")).status,409);
 assert.equal((await cast(bob,"outerwilds")).status,200);
 assert.equal((await other.poll()).games[0].mine,true);
 const both=await guest.poll();
 assert.equal(both.games.length,1);
 assert.deepEqual(both.games[0].avatars.toSorted(),[alice.profile.avatar,bob.profile.avatar].sort());
 const quiet=await guest.get("/api/poll",{"x-yrg-revision":both.revision});
 assert.equal(quiet.status,204);
 assert.equal((await other.get("/api/poll",{"x-yrg-revision":both.revision})).status,200);
 assert.equal((await cast(other,"Outer Wilds","remove")).status,200);
 assert.equal((await cast(alice,"Balatro")).status,200);
 const moved=await guest.get("/api/poll",{"x-yrg-revision":both.revision});
 assert.equal(moved.status,200);
 const games=(await moved.json()).games;
 assert.deepEqual(games.find(x=>x.name==="Balatro").avatars,[alice.profile.avatar]);
 assert.deepEqual(games.find(x=>x.name==="Outer Wilds").avatars,[bob.profile.avatar]);
 const out=await alice.post("/api/auth/logout");
 assert.equal(out.status,200);
 assert.equal(cookiePairs.at(-1).length,2);
 assert.equal((await alice.poll()).user,null);
 assert.equal((await other.poll()).user.name,other.profile.name);
 const catalog=JSON.parse(readFileSync(join(dir,"poll/steam.json"),"utf8"));
 let nextId=99003,count=games.length;
 const ids=new Set(games.map(x=>x.steamId));
 for(const [id] of catalog){
  if(count>=125)break;
  if(ids.has(id)||id===480)continue;
  const res=await guest.get("/api/search?offline=1&q=appid:"+id);
  const game=(await res.json()).games[0];
  if(!game||game.steamId!==id)continue;
  const owner=await mock.login(wire,nextId++);
  const vote=await owner.post("/api/poll",{action:"add",name:game.name,steamId:id,art:game.art});
  assert.equal(vote.status,200);
  const after=await vote.json();
  assert.equal(after.games.length,++count);
  assert.equal(after.games.filter(g=>g.mine).length,1);
  ids.add(id);
 }
 const full=await guest.poll();
 assert.equal(full.games.length,125);
 assert.equal(full.games.flatMap(g=>g.avatars).length,125);
 const last=full.games.at(-1);
 const extra=await mock.login(wire,99505);
 const up=await cast(extra,last.name);
 assert.equal((await up.json()).games[0].key,last.key);
 const down=await cast(extra,last.name,"remove");
 assert.deepEqual((await down.json()).games.map(g=>g.key),full.games.map(g=>g.key));
 assert.equal(mock.issues.length,0);
 assert.equal(mock.calls.unexpected,0);
 stats.logins=mock.calls.token;
 stats.games=full.games.length;
 stats.fullBodyBytes=Buffer.byteLength(JSON.stringify(full));
 stats.quietBodyBytes=(await quiet.arrayBuffer()).byteLength;
 stats.rankMovement=[125,1,125];
 if(process.argv.includes("--load")){
  // Read-only traffic on a stable 125-game board. No HTTP traffic leaves loopback.
  const people=[guest,other,bob,extra];
  const revisions=await Promise.all(people.map(async person=>(await person.poll()).revision));
  const times=[];
  const reads={full:0,idle:0,bytes:0};
  async function one(i,timed){
   const n=i%people.length;
   const idle=Math.floor(i/4)%2===0;
   const start=performance.now();
   const result=await people[n].get("/api/poll",idle?{"x-yrg-revision":revisions[n]}:{});
   assert.equal(result.status,idle?204:200);
   const body=await result.text();
   if(idle)assert(!body);else{
    const data=JSON.parse(body);
    assert.equal(data.games.length,125);
    assert.equal(data.revision,revisions[n]);
    assert.equal(data.games.filter(g=>g.mine).length,n===1||n===2?1:0);
   }
   if(timed){
    times.push(performance.now()-start);
    reads[idle?"idle":"full"]++;reads.bytes+=Buffer.byteLength(body);
   }
  }
  for(let i=0;i<32;i++)await one(i,false);
  const start=performance.now();
  await Promise.all(Array.from({length:8},async (_,i)=>{
   for(let j=0;j<125;j++)await one(i+j*8,true);
  }));
  const ms=performance.now()-start;
  times.sort((a,b)=>a-b);
  const fixed=n=>Number(n.toFixed(2));
  stats.load={...reads,timed:times.length,concurrency:8,ms:fixed(ms),requestsPerSecond:fixed(times.length*1000/ms),
   medianMs:fixed(times[499]),p95ms:fixed(times[949]),p99ms:fixed(times[989]),errors:0};
 }
 console.log(JSON.stringify({passed:true,...stats,remoteRequests:0},null,2));
}finally{
 if(server?.listening)await new Promise(resolve=>server.close(resolve));
 await app?.close();fixture.close();mock.restore();
}
