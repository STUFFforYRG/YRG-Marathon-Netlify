import type {EventState} from "./tournament";
export type Person={id:string;name:string;avatar:string};
export type Plan={defaults:number[];overrides:Record<number,number>}; // seconds, defaults indices 0..3
// start and end are UTC milliseconds. Old stored windows predate these
// optional fields. A vote reset invalidates stale ballots without a new window.
export type Window={match:number;start:number;end:number;restartSeconds?:number|null;resetVersion?:number};
export type ManualEvent=EventState & {manual:true;phase:"waiting"|"open"|"battle"|"finished";
 status:"waiting"|"running"|"finished";next:number|null;last:number;ballot:string};
export type Control={version:number;accessVersion?:number;event:ManualEvent;plan:Plan;restartSeconds?:number;resettable?:number;rematch?:number;admins?:Person[];candidate?:Person|null};
export type AdminState={role:"guest"|"voter"|"owner"|"admin";me:Person|null;serverNow:number;
 configured:boolean;control?:Control;error?:string};
export type Command=(
 | {action:"start"|"adjust";match:number;seconds:number}
 | {action:"pair";keys:string[]}
 | {action:"restart";match:number}
 | {action:"resetBattle";match:number;status:ManualEvent["status"];confirm:string}
 | {action:"resetVotes";match:number;confirm:string}
 | {action:"close";match:number}
 | {action:"defaults";seconds:number[]}
 | {action:"override";match:number;seconds:number|null}
 | {action:"grant"|"revoke";id:string}
)&{version:number;event?:"final-four"};
