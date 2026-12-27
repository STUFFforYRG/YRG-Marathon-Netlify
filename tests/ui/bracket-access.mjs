// Real React component and manual bracket logic with synthetic DOM, event
// snapshots and scroll coordinates. No browser, account, or server needed.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {activate,keypress,mount,root,settle,tab} from "./component-dom.mjs";

const bundle=buildSync({
 stdin:{resolveDir:root,loader:"tsx",contents:`
  import {createRoot} from "react-dom/client";
  import {manualEvent} from "./poll/manual";
  import {Bracket} from "./app/Bracket";
  const seeds=Array.from({length:16},(_,i)=>({name:"Sample game "+(i+1),
    key:"sample"+i,score:1,added:i,art:"",mine:false}));
  const root=createRoot(document.getElementById("root"));
  document.picks=0;
  document.draw=(id=9,mode="running",signedIn=true,mine=false)=>{
    const windows=Array.from({length:id+1},(_,match)=>({
      match,start:match*60000,end:(match+1)*60000
    }));
    const now=id*60000+(mode==="closed"?60000:1000);
    const event=manualEvent(now,windows,seeds,{});
    const pair=event.battles[id-1];
    const games=[pair.left,pair.right].map((game,i)=>({...game,mine:mine&&i===0}));
    root.render(<Bracket event={event} now={now} games={games} signedIn={signedIn}
      expired={mode==="expired"} busy={false} onPick={()=>document.picks++}/>);
  };
  document.draw();
 `},
 target:"es2022",platform:"browser",bundle:true,jsx:"automatic",write:false,minify:true,
 define:{"process.env.NODE_ENV":'"production"'}
}).outputFiles[0].text;

const app=await mount("bracket-access",undefined,new Map(),{bundle});
const {d}=app;
try{
 const get=s=>{const e=d.querySelector(s);assert(e,s);return e};
 const all=s=>d.querySelectorAll(s);
 const nav=all(".bt-nav button");
 const tree=get("#bracket-tree");
 const draw=async(...args)=>{d.draw(...args);await settle()};
 function selection(i){
  assert.deepEqual(all(".bt-nav [aria-pressed=true]").map(e=>e.id),[nav[i].id]);
  assert.deepEqual(all(".bt-round[data-selected=true]").map(e=>e.id),["round-"+i]);
  assert.equal(nav[i].getAttribute("aria-controls"),"round-"+i);
 }
 assert.equal(nav.length,4);
 selection(1);
 for(const [i,label] of ["Top 16","Quarters","Semis","Final"].entries()){
  const name=nav[i].getAttribute("aria-label");
  assert(name.startsWith(label));
  assert(name.includes(get("#bt-title-"+i).childNodes[0].textContent.trim()));
  assert.equal(name.includes("live"),i===1);
 }
 assert.equal(get(".bt-nav .bt-live-label").textContent,"Live");
 nav[1].focus();
 for(const [key,i] of [["ArrowRight",2],["End",3],["ArrowRight",0],["ArrowLeft",3],["Home",0],["ArrowRight",1]]){
  await keypress(d.activeElement,key);
  assert.equal(d.activeElement,nav[i],key);
  selection(i);
 }
 assert.equal((await tab(d)).to,nav[2]);
 assert.equal((await tab(d,true)).to,nav[1]);
 selection(1);
 for(const [i,button] of nav.entries()){
  await activate(button,["Enter","pointer"," ","Enter"][i]);
  selection(i);
 }
 assert.equal(d.picks,0);
 // Synthetic geometry isolates the alignment math from the browser layout.
 const mode=get(".bt-mode");
 tree.scrollLeft=0;
 tree.getBoundingClientRect=()=>({left:15});
 all(".bt-round").forEach((el,i)=>{el.getBoundingClientRect=()=>({left:15+i*288-tree.scrollLeft})});
 await activate(mode,"Enter");
 assert.equal(tree.tabIndex,0);
 assert.equal(tree.scrollLeft,864);
 tree.scrollLeft=160;
 await draw(9,"running",false);
 assert.equal(tree.scrollLeft,160,"A poll refresh must not rewind manual scrolling");
 await activate(mode," ");
 selection(3);
 assert.equal(tree.tabIndex,-1);
 await activate(nav[1]);
 const pick=get("button.bt-side");
 assert.match(pick.getAttribute("aria-label"),/Sign in/);
 await draw(9,"running",true,true);
 assert.match(pick.getAttribute("aria-label"),/Voted .*Undo vote for .*seed/);
 pick.focus();
 await draw(9,"running",true,false);
 assert.equal(d.activeElement,pick,"Rerender must retain pick focus");
 await draw(9,"expired");
 assert.equal(all("button.bt-side").length,0);
 assert.equal(d.activeElement,get("#yrg-schedule-title"));
 await draw(12);
 get("button.bt-side").focus();
 await draw(12,"closed");
 selection(2);
 assert.equal(d.activeElement,get("#yrg-schedule-title"));
 await draw(15);
 mode.focus();
 await draw(15,"closed");
 assert.equal(d.activeElement,mode,"Never move unrelated focus");
 selection(3);
 assert.equal(d.picks,0);
 assert.equal(app.log.length,0);
 assert.equal(app.offline.length,0);

 // Style contracts only. The simulated DOM does not measure painted targets.
 const css=readFileSync(new URL("../../app/tournament.css",import.meta.url),"utf8");
 assert.match(css,/\.bt-nav button\{[^}]*min-height:44px[^}]*white-space:normal/);
 assert.match(css,/\.bt:not\(\.bt-wide\) \.bt-name\{display:block;overflow:visible/);
 assert.match(css,/\.bt \.yrg-schedule-title a\{position:static;min-height:44px/);
 console.log("PASS bracket simulated React DOM. Round names/live label, six arrow/Home/End moves, Tab both directions, Enter/Space/pointer, estimated scroll alignment, expiry focus, mobile CSS contracts. No browser layout or authorization test.");
}finally{app.dispose()}
