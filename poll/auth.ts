import {createHmac,timingSafeEqual} from "node:crypto";
import type {Database} from "../db/libsql.mjs";
// Twitch is contacted only after explicit sign-in and return from the configured callback.
export type TwitchEnv={TWITCH_CLIENT_ID?:string;TWITCH_CLIENT_SECRET?:string;TWITCH_REDIRECT_URI?:string};
export type PublicUser={name:string;avatar:string};
export type Account=PublicUser & {id:string};
const cookieLifetime=45*60;
const callback="/api/auth/twitch/callback";
const idHost="https://id.twitch.tv/oauth2/";
const noStore={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
async function hash(value:string){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")
}
export function configFor(req:Request,env:TwitchEnv){
 const id=env.TWITCH_CLIENT_ID?.trim(), secret=env.TWITCH_CLIENT_SECRET?.trim(), redirect=env.TWITCH_REDIRECT_URI?.trim();
 if(!id||!secret||!redirect)return null;
 const url=new URL(req.url);
 if(url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1"].includes(url.hostname)))return null;
 if(redirect!==url.origin+callback)return null;
 return {id,secret,redirect}
}
// Unique browser nonce in an HttpOnly cookie. The redirect carries only the
// issue time and a domain-separated MAC, never the nonce or a session token.
const loginLife=600_000;
function signature(config:NonNullable<ReturnType<typeof configFor>>,browser:string,issued:string){
 return createHmac("sha256",config.secret)
  .update(JSON.stringify(["yrg-login-v2",config.id,config.redirect,browser,issued])).digest();
}
async function consume(db:Database,config:NonNullable<ReturnType<typeof configFor>>,state:string,browser:string,now:number){
 if(!browser)return false;
 if(/^[a-f0-9]{64}$/.test(state)){
  // Finish redirects issued by the preceding deployment.
  const old=await db.prepare("DELETE FROM auth_attempts WHERE state_hash=? AND browser_hash=? AND expires>?")
    .bind(await hash(state),await hash(browser),now).all();
  return old.meta.changes===1;
 }
 const parts=/^v2([0-9]{13})([a-f0-9]{64})$/.exec(state);
 if(!parts)return false;
 const issued=Number(parts[1]);
 if(issued>now+30_000||now>=issued+loginLife||
    !timingSafeEqual(signature(config,browser,parts[1]),Buffer.from(parts[2],"hex")))return false;
 // Claim exactly once before contacting Twitch, even across workers.
 // Legacy DELETE keys are hex, so they cannot consume a used marker.
 const result=await db.prepare(`INSERT INTO auth_attempts(state_hash,browser_hash,expires)
  VALUES(?,?,?) ON CONFLICT(state_hash) DO NOTHING`)
  .bind("used-v2:"+await hash(state),await hash(browser),issued+2*loginLife).all();
 return result.meta.changes===1;
}
function cookieName(req:Request,kind:string){
 return (new URL(req.url).protocol==="https:"?"__Host-":"")+"yrg_"+kind
}
function getCookie(req:Request,kind:string){
 const prefix=cookieName(req,kind)+"=";
 const raw=(req.headers.get("cookie")||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||"";
 return /^[a-f0-9]{64}$/.test(raw)?raw:""
}
function setCookie(req:Request,kind:string,value:string,seconds:number){
 return cookieName(req,kind)+"="+value+"; Path=/; Max-Age="+seconds+"; HttpOnly; SameSite=Lax"+(new URL(req.url).protocol==="https:"?"; Secure":"")
}
function redirectTo(location:string,cookies:string[]=[]){
 const headers=new Headers({...noStore,Location:location});
 for(const cookie of cookies)headers.append("Set-Cookie",cookie);
 return new Response(null,{status:303,headers})
}
const problem=(status:number,error:string)=>Response.json({error},{status,headers:noStore});
export function fromSite(req:Request){
 return req.headers.get("origin")===new URL(req.url).origin&&req.headers.get("sec-fetch-site")!=="cross-site"
}
// One indexed read for requests whose board hasn't changed. The client revision
// is a hint only. The current server session is verified on every request.
export const SQL_TIME="CAST(round(COALESCE(unixepoch('subsec'),unixepoch())*1000) AS INTEGER)";
export async function sessionSnapshot(req:Request,db:Database,env:TwitchEnv,scheduled:boolean|"manual"=false,four=false){
 const config=configFor(req,env), raw=getCookie(req,"session");
 const digest=config&&raw?await hash(raw):"";
 type Snapshot={fourVersion?:number;fourSettings?:string;fourRounds?:string;captured_ms?:number|null;prior_opens?:number|null;prior_ready?:number|null;
  version?:number;timers?:string|null;admins?:string;serverNow:number;opens:number|null;ready:number|null;revision:string;id:string|null;name:string|null;avatar:string|null};
 const manual=scheduled==="manual";
 const timing=manual?`${SQL_TIME} AS serverNow,
   CASE WHEN m.singleton IS NULL THEN (SELECT ready_ms FROM yrg26_clock WHERE singleton=1) ELSE m.prior_ready END AS ready,
   CASE WHEN m.singleton IS NULL THEN (SELECT opens_ms FROM yrg26_schedule WHERE singleton=1) ELSE m.prior_opens END AS opens,
   m.captured_ms,m.version,m.timers,m.admins`:scheduled?`${SQL_TIME} AS serverNow,
   (SELECT ready_ms FROM yrg26_clock WHERE singleton=1) AS ready,
   (SELECT opens_ms FROM yrg26_schedule WHERE singleton=1) AS opens`:
   "0 AS serverNow,NULL AS ready,NULL AS opens";
 // Opt-in, server-selected projection. Reuses the existing session read and
 // never joins the historical standings or scans the live vote list.
 const extra=four?`,f.version AS fourVersion,f.settings AS fourSettings,
   (SELECT json_group_array(json_object('id',id,'match',match_no,'start',start_ms,'end',end_ms,
     'seconds',seconds,'token',token,'revision',revision,'votes',json_array(score0,score1)))
    FROM yrg_four_round WHERE retired=0) AS fourRounds`:"";
 const res=await db.prepare(`SELECT ${timing},r.revision,p.id,p.name,p.avatar${extra} FROM poll_revision r
  ${four?"JOIN yrg_four f ON f.singleton=r.singleton":""}
  ${manual?"LEFT JOIN yrg_manual m ON m.singleton=r.singleton":""}
  LEFT JOIN auth_sessions s ON s.digest=? AND s.client=? AND s.expires>${manual?SQL_TIME:"?"}
  LEFT JOIN twitch_profiles p ON p.id=s.user_id WHERE r.singleton=1`)
  .bind(digest,config?.id||"",...(manual?[]:[Date.now()])).all<Snapshot>();
 const row=res.results[0];
 if(!row?.revision)throw Error("Database schema unavailable");
 const account=row.id&&row.name&&row.avatar?{id:row.id,name:row.name,avatar:row.avatar}:null;
 // Include session identity to avoid keeping another account's active checkmark.
 const revision=await hash(JSON.stringify(["positive-standings-v1",row.revision,!!config,account?digest:"guest"]));
 return {four:four?{version:row.fourVersion!,settings:row.fourSettings!,rounds:row.fourRounds!}:undefined,
  account,revision,digest,client:config?.id||"",control:manual&&row.captured_ms?{captured:row.captured_ms,version:row.version!,timers:row.timers,admins:row.admins!}:null,opens:row.opens,ready:row.ready,serverNow:row.serverNow}
}
async function getJSON(url:string,init:RequestInit){
 const res=await fetch(url,{...init,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw new Error("Provider unavailable");
 return await res.json() as Record<string,unknown>
}
function avatarURL(value:unknown){
 if(typeof value==="string"&&value.length<800){
  try{
   const url=new URL(value);
   if(url.protocol==="https:"&&url.hostname==="static-cdn.jtvnw.net"&&!url.port&&!url.username&&!url.password)
    return url.origin+url.pathname
  }catch{}
 }
 return "/avatar.svg"
}
export async function auth(req:Request,db:Database,env:TwitchEnv){
 const url=new URL(req.url),config=configFor(req,env);
 if(url.pathname==="/api/auth/logout"){
  if(req.method!=="POST")return problem(405,"Use POST to sign out.");
  if(!fromSite(req))return problem(403,"Use the poll in this tab.");
  const raw=getCookie(req,"session");
  if(raw)await db.prepare("DELETE FROM auth_sessions WHERE digest=?").bind(await hash(raw)).all();
  const headers=new Headers(noStore);
  headers.append("Set-Cookie",setCookie(req,"session","",0));
  headers.append("Set-Cookie",setCookie(req,"login","",0));
  return Response.json({ok:true},{headers})
 }
 if(req.method!=="GET")return problem(405,"Use GET to sign in.");
 if(!config)return problem(503,"Twitch sign-in has not been configured for this address.");
 const now=Date.now();
 if(url.pathname==="/api/auth/twitch"){
  if(req.headers.get("sec-fetch-site")==="cross-site")return problem(403,"Sign in from the poll.");
  const browser=random(),issued=String(now);
  const state="v2"+issued+signature(config,browser,issued).toString("hex");
  const returnToAdmin=url.searchParams.get("return")==="admin";
  const params=new URLSearchParams({client_id:config.id,redirect_uri:config.redirect,response_type:"code",scope:"openid",state});
  return redirectTo(idHost+"authorize?"+params,[setCookie(req,"login",browser,600),...(returnToAdmin?[setCookie(req,"destination",browser,600)]:[])])
 }
 if(url.pathname!==callback)return problem(404,"Unknown sign-in route.");
 const state=url.searchParams.get("state")||"", browser=getCookie(req,"login");
 const clear=setCookie(req,"login","",0);
 const failed=()=>redirectTo("/?auth=failed",[clear]);
 if(!await consume(db,config,state,browser,now))return failed();
 if(url.searchParams.has("error"))return redirectTo("/?auth=cancelled",[clear]);
 const code=url.searchParams.get("code");
 if(!code||code.length>1024)return failed();
 try{
  const data=await getJSON(idHost+"token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({client_id:config.id,client_secret:config.secret,code,grant_type:"authorization_code",redirect_uri:config.redirect})});
  if(typeof data.access_token!=="string"||!data.access_token)return failed();
  // Use the provider's validated access-token subject. Never trust a browser ID, a decoded
  // JWT payload, a display name, or a client-supplied profile URL.
  const credentials={Authorization:"Bearer "+data.access_token};
  const verified=await getJSON(idHost+"validate",{headers:credentials});
  const id=verified.user_id;
  if(verified.client_id!==config.id||typeof id!=="string"||!/^\d{1,32}$/.test(id))return failed();
  const ttl=Math.min(cookieLifetime,Math.floor(Number(verified.expires_in))-10);
  if(!Number.isFinite(ttl)||ttl<1)return failed();
  const users=await getJSON("https://api.twitch.tv/helix/users",{headers:{...credentials,"Client-Id":config.id}});
  const user=Array.isArray(users.data)&&users.data.length===1?users.data[0]:null;
  if(!user||user.id!==id)return failed();
  const label=user.display_name||user.login;
  if(typeof label!=="string"||!label.trim())return failed();
  const token=random(),old=getCookie(req,"session");
  // Neither the access token nor the refresh token is stored in the database or the browser.
  const writes=[
   db.prepare(`INSERT INTO twitch_profiles (id,name,avatar) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,avatar=excluded.avatar
    WHERE name<>excluded.name OR avatar<>excluded.avatar`)
     .bind(id,label.trim().slice(0,80),avatarURL(user.profile_image_url))
  ];
  if(old)writes.push(db.prepare("DELETE FROM auth_sessions WHERE digest=?").bind(await hash(old)));
  writes.push(db.prepare("INSERT INTO auth_sessions (digest,user_id,client,expires) VALUES(?,?,?,?)").bind(await hash(token),id,config.id,now+ttl*1000));
  // Expiry is always checked on use. Bound housekeeping even after a surge.
  if(crypto.getRandomValues(new Uint8Array(1))[0]<16){
   for(const table of ["auth_attempts","auth_sessions"]){
    writes.push(db.prepare(`DELETE FROM ${table} WHERE rowid IN
     (SELECT rowid FROM ${table} WHERE expires<=? ORDER BY expires LIMIT 64)`).bind(now));
   }
  }
  await db.batch(writes);
  const toAdmin=getCookie(req,"destination")===browser;
  return redirectTo(toAdmin?"/admin":"/",[clear,setCookie(req,"session",token,ttl),...(toAdmin?[setCookie(req,"destination","",0)]:[])])
 }catch{return failed()}
}
