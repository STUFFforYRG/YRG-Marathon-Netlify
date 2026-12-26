import bundled from "./steam.json";
import extras from "./local.json";

export type Choice = {key:string; name:string; art:string; steamId?:number|null; genre?:string; aliases?:string[]};
export type Standing = Choice & {score:number; mine:boolean; added:number; avatars?:string[]};
const curated:Choice[] = [
 {key:"eldenring", name:"Elden Ring", genre:"Action RPG", art:"/art/eldenring.jpg", steamId:1245620, aliases:["ER","elden ring deluxe edition"]},
 {key:"reddeadredemption2", name:"Red Dead Redemption 2", genre:"Action Adventure", art:"/art/rdr2.jpg", steamId:1174180, aliases:["RDR2","Red Dead 2","RDR II","Red Dead Redemption II","RDR 2 ultimate edition"]},
 {key:"godofwarragnarok", name:"God of War Ragnarök", genre:"Action Adventure", art:"/art/gow.jpg", steamId:2322010, aliases:["GOW Ragnarok","GOWR","God of War 5","gow 5"]},
 {key:"blackmythwukong",name:"Black Myth: Wukong",genre:"Action RPG",art:"/art/wukong.jpg",steamId:2358720,aliases:["Wukong","Black Myth Wu Kong"]},
 {key:"sekiroshadowsdietwice",name:"Sekiro: Shadows Die Twice",genre:"Action Adventure",art:"/art/sekiro.jpg",steamId:814380,aliases:["Sekiro","Sekiro Shadows Die Twice GOTY Edition"]},
 {key:"thelastofuspart1",name:"The Last of Us Part I",genre:"Survival",art:"/art/tlou.jpg",steamId:1888930,aliases:["TLOU","TLOU1","The last of us","Last of Us","The last of us 1","TLOU part 1"]},
 {key:"residentevil4",name:"Resident Evil 4",genre:"Survival Horror",art:"/art/re4.jpg",steamId:2050650,aliases:["RE4","RE4 Remake","Resident Evil 4 Remake","Resident Evil 4 2023"]},
 {key:"cyberpunk2077",name:"Cyberpunk 2077",genre:"Action RPG",art:"/art/cyberpunk.jpg",steamId:1091500,aliases:["Cyberpunk","CP2077","Cyberpunk ultimate edition"]},
];

