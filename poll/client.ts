import type {EventState} from "./tournament";
import type {Choice,Standing} from "./catalog";

export type Viewer={name:string;avatar:string};
export type PollState={manage?:boolean;readOnly?:boolean;event?:EventState;serverNow?:number;user:Viewer|null;configured:boolean;games:Standing[];changed?:boolean;key?:string;error?:string};
export const asset=(src:string)=>src;
let previous:(PollState&{revision?:string})|undefined;
export async function ballot(game?:Choice,remove=false,match?:number,ballotId?:string):Promise<PollState>{
 if(game)previous=undefined;
 const archive=typeof window!=="undefined"&&new URLSearchParams(window.location?.search||"").get("event")==="original";
 const res=await fetch(archive?"/api/poll?event=original":"/api/poll",{method:game?"POST":"GET",credentials:"same-origin",
  headers:game?{"Content-Type":"application/json"}:previous?.revision?{"X-YRG-Revision":previous.revision}:{},
  body:game?JSON.stringify({match,ballot:ballotId,key:game.key,action:remove?"remove":"add",name:game.name,art:game.art,steamId:game.steamId}):undefined,
  cache:"no-store",signal:AbortSignal.timeout(10000)});
 if(res.status===204&&previous){
  const serverNow=Number(res.headers.get("X-YRG-Time"));
  if(previous.event&&!serverNow){previous=undefined;return ballot()}
  return previous.event?{...previous,serverNow}:previous;
 }
 const data=await res.json() as PollState;
 if(res.status===401&&game)return {...await ballot(),error:"Sign in with Twitch to vote."};
 if(res.status===409&&Array.isArray(data.games))return data;
 if(!res.ok||!Array.isArray(data.games))throw new Error(data.error||"Connection lost.");
 if(!game)previous=data;
 return data
}
export async function logout(){
 previous=undefined;
 const response=await fetch("/api/auth/logout",{method:"POST",credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error("Could not sign out.");
 return ballot()
}
export async function lookup(term:string,signal:AbortSignal){
 const res=await fetch("/api/search?q="+encodeURIComponent(term),{signal:AbortSignal.any([signal,AbortSignal.timeout(7500)])});
 if(!res.ok)throw new Error();
 return await res.json() as {games:Choice[];limited?:boolean}
}
