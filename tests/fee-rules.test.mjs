import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeFeeDefaults, caseTypeOf, feeFor, feeCalc, FL_FORECLOSURE_CAP, UNCLAIMED_GUIDANCE} from '../fee-rules.mjs';

test('fee defaults merge validates ranges and hard-caps foreclosure at 12', () => {
  assert.deepEqual(mergeFeeDefaults({}), {fl_taxdeed_low: 20, fl_taxdeed_high: 15, fl_foreclosure: 12, out_of_state: 20});
  assert.equal(mergeFeeDefaults({fl_foreclosure: 25}).fl_foreclosure, 12);
  assert.equal(mergeFeeDefaults({fl_foreclosure: 8}).fl_foreclosure, 8);
  assert.equal(mergeFeeDefaults({fl_taxdeed_low: -5}).fl_taxdeed_low, 20);
  assert.equal(mergeFeeDefaults({out_of_state: 150}).out_of_state, 20);
  assert.equal(mergeFeeDefaults({fl_taxdeed_high: 10}).fl_taxdeed_high, 10);
});

test('case types route by state and sale type', () => {
  assert.equal(caseTypeOf('FL', 'taxdeed'), 'fl_taxdeed');
  assert.equal(caseTypeOf('FL', 'mortgage'), 'fl_foreclosure');
  assert.equal(caseTypeOf('GA', 'taxdeed'), 'out_of_state');
  assert.equal(caseTypeOf('TX', 'mortgage'), 'out_of_state');
});

test('FL tax deed tiers at exactly $150,000 of verified surplus', () => {
  assert.equal(feeFor('fl_taxdeed', 149999.99, {}).pct, 20);
  assert.equal(feeFor('fl_taxdeed', 150000, {}).pct, 15);
  assert.equal(feeFor('fl_taxdeed', 400000, {}).pct, 15);
  assert.equal(feeFor('fl_taxdeed', 80000, {fl_taxdeed_low: 25}).pct, 25);
  assert.equal(feeFor('fl_taxdeed', 200000, {fl_taxdeed_high: 10}).pct, 10);
});

test('foreclosure fee never exceeds the § 45.033 cap even with bad input', () => {
  assert.equal(feeFor('fl_foreclosure', 90000, {}).pct, FL_FORECLOSURE_CAP);
  assert.equal(feeFor('fl_foreclosure', 90000, {fl_foreclosure: 40}).pct, FL_FORECLOSURE_CAP);
  assert.ok(feeFor('fl_foreclosure', 90000, {}).note.includes('45.033'));
});

test('out-of-state carries the state-cap reminder and the dollar math is exact', () => {
  assert.equal(feeFor('out_of_state', 50000, {}).pct, 20);
  assert.ok(feeFor('out_of_state', 50000, {}).note.includes('state-specific fee cap'));
  assert.deepEqual(feeCalc(37951.65, 20), {gross: 37951.65, fee: 7590.33, net: 30361.32});
  assert.deepEqual(feeCalc(150000, 15), {gross: 150000, fee: 22500, net: 127500});
});

test('unclaimed guidance names Chapter 717, the DFS forms and the 30% cap', () => {
  assert.ok(UNCLAIMED_GUIDANCE.includes('717'));
  assert.ok(UNCLAIMED_GUIDANCE.includes('FLTreasureHunt.gov'));
  assert.ok(UNCLAIMED_GUIDANCE.includes('30%'));
});
