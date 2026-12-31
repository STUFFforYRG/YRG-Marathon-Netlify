// Each process has its own provider mock, browser state and ephemeral database.
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
delete process.env.YRG_FINAL_FOUR;
delete process.env.YRG_TOURNAMENT;
delete process.env.YRG_OWNER_TWITCH_ID;
for(const file of ["seed-rules.mjs","final-four.mjs","ui/four-admin.mjs","ui/four-web.mjs","login-burst.mjs","ui/timer-fields.mjs","ui/bracket-access.mjs","timer-access.mjs","restart-reset.mjs","regular-logout.mjs","ui/address-web.mjs","ui/late-clock.mjs","manual.mjs","manual-workers.mjs","handoff.mjs","manual-clock.mjs","ui/admin-web.mjs","ui/bracket-web.mjs","activation.mjs","tournament.mjs","twitch.mjs","twitch-catalog.mjs","storage.mjs","ui/twitch-web.mjs","ui/activation-web.mjs"]){
 const {status}=spawnSync(process.execPath,["--disable-warning=ExperimentalWarning",fileURLToPath(new URL(file,import.meta.url))],{stdio:"inherit",windowsHide:true});
 if(status!==0)process.exit(status||1);
}