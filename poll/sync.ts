import {bundledCount,extendCatalog} from "./catalog";
type Pair=[number,string];
type Snapshot={at:number;rows:Pair[]};
export type SyncInfo={size:number;state:"loading"|"cached"|"ready"|"local"};
const feeds=[
 "https://raw.githubusercontent.com/jsnli/steamappidlist/master/data/games_appid.json",
 "https://raw.githubusercontent.com/Austrum-lab/steam-appdb/master/data/game.json"
];
export function parseGames(input:unknown):Pair[]{
 if(!Array.isArray(input)||input.length>1000000)throw Error("Invalid catalog");
 const out:Pair[]=[];
 for(const row of input){
  const id=Number(row?.appid),name=row?.name;
  if(Number.isSafeInteger(id)&&id>0&&id<100000000&&typeof name==="string"&&name.length>0&&name.length<=96)out.push([id,name])
 }
 if(out.length<10000||!out.some(([id,name])=>id===413150&&name.toLowerCase()==="stardew valley"))throw Error("Incomplete catalog");
 return out
}
function saved(write?:Snapshot):Promise<Snapshot|undefined>{
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==="undefined"){resolve(undefined);return}
  const db=indexedDB.open("yrg-steam-data-v2",1);
  db.onupgradeneeded=()=>db.result.createObjectStore("index");
  db.onerror=()=>reject(db.error);db.onblocked=()=>resolve(undefined);
  db.onsuccess=()=>{
   try{
    const tx=db.result.transaction("index",write?"readwrite":"readonly");
    const handle=tx.objectStore("index");
    const op=write?handle.put(write,"titles"):handle.get("titles");
    tx.oncomplete=()=>{db.result.close();resolve(write?undefined:op.result)};
    tx.onabort=()=>{db.result.close();reject(tx.error)}
   }catch(e){db.result.close();reject(e)}
  }
 })
}
export async function downloadIndex(){
 for(const endpoint of feeds){
  try{
    const res=await fetch(endpoint,{credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(18000)});
    if(!res.ok||Number(res.headers.get("content-length"))>50000000)continue;
    const rows=parseGames(await res.json());
    return rows
  }catch{}
 }
 return null
}
let inProgress:Promise<SyncInfo>|undefined;
async function update():Promise<SyncInfo>{
 const prior=await saved().catch(()=>undefined);
 if(prior&&Date.now()-prior.at<86400000&&prior.rows?.length>10000)return {size:await extendCatalog(prior.rows),state:"cached"};
 const next=await downloadIndex();
 if(next){
   const size=await extendCatalog(next);
   void saved({at:Date.now(),rows:next}).catch(()=>{});
   return {size,state:"ready"}
 }
 if(prior?.rows?.length)return {size:await extendCatalog(prior.rows),state:"cached"};
 return {size:bundledCount,state:"local"}
}
export function syncCatalog(){
 if(!inProgress)inProgress=update().catch(()=>({size:bundledCount,state:"local" as const}));
 return inProgress
}
export function retrySync(){inProgress=undefined;return syncCatalog()}
