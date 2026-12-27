import type {AdminState,Command} from "./manual-types";

// No account or role claims come from this browser. The cookie identifies the
// current Twitch session. Mutations are never retried on an ambiguous result.
async function request(path:string,command?:Command):Promise<AdminState>{
 const result=await fetch(path,{
  method:command?"POST":"GET",
  cache:"no-store",credentials:"same-origin",redirect:"error",
  signal:AbortSignal.timeout(10000),
  ...(command?{headers:{"Content-Type":"application/json"},body:JSON.stringify(command)}:{})
 });
 const state=await result.json() as AdminState;
 if(!result.ok)throw new Error(state.error||"Check the latest state before trying again.");
 if(!Number.isSafeInteger(state.serverNow)||!["guest","voter","admin","owner"].includes(state.role))
  throw new Error("Could not verify this session.");
 return state;
}

export function readAdmin(account?:string){
 return request("/api/admin"+(account?"?account="+encodeURIComponent(account):""));
}
export function sendAdmin(command:Command){
 return request("/api/admin",command);
}
