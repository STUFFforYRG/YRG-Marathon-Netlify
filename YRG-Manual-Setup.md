# YRG Marathon | Manual timers and admin access

**Use this update on the currently scheduled Netlify project.** It assumes the existing YRG Twitch login, regular poll and scheduled event schema are working. This is a changed-files overlay. It contains no credentials and does not migrate a database on build or startup.

**The switch happens when the single handoff query commits in Turso.** Preparing the schema and publishing in `handoff` mode keep the old poll operating. Until the switch, the original automatic schedule is still in force. If you want to preserve the current opening period, complete the switch before the original hour expires. If the site has already advanced, check the table below before you proceed.

## What happens to the current ballot

| State at the instant of the switch | Result |
| --- | --- |
| Open voting within its first hour | Keep the exact original end time and every vote. For example, 12 minutes remaining means 12 minutes remain, less elapsed time. No fresh hour is added. The owner or an admin can change the time left before expiry. |
| Nominations extended under the old rule while waiting for game 16 | Close nominations at the switch and keep every game and vote. An admin can reopen with a chosen duration. No midnight countdown continues. |
| A battle is running | Preserve its original deadline, both contestants, earlier results and current votes. At zero, wait for the next explicit start. |
| No previous schedule or a future opening | Wait for an admin to start open voting. The scheduled future time has no effect. |
| The prior event already finished | Preserve its outcome, including the previous under-16 fallback. Leave the event finished. |

The original schedule is retained as a historical record. Only the portion already reached at handoff is carried forward. There is no new midnight deadline. Even if the server sleeps, the adopted ballot closes at its saved end time. No request, refresh, restart or timer expiry starts the next battle.

## Positive standings upgrade

Already running manual mode? Do not repeat handoff or activation. Verify the phase and deadline before rollout. A running opening keeps its deadline and ballot. Resetting opening votes leaves the game records available for re-voting but clears the projections. Existing battles and past results keep their seeds, including zero-score competitors. A record alone never qualifies a new game.

**Stop on a legacy lock.** If the old version is waiting for Battle 1 with fewer than 16 positively voted games, it has locked a field using stored rows. The old database stores no snapshot of that decision. Prefer to wait until an already planned Battle 1 has started before upgrading. If retaining that exact pre-battle lock is necessary, the optional server-only YRG_FROZEN_OPENING must match the closed opening exactly (captured milliseconds, number of windows, last start milliseconds, last end milliseconds joined by dots). Never pin an active or future window. Without a matching pin the short field would wait for more votes. See the separate preflight and rollout notes. Do not roll back to row counting with an unresolved short field.

## 1. Prepare Turso without changing any votes

