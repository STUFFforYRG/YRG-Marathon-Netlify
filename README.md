# YRG Marathon · Netlify audit and setup

December 26, 2026 · Source package for a future Netlify build · No live services connected

**Verdict.** Use `YRG-Marathon-Netlify.zip` for a future Netlify build. Keep the original `YRG-Marathon.zip` for running on a computer. The new project passed a local Next.js production build and local HTTP tests with a 125-game board. A hosted rehearsal with real Twitch sign-in and a private database is still required before putting the link in chat.

## 1. What changed

| Area | Finding in the original package | Revision |
| --- | --- | --- |
| Hosting | A standalone Node listener served a compiled browser app. The ZIP lacked a root Next project, a layout and route handlers. The separate development workspace referenced Cloudflare Workers and D1. | A root Next.js 16.3.4 App Router project uses Node route handlers and Netlify’s managed OpenNext adapter. |
| Storage | A local SQLite file worked on one machine. Independent function instances cannot depend on one writable file persisting across deployments. | One external Turso Cloud **libSQL** database holds nominations, ballots, profiles, login attempts, sessions and a board revision. Production has no local or in-memory database fallback. |
| Identity | The old local server already checked Twitch identity and enforced one ballot. | Server-side code exchange, token validation, matching Twitch user ID and account-bound sessions now run through Next routes. A single voter primary key enforces one active choice. |
| Refresh cost | Visible pages requested the entire leaderboard every two seconds. | An unchanged board and session take one indexed status query and return HTTP 204 without a body. Changes return full current rankings. The browser still contacts the function every two seconds. |
| User interface | Empty initial standings, YRG logo, voting, undo, cover search and avatar strips were present. | The design stays intact. The production UI has no sample sign-in or seeded game board. Tests and sample inputs stay out of the app routes. |

The package uses Turso because it preserves the existing SQLite queries, uniqueness rules and transactions. The app sends parameterized statements over HTTPS to a dedicated libSQL endpoint. This choice adds a database provider and does not require a new runtime driver. The original package contained no live poll database. No existing votes were imported, and the original files remain untouched.

## 2. Setup for the owner

These instructions describe future setup. No deployment, connection, credential creation or software installation was performed.

1. **Choose one canonical site address.** Use the final HTTPS origin without a path or trailing slash. Choose a dedicated staging address first. The example domain below is illustrative.
2. **Prepare a dedicated Turso Cloud libSQL database** with a location close to the Netlify Functions region. Keep its database-scoped token private. Use a separate token with schema permissions during initialization if possible. The runtime needs to read and write application data. Use the libSQL-compatible endpoint on a `.turso.io` host. This implementation does not target other database engines.
3. **Initialize the database once.** With the two database variables in the operator’s private process environment, run `node scripts/schema.mjs` for a dry run. The explicit command `node scripts/schema.mjs --apply` applies `db/schema.sql` to the selected database. The schema can be reapplied without clearing votes. The build never runs this command. Use a separate, empty database for a new poll. Back up any existing poll before changing storage.
4. **Configure a confidential Twitch web application.** Its registered OAuth redirect must match `TWITCH_REDIRECT_URI` exactly, including protocol, hostname, port if applicable and path. Avoid mixing the custom domain and the netlify.app alias. Keep the secret on the server.
5. **Set six environment variables** in the appropriate Netlify deploy context. Runtime scope must include Functions. Scope selection varies by plan. Keep real secrets out of `netlify.toml`, Git, browser code, screenshots and all `NEXT_PUBLIC_` settings. Restrict production values to production. Use isolated credentials and storage on staging, and keep them out of untrusted preview builds.
6. **Build from the extracted project root** containing `package.json` and `netlify.toml`. The project uses Node 24, the npm lockfile, `npm run build` and publish directory `.next`. Netlify supplies its Next.js adapter automatically. The project needs a framework build because the API routes execute on the server. A manual static upload of the HTML, ZIP or `public/` folder cannot provide this functionality. No custom catch-all redirect or separate long-running Node listener is needed.

| Server variable | Example or source |
| --- | --- |
| `PUBLIC_ORIGIN` | `https://marathon.example.com` |
| `TWITCH_REDIRECT_URI` | `https://marathon.example.com/api/auth/twitch/callback` |
| `TWITCH_CLIENT_ID` | Confidential Twitch app’s client ID |
| `TWITCH_CLIENT_SECRET` | Same app’s secret |
| `TURSO_DATABASE_URL` | Database URL beginning with `libsql://` or `https://` |
| `TURSO_AUTH_TOKEN` | Private token for this database |

For local development, use `http://localhost:3000` and `http://localhost:3000/api/auth/twitch/callback` consistently. The website reads server variables at runtime. The standalone schema script uses process variables directly. Without an origin or working database the poll fails closed. With those in place and Twitch unset, the board is readable but guests cannot vote. Review the six values again after changing a hostname.

