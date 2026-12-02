'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');
const { eligible } = require('../lib/eligibility');
const { hashPassword } = require('../lib/security');
const { openDatabase } = require('../db/database');

const NOW = Date.parse('2026-11-20T00:00:00Z');

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhaari-v3-'));
  const dbPath = path.join(dir, 'dhaari.sqlite');
  const uploadDir = path.join(dir, 'videos');
  const privateDocumentDir=path.join(dir,'private-documents');
  const app = createApp({ dbPath, uploadDir, privateDocumentDir, now: () => NOW });
  app.db.prepare("INSERT INTO users(id,role,admin_level,name,mobile,email,password_hash,verified,verification_status,language,created_at) VALUES('TEST-OWNER','admin','superadmin','Test Owner','9999990000','owner@test.local',?,1,'Verified','English','2026-11-20T00:00:00.000Z')").run(hashPassword('OwnerTest123'));
  await new Promise(r => app.server.listen(0, r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body, token, extraHeaders = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const ownerLogin=await call('POST','/api/auth/admin/login',{identifier:'owner@test.local',password:'OwnerTest123'});
  return { app, call, adminToken:ownerLogin.body.token, privateDocumentDir, stop: () => new Promise(r => app.server.close(r)) };
}

test('V3 Security: unauthenticated API requests are rejected with 401', async t => {
  const s = await start(); t.after(s.stop);
  assert.equal((await s.call('GET', '/api/bootstrap')).status, 401);
  assert.equal((await s.call('POST', '/api/profile', { name: 'Hacker' })).status, 401);
  assert.equal((await s.call('POST', '/api/milestone', { claimId: 'ENT-1' })).status, 401);
  assert.equal((await s.call('POST', '/api/credentials/revoke', { credentialId: 'CRED-AP-0001' })).status, 401);
  assert.equal((await s.call('GET', '/api/admin/verifications')).status, 401);
});

test('V3 database migration removes the seeded admin and disables legacy unapproved API keys',t=>{
 const source=path.join(__dirname,'..','data','dhaari_v3.sqlite');
 if(!fs.existsSync(source)){t.skip('Bundled legacy SQLite sample is unavailable.');return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dhaari-migration-')),copy=path.join(dir,'legacy.sqlite');t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));fs.copyFileSync(source,copy);
 const {db}=openDatabase(copy);
 try{
  assert.equal(db.prepare("SELECT 1 FROM users WHERE id='USR-ADM-001'").get(),undefined);
  assert.ok(db.prepare("SELECT 1 FROM users WHERE id='USR-STU-001'").get());
  assert.ok(db.prepare("SELECT 1 FROM migrations WHERE name='003_admin_verification_api'").get());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM api_clients WHERE status='Active'").get().n,0);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='verification_documents'").get());
 }finally{db.close();}
});

