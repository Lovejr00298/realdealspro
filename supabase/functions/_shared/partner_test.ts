import { assertEquals } from 'jsr:@std/assert@1';
import { amountDue, sharePct, unreported } from './partner.ts';

Deno.test('share defaults to 20% and accepts overrides', () => {
  assertEquals(sharePct(() => ''), 20);
  assertEquals(sharePct(k => (k === 'PARTNER_SHARE_PCT' ? '15' : '')), 15);
  assertEquals(sharePct(k => (k === 'PARTNER_SHARE_PCT' ? '150' : '')), 20);
  assertEquals(amountDue(1234.5, 20), 246.9);
  assertEquals(amountDue(-5, 20), 0);
});

Deno.test('unreported flags signed or filed cases that left a live county list', () => {
  const discovery = { counties: {
    Pasco: { status: 'ok', records: [{ taxDeedId: '2023-0045' }] },
    Cobb: { status: 'ok', stale: true, records: [{ taxDeedId: 'X' }] },
  } };
  const flags = unreported([
    { c: 'Pasco', caseNo: '2023-0045', claimStage: 'Claim filed' },
    { c: 'Pasco', caseNo: '2022-0001', claimStage: 'Claim filed', owner: 'DOE', sale: 9000, debt: 1000 },
    { c: 'Pasco', caseNo: '2022-0002', claimStage: 'Paid' },
    { c: 'Pasco', caseNo: '2022-0003', claimStage: 'Researching' },
    { c: 'Cobb', caseNo: 'Y', claimStage: 'Agreement signed' },
    { c: 'Lee', caseNo: 'Z', claimStage: 'Claim filed' },
  ], discovery);
  assertEquals(flags, [{ county: 'Pasco', caseNo: '2022-0001', owner: 'DOE', stage: 'Claim filed', amount: 8000 }]);
});
