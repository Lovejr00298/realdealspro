import { assertEquals } from 'jsr:@std/assert@1';
import { keyMode, letterCost, letterHtml, lobPayload, parseAddress, trackingStatus, validate, type Send } from './index.ts';

const ok: Send = { name: 'Leona M Pratt', address: '111-A Young St, Bartow, FL 33830', body: 'Dear Leona,\nHello.', mailClass: 'first_class', caseKey: 'surplus:Polk:2025-0712', idempotencyKey: '0123456789abcdef0123', fromName: 'SQPR Field Solutions', fromAddress: '1 Main St, Tampa, FL 33602' };

Deno.test('cost and key mode', () => {
  assertEquals(letterCost('first_class'), 1.066);
  assertEquals(letterCost('certified'), 8.016);
  assertEquals(keyMode('test_abc'), 'test');
  assertEquals(keyMode('live_abc'), 'live');
  assertEquals(keyMode(''), null);
});
Deno.test('validate', () => {
  assertEquals(validate(ok), null);
  assertEquals(validate({ ...ok, address: '111 Young St' })?.startsWith('Mailing address'), true);
  assertEquals(validate({ ...ok, fromAddress: '' })?.startsWith('Business return address'), true);
  assertEquals(validate({ ...ok, mailClass: 'express' as never }), 'Choose First-Class or Certified Mail.');
  assertEquals(validate({ ...ok, body: 'You are owed $5,000' })?.includes('guarantee'), true);
  assertEquals(validate({ ...ok, idempotencyKey: 'x' }), 'Missing request key.');
  assertEquals(validate({ ...ok, name: 'X'.repeat(41) })?.startsWith('Recipient name'), true);
});
Deno.test('Lob payload: first-class B&W, certified adds extra_service', () => {
  const a = lobPayload(ok);
  assertEquals([a.mail_type, a.color, a.extra_service, a.use_type], ['usps_first_class', false, null, 'marketing']);
  assertEquals(a.to, { name: 'Leona M Pratt', ...parseAddress(ok.address) });
  assertEquals(a.from.address_city, 'Tampa');
  assertEquals(lobPayload({ ...ok, mailClass: 'certified' }).extra_service, 'certified');
  assertEquals(letterHtml('<b>&\nx').includes('&lt;b&gt;&amp;<br>x'), true);
});
Deno.test('tracking status', () => {
  assertEquals(trackingStatus({ id: 'ltr_1' }), 'Created');
  assertEquals(trackingStatus({ id: 'ltr_1', tracking_events: [{ name: 'Mailed' }, { name: 'In Transit' }] }), 'In Transit');
  assertEquals(trackingStatus({ id: 'ltr_1', deleted: true }), 'Canceled');
});
