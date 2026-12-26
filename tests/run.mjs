// Each process has its own provider mock, browser state and ephemeral database.
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
for(const file of ["twitch.mjs","twitch-catalog.mjs","storage.mjs","ui/twitch-web.mjs"]){
 const {status}=spawnSync(process.execPath,["--disable-warning=ExperimentalWarning",fileURLToPath(new URL(file,import.meta.url))],{stdio:"inherit",windowsHide:true});
 if(status!==0)process.exit(status||1);
}