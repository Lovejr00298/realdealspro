import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import * as PDFLib from 'pdf-lib';
import {buildSignedAgreementPdf,htmlBlocks,signedAgreementFile,signedPdfName,sha256Hex} from '../signed-pdf.mjs';
import {compileClaimPacket} from '../packet.mjs';
const png='data:image/png;base64,'+fs.readFileSync('icons/icon-192.png').toString('base64');
const html='<!doctype html><html><head><style>p{color:red}</style><script>alert(1)</script></head><body><h1>Surplus Recovery Agreement</h1><p>Fla. Stat. &sect; 45.032 &amp; 197.582 — claimant ✓ 😀</p><ul><li>Fee: 10%</li></ul>'+'<p>Recovery terms apply to this case. '.repeat(120)+'</p><p class="noprint"><button onclick="print()">Print or save as PDF</button></p></body></html>';
const record={id:'00000000-0000-0000-0000-000000000002',title:'Surplus Recovery Agreement',document_html:html,signature:png,signed_name:'QA Claimant',signed_at:'2026-12-13T15:00:00Z',status:'signed',signer_user_agent:'QA browser'};
const attachments=pdf=>{const names=pdf.catalog.lookup(PDFLib.PDFName.of('Names'));const tree=names.lookup(PDFLib.PDFName.of('EmbeddedFiles'),PDFLib.PDFDict);const list=tree.lookup(PDFLib.PDFName.of('Names'),PDFLib.PDFArray);const out=[];for(let i=0;i<list.size();i+=2)out.push(list.lookup(i).decodeText());return out;};
test('HTML record becomes readable blocks without scripts, styles or print buttons',()=>{
 const blocks=htmlBlocks(html);assert.deepEqual(blocks[0],{heading:true,text:'Surplus Recovery Agreement'});assert.match(blocks[1].text,/§ 45\.032 & 197\.582/);assert.equal(blocks[2].text,'• Fee: 10%');
 assert(!JSON.stringify(blocks).match(/alert|color:red|Print or save/));
});
test('signed agreement converts to a multi-page PDF with signature record and unchanged originals attached',async()=>{
 const bytes=await buildSignedAgreementPdf(record,PDFLib),pdf=await PDFLib.PDFDocument.load(bytes);
 assert(pdf.getPageCount()>1);assert.equal(pdf.getTitle(),'Surplus Recovery Agreement (signed)');assert.equal(pdf.getCreationDate().toISOString(),'2026-12-13T15:00:00.000Z');
 assert.deepEqual(attachments(pdf),['original-signed-record.html','signature.png']);
 const again=await buildSignedAgreementPdf(record,PDFLib);assert.equal(await sha256Hex(Buffer.from(again).toString('latin1')),await sha256Hex(Buffer.from(bytes).toString('latin1')),'same record gives the same PDF');
 assert.equal(signedPdfName(record.title,record.id),'Surplus-Recovery-Agreement-signed-00000000.pdf');
});
test('unsigned, incomplete or forged-signature records are refused',async()=>{
 for(const bad of [{...record,status:'sent'},{...record,signature:'data:image/svg+xml;base64,AAAA'},{...record,signed_name:' '},{...record,signed_at:'not a date'},{...record,document_html:'<p class="noprint">x</p>'}])await assert.rejects(buildSignedAgreementPdf(bad,PDFLib));
 await assert.rejects(buildSignedAgreementPdf(record,{}),/PDF builder/);
});
test('generated signed agreement fills the first claim-packet slot',async()=>{
 const agreement=await signedAgreementFile(record,PDFLib);assert.equal(agreement.type,'application/pdf');assert.match(agreement.name,/\.pdf$/);
 const form=await PDFLib.PDFDocument.create();form.addPage();const formFile=new File([await form.save()],'form.pdf');const image=new File([fs.readFileSync('icons/icon-192.png')],'id.png');
 const packet=await PDFLib.PDFDocument.load(await compileClaimPacket([agreement,image,image,formFile],PDFLib));
 const signedPages=(await PDFLib.PDFDocument.load(await agreement.arrayBuffer())).getPageCount();assert.equal(packet.getPageCount(),signedPages+3);
});