## 3. Routes, ballots and privacy

| Route | Behavior |
| --- | --- |
| `GET /api/poll` | Public standings, avatar URLs, the caller’s own profile and active checkmark when signed in. A matching private revision returns 204 after rechecking the session. |
| `POST /api/poll` | Same-origin authenticated vote, suggestion or undo. A different active pick returns 409. Anonymous writes return 401. |
| `GET /api/search` | Search by title, Steam ID or store link. Supports local-only tests with `offline=1`. |
| `GET /api/auth/twitch` | Creates a ten-minute, browser-bound, single-use login attempt and redirects to Twitch. |
| `GET /api/auth/twitch/callback` | Consumes state, exchanges the code, checks the token and Twitch profile, then issues the site session. |
| `POST /api/auth/logout` | Revokes only this session. It preserves the account’s vote. |

The five route files use dynamic Node handlers. Both poll methods share one file. Poll and authentication responses bypass shared caches. The server checks the configured host and write origin. HTTPS cookies are HttpOnly, Secure, SameSite=Lax and use the `__Host-` prefix. Session secrets are stored as digests. OAuth access, refresh and ID tokens are discarded after sign-in. The server verifies the user access token and matching Get Users profile, without treating an unverified ID token or browser-provided user ID as identity.

Each Twitch ID has one active vote across all sessions. A matching suggestion merges with its game. Repeating a vote adds nothing. To change games, undo first. Removing the last vote hides the game from the board. The saved game can be suggested again. New nominations are limited to 20 per account per five minutes. This limit does not cap standings. The write transaction checks the existing ballot and writes the game and vote together. Each statement and the final commit depend on the previous step succeeding. A failure triggers rollback. After a network failure, reload to establish the stored result before retrying.

One person could control several Twitch accounts. Sessions expire in at most 45 minutes and may expire earlier. A Twitch-side disconnect may take until local session expiry to take effect. The public board includes recognizable avatar images until undo, even after logout. It does not publish a voter-name list. Profile records contain IDs, display names and avatar URLs. Decide how long to retain them, how to handle deletion requests and who may access backups before launch.

The normal catalog has 8,930 searchable bundled titles and 75 local covers. The browser may download larger catalog indexes from public GitHub mirrors. Search and additional artwork can rely on Steam, Wikipedia and external image hosts. Remote services may receive search terms or visitor IP addresses. Artwork and catalog availability can change. The original credits and catalog source list are under `poll/`.

## 4. Cost and stream sizing

Published US dollar prices and usage rates checked December 26, 2026. Actual charges depend on the account, taxes and usage. Legacy Netlify plans can differ.

| Service | Monthly base | Included usage |
| --- | ---: | --- |
| Netlify Free | $0 | 300 credits |
| Netlify Personal | $9 | 1,000 credits |
| Netlify Pro | From $20 | From 3,000 credits |
| Turso Free | $0 | 5 GB storage, 500 million rows read, 10 million rows written per month |
| Turso Developer | $5.99 billed monthly | 9 GB storage, 2.5 billion rows read and 25 million rows written per month before overages |

A small private rehearsal can fit the free plans. Personal plus Developer would start at **$14.99/month** before overages or a custom domain. No plan was purchased. Netlify lists 15 credits per successful production deployment, 2 credits per 10,000 web requests, 20 per GB transferred and 10 per GB-hour of function compute. Exhausting available credits can pause the team’s sites. Verify alerts and spending settings before sharing a link.

**Two-second polling costs 1,800 requests per visible tab-hour.** These scenarios assume constant visibility, successful quick responses and no browser throttling.

| Simultaneously visible tabs | Poll requests per second | Poll requests per hour | Netlify request credits per hour |
| ---: | ---: | ---: | ---: |
| 100 | 50 | 180,000 | 36 |
| 1,000 | 500 | 1,800,000 | 360 |
| 10,000 | 5,000 | 18,000,000 | 3,600 |

At 100 visible tabs, an illustrative 100 ms billed duration at 1 GB per request uses another 50 compute credits per hour. An average transfer of 10 KB per poll adds about 36 credits. That example totals **122 credits per hour** before page loads, static assets, suggestions, login, deployment and other sites. The 100 ms and 10 KB assumptions are illustrative. They are not observed Netlify billing data.

The test’s 125-game guest response was 37,810 bytes of JSON, compared with zero body bytes on an unchanged refresh. An idle request still incurs function, database and request usage. A fast-changing board may have few unchanged responses. Database providers can count more rows scanned than returned. At 100 tabs for one hour, 180,000 full reads of 125 games alone would return 22.5 million game rows before ballot, profile and index work. Monitor actual row usage, database latency, response size and bandwidth. For a large broadcast, rehearse first and consider a slower interval or shared public updates separated from authenticated ballot state. A five-second interval would reduce the request count by 60%.

## 5. Local test record

