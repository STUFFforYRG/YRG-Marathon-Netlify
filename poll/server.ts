import {scheduledPoll} from "./scheduled-server";
import type {Database} from "../db/libsql.mjs";
import {configFor,fromSite,sessionSnapshot,SQL_TIME,type TwitchEnv} from "./auth";
import { type Choice, type Standing, compact, clean, header, known, order, catalogSearch, mergeResults, steamNumber, enrich } from "./catalog";

type StoreRecord={id:number;name:string;type:string;tiny_image?:string};
export function reply(payload:unknown,status=200) {
 return new Response(JSON.stringify(payload),{status,headers:{"Content-Type":"application/json;charset=utf-8","Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff"}})
}
function steamArt(value:unknown,id:number) {
 if (typeof value==="string" && value.length<500) {
  try {
   const url=new URL(value);
   if(url.protocol==="https:" && !url.username && !url.password && !url.port && /(^|\.)steamstatic\.com$/.test(url.hostname) && url.pathname.includes("/apps/"+id+"/") && /\.(jpg|png|webp)$/i.test(url.pathname)) return url.origin+url.pathname
  } catch {}
 }
 return header(id)
}
function wikiImage(value:unknown){
 if(typeof value!=="string" || value.length>500) return "";
 try{
  const url=new URL(value);
  if(url.origin==="https://upload.wikimedia.org" && url.pathname.startsWith("/wikipedia/") && /\.(?:jpe?g|png|webp)$/i.test(url.pathname))return url.origin+url.pathname
 }catch{}
 return ""
}
async function secondary(query:string){
 const params=new URLSearchParams({action:"query",format:"json",formatversion:"2",generator:"search",gsrsearch:query+" video game",gsrlimit:"6",prop:"pageimages|description",piprop:"thumbnail",pithumbsize:"500",pilicense:"any"});
 type Page={title:string;description?:string;thumbnail?:{source?:string}};
 const response=await fetch("https://en.wikipedia.org/w/api.php?"+params.toString(),{headers:{"User-Agent":"YRGMarathon/1.0 (game artwork lookup)","Accept":"application/json"},signal:AbortSignal.timeout(2600)});
 if(!response.ok)throw new Error("Lookup unavailable");
 const result=await response.json() as {query?:{pages?:Page[]}};
 const options:Choice[]=[];
 for(const page of result.query?.pages||[]){
  if(!/video game|platform game|role-playing game/i.test(page.description||"") || /series|franchise|film|novel|soundtrack/i.test(page.description||""))continue;
  const name=clean(page.title).replace(/ \((\d{4} )?video game\)$/i,"");
  const art=wikiImage(page.thumbnail?.source);
  if(art && compact(name) && name.length<=96 && (compact(name).includes(compact(query)) || compact(query).includes(compact(name)))) options.push(known(name)||{name,key:compact(name),art})
 }
 return options
}
const cache=new Map<string,{expires:number;games:Choice[];limited?:boolean}>();
const inFlight=new Map<string,Promise<{games:Choice[];limited?:boolean}>>();
async function lookup(query:string, local:Choice[]) {
 const id=steamNumber(query);
 let live:Choice[]=[],limited=false;
 try{
  if(id&&!known("",id)){
   const detail=await fetch("https://store.steampowered.com/api/appdetails?appids="+id+"&cc=US&l=english",{signal:AbortSignal.timeout(2700)});
   if(!detail.ok)throw Error();
   const response=await detail.json() as Record<string,{success:boolean;data:{name:string;steam_appid:number;type:string;header_image:string}}>;
   const info=response[id]?.data;
   if(info?.type==="game"&&info.steam_appid===id&&info.name?.length<=96){
    const name=clean(info.name);
    live.push({name,steamId:id,key:compact(name),art:steamArt(info.header_image,id)})
   }
  }
  if(!live.length&&!/store\.steampowered\.com/i.test(query)){
   const url="https://store.steampowered.com/api/storesearch/?term="+encodeURIComponent(query)+"&l=english&cc=US";
   const res=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(2900)});
   if(!res.ok)throw Error();
   const {items}=await res.json() as {items:StoreRecord[]};
   for(const item of items||[]){
    if(item.type!=="app"||!Number.isSafeInteger(item.id)||item.id<=0||typeof item.name!=="string")continue;
    const name=clean(item.name);
    if(!compact(name)||name.length>96||/\b(soundtrack|dlc|season pass|artbook|demo|upgrade pack|digital art book|expansion pass|playtest|dedicated server)\b/i.test(name))continue;
    const record=known(name,item.id);
    live.push({name:record?.name||name,key:record?.key||compact(name),steamId:record?.steamId||item.id,art:record?.art.startsWith("/")?record.art:steamArt(item.tiny_image,item.id)})
   }
  }
 }catch{limited=true}
 if(!live.length&&!local.length&&!id){
  const more=await secondary(query).catch(()=>[]);
  live=more;
 }
 return {games:mergeResults(query,[],local,live),limited:limited&&!live.length}
}
export async function search(request:Request) {
 const query=clean(new URL(request.url).searchParams.get("q")||"").slice(0,180);
 if(!compact(query))return reply({games:[]});
 const key=query.toLowerCase(),hit=cache.get(key);
 if(hit&&hit.expires>Date.now())return reply({games:hit.games,limited:hit.limited});
 const local=catalogSearch(query);
 const id=steamNumber(query);
 if(query.length<2||known(query)||(id&&known("",id))||new URL(request.url).searchParams.get("offline")==="1")return reply({games:local});
 if(!inFlight.has(key)){
  if(inFlight.size>=24)return reply({games:local,limited:true});
  inFlight.set(key,lookup(query,local).finally(()=>inFlight.delete(key)));
 }
 const result=await inFlight.get(key)!;
 if(cache.size>=240)cache.delete(cache.keys().next().value!);
 cache.set(key,{...result,expires:Date.now()+(result.limited?15000:600000)});
 return reply(result)
}
type Entry={key:string;name:string;art:string;steam_id:number|null;added:number;mine:number;avatars:string};
// Resolve every count and every strip from the same active votes, in one snapshot.
// The public board deliberately omits voter IDs, display names and session data.
const readSql=`SELECT g.key,g.name,g.art,g.steam_id,g.added,
 EXISTS(SELECT 1 FROM twitch_votes v WHERE v.game=g.key AND v.voter=?) AS mine,
 (SELECT json_group_array(avatar) FROM
  (SELECT p.avatar FROM twitch_votes v JOIN twitch_profiles p ON p.id=v.voter
   WHERE v.game=g.key ORDER BY v.at DESC,v.voter)) AS avatars
 FROM games g
 WHERE EXISTS(SELECT 1 FROM twitch_votes v WHERE v.game=g.key)`;
