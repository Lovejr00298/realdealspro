// Per-case-type company fee defaults: pure helpers shared by the Account settings form,
// the contract generator pre-fill, and node tests.
export const FEE_TIER_THRESHOLD = 150000;
export const FL_FORECLOSURE_CAP = 12; // Fla. Stat. § 45.033(3)(d) — hard cap, never editable upward
export const FEE_FALLBACK = {fl_taxdeed_low: 20, fl_taxdeed_high: 15, fl_foreclosure: 12, out_of_state: 20};

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback;
};

/** Validated subscriber fee defaults; the foreclosure default can never exceed the § 45.033 cap. */
export function mergeFeeDefaults(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    fl_taxdeed_low: num(src.fl_taxdeed_low, FEE_FALLBACK.fl_taxdeed_low),
    fl_taxdeed_high: num(src.fl_taxdeed_high, FEE_FALLBACK.fl_taxdeed_high),
    fl_foreclosure: Math.min(num(src.fl_foreclosure, FEE_FALLBACK.fl_foreclosure), FL_FORECLOSURE_CAP),
    out_of_state: num(src.out_of_state, FEE_FALLBACK.out_of_state),
  };
}

export function caseTypeOf(state, saleType) {
  if (state === 'FL' && saleType === 'mortgage') return 'fl_foreclosure';
  if (state === 'FL') return 'fl_taxdeed';
  return 'out_of_state';
}

/**
 * Default fee for one deal. FL tax deed steps down at the $150,000 verified-surplus tier;
 * foreclosure is hard-capped at 12%; out-of-state carries the state-cap reminder.
 */
export function feeFor(caseType, surplusAmount, defaults) {
  const d = mergeFeeDefaults(defaults);
  const amount = Number(surplusAmount) || 0;
  if (caseType === 'fl_foreclosure') {
    return {pct: Math.min(d.fl_foreclosure, FL_FORECLOSURE_CAP), note: 'Capped at 12% total compensation — Fla. Stat. § 45.033(3)(d). Lower values are allowed; anything above 12% is blocked.'};
  }
  if (caseType === 'fl_taxdeed') {
    const tiered = amount >= FEE_TIER_THRESHOLD;
    return {pct: tiered ? d.fl_taxdeed_high : d.fl_taxdeed_low, note: tiered ? `Verified surplus is $150,000+, so the stepped-down ${d.fl_taxdeed_high}% default applies.` : `Default ${d.fl_taxdeed_low}% for verified surplus under $150,000.`};
  }
  return {pct: d.out_of_state, note: 'Out-of-state default — confirm the state-specific fee cap and licensing rules before the owner signs.'};
}

export function feeCalc(surplusAmount, pct) {
  const gross = Math.max(0, Number(surplusAmount) || 0);
  const fee = Math.round(gross * (Number(pct) || 0)) / 100;
  return {gross, fee, net: Math.max(0, Math.round((gross - fee) * 100) / 100)};
}

/** FL state unclaimed property (Chapter 717) never uses custom fee contracts. */
export const UNCLAIMED_GUIDANCE = 'Florida state unclaimed property (FLTreasureHunt.gov) is blocked from custom fee contracts: Chapter 717 claims must use the Department of Financial Services recovery agreement forms (fees capped at 30% under § 717.135). Use the state guidance instead of any template here.';
