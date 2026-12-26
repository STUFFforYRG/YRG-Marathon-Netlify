import assert from "node:assert/strict";
import {openApp} from "./app.mjs";
import {readFileSync,readdirSync} from "node:fs";
const app=openApp(":memory:");
const cases=[["Outer Wilds",753640,"outerwilds"],["Balatro",2379780,"balatro"],["Stardew Valley",413150,"stardew"],["The Outer Worlds",578650,"outerworlds"],["Hollow Knight",367520,"hollowknight"],["Return of the Obra Dinn",653530,"obradinn"],["The Case of the Golden Idol",1677770,"goldenidol"]];
globalThis.fetch=async()=>{throw new Error("Online catalog disabled for this test")};
const local=async path=>app.handle(new Request("http://localhost:4788"+path));
async function search(query){
 const result=await local("/api/search?offline=1&q="+encodeURIComponent(query));
 assert.equal(result.status,200);
 return (await result.json()).games[0]
}
try{
 const covers=readdirSync(new URL("../public/art/",import.meta.url));
 assert.equal(covers.length,75);
 for(const name of covers){
   const buffer=readFileSync(new URL("../public/art/"+name,import.meta.url));
   assert(buffer.length>1000&&buffer[0]===255&&buffer[1]===216);
 }
 for(const [name,id,picture] of cases){
   for(const query of [name,String(id),"https://store.steampowered.com/app/"+id+"/"]){
    const game=await search(query);
    assert.equal(game?.steamId,id,query);
    assert.equal(game.art,"/art/"+picture+".jpg",query);
   }
 }
 const snapshot=JSON.parse(readFileSync(new URL("../poll/steam.json",import.meta.url),"utf8"));
 const sample=Array.from({length:80},(_,i)=>snapshot[Math.floor((i+.5)*snapshot.length/80)]);
 for(const [id,name] of sample){
   const game=await search("appid:"+id);
   assert.equal(game?.steamId,id,name);
   assert(game.art.startsWith("/art/")||game.art.includes("/apps/"+id+"/"),name);
 }
 assert.deepEqual((await (await local("/api/poll")).json()).games,[]);
 console.log("PASS: 75 packaged JPEGs, 21 lookup combinations for 7 titles, 80 sampled Steam IDs with matching artwork paths and an empty poll after search.");
}finally{app.close()}