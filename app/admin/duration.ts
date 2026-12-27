export const parts=(n:number)=>({min:String(Math.floor(n/60)),sec:String(n%60).padStart(2,"0")});
export type Duration=ReturnType<typeof parts>;
type Checked={seconds:number;min?:string;sec?:string;both?:string};

// Keep the full text. An HTML character limit can turn a pasted 100 into 10.
// An empty unit counts as zero. Only integer totals 1–86400 are sendable.
export function checkDuration({min,sec}:Duration):Checked{
 const bad:Checked={seconds:0};
 if(!/^\d*$/.test(min))bad.min=/^-\d+$/.test(min)?"Enter 0 to 1440 minutes.":"Use whole minutes. Put extra seconds in the seconds field.";
 else if(min.length>4||Number(min)>1440)bad.min="Enter 0 to 1440 minutes, using at most four digits.";
 if(!/^\d*$/.test(sec))bad.sec=/^-\d+$/.test(sec)?"Enter seconds from 0 to 59.":"Use whole seconds from 0 to 59.";
 else if(sec.length>2||Number(sec)>59)bad.sec="Enter seconds from 0 to 59 using one or two digits.";
 if(bad.min||bad.sec)return bad;
 const total=Number(min)*60+Number(sec);
 if(total>86400)return {seconds:0,both:"The limit is 24 hours. At 1440 minutes, set seconds to 0."};
 if(!total)return {seconds:0,both:"Enter at least 1 second."};
 return {seconds:total};
}
