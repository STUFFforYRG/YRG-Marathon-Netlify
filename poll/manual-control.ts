import {adopt,manualPhase,type Timers} from "./manual";
import type {AdminState} from "./manual-types";
import type {TwitchEnv,sessionSnapshot} from "./auth";

export type Settings=TwitchEnv&{YRG_FINAL_FOUR?:string;YRG_TOURNAMENT?:string;YRG_OWNER_TWITCH_ID?:string;YRG_FROZEN_OPENING?:string};
export type Session=Awaited<ReturnType<typeof sessionSnapshot>>;
export const isManual=(env:Settings)=>env.YRG_TOURNAMENT==="handoff"||env.YRG_TOURNAMENT==="manual"||env.YRG_TOURNAMENT==="manual-readonly";
export const validId=(id:unknown):id is string=>typeof id==="string"&&/^[1-9][0-9]{0,31}$/.test(id);
export function ownerId(env:Settings){
 const id=env.YRG_OWNER_TWITCH_ID?.trim();
 return validId(id)?id:null;
}
export function getRole(session:Session,env:Settings):AdminState["role"]{
 const owner=ownerId(env),user=session.account;
 if(!user)return "guest";
 if(!owner||env.YRG_TOURNAMENT==="manual-readonly")return "voter";
 if(user.id===owner)return "owner";
 if(session.control&&JSON.parse(session.control.admins).includes(user.id))return "admin";
 return "voter";
}

// The old release never stored a seed snapshot. A closed, not-yet-started
// legacy lock with <16 positives is indistinguishable from a new short
// field. A preflight may pin ONLY that exact closed window on the server.
export function keepOpeningLock(session:Session,timers:Timers,env:Settings){
 const w=timers.windows.at(-1);
 return !!w&&w.match===0&&session.serverNow>=w.end&&
  // A first battle already ran. Keep even a legacy zero-vote seed locked
  // while waiting for its replay, without reopening qualification.
  (timers.rematch===1||env.YRG_FROZEN_OPENING===[session.control?.captured,timers.windows.length,w.start,w.end].join("."));
}

export function controlState(session:Session){
 const c=session.control;
 if(!c)throw Error("Manual handoff required");
 const timers:Timers=c.timers===null?adopt(c.captured,session.opens,session.ready):JSON.parse(c.timers!);
 if(!Number.isSafeInteger(c.version)||!Array.isArray(timers.windows)||session.serverNow<c.captured)
  throw Error("Invalid manual state");
 const phase=manualPhase(session.serverNow,timers.windows,timers.legacyFinished);
 // An older compatible worker may have started the rematch without
 // removing the optional marker. Its actual window takes precedence.
 if(timers.rematch!==undefined&&phase.last>=timers.rematch)delete timers.rematch;
 return {version:c.version,timers,phase};
}
