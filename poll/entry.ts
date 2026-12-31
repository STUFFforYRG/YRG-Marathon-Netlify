import {connect,type Database} from "../db/libsql.mjs";
import {auth,type TwitchEnv} from "./auth";
import {admin} from "./admin-server";
import {fourPoll} from "./four-poll";
import {isManual} from "./manual-control";
import {poll,reply,search} from "./server";

type Settings=TwitchEnv & {YRG_FINAL_FOUR?:string;YRG_TOURNAMENT?:string;YRG_OWNER_TWITCH_ID?:string;YRG_FROZEN_OPENING?:string;PUBLIC_ORIGIN?:string;TURSO_DATABASE_URL?:string;TURSO_AUTH_TOKEN?:string};
const privateHeaders={"Cache-Control":"private, no-store","CDN-Cache-Control":"no-store","Netlify-CDN-Cache-Control":"no-store","Referrer-Policy":"no-referrer"};
export function noHead(){return new Response(null,{status:405,headers:privateHeaders})}
export async function handle(raw:Request,env:Settings,existing?:Database):Promise<Response>{
 try{
  if(raw.method==="HEAD")return noHead();
  const route=new URL(raw.url);
  const publicURL=new URL(env.PUBLIC_ORIGIN||"");
  const local=publicURL.protocol==="http:"&&["localhost","127.0.0.1"].includes(publicURL.hostname);
  // Never derive a callback URL from a forwarded host or untrusted query string.
  if((!local&&publicURL.protocol!=="https:")||publicURL.origin!==env.PUBLIC_ORIGIN||
     (raw.headers.get("host")||route.host).toLowerCase()!==publicURL.host)
    return reply({error:"Use the configured poll address."},403);
  const origin=raw.headers.get("origin");
  if(origin&&origin!==publicURL.origin)return reply({error:"Use the poll in this tab."},403);
  let body:string|undefined;
  if(raw.method==="POST"&&(route.pathname==="/api/poll"||route.pathname==="/api/admin")){
   const text=await raw.text();
   if(text.length>4096||new TextEncoder().encode(text).byteLength>4096)
      return reply({error:"Title too long."},413);
   body=text;
  }
  const req=new Request(publicURL.origin+route.pathname+route.search,{method:raw.method,headers:raw.headers,body});
  let response:Response;
  if(route.pathname==="/api/search")response=await search(req);
  else{
   const db=existing??connect(env);
   // A misconfigured opt-in must never route Final Four requests to the regular poll.
   if(env.YRG_FINAL_FOUR==="1"&&!isManual(env)&&["/api/poll","/api/admin"].includes(route.pathname))
    response=reply({error:"Final Four requires the completed manual tournament."},503);
   else if(route.pathname==="/api/poll"&&env.YRG_FINAL_FOUR==="1")response=await fourPoll(req,db,env);
   else if(route.pathname==="/api/poll")response=await poll(req,db,env);
   else if(route.pathname==="/api/admin")response=await admin(req,db,env);
   else if(route.pathname.startsWith("/api/auth/"))response=await auth(req,db,env);
   else return reply({error:"Unknown poll route."},404);
  }
  for(const [name,value] of Object.entries(privateHeaders))response.headers.set(name,value);
  return response;
 }catch{
  return Response.json({error:"The poll is unavailable. Check the server configuration and database."},
   {status:503,headers:privateHeaders})
 }
}
export function route(req:Request){
 return handle(req,{
  PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN,
  YRG_FINAL_FOUR:process.env.YRG_FINAL_FOUR,
  YRG_TOURNAMENT:process.env.YRG_TOURNAMENT,
  YRG_OWNER_TWITCH_ID:process.env.YRG_OWNER_TWITCH_ID,
  YRG_FROZEN_OPENING:process.env.YRG_FROZEN_OPENING,
  TWITCH_CLIENT_ID:process.env.TWITCH_CLIENT_ID,
  TWITCH_CLIENT_SECRET:process.env.TWITCH_CLIENT_SECRET,
  TWITCH_REDIRECT_URI:process.env.TWITCH_REDIRECT_URI,
  TURSO_DATABASE_URL:process.env.TURSO_DATABASE_URL,
  TURSO_AUTH_TOKEN:process.env.TURSO_AUTH_TOKEN
 })
}
