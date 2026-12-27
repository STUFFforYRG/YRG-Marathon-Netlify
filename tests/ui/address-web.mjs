import assert from "node:assert/strict";
import {buildSync} from "esbuild";
import {activate,mount,root,settle} from "./component-dom.mjs";
import {installTwitch,origin} from "../twitch-fixture.mjs";
const mock=installTwitch();
const results=[];
try{
 const admin=buildSync({
  stdin:{contents:'import {createRoot} from "react-dom/client";import Admin from "./app/admin/page.tsx";createRoot(document.getElementById("root")).render(<Admin/>);',resolveDir:root,loader:"tsx"},
  platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,loader:{".css":"empty"},
  minify:true,define:{"process.env.NODE_ENV":'"production"'}
 }).outputFiles[0].text;
 for(const kind of ["website","admin"]){
  let blocked=true;
  const app=await mount(kind,undefined,new Map(),{origin,bundle:kind==="admin"?admin:undefined,
    createClient(backend){
      const session=mock.browser(backend);
      return {request(path,options){
        if(blocked)options.headers.set("host","other.invalid");
        return session.request(path,options);
      }}
    }
  });
  try{
    const find=s=>app.d.querySelector(s);
    const retry=find(".yrg-address button");
    results.push([kind,!!retry,!!find(".suggest,.signin,.share,.mc-twitch,.mc-main"),!!find(".yrg-address")]);
    if(!retry)continue;
    assert.match(find(".yrg-address").textContent,/address/);
    const n=app.log.length;
    await app.refresh();
    assert.equal(app.log.length,n);
    blocked=false;
    await activate(retry,"Enter");await settle();
    assert(!find(".yrg-address"));
    assert(find(kind==="admin"?".mc-twitch":".suggest"));
  }finally{app.dispose()}
 }
 assert.deepEqual(results,[["website",true,false,true],["admin",true,false,true]]);
 assert.equal(mock.calls.unexpected,0);
 console.log("PASS wrong address on public and admin. No stale actions, no repeated requests and successful retry.");
}finally{mock.restore()}
