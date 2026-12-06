import { assertEquals } from 'jsr:@std/assert@1';
import { checkUpload, decode } from './index.ts';

const id = '123e4567-e89b-12d3-a456-426614174000';
Deno.test('checkUpload accepts a photo ID image', () => {
  assertEquals(checkUpload({ request_id: id, kind: 'photo_id', content_type: 'image/jpeg', data: 'AAAA' }), null);
});
Deno.test('checkUpload rejects bad links, kinds, types and size', () => {
  assertEquals(checkUpload({ request_id: 'x', kind: 'w9', content_type: 'application/pdf', data: 'AA' }), 'This signing link is incomplete.');
  assertEquals(checkUpload({ request_id: id, kind: 'ssn', content_type: 'application/pdf', data: 'AA' }), 'Choose Photo ID or W-9.');
  assertEquals(checkUpload({ request_id: id, kind: 'w9', content_type: 'text/html', data: 'AA' }), 'Upload a photo (JPG, PNG, WEBP, HEIC) or a PDF.');
  assertEquals(checkUpload({ request_id: id, kind: 'w9', content_type: 'application/pdf', data: 'A'.repeat(14_000_000) })?.startsWith('The file is larger'), true);
});
Deno.test('decode reads base64', () => {
  assertEquals([...decode('AQID')], [1, 2, 3]);
});
