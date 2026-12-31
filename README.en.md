# VoxPop 🗳️

VoxPop is a self-hosted bilingual poll service for Cloudflare Workers and D1. Create and test surveys in your browser, collect responses through a link, QR code or website embed, and review results in the workspace. It is designed for Cloudflare’s free-tier allowances. [中文指南](README.md)

[Demo](https://voxpop-demo.sunxiaoyes.workers.dev) · [Embed documentation](packages/voxpop-embed/README.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/TNT-Likely/voxpop)

## Preview

![Explore polls](.github/assets/home.png)

| Mobile · light | Mobile · dark |
| --- | --- |
| ![Answering a poll in light mode](.github/assets/poll-light.png) | ![Answering a poll in dark mode](.github/assets/poll-dark.png) |

## Create and take a poll

1. Open `/new` and choose a blank poll, feature vote, release feedback or event preferences template. Write the Chinese content and add English translations wherever needed. Missing translations fall back to the corresponding Chinese text.
2. Add single-choice, multiple-choice, cascading (up to three levels) or free-text questions. Reorder questions, make them optional or required, and set answer limits. The editor saves drafts in the current browser.
3. Show results immediately, after submitting a response, or after the poll closes. Set an optional closing date and accent color. Try the form in Preview, then publish.
4. Share `/p/<id>` or download a QR invitation poster. Participants can resume after refreshing the same tab and receive a receipt after submission. Once results are visible, select a question to create a PNG poster with counts and percentages. The denominator is the number of people who answered that question, so multiple-choice percentages can add up to more than 100%.

Publicly created polls are available by link. Each source can create five polls per UTC day, counted using an HMAC of the originating IP address. Administrators can list a poll on Explore or target it to an app and channel. The language switch remembers your choice. Links can also specify `?lang=en` or `?lang=zh`. Appearance options include system, light and dark.

Open My polls in the browser where you published a new self-service poll to view results, export responses, or close it. Save the private management link to manage it on another device. Replacing that link revokes the old link and access granted through it.

## Workspace

Sign in to `/admin` with `ADMIN_KEY`. Search polls by title and filter by status, visibility, app or channel. Open a poll to use its four tabs.

| Tab | What you can do |
| --- | --- |
| Results | Combine filters for submission date, app, channel, OS, device, browser, response language and region. See the matching trends, question results and written answers, and export the matching responses to JSON or CSV. |
| Audience | See device, language, browser, operating system and region breakdowns. Compare choices by device or language and review channel responses and allowed custom dimensions. |
| Distribution | Copy participant links and embed code, download the QR poster, try wide and phone-sized embeds, and see why each App channel can or cannot discover the poll. |
| Settings | Change visibility, closing date, accent, English title and targeting. Close, reopen or duplicate a poll. |

Signed-in administrators can view and export written answers. New self-service polls tell participants before they answer that the creator can also read written responses. Public results show the number of written answers. D1 saves the response, its answers and its submission event in a single transaction. Duplicate-response protection uses optional Turnstile verification, a visitor cookie and HMAC identity, a pre-insert check, and the unique constraint on `responses(poll_id, voter_hash)`.

Analytics record anonymous visitor IDs, referring hosts and categorical dimensions. The identity calculation uses the IP address and User-Agent, while the analytics database stores their derived values. A daily UTC job aggregates views and submissions. Raw events are retained for 180 days and older daily totals continue to count toward historical views.
Responses stay available for analysis and export after a poll closes. Views filtered by app, channel or response language use sampled events still in retention.

## Run locally

Use Node.js 20.19+ on the 20.x line, 22.12+ on 22.x, or Node.js 24. Copy and edit `.dev.vars` to set your local admin password (`ADMIN_KEY`) and a separate random value for `SERVER_SALT`.

```bash
git clone https://github.com/TNT-Likely/voxpop.git
cd voxpop
npm install
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev
```

Open `http://localhost:8787`. Run `npm run typecheck` to check the TypeScript code and `npm test` for unit tests, local D1 migration tests and Worker API regressions.

## Self-hosting and upgrades

1. Sign in to your Cloudflare account. Create D1 for a new installation, or use the existing database when upgrading.

   ```bash
   npx wrangler login
   npx wrangler d1 create voxpop
   ```

2. Update `wrangler.jsonc` with your Worker name, D1 `database_name` and `database_id`, and custom domain. Keep the D1 binding named `DB`. Remove the example `routes` if you only use `workers.dev`. If the Deploy to Cloudflare button provisioned resources, use their assigned names and database ID.
3. For the first deployment, migrate the remote database, set the Worker secrets and deploy. For later upgrades, keep the existing `SERVER_SALT`, run the remote migration command and deploy the updated Worker.

   ```bash
   npm run db:remote
   npx wrangler secret put ADMIN_KEY
   npx wrangler secret put SERVER_SALT
   npm run deploy
   ```

`npm run db:local` and `npm run db:remote` apply pending files in `migrations/` in order to the selected database. If an older installation applied `0001_init.sql` or later SQL files manually, the script recognizes completed schemas, records those filenames in Wrangler’s `d1_migrations` table, and continues the upgrade. Re-running it preserves responses and settings. An interrupted manual migration produces an error identifying the missing schema items so you can repair them and retry.

To enable Turnstile, create a site for the hostnames of your own deployment. Put its `TURNSTILE_SITE_KEY` in the `vars` section of `wrangler.jsonc`, set its private key with `npx wrangler secret put TURNSTILE_SECRET_KEY`, then deploy. Clear or replace the sample site key when setting up your own deployment.

The hosted demo and BeeCount each have their own Worker and D1 database. Migrate each database, deploy `voxpop-demo` using the demo configuration, then run `npm run deploy -- --env beecount` for `voxpop.beejz.com`. BeeCount’s existing daily Cron invokes the demo’s `DailyMaintenance` entrypoint through the `DEMO_MAINTENANCE` service binding. Each instance aggregates its own data. Single-instance installations use the default deployment command above.

## Website and app integration

The Distribution tab provides script, npm and iframe examples. Replace the origin with your VoxPop host and `POLL_ID` with the poll ID. The script adjusts the iframe height as the content changes.

```html
<div class="voxpop-poll" data-poll="POLL_ID" data-lang="en"></div>
<script defer src="https://polls.example.com/embed.js"></script>
```

`GET /api/app/polls?app=beecount&channel=ipa&lang=en` returns open polls that match that entry point. Each item includes a localized title and a participant `url`. Manage app and channel tags in the workspace. Leaving a dimension empty makes the poll eligible for any value of that dimension. `GET /api/polls/<id>/results?lang=en` returns results according to the poll’s visibility policy and returns `403` while access is restricted.

Add `app,channel` to Allowed analytics dimensions in the poll’s Settings to identify registered apps and channels from participation links. In Audience, see successful response counts by channel alongside sampled views still in retention. Responses without attribution appear under Unknown source.

When `APP_METRICS_ENABLED` is set to `"true"`, `/admin/apps` aggregates discovery requests per registered app and channel without storing IP addresses or device fingerprints. It displays `iOS : Android` and channel ratios, supports optional store-anchor calibration for DAU / WAU / MAU estimates, and runs alongside client-counted anonymous activity batches.

## Stack

Cloudflare Workers, D1, optional Turnstile, and server-rendered HTML with Hono and TypeScript. The site serves its own interface, charts and QR code assets.

## License

MIT © 2026 TNT-Likely