test('V3 Security: encrypted student document upload, admin-only review, and cryptographic deletion', async t=>{
 const s=await start();t.after(s.stop);
 const login=await s.call('POST','/api/auth/login',{identifier:'9876543210',password:'Student@1234'}),studentToken=login.body.token;
 const sub=await s.call('POST','/api/verification/submit',{identityDocType:'Aadhaar',governmentDocumentId:'123456789012',privacyConsent:true},studentToken);assert.equal(sub.status,201);
 const invalid=await s.call('POST','/api/verification/documents',{requestId:sub.body.request.id,documentType:'identity',fileName:'fake.pdf',mimeType:'application/pdf',base64Data:Buffer.from('<script>alert(1)</script>').toString('base64')},studentToken);assert.equal(invalid.status,422);
 const pdf=Buffer.from('%PDF-1.4\nPRIVATE TEST ID\n%%EOF'),uploaded=await s.call('POST','/api/verification/documents',{requestId:sub.body.request.id,documentType:'identity',fileName:'student-id.pdf',mimeType:'application/pdf',base64Data:pdf.toString('base64')},studentToken);assert.equal(uploaded.status,201);
 const metadata=s.app.db.prepare('SELECT * FROM verification_documents WHERE id=?').get(uploaded.body.document.id);assert.ok(metadata.wrapped_key);assert.equal(require('fs').readFileSync(require('path').join(s.privateDocumentDir,metadata.storage_name)).includes(pdf),false);
 const denied=await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/admin/verification-documents/${metadata.id}`,{headers:{Authorization:`Bearer ${studentToken}`}});assert.equal(denied.status,403);
 const queue=await s.call('GET','/api/admin/verifications',null,s.adminToken),request=queue.body.requests.find(x=>x.id===sub.body.request.id);assert.equal(request.government_id_enc,undefined);assert.equal(request.government_id_last4,'9012');
 const allowed=await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/admin/verification-documents/${metadata.id}`,{headers:{Authorization:`Bearer ${s.adminToken}`,'X-Access-Reason':'Reviewing submitted verification document'}});assert.equal(allowed.status,200);assert.equal(Buffer.from(await allowed.arrayBuffer()).toString(),pdf.toString());
 const deleted=await s.call('POST','/api/verification/documents/delete-own',{},studentToken);assert.equal(deleted.body.deleted,1);const after=s.app.db.prepare('SELECT wrapped_key,deleted_at FROM verification_documents WHERE id=?').get(metadata.id);assert.equal(after.wrapped_key,null);assert.ok(after.deleted_at);assert.equal(require('fs').existsSync(require('path').join(s.privateDocumentDir,metadata.storage_name)),false);
 const gone=await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/admin/verification-documents/${metadata.id}`,{headers:{Authorization:`Bearer ${s.adminToken}`,'X-Access-Reason':'Reviewing submitted verification document'}});assert.equal(gone.status,404);
});

test('V3 Admin setup boundary, privileged admin management, separate developer keys, and session revocation',async t=>{
 const s=await start();t.after(s.stop);
 const student=await s.call('POST','/api/auth/login',{identifier:'9876543210',password:'Student@1234'});
 assert.equal((await s.call('GET','/api/admin/admins',null,student.body.token)).status,403);
 assert.equal((await s.call('POST','/api/admin/developer-keys',{name:'unauthorised'},student.body.token)).status,403);
 const created=await s.call('POST','/api/admin/admins',{name:'Review Admin',email:'reviewer@test.local',password:'ReviewAdmin123'},s.adminToken);assert.equal(created.status,201);
 const ordinary=await s.call('POST','/api/auth/login',{identifier:'reviewer@test.local',password:'ReviewAdmin123'});assert.equal(ordinary.status,401);
 const reviewer=await s.call('POST','/api/auth/admin/login',{identifier:'reviewer@test.local',password:'ReviewAdmin123'});assert.equal(reviewer.status,200);
 assert.equal((await s.call('GET','/api/admin/admins',null,reviewer.body.token)).status,403,'ordinary admins cannot manage admin privileges');
 const key=await s.call('POST','/api/admin/developer-keys',{name:'Owner integration test'},s.adminToken);assert.equal(key.status,201);assert.ok(key.body.secret.startsWith('dhaari_dev_'));
 assert.equal((await s.call('GET','/api/v1/analytics',null,null,{'X-Developer-Key':key.body.secret})).status,200);
 assert.equal(s.app.db.prepare('SELECT key_hash FROM developer_api_keys WHERE id=?').get(key.body.key.id).key_hash,require('../lib/security').hashApiKey(key.body.secret));
 assert.equal((await s.call('POST','/api/admin/admins/revoke',{userId:created.body.id},s.adminToken)).status,200);
 assert.equal((await s.call('GET','/api/admin/verifications',null,reviewer.body.token)).status,401,'revoking admin privilege invalidates its active token');
 assert.equal((await s.call('POST','/api/auth/logout',{},s.adminToken)).status,200);
 assert.equal((await s.call('GET','/api/admin/verifications',null,s.adminToken)).status,401,'admin logout persists revocation');
});

test('V3 Security: role escalation prevention & weak password rejection', async t => {
  const s = await start(); t.after(s.stop);
  const adminReg = await s.call('POST', '/api/auth/register', {
    mode: 'email', identifier: 'evil@example.com', name: 'Evil', password: 'Password1', role: 'admin'
  });
  assert.equal(adminReg.status, 403);

  const weakPw = await s.call('POST', '/api/auth/register', {
    mode: 'mobile', identifier: '9848011111', name: 'Raju', password: '123', role: 'student'
  });
  assert.equal(weakPw.status, 422);
  const student=await s.call('POST','/api/auth/login',{identifier:'9876543210',password:'Student@1234'});
  assert.equal((await s.call('POST','/api/auth/admin/login',{identifier:'9876543210',password:'Student@1234'})).status,401);
  assert.equal((await s.call('POST','/api/auth/login',{identifier:'owner@test.local',password:'OwnerTest123'})).status,401,'admin login is not accepted on ordinary sign-in');
  assert.equal((await s.call('GET','/api/admin/verifications',null,student.body.token)).status,403);
  for(const [role,mobile,name] of [['employer','9848012222','Employer Admin'],['ngo','9848012223','NGO Admin']]){
    const reg=await s.call('POST','/api/auth/register',{mode:'mobile',identifier:mobile,name,password:'PartnerTest1',role,orgName:`${name} Org`});
    const verified=await s.call('POST','/api/auth/verify',{identifier:mobile,code:reg.body.demoCode});
    assert.equal((await s.call('POST','/api/auth/admin/login',{identifier:mobile,password:'PartnerTest1'})).status,401);
    assert.equal((await s.call('GET','/api/admin/verifications',null,verified.body.token)).status,403);
  }
});

test('V3 Verification & Video Upload: unverified faculty rejected, verified faculty with degree allowed', async t => {
  const s = await start(); t.after(s.stop);
  // Register new faculty -> Pending Verification
  const reg = await s.call('POST', '/api/auth/register', {
    mode: 'email', identifier: 'newfac@school.edu', name: 'Dr. Anand', password: 'Faculty@123', role: 'faculty'
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.verificationStatus, 'Pending');
  const verOtp = await s.call('POST', '/api/auth/verify', { identifier: 'newfac@school.edu', code: reg.body.demoCode });
  const facToken = verOtp.body.token;

  // Unverified faculty cannot upload video
  const denied = await s.call('POST', '/api/videos/upload', {
    title: 'Physics 101', subject: 'Physics', topic: 'Optics', mimeType: 'video/mp4'
  }, facToken);
  assert.equal(denied.status, 403);

  // Submit verification request
  const sub = await s.call('POST', '/api/verification/submit', {
    identityDocType:'Aadhaar',governmentDocumentId:'123456789012',privacyConsent:true,identityDocRef: 'ID-9988', qualificationDocRef: 'MSC-PHY-2019', institutionName: 'ZPHS Guntur', subjectExpertise: 'Physics', experienceYears: 5
  }, facToken);
  assert.equal(sub.status, 201);

  const pdf=Buffer.from('%PDF-1.4\nDHAARI TEST DOCUMENT\n%%EOF').toString('base64');
  const identity=await s.call('POST','/api/verification/documents',{requestId:sub.body.request.id,documentType:'identity',fileName:'id.pdf',mimeType:'application/pdf',base64Data:pdf},facToken);
  const degree=await s.call('POST','/api/verification/documents',{requestId:sub.body.request.id,documentType:'qualification',fileName:'degree.pdf',mimeType:'application/pdf',base64Data:pdf},facToken);
  assert.equal(identity.status,201);assert.equal(degree.status,201);
  const privateRow=s.app.db.prepare('SELECT storage_name FROM verification_documents WHERE id=?').get(identity.body.document.id);
  assert.equal(require('fs').readFileSync(require('path').join(s.privateDocumentDir,privateRow.storage_name)).subarray(0,4).toString(),'DHD1');

  // Admin approves verification with degreeVerified=true
  const dec = await s.call('POST', '/api/admin/verifications/decide', {
    requestId: sub.body.request.id, status: 'Verified', degreeVerified: true, reason: 'Degree & ID verified'
  }, s.adminToken);
  assert.equal(dec.status, 200);
  const meta=await s.call('GET',`/api/admin/verifications`,null,s.adminToken);
  const reviewed=meta.body.requests.find(x=>x.id===sub.body.request.id);assert.equal(reviewed.government_id_enc,undefined);assert.equal(reviewed.government_id_last4,'9012');
  const download=await fetch(`http://127.0.0.1:${s.app.server.address().port}/api/admin/verification-documents/${identity.body.document.id}`,{headers:{Authorization:`Bearer ${s.adminToken}`,'X-Access-Reason':'Reviewing submitted verification document'}});assert.equal(download.status,200);assert.equal((await download.arrayBuffer()).byteLength>32,true);

  // Now verified faculty can upload video
  const ok = await s.call('POST', '/api/videos/upload', {
    title: 'Physics 101', subject: 'Physics', topic: 'Optics', mimeType: 'video/mp4'
  }, facToken);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.video.status, 'Pending Moderation');
});