const numerals:Record<string,string>={i:"1",ii:"2",iii:"3",iv:"4",v:"5",vi:"6",vii:"7",viii:"8",ix:"9",x:"10",xi:"11",xii:"12",xiii:"13",xiv:"14",xv:"15",xvi:"16"};
export function clean(text:string) {
 return text.replace(/[™®©\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,"").replace(/\s+/g," ").trim()
}
export function compact(text:string,roman=true) {
 let name=clean(text).normalize("NFKD").toLowerCase().replace(/\p{M}+/gu,"").replace(/&/g," and ");
 if (roman) name=name.replace(/(\s)([ivx]+)\b/g,(_,space,digits)=>space+(numerals[digits]||digits));
 return name.replace(/[^\p{L}\p{N}]+/gu,"")
}
export function hero(id:number) {return 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'+id+'/library_hero.jpg'}
export function header(id:number) {return 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'+id+'/header.jpg'}
export function sources(item:Choice, small=false) {
 if (!item.steamId || item.art?.startsWith("/"))return item.art?[item.art]:[];
 const id=item.steamId;
 const alternate="https://cdn.cloudflare.steamstatic.com/steam/apps/"+id+"/";
 return [...new Set([...(small?[item.art,header(id)]:[hero(id),item.art,header(id)]),alternate+"header.jpg",alternate+"capsule_616x353.jpg","https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/"+id+"/header.jpg"].filter(Boolean))]
}
export function steamNumber(value:string):number|null{
 const query=value.trim();
 const link=query.match(/^(?:https?:\/\/)?store\.steampowered\.com\/app\/(\d{1,8})(?:[/?#].*)?$/i);
 const num=link?.[1]||query.match(/^(?:steam:|appid:|#)?\s*(\d{2,8})$/i)?.[1];
 if(!num)return null;
 return +num===271590?3240220:+num
}
export const library:Choice[] = [...curated,...extras.map(x=>({key:compact(x.title),name:x.title,art:"/art/"+x.image,steamId:x.steamId||null,aliases:x.aliases}))];
const aliases=new Map<string,Choice>(), curatedIds=new Map<number,Choice>();
for(const item of library) {
 if(item.steamId)curatedIds.set(item.steamId,item);
 for (const text of [item.name,...item.aliases||[]]) {
  aliases.set(compact(text),item);aliases.set(compact(text,false),item)
 }
}
type RecordLine=[id:number,name:string,key:string];
const entries:RecordLine[]=[];
const byId=new Map<number,RecordLine>(), byName=new Map<string,RecordLine>();
const allowed=(id:number,name:string)=>Number.isSafeInteger(id)&&id>0&&id<100000000&&typeof name==="string"&&!!name&&name.length<=96&&!/https?:|www\.|[<>]|\b(dlc|soundtrack|demo|dedicated server|test server|artbook|playtest|season pass|expansion pass|upgrade pack|prologue demo)\b/i.test(name);
function insert(id:number,title:string) {
 if(id===271590||curatedIds.has(id)||byId.has(id)||!allowed(id,title))return;
 const name=clean(title),key=compact(name);
 if(!key||aliases.has(key))return;
 const entry:RecordLine=[id,name,key];
 byId.set(id,entry);
 if(!byName.has(key)){byName.set(key,entry);entries.push(entry)}
}
for(const [id,name] of bundled as [number,string][])insert(id,name);
export function catalogSize(){return library.length+entries.length}
export const bundledCount=catalogSize();
const resultCache=new Map<string,Choice[]>();
export async function extendCatalog(rows:[number,string][]){
 for(let i=0;i<rows.length;i++){
  insert(rows[i][0],rows[i][1]);
  if(i%3000===2999)await new Promise<void>(resolve=>setTimeout(resolve,0))
 }
 resultCache.clear();
 return catalogSize()
}
function unpack(row?:RecordLine):Choice|undefined {
 return row?{steamId:row[0],name:row[1],key:row[2],art:header(row[0])}:undefined
}
export function known(name:string,steamId?:number|null):Choice|undefined{
 const id=steamId===271590?3240220:steamId;
 if(id) {
   const pinned=curatedIds.get(id)||unpack(byId.get(id));
   if(pinned)return pinned;
 }
 const key=compact(name);
 const primary=aliases.get(key)||aliases.get(compact(name,false));
 if(primary)return primary;
 const indexed=byName.get(key);
 if(!id||indexed?.[0]===id)return unpack(indexed);
 return undefined
}
export function keyOf(name:string){return known(name)?.key||compact(name)}
export function match(item:Choice,term:string){
 const needle=compact(term,false);
 return !!needle&&([item.name,...item.aliases||[]].some(t=>compact(t,false).includes(needle)||compact(t).includes(needle))||item.key===keyOf(term)||(!!item.steamId&&item.steamId===steamNumber(term)))
}
export function catalogSearch(raw:string,limit=24):Choice[]{
 const term=clean(raw),needle=compact(term);
 if(!needle)return [];
 const tag=limit+"|"+term.toLowerCase();
 const cached=resultCache.get(tag);
 if(cached)return cached;
 const direct=known(term), id=steamNumber(term);
 const output=new Map<string,Choice>();
 const add=(game?:Choice)=>{if(game&&!output.has(game.key)&&output.size<limit)output.set(game.key,game)};
 add(direct);
 if(id)add(known("",id));
 if(id&&/store\.steampowered\.com|^(?:#|appid:|steam:)/i.test(term))return [...output.values()];
 if(needle.length===1&&direct)return [...output.values()];
 const pinned=library.filter(g=>match(g,term));
 for(const game of pinned)if(game.key.startsWith(needle))add(game);
 const prefix:RecordLine[]=[],contains:RecordLine[]=[];
 if(needle.length>=2)for(const entry of entries){
   const pos=entry[2].indexOf(needle);
   if(pos===0){prefix.push(entry);if(prefix.length>=limit)break}
   else if(pos>0&&contains.length<limit)contains.push(entry)
 }
 for(const row of prefix.sort((a,b)=>a[1].length-b[1].length))add(unpack(row));
 for(const game of pinned)add(game);
 for(const row of contains)add(unpack(row));
 const games=[...output.values()];
 if(resultCache.size>250)resultCache.delete(resultCache.keys().next().value!);
 resultCache.set(tag,games);
 return games
}
export function enrich<T extends Choice>(item:T):T{
 const found=known(item.name,item.steamId);
 if(!found)return item;
 const useArt=found.art.startsWith("/")||!item.art||(!item.steamId&&found.steamId);
 return {...item,name:found.name,art:useArt?found.art:item.art,steamId:found.steamId||item.steamId,aliases:found.aliases||item.aliases}
}
export function mergeResults(query:string,board:Choice[],local:Choice[],online:Choice[],limit=24) {
 const exact=keyOf(query),appId=steamNumber(query);
 const map=new Map<string,Choice>();
 const ids=new Map<number,string>();
 for(const game of [...board.filter(g=>match(g,query)),...local,...online]){
   const item=enrich(game);
   const key=(item.steamId&&ids.get(item.steamId))||item.key;
   const prior=map.get(key);
   if(!prior)map.set(key,item);
   else if(!prior.art||(!prior.steamId&&item.steamId)||(!prior.art.startsWith("/")&&item.art.startsWith("/"))||(item.steamId&&item.art.includes("capsule_")&&!prior.art.startsWith("/")))map.set(key,{...prior,art:item.art,steamId:item.steamId});
   if(item.steamId)ids.set(item.steamId,key);
 }
 const priority=(item:Choice)=>item.key===exact||compact(item.name)===compact(query)||!!appId&&item.steamId===appId?0:item.key.startsWith(compact(query))?1:2;
 return [...map.values()].sort((a,b)=>priority(a)-priority(b)).slice(0,limit)
}
export function order(a:Standing,b:Standing) {
 return (b.score-a.score)||(a.added-b.added)||(a.key<b.key?-1:a.key>b.key?1:0)
}
// The catalog supplies names and artwork. Only submitted games have a standing.
export function emptyBoard():Standing[]{
 return []
}
