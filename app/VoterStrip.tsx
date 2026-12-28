import type {CSSProperties} from "react";
export function avatarFallback(e:{currentTarget:HTMLImageElement}){
 if(e.currentTarget.getAttribute("src")!=="/avatar.svg")e.currentTarget.src="/avatar.svg"
}
export function VoterStrip({avatars}:{avatars?:string[]}){
 if(!avatars?.length)return null;
 return <div className="voter-strip" role="group" aria-label="Voter avatars">
   <div className="voter-track" style={{"--scroll-duration":Math.max(7,avatars.length*1.35)+"s"} as CSSProperties}>
    {avatars.map((url,i)=><img key={i} data-avatar="" src={url} alt="" width={22} height={22} loading="lazy" referrerPolicy="no-referrer"
     onError={avatarFallback}/>)}
   </div>
 </div>
}