function board(rows:Entry[]):Standing[] {
 return rows.map(row=>{
  const avatars=JSON.parse(row.avatars) as string[];
  return enrich({key:row.key,name:row.name,art:row.art,steamId:row.steam_id,
   score:avatars.length,mine:!!row.mine,added:row.added,avatars})
 }).sort(order)
}
export function nomination(title:string,id:number|null,art?:string){
 const choice=known(title,id);
 return {key:choice?.key||compact(title),name:choice?.name||title,steamId:choice?.steamId||id,
  art:choice?.art.startsWith("/")?choice.art:(id?steamArt(art,id):choice?.art||wikiImage(art))};
}
export async function poll(request:Request,db:Database,env:TwitchEnv & {YRG_TOURNAMENT?:string}) {
 if(env.YRG_TOURNAMENT)return scheduledPoll(request,db,env,nomination);
 const configured=!!configFor(request,env);
 const {account,revision,digest,client}=await sessionSnapshot(request,db,env);
 const user=account?{name:account.name,avatar:account.avatar}:null;
 const voter=account?.id||"";
 const read=db.prepare(readSql).bind(voter);
 if(request.method==="GET"){
  if(request.headers.get("x-yrg-revision")===revision)
   return new Response(null,{status:204,headers:{"Cache-Control":"private, no-store"}});
  return reply({games:board((await read.all<Entry>()).results),user,configured,revision});
 }
 if(!account)return reply({error:"Sign in with Twitch to vote.",user:null,configured},401);
 if(!fromSite(request))return reply({error:"Use the poll in this tab."},403);
 if(request.method!=="POST" || !request.headers.get("content-type")?.startsWith("application/json"))return reply({error:"Invalid request."},400);
 if(Number(request.headers.get("content-length")||0)>4096)return reply({error:"Title too long."},413);
 const input=await request.json().catch(()=>null) as {name?:string;art?:string;steamId?:number;action?:string}|null;
 if(input&&Object.prototype.hasOwnProperty.call(input,"match"))return reply({error:"Refresh to see the current poll."},400);
 if(!input||typeof input.name!=="string"||!["add","remove"].includes(input.action||""))return reply({error:"Choose a game first."},400);
 const title=clean(input.name);
 if(!compact(title)||title.length>96||/(https?:|www\.|[<>])/i.test(title))return reply({error:"Enter a game title, up to 96 characters."},400);
 const id=Number.isSafeInteger(input.steamId)&&input.steamId!>0&&input.steamId!<100000000?input.steamId!:null;
 const {key:game,name,art:artwork,steamId:app}=nomination(title,id,input.art);
 const now=Date.now();
 // Derive the target inside the transaction so simultaneous aliases cannot split a Steam app.
 const target=app?"COALESCE((SELECT key FROM games WHERE steam_id=? LIMIT 1),?)":"?";
 const params=app?[app,game]:[game];
 // One conditional SQL batch holds the write lock through the final read. Guard the nomination
 // itself as well as the vote, so a blocked second choice cannot leave an empty row.
 // Recheck this exact session after BEGIN IMMEDIATE. Expire it once at
 // admission so every statement uses the same decision even at a cutoff.
 const expire=db.prepare(`DELETE FROM auth_sessions WHERE digest=? AND expires<=${SQL_TIME}`).bind(digest);
 const allowed="EXISTS (SELECT 1 FROM auth_sessions WHERE digest=? AND client=? AND user_id=?)";
 const identity=[digest,client,voter];
 const verify=db.prepare("SELECT "+allowed+" AS allowed").bind(...identity);
 const statements=input.action==="add"?[
   db.prepare(`INSERT INTO games (key,name,art,steam_id,added,author)
    SELECT ${target},?,?,?,?,?
    WHERE ${allowed} AND NOT EXISTS (SELECT 1 FROM twitch_votes WHERE voter=?)
      AND (SELECT count(*) FROM games WHERE author=? AND added>?) < 20
    ON CONFLICT(key) DO UPDATE SET art=excluded.art,steam_id=excluded.steam_id
    WHERE (games.art='' OR games.steam_id IS NULL) AND excluded.art!=''`)
     .bind(...params,name,artwork,app,now,voter,...identity,voter,voter,now-300000),
   db.prepare("INSERT INTO twitch_votes (voter,game,at) SELECT ?,key,? FROM games WHERE key="+target+" AND "+allowed+" ON CONFLICT(voter) DO NOTHING")
    .bind(voter,now,...params,...identity)
 ]:[
   db.prepare("DELETE FROM twitch_votes WHERE voter=? AND game="+target+" AND "+allowed).bind(voter,...params,...identity)
 ];
 const batch=await db.batch<Entry & {allowed?:number}>([expire,verify,...statements,read]);
 if(!batch[1].results[0]?.allowed)return reply({error:"Sign in with Twitch to vote.",user:null,configured},401);
 const games=board(batch[batch.length-1].results);
 const result=(app&&games.find(g=>g.steamId===app))||games.find(g=>g.key===game);
 const active=games.find(g=>g.mine);
 if(input.action==="add"&&active&&active.key!==result?.key)
  return reply({error:"Undo your current vote before picking another game.",user,configured,games,changed:false},409);
 if(!result&&input.action==="add")return reply({error:"Too many new suggestions. Try again in a few minutes."},429);
 return reply({games,user,configured,key:result?.key||game,changed:!!batch[batch.length-2].meta.changes})
}