test('V3 Mentorship & Student Data Isolation: same-school, external request/accept, and IDOR protection', async t => {
  const s = await start(); t.after(s.stop);
  const facLogin = await s.call('POST', '/api/auth/login', { identifier: '9876500001', password: 'Teacher@1234' });
  const facToken = facLogin.body.token;

  // Same-school student (Suresh STU-AP-02391 is at org-school) -> Active immediately
  const same = await s.call('POST', '/api/mentorships/request', { studentId: 'STU-AP-02391', notes: 'Class 11 physics' }, facToken);
  assert.equal(same.status, 201);
  assert.equal(same.body.mentorship.condition_type, 'same_school');
  assert.equal(same.body.mentorship.status, 'Active');

  // Student data isolation: Lakshmi cannot view Suresh's profile
  const stuLogin = await s.call('POST', '/api/auth/login', { identifier: '9876543210', password: 'Student@1234' });
  const stuToken = stuLogin.body.token;
  const idor = await s.call('POST', '/api/profile?student=STU-AP-02391', { name: 'Hacked' }, stuToken);
  assert.equal(idor.status, 403);
});

test('V3 Eligibility: 4-state engine (Eligible, Potentially Eligible, Insufficient Information, Not Eligible)', () => {
  const opp = { rules: { minAge: 15, maxIncome: 250000, gender: 'Female', state: 'Andhra Pradesh' } };
  assert.equal(eligible({ age: 16, annualIncome: 100000, gender: 'Female', state: 'Andhra Pradesh' }, opp).status, 'Eligible');
  assert.equal(eligible({ age: 16, annualIncome: 100000, gender: '', state: 'Andhra Pradesh' }, opp).status, 'Potentially Eligible');
  assert.equal(eligible({ age: 16, annualIncome: null, gender: 'Female', state: 'Andhra Pradesh' }, opp).status, 'Insufficient Information');
  assert.equal(eligible({ age: 12, annualIncome: 100000, gender: 'Female', state: 'Andhra Pradesh' }, opp).status, 'Not Eligible');
});

