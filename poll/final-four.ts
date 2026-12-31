import {compact,header} from "./catalog";
import type {Battle,Seed} from "./tournament";
import type {ManualEvent,Plan,Control} from "./manual-types";
import {controlState,type Session} from "./manual-control";

// Original qualifying seeds for this one field. Never rank by the order
// chosen by the owner, a bracket position, or the current poll score.
const entrants:Seed[]=([
 ["Yakuza 0",638970,5],
 ["Batman: Arkham Asylum",35010,2],
 ["Red Dead Redemption 2",1174180,1],
 ["The Elder Scrolls V: Skyrim",72850,10]
] as const).map(([name,steamId,seed])=>({
 name,key:compact(name),seed,steamId,art:steamId===1174180?"/art/rdr2.jpg":header(steamId)
}));
export function validDraw(keys:unknown):keys is string[]{
 return Array.isArray(keys)&&keys.length===4&&entrants.every(g=>keys.includes(g.key));
}

type Settings={keys:string[];locked:boolean;plan:Plan;rematch?:number};
type Attempt={id:number;match:number;start:number;end:number;seconds:number;token:number;revision:number;votes:[number,number]};
export function fourState(session:Session){
 if(!session.four||!session.control||!controlState(session).phase.finished)
  throw Error("A completed manual tournament is required");
 const {version,settings,rounds}=session.four;
 const config:Settings=JSON.parse(settings);
 const attempts:Attempt[]=JSON.parse(rounds);
 attempts.sort((a,b)=>a.id-b.id);
 const paired=validDraw(config.keys);
 if(!Number.isSafeInteger(version)||(!paired&&(config.keys.length||attempts.length||config.locked))||
    (attempts.length&&!config.locked))throw Error("Invalid Final Four state");
 const seeds=paired?config.keys.map(key=>entrants.find(g=>g.key===key)!):entrants;
 const now=session.serverNow;
 const current=attempts.at(-1);
 const active=!!current&&now>=current.start&&now<current.end;
 const last=current?.match??0;
 const battles:Battle[]=[];
 // A reset retires its round. More than one non-retired ballot per
 // match would be data from a different rule set. Never reinterpret it.
 if(attempts.some((r,i)=>r.match!==i+1||i>2||(i>0&&attempts[i-1].end>r.start)))
  throw Error("Incompatible Final Four round history");
 for(let id=1;id<=3;id++){
  const round=attempts[id-1];
  const left=paired?(id===3?battles[0].winner:seeds[id===1?0:2]):null;
  const right=paired?(id===3?battles[1].winner:seeds[id===1?1:3]):null;
  if(round&&(!left||!right||(id>1&&!battles[id-2].winner)))throw Error("Missing semifinal result");
  const votes:[number,number]=round?.votes??[0,0];
  const done=!!round&&now>=round.end;
  const tie=done&&votes[0]===votes[1];
  const winner=done&&left&&right?(tie?(left.seed<right.seed?left:right):votes[0]>votes[1]?left:right):null;
  battles.push({id,round:id===3?"Final":"Semifinal",source:id===2?[3,4]:[1,2],
    start:round?.start??0,end:round?.end??0,left,right,votes,tie,winner});
 }
 const champion=battles[2].winner;
 const next=active||champion||!paired?null:last+1;
 const event:ManualEvent={
   manual:true,finalFour:{paired,locked:config.locked},
   phase:champion?"finished":active?"battle":"waiting",status:champion?"finished":active?"running":"waiting",
   last,next,match:active?last:champion?4:-1,ends:active?current!.end:0,
   ballot:active?`four-${last}.${current!.start}.${current!.id}.${current!.token}`:"",
   opens:attempts[0]?.start??null,closes:0,deadline:0,seeds,battles,champion,count:4,extended:false,
   tieRule:"Ties, including 0-0, go to the higher original seed (lower number)."
 };
 const control:Control={event,version,accessVersion:session.control.version,plan:config.plan,
   restartSeconds:active?current?.seconds:undefined,rematch:config.rematch,
   resettable:current&&!config.rematch?last:undefined};
 return {control,event,version,config,current,active};
}
