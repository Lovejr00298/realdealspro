import { assert, assertEquals } from 'jsr:@std/assert@1';
import { collectItems, digestHtml, pickForUser } from './index.ts';

const discovery = {
  counties: { Pasco: { status: 'ok', records: [{ taxDeedId: '2023-0045', parcelId: '21-25', reportedBalance: 23011.34, source: 'https://pasco.example/x.xlsx' }, { taxDeedId: '2023-0138', reportedBalance: 900 }] } },
  foreclosureSales: { 'Charleston, SC': { status: 'ok', records: [{ county: 'Charleston', caseNo: '2025CP1', saleDate: '2026-12-01', address: '1 King St', judgment: 150000 }] } },
};

Deno.test('collects surplus and foreclosure items with stable keys', () => {
  const items = collectItems(discovery);
  assertEquals(items.map(i => i.key), ['S|Pasco|2023-0045|21-25', 'S|Pasco|2023-0138|', 'F|Charleston, SC|2025CP1|2026-12-01']);
  assertEquals(items[0].label, 'Pasco surplus 2023-0045 (parcel 21-25): $23,011');
  assertEquals(items[2].label, 'Charleston foreclosure sale 2026-12-01: case 2025CP1, 1 King St, judgment $150,000');
});

Deno.test('filters by county, minimum surplus and foreclosure choice', () => {
  const items = collectItems(discovery);
  assertEquals(pickForUser(items, { counties: [], min_surplus: 1000, foreclosures: true }).length, 2);
  assertEquals(pickForUser(items, { counties: ['Pasco'], min_surplus: 0, foreclosures: true }).length, 2);
  assertEquals(pickForUser(items, { counties: [], min_surplus: 0, foreclosures: false }).map(i => i.kind), ['surplus', 'surplus']);
  const html = digestHtml(items);
  assert(html.includes('Hot Deals (80+)') && html.includes('Warm Watchlist (50–79)') && html.includes('Statutory Deadline Alerts') && html.includes('3 new records scanned'));
});