Use the existing [Turso dashboard](https://app.turso.tech/) in your own browser. Keep database tokens, Twitch credentials, session cookies and connection strings private. Skip Create Token and Copy URL. Never paste secrets into the guide, repository, console queries or chat.

1. Confirm the database is the one used by the current YRG site. Record the current Netlify production deploy and repository commit. Verify the existing database recovery option or your usual backup before the switch.
2. In the Turso database list choose **⋮ → Edit Data → Outerbase Studio → Query**. Open a new query or clear the editor between runs. Use **Run** once per complete statement.
3. Open `db/manual.sql` from the update. Run **four blocks in order**, separated by lines containing only `-- split`. Keep each trigger together through its final `END;`. This adds a control table, audit table and two triggers. No clock is captured yet. Rerunning the four blocks preserves previous rows. Stop on a SQL error.
4. Run the single read-only query in `db/check-manual.sql`. Expect one result with **required_triggers = 6**, **manual_tables = 2** and empty **captured_utc** and **control_version**. Note the regular vote count, event game count, qualifying votes, battle votes and old end time. UTC times are labeled. If a capture already exists, do not try to restart it. Inspect the current manual state instead.
5. Leave `db/handoff.sql` for step 4. The old site can still take votes. Do not run `db/activate.sql`, the old start guide, a reset or a seed script.

## 2. Verify the owner’s Twitch ID

If you already have your verified numeric Twitch ID, skip the identity-only release and go to step 3. Confirm the correct owner appears before switching. Never choose an ID by matching a display name.

1. In the existing [Netlify project](https://app.netlify.com/) open **Deploys**. If automatic publishing is enabled, choose **Lock to stop auto publishing** before merging. This keeps the current version published while a new build runs.
2. Extract the changed files at the existing repository root beside `package.json`. Merge directories. Preserve capitalization, the current catalog, artwork and all files outside the patch. Use the existing production branch workflow. Keep Node 24, `npm run build`, the `.next` publish directory and the existing Next.js integration. The patch does not work as a standalone static upload.
3. For this identity-only release keep the existing production value `YRG_TOURNAMENT=2026-12-26` and leave `YRG_OWNER_TWITCH_ID` unset. After the new production build succeeds, select it and choose **Publish Deploy** when ready. This publishes the new identity page while the scheduled poll continues.
4. Visit **/admin** on the normal public site. Sign in through the existing Twitch button using your own account. The page shows your own verified numeric **Twitch ID** and a voter label. Confirm the account. Copy only the number. The first visitor never receives ownership.

## 3. Stage the owner and the manual release

1. In Netlify go to **Project configuration → Environment variables**. Set only these two site variables for **Production**. If you can select scopes, include **Functions**. Otherwise leave **All scopes**. Keep production database and login settings isolated from untrusted branch builds.

   | Key | Production value |
   | --- | --- |
   | `YRG_OWNER_TWITCH_ID` | The exact positive numeric ID you verified, with no quotes, spaces or @ sign |
   | `YRG_TOURNAMENT` | `handoff` |

2. Leave the existing origin, Twitch redirect URL, Twitch client settings and Turso settings untouched. The owner setting is server-only. Do not prefix it with `NEXT_PUBLIC_`. Do not use a password or an access token as the owner ID.
3. Build the patched production branch **after** saving these settings. Use **Deploys → Trigger deploy** for a new build if the code was already published in step 2. Open that successful build and choose **Publish Deploy** if locked. A prior build retains its previous settings.
4. On the normal public domain, verify that the live poll, current time left and existing votes are still present. Open **/admin** with your own Twitch login. Check the **Owner** label, the numeric ID and **Waiting for setup**. If you see Voter, a failed connection, the wrong account or unexpected vote counts, stop before switching. Check the production deploy, variables and database.
5. If desired, have a regular voter verify that their own **/admin** page offers no controls. Keep your own dashboard private on stream.

## 4. Switch clocks once

1. Rerun `db/check-manual.sql`. Compare the counts and current phase with the site, allowing for new votes. If the old scheduled event entered an unexpected battle, make sure the behavior in the first table is acceptable before proceeding.
2. When ready, run **all of `db/handoff.sql` as one statement** in the same Turso Query tab. This is the cutover. The query captures the database clock, original start and qualification time together. It leaves all event and regular rows in place. Repeating the statement cannot replace the capture.
3. Immediately run `db/check-manual.sql` again. Expect a nonempty **captured_utc** and **control_version = 1** before the first admin change. The count of pre-existing votes should be intact. If capture is empty, the switch did not happen. Check the setup blocks and event data before proceeding. Do not delete rows to bypass a failed check.
4. Refresh the public page and **/admin**. Confirm that the running timer kept its previous end, or that the expected waiting or finished state appears. A request arriving through old code after the switch is refused. Ask anyone still on the old page to refresh before voting again. The handoff page automatically picks up the change on its next poll.
5. The site can remain in `handoff` with the durable record present. For future releases change `YRG_TOURNAMENT` to **`manual`** and build again. This stricter mode requires the handoff row and cannot fall back to scheduled voting. Verify the same state after publishing. Restore automatic publishing only when appropriate.

## Operating /admin

If the manual event is already configured, the bracket display update needs no migration, clock switch or environment change. Keep the existing mode and saved state. A period already in progress keeps its original end time.

On the public page, the bracket below the standings previews the current top 16. After qualifying, each winner fills the next round. On a narrow screen, switch rounds or choose **View full bracket** to scroll across the draw. During a live matchup, click the game picture, title or **Vote** control on its card or in the bracket. Select your pick again to undo before switching. Between battles, voting stays closed and the clock disappears.

- **Owner** — Have each prospective admin sign in on the official site at **/admin** and send their own numeric Twitch ID. Under **Manage admins** enter it, choose **Find account**, and check the returned ID and profile against the intended person before choosing **Grant admin access**. The account must have successfully signed in before. Use **Revoke → Revoke access** to remove it. An existing session loses server authority immediately once revocation commits. The visible controls disappear on refresh.
- **Admins** — Can operate timers and durations. They cannot search the directory, grant or revoke access, change the owner or promote themselves. Only the trusted Netlify configuration identifies the owner. An absent or invalid owner ID disables privileged operations.
- **Open voting** — Enter minutes and seconds, then select **Start open voting**. A suggestion also casts one vote. Undo hides a game when its last vote leaves. Suggest it again to restore it with a vote. The stored record and original tie order survive. The account has one active selection across all sessions. Duplicates merge. When time expires, voting closes. If fewer than 16 distinct games have votes, **Reopen voting** adds another timed nomination window with prior votes preserved. No automatic fallback runs at midnight.
- **Start tournament** — At 16 or more games with votes, after open voting closes, the top 16 qualify. **Start tournament · Battle 1** opens the first matchup. Subsequent matches each require **Start battle**. No one can skip ahead. Order is fixed by qualifying votes, earlier nomination and then game key. Ties, including 0–0, advance the better original seed. The final timer closing makes the winner final.
- **Durations** — Use 1 second to 24 hours per start or adjustment. Opening and reopening start with blank duration fields. Enter minutes, seconds or both. No countdown runs before you press Start. The four round defaults initially suggest 15, 15, 20 and 35 minutes per battle. **Save defaults** changes future battles without overrides. **Battle timers → Edit → Save timer** overrides a particular future battle. **Use default** removes that override. The next battle uses its saved duration unless you change it before starting.
- **Running clock** — **Adjust timer → Set time left** replaces the remaining time from the instant the server accepts the change. Entering five minutes means five minutes from that instant. Earlier votes and the original start are preserved. Changing a default does not affect a running timer. **End voting early → End now** closes immediately and keeps accepted votes. A closed battle cannot be reopened. The last two actions are unavailable after expiry.
- **Concurrent edits** — One successful command consumes the current version. If a request conflicts or the network drops, refresh before retrying. Check the actual status. The public display normally refreshes every two seconds and admin controls every 2.5 seconds. A delayed display cannot extend server eligibility. Twitch sessions last up to 45 minutes. Signing in again restores the role without resetting a timer or a vote.

## Rollback and recovery

**Before the handoff** — Republish the previous successful scheduled production deploy with its original settings. Restore the earlier environment values for future builds. The empty manual tables and inactive triggers can remain. As long as capture is empty, the old schedule remains authoritative.

**After the handoff** — Never publish the old scheduled-only code as the active tournament. Its clock can show the wrong stage, and its writes are blocked. Do not clear the event variable, delete the capture or rerun the old activation query.

1. To stop new votes and commands, set `YRG_TOURNAMENT=manual-readonly` on this manual-capable revision and build and publish it. The clock continues to run. This operational safeguard takes effect on release and does not undo requests already committed.
2. To restore service, republish a known-good **manual-capable** build carrying the correct owner and `manual` or captured `handoff` setting. If no such earlier build exists, correct the patched version in read-only mode, set `manual` and publish a fresh build. Verify the counts, capture, latest control version and current result before resuming.
3. The separate regular poll and its votes remain intact. Switching to the regular poll intentionally requires a different release without the event setting. That will not pause or restore the tournament. If database recovery becomes necessary, recover a separate copy and reconcile later votes before considering any switch. Never overwrite current votes with an older snapshot.

## References

[Turso dashboard query editor](https://turso.tech/blog/outerbase-studio-added-to-turso-cloud) · [Netlify environment configuration](https://docs.netlify.com/build/environment-variables/get-started/) · [Function scope and redeployment](https://docs.netlify.com/build/functions/environment-variables/) · [Locking builds and rolling back](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/) · [Twitch account verification](https://dev.twitch.tv/docs/authentication/validate-tokens/)
