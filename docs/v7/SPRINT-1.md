# RealDealsPro V7 Sprint 1

Base: `30bd8778297cf08d198501328441dc11e5d4ab03` (Version 6). Branch: `codex/v7-sprint1-controls`.

## Implementation

- Account-serialized reservations enforce a combined monthly lookup pool (Partner 25, Starter 100, Growth 350, Agency 750 shared). Partner gets five one-time starter credits. Existing owner allowlist/daily protections remain. Purchased credits add capacity, not feature entitlement. Attempts with uncertain provider outcomes remain counted; there is no automatic paid retry.
- Request validation and cache checks precede reservations. The open-lien endpoint requires Growth/Agency; cached protected data is gated too.
- Explicitly opted-in Growth/Agency alert settings permit at most ten saved Hot-lead enrichments per digest run, after validated address/cache/docket/credit checks. No provider key or no validated address means no paid request. Results are saved in the existing contact cache, not by overwriting a workspace version.
- Three digest sections rank up to ten eligible records. Saved-record scores and confirmed clerk-date anchors are reused. Unknown valuations or debt remain unknown. Source scans with stale/error status are excluded.
- Docket activity is flagged as activity, not proof that every dollar has been disbursed. Flags propagate into saved cases and stop ordinary contact-reveal actions pending clerk review. This classifies source text actually available; it does not invent a new county docket API or certify remaining funds.
- Existing Florida foreclosure 12% validation gains structured server validation for app-generated e-signature requests. Tax-deed claims use a separate sale type. Unsupported recovery-agreement jurisdictions require attorney review; generic worksheets remain separate. Existing signed documents are not rewritten.
- A read-only probe is included under `workers/health`, with a twelve-hour GitHub Actions schedule and manual trigger. It uses the public client key in the apikey header and requests zero rows of public reference metadata. It does not read private workspaces. The Cloudflare adapter remains an optional alternative. A ping is monitoring, not a guarantee against Supabase free-plan pausing.

## Deployment prerequisites

Use the production project configured by the current app. Confirm project identity, schema compatibility, a private recovery copy and access controls before migration. Do not point an existing app at an older database with the same display name. Keep operational rollout notes and recovery copies private.

## Verification and rollout

24 local Node tests execute pure scoring/health/link rules and the actual migration in embedded PostgreSQL (PGlite), including pre-existing workspace JSON, versions, signed documents, cached lookup history and default-off enrichment preservation. Offline-shell tests verify exact script cache URLs and cached responses without clearing device storage. Three additional Deno auto-enrichment boundary tests pass. Two Python claim-parser tests pass. PGlite serializes one connection; these checks do not prove multi-session production contention. The migration explicitly locks and re-reads each account budget. Deno type checks cover changed Edge Functions using the locally installed pinned SDK. Repository CI retains the existing browser and Deno checks. A root Deno configuration enables automatic npm dependencies now that the repo has a package manifest. The deal-desk browser test now checks that an over-cap fee disables generation and shows its warning before continuing with an allowed fee.

1. Obtain access to the live Supabase project and inspect its current tables/migrations before applying this additive migration.
2. Back up the live database, then apply `20261212232857_v7_sprint1_controls.sql` through the normal migration workflow. Confirm RLS/grants and validate concurrent requests with test accounts, including Agency agent/owner sharing.
3. Deploy `skip-trace`, `property-data`, and `alerts-digest`, bundling their changed shared helpers. During rollout old clients may need refresh; verify cache hits do not consume credit and boundary requests cannot overspend. No paid lookups or outbound emails should run until explicitly enabled/tested with an authorized test account.
4. Review/merge frontend and parser changes only after backend verification. GitHub Pages retains the current domain and prior records; the service-worker cache version is bumped.
5. Run the Backend reachability workflow manually, then verify its twelve-hour scheduled run. A Cloudflare Worker is an optional alternative; do not claim "never pauses".
6. Phone gate before Sprint 2: sign in, check usage, confirm lower-tier gates; test a permitted lookup using an authorized budget; verify claim warnings, over-cap contract rejection and a test digest to the approved test recipient. Keep auto-enrichment OFF until that check passes.

## Remaining prompts

Sprint 2 (drawer, live feed/ticker, verified founder count and wrapping), Sprint 3 (closing/packets/partner workflows), and Sprint 4 (verified lien audit/approach guidance) are not implemented in this branch. Provider relatives are not proof of legal heirship; recorded mortgages are not verified junior-lien priority. Do not invent either capability or data when those prompts are implemented.

Legal references checked December 12, 2026: https://www.flsenate.gov/Laws/Statutes/2026/45.033 and https://www.flsenate.gov/Laws/Statutes/2026/197.582 . Supabase pausing reference: https://supabase.com/docs/guides/platform/free-project-pausing .

