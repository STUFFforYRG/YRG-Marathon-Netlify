import type {Choice} from "./catalog";
export type QuickGame=Choice & {score:number;mine:boolean;avatars:string[]};
export type QuickState={
 user:{name:string;avatar:string}|null;owner:boolean;configured:boolean;readOnly:boolean;
 battle:{id:number;open:boolean;winner:0|1|null;games:QuickGame[]}|null;
 revision:string;
};
export type QuickCommand=
 | {action:"start";battle:number;games:{name:string;steamId?:number|null;art:string}[]}
 | {action:"end";battle:number}
 | {action:"vote"|"undo";battle:number;side:number};