Windows, Node 24.18.0, Next.js 16.3.4 and React 19.2.6. Existing dependencies were used. The dependency lock was derived from installed versions, checked offline and includes Linux native packages. A fresh install and a hosted Netlify build remain outstanding.

| Test | Result |
| --- | --- |
| Next production build | Passed compilation and TypeScript. The home page was prerendered. All five route files were dynamic. |
| Production HTTP | Passed 660 functional requests through the built Next.js app on loopback, 127 simulated logins and 11 static assets. Checked callback and logout cookie pairs, private cache headers, unauthenticated writes, search, avatar membership and rank movement. |
| Ballot integrity | Passed anonymous and forged-identity rejection, concurrent same-account picks, new-game and existing-game conflicts, duplicate aliases, independent voters, undo, re-voting and login from another session. |
| Account and storage | Passed wrong client, wrong profile, expired token and session, single-use state, cookie flags, host rejection and config guards. Reapplied the schema, forced a failed vote after nomination and confirmed complete rollback. Reopening the file-backed fixture preserved a signed-in session and its vote. |
| Catalog | All 75 local JPEG files checked. Seven named titles each matched by name, Steam ID and URL. An additional 80 sampled Steam IDs matched artwork paths. No game appeared from search alone. |
| Board and controls | Passed 225 rank checks at 100 and 125 games. Both the React component test and built HTTP app moved #125 to #1 and back. Checked jump, filter, undo, account changes, nine avatars in one strip, dialog keyboard controls and sign-out. |

A separate timed local run used eight in-flight clients on the same 125-game board. It excluded login setup and 32 warm-ups. Of 1,000 read requests, 500 returned full boards and 500 returned 204. The run completed in 1.581 seconds with **632.48 requests/second**, a 12.33 ms median, 16.88 ms p95, 19.26 ms p99 and zero unexpected failures. This mix measured reads only. Twitch and the Turso HTTP protocol used local fixtures, with actual SQL executed by Node SQLite in the same process. Cloud latency, cold starts, regional consistency, sustained traffic and real concurrent writers were outside the measurement. Do not translate this result into a viewer limit.

### Reproduce without real logins

From the extracted root with Node 24 and the locked dependencies already available, run the following commands. On a fresh computer, installing dependencies with `npm ci` would be a separate step requiring approval.

```sh
npm test
npm run build
npm run test:next
node tests/production.mjs --load
```

The tests use isolated sample identities and temporary databases. They never need production variables. The HTML parser used for simulated component tests is included with its license. The independent 100-game HTML preview is excluded from the website package.

## 6. Live acceptance checklist

- [ ] Use a private staging project and dedicated libSQL database. Confirm the clean Linux dependency install, OpenNext packaging, runtime variables, no client secrets in the public assets and access only through the intended canonical host.
- [ ] Check the deployed API through the CDN. Verify no personalized response is shared, the revision shortcut works, and an invalid host or unconfigured preview cannot write to the production poll.
- [ ] Complete real Twitch consent and cancellation over HTTPS. Verify both callback cookies, sign-out, session expiry, profile artwork and access after disconnecting Twitch.
- [ ] Use two Twitch accounts and two sessions for the same account. Race conflicting votes, undo on one device and vote again on the other. Verify all totals and avatars converge. Test real Turso rollback, latency, connection limits and read-after-write behavior across function instances.
- [ ] Confirm a cold start and redeploy retain votes. Check restore procedures using a separate copy. Do not reset the live board.
- [ ] Open the page in desktop Chrome and mobile Safari. Check the scrolling strip, hover pause, reduced motion, focus return, live rank animation, remote catalog refresh and real cover loads.
- [ ] Rehearse the expected chat spike under an approved spending limit. Monitor credit use, row scans, function duration, 429s, 5xx responses and slow requests. Set an event moderation policy, abuse controls for public endpoints and data-retention rules before posting the public link.

## Official references

- [Next.js on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/), [build defaults](https://docs.netlify.com/snippets/frameworks/nextjs-config-values/) and [function environment variables](https://docs.netlify.com/build/functions/environment-variables/)
- [Netlify pricing](https://www.netlify.com/pricing/), [credit accounting](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/) and [function billing](https://docs.netlify.com/build/functions/usage-and-billing/)
- [Turso pricing](https://turso.tech/pricing?frequency=monthly), [SQL over HTTP](https://docs.turso.tech/sdk/http/reference), [HTTP v2 streams](https://github.com/tursodatabase/libsql/blob/main/docs/HTTP_V2_SPEC.md) and [Hrana batch conditions](https://github.com/tursodatabase/libsql/blob/main/docs/HRANA_3_SPEC.md)
- [Registering a Twitch app](https://dev.twitch.tv/docs/authentication/register-app/), [authorization code grant](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/), [token validation](https://dev.twitch.tv/docs/authentication/validate-tokens/) and [Get Users](https://dev.twitch.tv/docs/api/reference/#get-users)
