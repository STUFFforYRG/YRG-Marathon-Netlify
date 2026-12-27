// Local regular-poll regression. Serialize logout before an already queued vote.
import assert from "node:assert/strict";
import {openApp} from "./app.mjs";
import {installTwitch} from "./twitch-fixture.mjs";

const mock=installTwitch();
const results=[];
try{
 for(const cause of ["logout","expiry"])for(const action of ["add","remove"]){
  const app=openApp(":memory:");
  try{
   const s=await mock.login(app,44110),other=await mock.login(app,44110);
   const choice={name:"Balatro",action:"add"};
   if(action==="remove")assert.equal((await s.post("/api/poll",choice)).status,200);
   const original=app.db.batch;
   app.db.batch=async(...args)=>{
    app.db.batch=original;
    if(cause==="logout")assert.equal((await s.post("/api/auth/logout")).status,200);
    else app.fixture.db.prepare("UPDATE auth_sessions SET expires=0 WHERE rowid=(SELECT min(rowid) FROM auth_sessions)").run();
    return original.apply(app.db,args);
   };
   const r=await s.post("/api/poll",{...choice,action});
   const after=await other.poll();
   results.push([action,r.status,after.games.length,after.games.filter(g=>g.mine).length]);
  }finally{app.close()}
 }
 assert.deepEqual(results,[["add",401,0,0],["remove",401,1,1],["add",401,0,0],["remove",401,1,1]]);
 assert.equal(mock.calls.unexpected,0);
 console.log("PASS regular poll. Logout or expiry before commit cancels the queued vote or undo, even with a second session.");
}finally{mock.restore()}
