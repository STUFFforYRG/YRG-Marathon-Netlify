import {readFileSync} from "node:fs";
import {connect} from "../db/libsql.mjs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

export async function applySchema(db) {
 const ddl=readFileSync(new URL("../db/schema.sql",import.meta.url),"utf8");
 const statements=ddl.split(/^-- split\s*$/m).map(stmt=>db.prepare(stmt.trim()).bind());
 await db.batch(statements);
 const result=await db.prepare("SELECT revision FROM poll_revision WHERE singleton=1").bind().all();
 if(!result.results[0]?.revision)throw Error("Missing revision row");
}
if(resolve(process.argv[1]||".")===fileURLToPath(import.meta.url)){
 if(!process.argv.includes("--apply")){
  console.log("Dry run. Pass --apply only after selecting a dedicated empty Turso libSQL database.");
 }else{
  try{
   await applySchema(connect(process.env));
   console.log("YRG schema initialized. Existing poll rows were preserved.");
  }catch{
   console.error("Schema setup failed. Verify the libSQL database URL and token, network and schema support.");
   process.exitCode=1;
  }
 }
}
