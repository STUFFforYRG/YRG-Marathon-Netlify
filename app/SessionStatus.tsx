import type {EventState} from "../poll/tournament";
import {asset} from "../poll/client";

// A successful GET can arrive after the cutoff. Ballots encode
// match.start.windowCount[.resetVersion]. Resetting votes rotates the last
// field without changing the clock. A new window or deadline still takes
// its time from the server, including an adjustment or restart.
const windowKey=(event:EventState)=>event.ballot?.split(".",3).join(".");
export function sampleTime(prior:EventState|undefined,next:EventState|undefined,estimate:number,server:number){
 if(prior?.manual&&next?.manual&&prior.status==="running"&&next.status==="running"&&
    prior.match===next.match&&windowKey(prior)===windowKey(next)&&prior.ends===next.ends){
  return Math.max(server,Math.min(estimate,prior.ends));
 }
 return server;
}

export function addressDenied(error:unknown){
 return error instanceof Error&&error.message==="Use the configured poll address.";
}

export function AddressNotice({retry}:{retry:()=>void}){
 return <>
  <header className="top"><div className="wrap nav">
    <div className="identity"><div className="logo"><img alt="" src={asset("/yrg.png")}/></div>
      <span className="divider"/><h1>YRG <em>Marathon</em></h1>
    </div>
  </div></header>
  <main className="wrap yrg-address">
    <div className="empty-board" role="alert">
      <h3>Voting is unavailable at this address.</h3>
      <p>Open the official YRG Marathon link to vote.</p>
      <button type="button" className="primary" onClick={retry} style={{marginTop:18}}>Retry</button>
    </div>
  </main>
 </>
}
