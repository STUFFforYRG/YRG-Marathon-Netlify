import {order,type Standing} from "./catalog";
import {SEED_PAIRS,phaseAt,type Battle,type Tallies} from "./tournament";
import type {Window,ManualEvent,Plan} from "./manual-types";

export type Timers={windows:Window[];plan:Plan;legacyFinished:boolean;rematch?:number};
export function defaultPlan():Plan{return {defaults:[900,900,1200,2100],overrides:{}}}

// Only the immutable handoff instant is interpreted by the old schedule.
// Never recompute the old phase from the current time. No future slots survive.
export function adopt(at:number,opens:number|null,ready:number|null):Timers{
 const state:Timers={windows:[],plan:defaultPlan(),legacyFinished:false};
 if(opens===null||at<opens)return state;
 const prior=phaseAt(at,opens,ready);
 const {match,closes,slots}=prior;
 state.legacyFinished=match===16;
 // Extended nominations never had a separate timer. Stop them at handoff,
 // preserving the entries. An admin may explicitly open a further period.
 const end=prior.extended||match===16&&ready===null?Math.min(at,prior.ends):closes;
 state.windows.push({match:0,start:opens,end});
 if(ready!==null)for(const b of slots){
  if(b.id>match)break;
  state.windows.push({match:b.id,start:b.start,end:b.end});
 }
 return state;
}
export function manualPhase(now:number,windows:Window[],legacyFinished=false){
 const current=windows.at(-1);
 const last=current?.match??-1;
 const active=!!current&&now>=current.start&&now<current.end&&!legacyFinished;
 const finished=legacyFinished||last===15&&!active;
 const match=active?last:finished?16:-1;
 return {last,active,finished,match,ends:active?current!.end:0,
  ballot:active?[last,current!.start,windows.length,current!.resetVersion].filter(v=>v!==undefined).join("."):""};
}

export function manualEvent(now:number,windows:Window[],standings:Standing[],tallies:Tallies,legacyFinished=false,keepOpeningLock=false):ManualEvent{
 const {last,active,match,finished,ends,ballot}=manualPhase(now,windows,legacyFinished);
 // Before lock the vote is the nomination. Never reconstruct a legacy
 // bracket from a shorter field: every original slot can be significant.
 const positive=standings.filter(g=>g.score>0);
 const frozen=last>0||legacyFinished||keepOpeningLock&&last===0&&!active;
 const field=frozen&&positive.length<16?[...standings]:positive;
 const seeds=field.sort(order).slice(0,16).map(({key,name,art,steamId},i)=>({key,name,art,steamId,seed:i+1}));
 if(last>0&&seeds.length<16)throw Error("Missing qualification data");
 const battles:Battle[]=[];
 const locked=last>0||last===0&&!active&&seeds.length===16;
 for(let id=1;id<=15;id++){
  const timing=windows.find(w=>w.match===id);
  const source:[number,number]=id<=8?SEED_PAIRS[id-1]:[2*id-17,2*id-16];
  const side=(n:number)=>!locked?null:id<=8?seeds[n-1]:battles[n-1].winner;
  const left=side(source[0]),right=side(source[1]);
  const points=(key?:string)=>key&&Object.hasOwn(tallies[id]??{},key)?tallies[id][key]:0;
  const votes:[number,number]=[points(left?.key),points(right?.key)];
  const done=!!timing&&now>=timing.end;
  const tie=done&&votes[0]===votes[1];
  const winner=done&&left&&right?(tie?(left.seed<right.seed?left:right):votes[0]>votes[1]?left:right):null;
  battles.push({id,round:id<=8?"Round of 16":id<=12?"Quarterfinal":id<=14?"Semifinal":"Final",
   start:timing?.start??0,end:timing?.end??0,source,left,right,votes,winner,tie});
 }
 const next=finished||active?null:last<0||last===0&&seeds.length<16?0:last+1;
 return {manual:true,status:finished?"finished":active?"running":"waiting",
  phase:finished?"finished":active?match===0?"open":"battle":"waiting",match,last,next,ends,ballot,
  opens:windows[0]?.start??null,closes:windows.filter(w=>w.match===0).at(-1)?.end??0,deadline:0,
  seeds,battles,champion:finished?(last===15?battles[14].winner:seeds[0]??null):null,extended:false,count:Math.max(positive.length,seeds.length),
  tieRule:"Tied battles go to the higher original seed."};
}
