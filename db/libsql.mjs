// Stateless Turso libSQL HTTP v2 client for this app's parameterized statements.
// https://github.com/tursodatabase/libsql/blob/main/docs/HTTP_V2_SPEC.md
// https://github.com/tursodatabase/libsql/blob/main/docs/HRANA_3_SPEC.md
function encode(value) {
 if (value === null) return {type:"null"};
 if (typeof value === "string") return {type:"text",value};
 if (Number.isSafeInteger(value)) return {type:"integer",value:String(value)};
 throw Error("Unsupported database parameter");
}
function decode(value) {
 if(value.type === "null") return null;
 if(value.type === "integer" && Number.isSafeInteger(Number(value.value))) return Number(value.value);
 if(value.type === "text" && typeof value.value === "string") return value.value;
 throw Error("Unsupported database result");
}
function unpack(result) {
 if (!Array.isArray(result?.rows) || !Array.isArray(result.cols) ||
     !Number.isSafeInteger(result.affected_row_count)) throw Error("Invalid database response");
 const results=result.rows.map(row=>Object.fromEntries(result.cols.map((col,i)=>[col.name,decode(row[i])])));
 return {results,meta:{changes:result.affected_row_count}};
}
// Keep thrown messages, SQL, user data, headers and upstream bodies out of logs.
// Report at most one warning per category per worker every 30 seconds.
const warned=new Map();
function report(kind,code){
 const reason=["BLOCKED","SQLITE_BUSY","SQLITE_LOCKED","SQLITE_FULL","SQLITE_READONLY"].includes(code)?code:kind;
 const now=Date.now();
 if(now-(warned.get(reason)??0)<30000)return;
 warned.set(reason,now);
 console.warn("yrg-db",reason);
}
export function connect(env,transport=globalThis.fetch) {
 const url=new URL((env.TURSO_DATABASE_URL||"").trim().replace(/^libsql:\/\//,"https://"));
 const token=env.TURSO_AUTH_TOKEN?.trim();
 if(!token || url.protocol!=="https:" || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.turso\.io$/.test(url.hostname)
    ||url.username||url.password||url.port||url.pathname!=="/"||url.search||url.hash)
   throw Error("Expected a Turso libSQL database host and database token");
 const endpoint=url.origin+"/v2/pipeline";
 async function pipeline(request) {
   let res,results;
   try{
     res=await transport(endpoint,{method:"POST",redirect:"error",cache:"no-store",
      headers:{"content-type":"application/json",authorization:"Bearer "+token},
      body:JSON.stringify({requests:[request,{type:"close"}]}),signal:AbortSignal.timeout(8000)});
     if(res.ok)({results}=await res.json());
   }catch(error){
     report(error?.name==="TimeoutError"?"timeout":res?"response":"transport");
     throw error;
   }
   if(!res.ok){report("http-"+res.status);throw Error("Database unavailable")}
   if(results?.[0]?.type!=="ok"||results[0].response?.type!==request.type||results[1]?.type!=="ok"){
     report("query",results?.[0]?.error?.code);
     throw Error("Database request failed");
   }
   return results[0].response.result;
 }
 function prepare(sql) {
   return {bind(...args) {
     const stmt={sql,args:args.map(encode),want_rows:true};
     return {stmt, async all(){return unpack(await pipeline({type:"execute",stmt}))}};
   }};
 }
 async function batch(statements) {
   // A flat pipeline can continue after an error. Chain conditions within ONE
   // server-side batch, including the commit. Never retry an ambiguous write.
   const raw=sql=>prepare(sql).bind().stmt;
   const chain=[raw("BEGIN IMMEDIATE"),...statements.map(item=>item.stmt),raw("COMMIT")];
   const steps=chain.map((stmt,i)=>i===0?{stmt}:{stmt,condition:{type:"ok",step:i-1}});
   steps.push({stmt:raw("ROLLBACK"),condition:{type:"not",cond:{type:"ok",step:chain.length-1}}});
   const result=await pipeline({type:"batch",batch:{steps}});
   const {step_results:rows,step_errors:errors}=result;
   if(rows?.length!==steps.length||errors?.length!==steps.length||errors.some(Boolean)||
      !rows[chain.length-1]||rows[chain.length]!==null){
     report("transaction",errors?.find(Boolean)?.code);
     throw Error("Database transaction failed");
   }
   return rows.slice(1,chain.length-1).map(unpack);
 }
 return {prepare,batch};
}