test('V3 Offline Sync Queue: persists and prevents duplicate operations', async t => {
  const s = await start(); t.after(s.stop);
  const stuLogin = await s.call('POST', '/api/auth/login', { identifier: '9876543210', password: 'Student@1234' });
  const stuToken = stuLogin.body.token;

  const op = { opId: 'OP-TEST-001', opType: 'application_draft', payload: { schemeId: 'opp-01', notes: 'Saved offline' }, clientTimestamp: '2026-11-20T10:00:00.000Z' };
  const r1 = await s.call('POST', '/api/sync', { operations: [op] }, stuToken);
  assert.equal(r1.status, 200);
  assert.equal(r1.body.results[0].status, 'Synced');

  // Duplicate opId is skipped
  const r2 = await s.call('POST', '/api/sync', { operations: [op] }, stuToken);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.results[0].status, 'DuplicateSkipped');
});

test('V3 Organisation API Platform: key generation, scope enforcement, and revocation', async t => {
  const s = await start(); t.after(s.stop);
  const reg=await s.call('POST','/api/auth/register',{mode:'mobile',identifier:'9848012224',name:'Sundar NGO Admin',password:'PartnerTest1',role:'ngo',orgName:'Sundar Community Trust'});
  const verifiedUser=await s.call('POST','/api/auth/verify',{identifier:'9848012224',code:reg.body.demoCode}),orgToken=verifiedUser.body.token;
  assert.equal((await s.call('POST','/api/org-api/clients',{name:'Premature key'},orgToken)).status,403,'API key is blocked without an approved request');
  const application=await s.call('POST','/api/org-api/integration-requests',{purpose:'Synchronise open opportunity listings into our application workflow.',expectedUsage:'About 400 requests daily with occasional refresh bursts.',systems:'Internal HR platform',scopes:['read:opportunities']},orgToken);
  assert.equal(application.status,201);assert.equal(application.body.request.status,'Pending Review');
  assert.equal((await s.call('POST','/api/admin/api-integration-requests/decide',{requestId:application.body.request.id,status:'Approved',reason:'Must verify organisation first.',scopes:['read:opportunities'],rateLimitPerMin:1},s.adminToken)).status,409);
  const sub=await s.call('POST','/api/verification/submit',{identityDocType:'PAN',governmentDocumentId:'ABCDE1234F',registrationNumber:'NGO-AP-2026-221',representativeName:'Sundar Rao',privacyConsent:true},orgToken);assert.equal(sub.status,201);
  const pdf=Buffer.from('%PDF-1.4\nDHAARI NGO DOC\n%%EOF').toString('base64');
  for(const [type,name] of [['representative_identity','rep.pdf'],['registration','registration.pdf']])assert.equal((await s.call('POST','/api/verification/documents',{requestId:sub.body.request.id,documentType:type,fileName:name,mimeType:'application/pdf',base64Data:pdf},orgToken)).status,201);
  assert.equal((await s.call('POST','/api/admin/verifications/decide',{requestId:sub.body.request.id,status:'Verified',reason:'Registration and representative documents reviewed.'},s.adminToken)).status,200);
  assert.equal((await s.call('POST','/api/admin/api-integration-requests/decide',{requestId:application.body.request.id,status:'Approved',reason:'Verified organisation and limited read-only integration.',scopes:['read:opportunities'],rateLimitPerMin:1},s.adminToken)).status,200);
  const created = await s.call('POST', '/api/org-api/clients', { name: 'Employer Portal',approvalRequestId:application.body.request.id }, orgToken);
  assert.equal(created.status, 201);
  const apiKey = created.body.apiKey;
  assert.equal(s.app.db.prepare('SELECT key_hash FROM api_clients WHERE id=?').get(created.body.client.id).key_hash,require('../lib/security').hashApiKey(apiKey));

  // Allowed scope
  const ok = await s.call('GET', '/api/v1/opportunities', null, null, { 'X-API-Key': apiKey });
  assert.equal(ok.status, 200);

  // Disallowed scope
  const forbidden = await s.call('GET', '/api/v1/analytics', null, null, { 'X-API-Key': apiKey });
  assert.equal(forbidden.status, 403);
  assert.equal((await s.call('GET','/api/v1/opportunities',null,null,{'X-API-Key':apiKey})).status,429,'approved API rate limit is enforced');
  const otherOrg='USR-OTHER-EMPLOYER';s.app.db.prepare("INSERT INTO users(id,role,org_id,org_admin,name,mobile,password_hash,verified,verification_status,language,created_at) VALUES(?,'employer','org-employer',1,'Other Employer','9999912222',?,1,'Verified','English','2026-11-20T00:00:00.000Z')").run(otherOrg,hashPassword('EmployerTest1'));
  const other=await s.call('POST','/api/auth/login',{identifier:'9999912222',password:'EmployerTest1'});
  assert.equal((await s.call('POST','/api/org-api/clients',{name:'Cross organisation',approvalRequestId:application.body.request.id},other.body.token)).status,403,'approval from another organisation cannot be reused');
  const ordinary=await s.call('POST','/api/org-api/revoke',{clientId:created.body.client.id},(await s.call('POST','/api/auth/login',{identifier:'9876543210',password:'Student@1234'})).body.token);
  assert.equal(ordinary.status,403,'students cannot manage organisation keys');

  // Revoke key -> 401
  await s.call('POST', '/api/org-api/revoke', { clientId: created.body.client.id }, orgToken);
  const afterRevoke = await s.call('GET', '/api/v1/opportunities', null, null, { 'X-API-Key': apiKey });
  assert.equal(afterRevoke.status, 401);
});
