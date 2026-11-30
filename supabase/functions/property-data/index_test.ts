import { assertEquals } from 'jsr:@std/assert@1';
import { placeKey, summarize, validatePlace } from './index.ts';

Deno.test('summarizes BatchData valuation, open loans and last sale', () => {
  const data = { results: { properties: [{
    valuation: { estimatedValue: 300000, priceRangeMin: 270000, priceRangeMax: 330000, confidenceScore: 88, equityCurrentEstimatedBalance: 120000, equityPercent: 40, ltv: 60 },
    openLien: { totalOpenLienCount: 1, totalOpenLienBalance: 180000, mortgages: [{ lenderName: 'BANK', loanType: 'New Conventional', recordingDate: '2019-05-01T00:00:00.000Z', loanAmount: 200000, currentEstimatedBalance: 180000, currentEstimatedInterestRate: 4.1, estimatedPaymentAmount: 966 }] },
    sale: { lastSale: { price: 250000, saleDate: '2019-04-20T00:00:00.000Z' } }, involuntaryLien: {}, foreclosure: { status: 'x' }, intel: { salePropensityCategory: 'High' },
  }] } };
  const s = summarize(data)!;
  assertEquals([s.value, s.equity, s.equityPercent, s.openLoans, s.openBalance, s.lastSalePrice, s.lastSaleDate], [300000, 120000, 40, 1, 180000, 250000, '2019-04-20']);
  assertEquals(s.loans[0], { lender: 'BANK', type: 'New Conventional', recorded: '2019-05-01', amount: 200000, balance: 180000, rate: 4.1, payment: 966 });
  assertEquals([s.involuntaryLiens, s.foreclosure, s.salePropensity], [false, true, 'High']);
  assertEquals(summarize({ results: { properties: [] } }), null);
});

Deno.test('validates the address and builds a separate cache key', () => {
  assertEquals(validatePlace({ street: '1 Main St', city: 'Ocala', state: 'FL' }), null);
  assertEquals(validatePlace({ street: '1 Main St', city: '', state: 'FL' }), 'A street, city and state are required.');
  assertEquals(validatePlace({ street: '1 Main St', city: 'Ocala', state: 'FL', zip: '3447' }), 'Enter a valid state and ZIP code.');
  assertEquals(placeKey({ street: ' 1  main st', city: 'ocala', state: 'fl', zip: '34470-1234' }), 'PROPERTY|1 MAIN ST|OCALA|FL|34470');
});
