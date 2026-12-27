import {readFileSync} from "node:fs";
import {connect} from "../db/libsql.mjs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

export async function applyTournament(db) {
 const ddl=readFileSync(new URL("../db/tournament.sql",import.meta.url),"utf8");
 const statements=ddl.split(/^-- split\s*$/m).map(stmt=>db.prepare(stmt.trim()).bind());
 await db.batch(statements);
 const result=await db.prepare("SELECT singleton,(SELECT opens_ms FROM yrg26_schedule WHERE singleton=1) AS scheduled FROM yrg26_clock WHERE singleton=1").bind().all();
 if(!result.results[0]?.singleton)throw Error("Missing event clock");
}
if(resolve(process.argv[1]||".")===fileURLToPath(import.meta.url)){
 if(!process.argv.includes("--apply")){
  console.log("Dry run. Pass --apply only to add tournament tables after the main schema.");
 }else{
  try{
   await applyTournament(connect(process.env));
   console.log("YRG tournament tables ready. This does not set or change the start time.");
  }catch{
   console.error("Schema setup failed. Verify the libSQL database URL and token, network and schema support.");
   process.exitCode=1;
  }
 }
}
