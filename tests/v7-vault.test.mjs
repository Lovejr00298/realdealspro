import test from'node:test';import assert from'node:assert/strict';
import{matchingAgreements,checkVaultUpload,privateDownloadUrl,downloadVaultUpload}from'../vault-packet.mjs';
const uid='00000000-0000-0000-0000-000000000001',rid='00000000-0000-0000-0000-000000000002',base='https://example.supabase.co';
const row={id:rid,owner_id:uid,status:'signed',case_key:'CASE-1',document_kind:'surplusAgreement'};
const item={owner_id:uid,request_id:rid,kind:'photo_id',path:uid+'/'+rid+'/photo_id-123.pdf',content_type:'application/pdf',size_bytes:8};
test('vault picker requires the same owner, exact case number, signed status and recovery document kind',()=>{
 assert.equal(matchingAgreements([row],' case-1 ',uid).length,1);
 for(const bad of [{owner_id:'other'},{status:'sent'},{status:'void'},{case_key:'CASE-10'},{document_kind:'purchase'}])assert.equal(matchingAgreements([{...row,...bad}],'CASE-1',uid).length,0);
 assert.equal(matchingAgreements([row],'',uid).length,0);
});
test('private file reads reject wrong owners, requests, traversal, unsupported types and oversized files',()=>{
 assert.equal(checkVaultUpload(item,rid,uid),item.path);
 for(const bad of [{owner_id:'other'},{request_id:'other'},{path:uid+'/'+rid+'/../secret.pdf'},{path:uid+'/'+rid+'/photo_id-123.png'},{content_type:'image/heic'},{size_bytes:10485761},{size_bytes:0}])assert.throws(()=>checkVaultUpload({...item,...bad},rid,uid));
 const relative='/object/sign/case-vault/'+item.path+'?token=PRIVATE-TEST';assert.equal(new URL(privateDownloadUrl(relative,base,item.path)).origin,base);
 for(const raw of ['https://attacker.invalid/storage/v1/object/sign/case-vault/'+item.path+'?token=x','/object/sign/case-vault/other?token=x','/object/sign/case-vault/'+item.path])assert.throws(()=>privateDownloadUrl(raw,base,item.path));
});
test('selected file retrieval uses a short private URL, no browser cache and never uploads its contents',async()=>{
 let calls=0;const file=await downloadVaultUpload(item,rid,uid,{base,request:async(path,options)=>{calls++;assert(path.startsWith('/storage/v1/object/sign/case-vault/'+uid));assert.deepEqual(JSON.parse(options.body),{expiresIn:60});return {signedURL:'/object/sign/case-vault/'+item.path+'?token=PRIVATE-TEST'};},fetcher:async(url,options)=>{calls++;assert.equal(options.cache,'no-store');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');return new Response('%PDFtest');}});
 assert.equal(file.size,8);assert.equal(file.name,'photo_id-123.pdf');assert.equal(calls,2);
 await assert.rejects(downloadVaultUpload(item,rid,uid,{base,request:async()=>({signedURL:'/object/sign/case-vault/'+item.path+'?token=x'}),fetcher:async()=>new Response('short')}),/size did not match/);
 let external=false;await assert.rejects(downloadVaultUpload({...item,owner_id:'other'},rid,uid,{base,request:async()=>{external=true;return {};}}));assert.equal(external,false);
});
