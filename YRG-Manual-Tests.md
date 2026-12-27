# YRG manual tournament | Local test results

Tested the changed files on top of the current scheduled Netlify project using existing Node, Next.js, React, esbuild and SQLite tools. All service calls in the test fixtures were local or simulated. The test databases contained sample data.

## Results

| Check | Observed result |
| --- | --- |
| Production Next.js build | Passed compilation and TypeScript. Public page, /admin, /api/admin, poll, search and Twitch routes built. |
| Manual production HTTP | 231 loopback requests with 19 simulated sign-ins, 15 explicit starts, 0 automatic starts, 0 remote requests. Verified the admin sign-in return path, no-store responses, user roles, grant, revoke, round defaults, per-battle changes, undo, avatars and closed results. |
| Authorization and timing integration | 217 rejected requests in the main manual suite. Covered guests, ordinary voters, duplicate display names, renamed accounts, invalid Twitch identity, missing owner, self-elevation, non-owner role changes, cross-origin writes, invalid durations, stale versions, skipped battles and expired ballots. |
| Concurrent writers | Two independent SQLite connections on different worker threads waited at the same write boundary. Duplicate starts returned one HTTP 200 and one 409. Competing game nominations from two sessions of one account returned one 200 and one 409. One window, one game, one active vote and one avatar remained. |
| Lock-time rechecks | A revoked role, a logged-out session and an expired session each lost a pending write. A vote waiting behind an early close was rejected. An expired running timer could not be adjusted. |
| Native clock | An actual two-second SQLite timer accepted a vote, closed automatically, kept the vote and refused late undo and adjustment. No next ballot started. Longer scenarios used simulated database time. |
| Migration and persistence | A running 18-game qualifier kept its deadline and votes. Regular poll rows remained separate. Repeated migrations, a partial migration, earlier schedule phases, a late extended opening, an active battle, finished results, three database reopens and post-midnight operation passed. |
| Staged live transition | Verified owner identity without authority, voting during setup, capture while an old write was pending, rejection of the legacy writer, uninterrupted session identity, a manual adjustment and the switch to strict manual mode. |
| Bracket | All 15 sequential matches completed. Tested upsets, tie resolution by original qualifying order, scoreless battles, intermissions, reopening an underfilled qualifier and the final result after restart. |
| Admin interface | Compiled React and local routes with simulated DOM input. Checked login gates, ID lookup, grant and revoke, default and custom durations, start, adjust, confirmation cancellation, keyboard focus return, early close, reopen and waiting. |
| Public regression | Regular poll HTTP test passed with 661 requests, 125 games and rank 125 moving to 1 and back. Legacy scheduled HTTP test passed with 183 requests. Packaged catalog, duplicate merging, session isolation and avatar tests passed. |
| Offline rehearsal | 20 sample games, owner Nova, admin Echo and voter Juno. Simulated pointer and keyboard actions tested sign-in switching, grant and revoke, vote and undo, custom durations, the last five seconds, expiry, 15 explicit starts and closes, restart empty, nomination and reopening. The simulation made no network or persistent browser storage calls. |

## Reproduce with the existing project dependencies

From the patched repository root, use Node 24. The following commands run local tests. No live service credentials are required.

```sh
npm test
npm run build
node tests/production.mjs --manual
node tests/production.mjs --tournament
node tests/production.mjs
```

The offline HTML has its own disposable data. Download it and open it in Chrome. Try **Last 5s** on the active opening vote. Wait for zero and use **Admin** to start battle 1. To try access management, use Nova and look up Juno’s sample ID `71003`. Switch to Juno to see the effect. **Start empty** and **Load open vote** only affect the demo.

## Remaining checks

No real Twitch or Netlify account, hosted database, live migration, production traffic or hosted rollback was exercised. These counts measure functional coverage. They do not establish audience capacity or hosted response times. The browser checks simulated DOM events and did not verify Chrome layout or mobile touch on a physical device. Confirm the signed-in numeric owner ID, the counts in Turso, the preserved timer and the waiting state on the live domain during the authorized rollout. Use a separate test database to rehearse a full tournament.
