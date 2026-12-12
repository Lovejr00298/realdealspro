# RealDealsPro V7 Sprint 1

Base: `30bd8778297cf08d198501328441dc11e5d4ab03` (Version 6). Branch: `codex/v7-sprint1-controls`.

## Implementation

- Account-serialized reservations enforce a combined monthly lookup pool (Partner 25, Starter 100, Growth 350, Agency 750 shared). Partner gets five one-time starter credits. Existing owner allowlist/daily protections remain. Purchased credits add capacity, not feature entitlement. Attempts with uncertain provider outcomes remain counted; there is no automatic paid retry.
- Request validation and cache checks precede reservations. The open-lien endpoint requires Growth/Agency; cached protected data is gated too.
- Explicitly opted-in Growth/Agency alert settings permit at most ten saved Hot-lead enrichments per digest run, after validated address/cache/docket/credit checks. No provider key or no validated address means no paid request. Results are saved in the existing contact cache, not by overwriting a workspace version.
- Three digest sections rank up to ten eligible records. Saved-record scores and confirmed clerk-date anchors are reused. Unknown valuations or debt remain unknown. Source scans with stale/error status are excluded.
- Docket activity is flagged as activity, not proof that every dollar has been disbursed. Flags propagate into saved cases and stop ordinary contact-reveal actions pending clerk review. This classifies source text actually available; it does not invent a new county docket API or certify remaining funds.
- Existing Florida foreclosure 12% validation gains structured server validation for app-generated e-signature requests. Tax-deed claims use a separate sale type. Unsupported recovery-agreement jurisdictions require attorney review; generic worksheets remain separate. Existing signed documents are not rewritten.
- A read-only, twelve-hour Cloudflare health adapter is included under `workers/health`. No existing Worker source was present in this repo: the current site publishes through GitHub Pages. The adapter requires explicit backend URL/public-key configuration and deployment. A ping is monitoring, not a guarantee against Supabase free-plan pausing.

## Deployment blocker

The current app uses Supabase **jfmedjpcvbwmkytdjbmm**. The connected Supabase account denies access to that project. Browser fallback successfully opened the correct project in Lovejr00298’s Org and read its current 61 prerequisite columns through information_schema; they match the expected V6 tables. The dashboard settled to Healthy and reports no scheduled backups on its Free plan. Only read-only SQL inspection was performed; no migration or production data writes were made. Reconnect the deployment integration to this project’s account before the backup/migration/function rollout. The separately listed old “RealDealsPro” project **muieigdcixhcjuenxlci** is not the live application database. It was restored before the mismatch was identified; its two tables and empty Edge Function list confirmed it was the old project. No migration or application function was deployed there.

Do not point the live app at the old database and do not merge frontend changes before the correct backend migration/functions are deployed. No production subscriptions, price IDs, provider secrets, contacts or outgoing messages were changed/tested.

## Verification and rollout

24 local Node tests execute pure scoring/health/link rules and the actual migration in embedded PostgreSQL (PGlite), including pre-existing workspace JSON, versions, signed documents, cached lookup history and default-off enrichment preservation. Offline-shell tests verify exact script cache URLs and cached responses without clearing device storage. Three additional Deno auto-enrichment boundary tests pass. Two Python claim-parser tests pass. PGlite serializes one connection; these checks do not prove multi-session production contention. The migration explicitly locks and re-reads each account budget. Deno type checks cover changed Edge Functions using the locally installed pinned SDK. Repository CI retains the existing browser and Deno checks. A root Deno configuration enables automatic npm dependencies now that the repo has a package manifest. The deal-desk browser test now checks that an over-cap fee disables generation and shows its warning before continuing with an allowed fee.

1. Obtain access to the live Supabase project and inspect its current tables/migrations before applying this additive migration.
2. Back up the live database, then apply `20261212232857_v7_sprint1_controls.sql` through the normal migration workflow. Confirm RLS/grants and validate concurrent requests with test accounts, including Agency agent/owner sharing.
3. Deploy `skip-trace`, `property-data`, and `alerts-digest`, bundling their changed shared helpers. During rollout old clients may need refresh; verify cache hits do not consume credit and boundary requests cannot overspend. No paid lookups or outbound emails should run until explicitly enabled/tested with an authorized test account.
4. Review/merge frontend and parser changes only after backend verification. GitHub Pages retains the current domain and prior records; the service-worker cache version is bumped.
5. Configure/deploy the optional health Worker in the correct Cloudflare account. Confirm an observed scheduled result; do not claim "never pauses".
6. Phone gate before Sprint 2: sign in, check usage, confirm lower-tier gates; test a permitted lookup using an authorized budget; verify claim warnings, over-cap contract rejection and a test digest to the approved test recipient. Keep auto-enrichment OFF until that check passes.

## Remaining prompts

Sprint 2 (drawer, live feed/ticker, verified founder count and wrapping), Sprint 3 (closing/packets/partner workflows), and Sprint 4 (verified lien audit/approach guidance) are not implemented in this branch. Provider relatives are not proof of legal heirship; recorded mortgages are not verified junior-lien priority. Do not invent either capability or data when those prompts are implemented.

Legal references checked December 12, 2026: https://www.flsenate.gov/Laws/Statutes/2026/45.033 and https://www.flsenate.gov/Laws/Statutes/2026/197.582 . Supabase pausing reference: https://supabase.com/docs/guides/platform/free-project-pausing .

## Latest check run

Commit `73775e4a4c034e8df12b8207dd0028ec274a1fac`: all eight GitHub suites passed (V7 controls, deal desk, outreach/Edge Functions, property acceptance, Polk parcels, GA/SC parcels, clerk lists and land research). The live site still serves v41 and uses the original backend. Changes remain in draft PR #68; no merge or deployment.
