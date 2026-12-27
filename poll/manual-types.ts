import type {EventState} from "./tournament";
export type Person={id:string;name:string;avatar:string};
export type Plan={defaults:number[];overrides:Record<number,number>}; // seconds, defaults indices 0..3
export type Window={match:number;start:number;end:number}; // UTC milliseconds
export type ManualEvent=EventState & {manual:true;phase:"waiting"|"open"|"battle"|"finished";
 status:"waiting"|"running"|"finished";next:number|null;last:number;ballot:string};
export type Control={version:number;event:ManualEvent;plan:Plan;admins?:Person[];candidate?:Person|null};
export type AdminState={role:"guest"|"voter"|"owner"|"admin";me:Person|null;serverNow:number;
 configured:boolean;control?:Control;error?:string};
export type Command=(
 | {action:"start"|"adjust";match:number;seconds:number}
 | {action:"close";match:number}
 | {action:"defaults";seconds:number[]}
 | {action:"override";match:number;seconds:number|null}
 | {action:"grant"|"revoke";id:string}
)&{version:number};
