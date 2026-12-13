# V7 Sprint 2

Adds a responsive native-dialog command drawer to saved property, surplus and ranked-deal cards. The drawer reuses existing reveal, document, review and contact controls. Unknown debt/value stays unknown. Countdown dates come from the existing verified-source deadline function. Call/SMS links require permitted Eastern hours; SMS also requires existing recorded consent, and suppression applies to both.

Start here includes a selected-county feed with a persisted default, last-scan timestamp, reported balances, active foreclosure count and explicit top-ten import. Stale, duplicate and flagged surplus entries are excluded. Imports preserve existing cases and do not call paid providers. Reported clerk balances are not certified distributable money.

An aggregate database function provides founding availability from active paid Starter/Growth/Agency subscriptions with Stripe subscription IDs. Default cap is 15. The owner-only admin endpoint can change the cap or remaining override. No subscriber identities are returned publicly, no prices or Stripe settings are changed, and the public function cannot change the private setting. Availability is an indicator, not a transactional checkout reservation.

The six primary tabs and workspace data format remain unchanged. Native dialog focus/Escape behavior and mobile widths 375/414 are checked in repository CI, along with repeated imports/reload preservation and button-label wrapping. Pure-rule and embedded-PostgreSQL tests cover amount uncertainty, countdowns, stale/duplicate feeds, quiet hours and founder permissions.

Deploy the additive founder migration and updated admin-users function before the frontend. Preserve prior application data and deployed function source for recovery. Never publish private recovery data or credentials in this repository.
