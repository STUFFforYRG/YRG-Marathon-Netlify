// Exercise the same handler and database adapter as the Next.js route files.
// Bundle in memory. Production never imports fixtures or the Node SQLite module.
import {buildSync} from "esbuild";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createFixture} from "./netlify-fixture.mjs";
import {connect} from "../db/libsql.mjs";
import {origin} from "./twitch-fixture.mjs";
const root=join(import.meta.dirname,"..");
const js=buildSync({entryPoints:[join(root,"poll/entry.ts")],platform:"node",format:"esm",target:"node24",bundle:true,write:false}).outputFiles[0].text;
const mod=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
export const handle=mod.handle;
export const mockEnv={PUBLIC_ORIGIN:origin,TURSO_DATABASE_URL:"libsql://poll-test.turso.io",TURSO_AUTH_TOKEN:"fake-test-token"};
export function openApp(filename){
 const fixture=createFixture(filename);
 fixture.db.exec(readFileSync(join(root,"db/schema.sql"),"utf8"));
 const db=connect(mockEnv,fixture.fetch);
 return {
   db,fixture,close:()=>fixture.close(),
   handle:req=>handle(req,{...process.env,...mockEnv},db)
 };
}
export function clientBundle(){
 return buildSync({
  stdin:{contents:'import {createRoot} from "react-dom/client";import Page from "./app/page.tsx";createRoot(document.getElementById("root")).render(<Page/>);',resolveDir:root,loader:"tsx"},
  platform:"browser",format:"iife",target:"es2022",jsx:"automatic",bundle:true,write:false,
  minify:true,define:{"process.env.NODE_ENV":'"production"'}
 }).outputFiles[0].text;
}
