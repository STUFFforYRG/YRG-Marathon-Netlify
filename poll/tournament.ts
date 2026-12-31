import {order,type Standing} from "./catalog";

export const EVENT_ID="2026-12-26";
const DAY_START=Date.parse("2026-12-26T05:00:00Z");
export const HOUR=3_600_000;
export const MIDNIGHT=Date.parse("2026-12-27T05:00:00Z");
export const SEED_PAIRS:readonly [number,number][]=[
 [1,16],[8,9],[4,13],[5,12],[3,14],[6,11],[2,15],[7,10]
];
export type Seed={key:string;name:string;art:string;steamId?:number|null;seed:number};
export type Battle={id:number;round:"Round of 16"|"Quarterfinal"|"Semifinal"|"Final";start:number;end:number;
 source:[number,number];left:Seed|null;right:Seed|null;votes:[number,number];winner:Seed|null;tie:boolean};
export type FourView={
 paired:boolean;locked:boolean;
};
export type EventState={finalFour?:FourView;archived?:boolean;phase:"waiting"|"standby"|"before"|"open"|"battle"|"finished";match:number;opens:number|null;closes:number;
 deadline:number;ends:number;seeds:Seed[];battles:Battle[];champion:Seed|null;tieRule:string;extended:boolean;count:number;
 manual?:boolean;status?:"waiting"|"running"|"finished";next?:number|null;last?:number;ballot?:string};
export type Tallies=Record<number,Record<string,number>>;

// One immutable start from Turso. No fallback to the browser, deployment time
// or first visit. The event date is Eastern Standard Time (UTC-5).
export function validateClock(opens:number|null,ready:number|null,now:number){
 if(opens===null){
  if(ready!==null)throw Error("Cannot schedule over prior event data");
  return;
 }
 if(!Number.isSafeInteger(opens)||opens%60000!==0||opens<DAY_START||opens+HOUR>=MIDNIGHT)
  throw Error("Invalid event start");
 if(ready!==null&&(!Number.isSafeInteger(ready)||ready<opens||ready>=MIDNIGHT||ready>now))
  throw Error("Invalid qualification time");
}

// Round cumulative boundaries to the nearest second for readable start times.
// For a last-second 16th game preserve millisecond resolution. No rounding
// ever moves the initial cutoff or the final deadline.
export function timeSlots(opens:number,qualifiedAt:number|null){
 const start=Math.max(opens+HOUR,qualifiedAt??0);
 const left=MIDNIGHT-start;
 const unit=left>=17000?1000:1;
 const edge=(weight:number)=>weight===0?start:weight===255?MIDNIGHT:
  Math.round((start+left*weight/255)/unit)*unit;
 let elapsed=0;
 return Array.from({length:15},(_,i)=>{
  const begin=edge(elapsed);
  elapsed+=i<12?15:i<14?20:35;
  return {id:i+1,start:begin,end:edge(elapsed)};
 });
}
export function phaseAt(now:number,opens:number|null,qualifiedAt:number|null){
 validateClock(opens,qualifiedAt,now);
 if(opens===null)return {slots:[],match:now<MIDNIGHT?-2:16,closes:0,ends:MIDNIGHT,extended:false};
 const slots=timeSlots(opens,qualifiedAt);
 const closes=slots[0].start;
 const extended=now>=opens+HOUR&&now<MIDNIGHT&&qualifiedAt===null;
 const match=now<opens?-1:now>=MIDNIGHT?16:now<closes||qualifiedAt===null?0:
  slots.find(slot=>slot.start<=now&&now<slot.end)!.id;
 const ends=match<0?opens:match===0?(extended?MIDNIGHT:closes):match===16?MIDNIGHT:slots[match-1].end;
 return {slots,match,closes,ends,extended};
}
export function eventAt(now:number,opens:number|null,qualifiedAt:number|null,standings:Standing[],tallies:Tallies):EventState{
 const {slots,match,closes,ends,extended}=phaseAt(now,opens,qualifiedAt);
 const positive=standings.filter(g=>g.score>0);
 // Preserve historical scheduled brackets that started under the old rule.
 const frozen=qualifiedAt!==null&&now>=closes;
 const field=frozen&&positive.length<16?[...standings]:positive;
 const seeds=field.sort(order).slice(0,16).map(({key,name,art,steamId},i)=>({key,name,art,steamId,seed:i+1}));
 const battles:Battle[]=[];
 const started=qualifiedAt!==null&&now>=closes&&seeds.length===16;
 for(const slot of slots){
  const id=slot.id;
  const source:[number,number]=id<=8?SEED_PAIRS[id-1]:[2*id-17,2*id-16];
  const side=(n:number)=>!started?null:id<=8?seeds[n-1]:battles[n-1].winner;
  const left=side(source[0]),right=side(source[1]);
  const score=(seed:Seed|null)=>seed&&Object.hasOwn(tallies[id]??{},seed.key)?tallies[id][seed.key]:0;
  const votes:[number,number]=[score(left),score(right)];
  const done=!!(left&&right&&now>=slot.end);
  const tie=done&&votes[0]===votes[1];
  const winner=done&&left&&right?(tie?(left.seed<right.seed?left:right):(votes[0]>votes[1]?left:right)):null;
  battles.push({...slot,round:id<=8?"Round of 16":id<=12?"Quarterfinal":id<=14?"Semifinal":"Final",
   source,left,right,votes,winner,tie});
 }
 const champion=match===16?(started?battles[14].winner:seeds[0]??null):null;
 return {phase:match===-2?"standby":match<0?"before":match===0?"open":match===16?"finished":"battle",match,
  opens,closes,deadline:MIDNIGHT,ends,seeds,battles,champion,extended,count:Math.max(positive.length,seeds.length),
  tieRule:"Ties go to the higher original seed."};
}
