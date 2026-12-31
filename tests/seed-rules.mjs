// Compare both original bracket implementations and the new three-match bracket.
// Optional argument points to an isolated original source directory.
import {buildSync} from "esbuild";
import assert from "node:assert/strict";
import {resolve} from "node:path";
const current=resolve(import.meta.dirname,"..");
const baseline=process.argv[2]?resolve(process.argv[2]):current;
async function load(root,name){
 const source=buildSync({entryPoints:[resolve(root,"poll/"+name+".ts")],bundle:true,write:false,platform:"node",target:"node24",format:"esm"}).outputFiles[0].text;
 return import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
}
const {manualEvent}=await load(baseline,"manual");
const {eventAt}=await load(baseline,"tournament");
const {fourState}=await load(current,"final-four");
const standings=Array.from({length:16},(_,i)=>({key:"seed"+(i+1),name:"Old "+(i+1),score:16-i,added:i,mine:false,art:""}));
const windows=standings.map((_,match)=>({match,start:match*1000,end:(match+1)*1000}));
const opens=Date.parse("2026-12-26T23:45:00Z"),cutoff=Date.parse("2026-12-27T05:00:00Z");
assert.equal(manualEvent(1999,windows.slice(0,2),standings,{}).battles[0].winner,null);
for(const points of [0,3]){
 const ballots=Object.fromEntries(windows.map(({match})=>[match,Object.fromEntries(standings.map(g=>[g.key,points]))]));
 for(const e of [manualEvent(16000,windows,standings,ballots),eventAt(cutoff,opens,opens+60000,standings,ballots)]){
  assert.equal(e.champion.seed,1);
  for(const b of e.battles){
   assert.deepEqual(b.votes,[points,points]);assert(b.tie);
   assert.equal(b.winner.seed,Math.min(b.left.seed,b.right.seed));
  }
 }
}
console.log("PASS original manual and scheduled code, 15 x 2 x 2 = 60 closed results at 0-0 or 3-3, no early manual result.");
function* permutations(xs){
 if(xs.length===0){yield [];return}
 for(const x of xs)for(const rest of permutations(xs.filter(i=>i!==x)))yield [x,...rest];
}
const project=(keys,rounds,now=10000)=>fourState({serverNow:now,control:{version:1,captured:1,timers:JSON.stringify({legacyFinished:true,windows:[]})},four:{version:5,settings:JSON.stringify({keys,locked:!!rounds.length,plan:{defaults:[1200,2100],overrides:{}}}),rounds:JSON.stringify(rounds)}}).event;
const entries=project([],[]).seeds;
assert.deepEqual(Object.fromEntries(entries.map(x=>[x.name,x.seed])),{"Red Dead Redemption 2":1,"Batman: Arkham Asylum":2,"Yakuza 0":5,"The Elder Scrolls V: Skyrim":10});
const scores=[[0,0],[2,2],[1,0],[0,1]];
const expected=(a,b,v)=>v[0]===v[1]?Math.min(a.seed,b.seed):v[0]?a.seed:b.seed;
const round=(match,votes)=>({id:match+1,match,start:match*1000,end:(match+1)*1000,seconds:1,votes,revision:0,token:match+1});
let count=0;
for(const p of permutations(entries)){
 const keys=p.map(g=>g.key);
 for(const v of scores)for(const w of scores)for(const z of scores){
  const rows=[round(1,v),round(2,w),round(3,z)];
  const e=project(keys,rows,4000);
  assert.deepEqual(e.battles.slice(0,2).flatMap(b=>[b.left.key,b.right.key]),keys);
  const [a,b,final]=e.battles;
  assert.equal(a.winner.seed,expected(p[0],p[1],v));assert.equal(b.winner.seed,expected(p[2],p[3],w));
  assert.equal(final.left.key,a.winner.key);assert.equal(final.right.key,b.winner.key);
  assert.equal(e.champion.seed,expected(a.winner,b.winner,z));
  assert.equal(project(keys,rows,3999).champion,null);
  assert.equal(e.next,null);assert.equal(e.ends,0);count++;
 }
}
assert.equal(count,1536);
assert.throws(()=>project(entries.map(e=>e.key),[round(1,[1,1]),{...round(2,[1,0]),match:1}]),/Incompatible/);
console.log("PASS 24 ordered draws x 64 score combinations = 1536 paths including 0-0, 2-2, left and right wins. Duplicate active rounds refused.");
