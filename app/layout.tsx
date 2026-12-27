import type {Metadata} from "next";
import "./globals.css";
import "./tournament.css";
export const metadata:Metadata={
 title:"YRG Marathon",
 description:"Pick the next game for Rage to marathon. Sign in with Twitch to vote.",
 icons:{icon:"/yrg.png"}
};
export default function Layout({children}:{children:React.ReactNode}){
 return <html lang="en"><body>{children}</body></html>
}
