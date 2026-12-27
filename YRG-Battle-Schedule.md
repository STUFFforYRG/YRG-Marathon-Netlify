# YRG Marathon | December 26, 2026 · Eastern time

**Publish the waiting page first. Set the start in Turso once the page is ready.** The old 6:45 PM start is gone. This update never starts voting from a page visit, a build timestamp or the previous poll. The first accepted schedule is stored in the event database. Closing a browser, reopening the site or rerunning the migration does not restart the clock.

This is a cumulative changed-files patch for the existing YRG Marathon Netlify project. It includes the labeled Vote controls and supersedes the previous tournament patch. No live database or Netlify project was changed while preparing it.

## 1. Check the existing database in the Turso web dashboard

Use the [Turso dashboard](https://app.turso.tech/) in your own browser. You only need your existing dashboard session. Leave connection strings, tokens, Twitch secrets and Netlify credential values where they already are. No CLI, new app registration or credential sharing is needed.

1. Find the regular poll’s existing database. Open **⋮ → Edit Data → Outerbase Studio → Query**. If already inside the database, start with **Edit Data**. Open a new query when needed. In these steps, clear the editor between statements and use **Run**.
2. Run the single read-only statement in `db/preflight.sql`. Check for **6** base tables and **1** revision row. Note the regular game and vote totals and compare the database clock to Eastern time. If anything is missing, stop and confirm the database.
3. Open `db/tournament.sql`. Run each of the **11** blocks in order, one per query. Only the lines containing `-- split` separate blocks. Keep each trigger, including all of its statements through the final `END;`, together. If any block fails, stop and resolve that error. You can repeat the whole migration. It creates missing event objects and leaves records in place. The same procedure upgrades the earlier empty tournament schema.
4. Run `db/check-tournament.sql`. Expect `event_objects = 10`, `clock_rows = 1`, zero event games and votes, and `opens_et = UNSET`. Confirm the regular poll totals are still present. They may change as people vote. If the older tournament has data or a time is already set, preserve it and stop. Repeating setup will not erase or reuse prior results.

The migration is separate from scheduling. Never run every SQL file as a batch. The ordinary poll remains intact, including votes, Twitch profiles and sessions.

## 2. Prepare the Netlify release when authorized

These steps assume the current site is the existing Git-linked Next.js project.

1. In the [Netlify dashboard](https://app.netlify.com/), open the project and record the last successful regular-poll deploy. If the site publishes automatically, select **Deploys → Lock to stop auto publishing** before merging to hold the current site while the new build runs.
2. Under **Project configuration → Environment variables**, add or edit only `YRG_TOURNAMENT`. Set its **Production** value to `2026-12-26` without quotes. This identifies the event date. Choose the **Functions** scope if available, otherwise keep **All scopes**. The variable must be available to serverless functions. Leave all existing Twitch, site origin and Turso settings unchanged. Keep previews and branch builds isolated from production data.
3. Extract the patch into the existing repository root next to `package.json`. Merge the directories and replace just the included files, preserving case. Commit through the normal production branch workflow. Keep the existing Netlify settings, Node 24, `npm run build` and `.next`. This patch alone is incomplete as a standalone project. Do not drag it into a static site uploader.
4. On **Deploys**, confirm a successful production build of that commit after the variable was saved. A previously built deploy keeps its older settings. When you are ready to replace the regular poll page, open the new successful build and choose **Publish Deploy** if locked. Only unlock automatic publishing when desired.
5. Open the normal public site in a fresh tab. Verify **Waiting for a start time**. The regular poll is now hidden. If the old page, an old countdown or a connection error appears, stop before scheduling. Confirm the deploy, the event setting, the database selected in step 1 and the checks above.

## 3. Set the time once

1. In Turso, run `db/check-tournament.sql` again. Use the database clock to choose a **future** minute on December 26, Eastern Standard Time. Allow a few minutes to check the result. The latest possible start is **22:59** and leaves just one minute for all 15 matches. Earlier is better.
2. Open `db/activate.sql`. Replace the single quoted placeholder `'HH:MM'` with a 24-hour Eastern time, for example `'20:00'` for 8 PM **only if it is still in the future**. Keep the quotes. Run that one complete statement in Turso. The offline companion guide can prepare this exact query.
3. Run `db/check-tournament.sql` again. Confirm `opens_et` and `first_hour_ends_et` match your selection. If the schedule remains `UNSET`, check the migration and event counts, then choose a later valid minute. A missed, malformed or duplicate query cannot overwrite a valid start. No second Netlify release is needed.
4. Confirm the public page shows the same countdown and 15 scheduled matchups. The clock runs from the saved time even if nobody is on the page. After the opener starts, check that the first game appears only after a suggestion. Verify real Twitch sign-in on the intended site before announcing voting.

**Rollback** — Select the earlier successful regular-poll deploy and **Publish Deploy**. Remove the event setting for future regular builds. Leave the database intact. Publishing an older version does not pause or reset a saved event. Re-enabling the flag later uses the same clock and data.

## Tournament rules

Open voting lasts at least 60 minutes. A suggestion is one vote. Duplicates merge. Undo leaves the nomination in place. The top 16 advance when the hour ends. If fewer than 16 distinct games are present, nominations continue until game 16 arrives. The remaining time is then divided proportionally between all 15 battles. At midnight, if the bracket never started, the leader wins or an empty board shows **No winner**.

The top 16 are ranked by votes, then nomination time, then game key for exactly simultaneous ties. Each battle starts at zero and each Twitch account has one active vote with undo during that battle. A tie, including 0–0, goes to the better original qualifying rank. Avatars follow active votes. Admissions use the database clock inside a write transaction. The start is inclusive and the end exclusive. Old-stage and queued late votes are refused.

### Example only · 8 PM ET start

Open voting runs from 8 to 9 PM. The bracket has 180 minutes if all 16 have qualified. Each of the first 12 battles gets 15 shares of the available time, each semifinal gets 20 and the final gets 35. Rounding cumulative boundaries keeps the finish at exactly **midnight on December 27, 05:00 UTC**. The site recalculates these times for the actual start.

| Battle | Eastern time, PM | Matchup |
| ---: | --- | --- |
| 1 | 9:00:00–9:10:35 | #1 vs #16 |
| 2 | 9:10:35–9:21:11 | #8 vs #9 |
| 3 | 9:21:11–9:31:46 | #4 vs #13 |
| 4 | 9:31:46–9:42:21 | #5 vs #12 |
| 5 | 9:42:21–9:52:56 | #3 vs #14 |
| 6 | 9:52:56–10:03:32 | #6 vs #11 |
| 7 | 10:03:32–10:14:07 | #2 vs #15 |
| 8 | 10:14:07–10:24:42 | #7 vs #10 |
| 9 | 10:24:42–10:35:18 | Winners of 1 and 2 |
| 10 | 10:35:18–10:45:53 | Winners of 3 and 4 |
| 11 | 10:45:53–10:56:28 | Winners of 5 and 6 |
| 12 | 10:56:28–11:07:04 | Winners of 7 and 8 |
| 13 | 11:07:04–11:21:11 | Winners of 9 and 10 |
| 14 | 11:21:11–11:35:18 | Winners of 11 and 12 |
| 15 | 11:35:18–midnight | Winners of 13 and 14 |

## Verification and limitations

- `npm test` ran on local fixtures. All 1,440 minute choices were checked, including 1,380 valid start minutes when selected in advance. All eligible schedules had 15 sequential matchups ending at midnight. Tests covered 420 extra timing checks, missed starts, repeated activation, incomplete and repeat migrations, earlier-schema upgrades, legacy data protection and two database reopens.
- A simulated 9:30 PM start kept nominations open until 10:30 PM. The 16th game arrived at 10:43:00.237 PM and triggered the compressed bracket. Other cases verified late write rejection, vote and undo across sessions, avatar changes, scoreless and tied matches, a highest-ranked fallback and an empty board.
- The compiled React tests used simulated pointer and keyboard input, time, DOM and Twitch authentication. They checked waiting, countdown, qualification, all battles and the result.
- `npm run build` passed. `node tests/production.mjs --tournament` ran 182 loopback requests with 17 mock sign-ins, an 8:07 PM start, 60 minutes of open voting and 173 minutes of battles. `node tests/production.mjs` ran 660 regular-poll requests including a 125-game board.
- These are functional tests. No hosted Netlify build, live OAuth, production Turso traffic, real browser layout or stream-scale throughput was tested. A connected tab polls every two seconds and refreshes at boundaries. The winner is computed from stored votes when requested, so a viewer may see it slightly after the cutoff. A very late 16th nomination can leave too little time for human input. Scoreless matches use the same tiebreaker.

## Official dashboard references

[Turso query editor](https://turso.tech/blog/outerbase-studio-added-to-turso-cloud) · [Netlify environment variables](https://docs.netlify.com/build/environment-variables/get-started/) · [Functions scope and timing](https://docs.netlify.com/build/functions/environment-variables/) · [Publishing and rollback](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/)
