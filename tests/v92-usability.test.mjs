import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const page = p => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('plain-English copy replaces technical tokens', async () => {
  const html = await page('index.html');
  assert.ok(!html.includes('DEVICE WORKSPACE — LIVE SERVICES NOT CONNECTED'));
  assert.ok(html.includes('Saved on this phone — sign in to back up'));
  assert.ok(!html.includes('— ESCHEATED_TO_STATE'), 'raw status token stays off the filter label');
  assert.ok(html.includes('Moved to Florida state unclaimed funds'));
  assert.ok(!html.includes('Rule trigger date'));
  assert.ok(html.includes('Date the clerk mailed the notice'));
});

test('3-step action strip sits at the top of the workspace with More tools', async () => {
  const html = await page('index.html');
  const strip = html.indexOf('id="actionStrip"'), quick = html.indexOf('id="quickStart"');
  assert.ok(strip > 0 && strip < quick, 'strip renders before the quick-start guide');
  for (const step of ['1. Pick a deal', '2. Upload ID &amp; claim form', '3. Send letter or book notary']) assert.ok(html.includes(step), step);
  const tools = html.match(/<details id="moreTools">[\s\S]*?<\/details>/)[0];
  for (const tool of ['Saved Record Processing', 'Offer Calculator', 'Kanban', 'State expansion']) assert.ok(tools.includes(tool), tool);
});

test('Open my cases and discovery adds open the editable case drawer directly', async () => {
  const html = await page('index.html');
  assert.ok(html.includes("v7OpenDeal('surplus',${item.caseIndex})"), 'money item opens the drawer');
  assert.ok(html.includes("window.v7OpenDeal?.('surplus',0);"), 'discovery add opens the drawer');
  const fl = await page('fl-clerk-import.js');
  assert.ok(fl.includes("window.v7OpenDeal?.('surplus', 0);"), 'clerk-list add opens the drawer');
});

test('checklist helper hint and clerk address pre-fill', async () => {
  const fl = await page('fl-clerk-import.js');
  assert.ok(fl.includes('Checking a box only tracks your progress — nothing is mailed or filed.'));
  const vetting = await page('vetting.js');
  assert.ok(vetting.includes('KNOWN_CLERK_ADDRESSES[row.c]'), 'pre-fill falls back to the verified table');
  const {KNOWN_CLERK_ADDRESSES} = await import('../vetting-rules.mjs');
  assert.ok(KNOWN_CLERK_ADDRESSES.Orange.includes('Orange County Comptroller') && KNOWN_CLERK_ADDRESSES.Orange.includes('P. O. Box 38') && KNOWN_CLERK_ADDRESSES.Orange.includes('Orlando, FL 32802-0038'));
  assert.ok(KNOWN_CLERK_ADDRESSES.Polk.includes('255 North Broadway') && KNOWN_CLERK_ADDRESSES.Leon.includes('301 S. Monroe St'));
});

test('fee caps and gates untouched', async () => {
  const rules = await page('fee-rules.mjs');
  assert.ok(rules.includes('45.033'), 'foreclosure cap notice retained');
  const guide = await page('workspace-guide.js');
  assert.ok(guide.includes('POWER_TOOLS'), 'power tools tucked behind More tools');
});
