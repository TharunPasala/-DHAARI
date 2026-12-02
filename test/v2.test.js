'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');
const { eligible } = require('../lib/eligibility');
const { hashPassword } = require('../lib/security');

const NOW = Date.parse('2026-11-20T00:00:00Z');

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhaari-v2-'));
  const storePath = path.join(dir, 'store.json');
  const app = createApp({ storePath, now: () => NOW });
  app.db.prepare("INSERT INTO users(id,role,admin_level,name,mobile,email,password_hash,verified,verification_status,language,created_at) VALUES('TEST-OWNER','admin','superadmin','Test Owner','9999990000','owner@test.local',?,1,'Verified','English','2026-11-20T00:00:00.000Z')").run(hashPassword('OwnerTest123'));
  await new Promise(r => app.server.listen(0, r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body, token) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const studentLogin=await call('POST','/api/auth/login',{identifier:'9876543210',password:'Student@1234'});
  const facultyLogin=await call('POST','/api/auth/login',{identifier:'9876500001',password:'Teacher@1234'});
  const adminLogin=await call('POST','/api/auth/admin/login',{identifier:'owner@test.local',password:'OwnerTest123'});
  return { app, call, studentToken:studentLogin.body.token,facultyToken:facultyLogin.body.token,adminToken:adminLogin.body.token, stop: () => new Promise(r => app.server.close(r)) };
}

test('V2 Auth: mobile registration, demo OTP verification, recovery, and logout', async t => {
  const s = await start(); t.after(s.stop);
  const reg = await s.call('POST', '/api/auth/register', {
    mode: 'mobile', identifier: '9848012345', name: 'Meena Kumari', password: 'pass1234', language: 'Telugu'
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.demoMode, true);
  assert.match(reg.body.demoCode, /^\d{6}$/);

  const ver = await s.call('POST', '/api/auth/verify', { identifier: '9848012345', code: reg.body.demoCode });
  assert.equal(ver.status, 200);
  assert.ok(ver.body.token);
  assert.equal(ver.body.user.role, 'student');

  const me = await s.call('GET', '/api/auth/me', null, ver.body.token);
  assert.equal(me.status, 200);
  assert.equal(me.body.profile.onboardingComplete, false);

  const rec1 = await s.call('POST', '/api/auth/recover', { identifier: '9848012345' });
  assert.equal(rec1.status, 200);
  assert.match(rec1.body.demoCode, /^\d{6}$/);

  const rec2 = await s.call('POST', '/api/auth/recover', { identifier: '9848012345', code: rec1.body.demoCode, newPassword: 'newpass99' });
  assert.equal(rec2.status, 200);

  const out = await s.call('POST', '/api/auth/logout', {}, ver.body.token);
  assert.equal(out.status, 200);
  const afterLogout = await s.call('GET', '/api/auth/me', null, ver.body.token);
  assert.equal(afterLogout.status, 401);
});

test('V3 RBAC: student cannot access another student profile or facilitator overview', async t => {
  const s = await start(); t.after(s.stop);
  const stuLogin = await s.call('POST', '/api/auth/login', { identifier: '9876543210', password: 'Student@1234' });
  assert.equal(stuLogin.status, 200);
  const stuToken = stuLogin.body.token;

  const otherProfile = await s.call('GET', '/api/bootstrap?student=STU-AP-02391', null, stuToken);
  assert.equal(otherProfile.status, 403);

  const facOverviewDenied = await s.call('GET', '/api/facilitator', null, stuToken);
  assert.equal(facOverviewDenied.status, 403);

  const facLogin = await s.call('POST', '/api/auth/login', { identifier: '9876500001', password: 'Teacher@1234' });
  assert.equal(facLogin.status, 200);
  const facOverview = await s.call('GET', '/api/facilitator', null, facLogin.body.token);
  assert.equal(facOverview.status, 200);
  assert.ok(facOverview.body.students.length >= 1);
});

test('V3 Skill Discovery, Confirmation, Career Saving & Learning Progress', async t => {
  const s = await start(); t.after(s.stop);
  const disc = await s.call('POST', '/api/skills/discover', {
    text: 'I repair mobile phones for neighbours every day and keep shop accounts',
    answers: { frequency: 'every day', experience: 'for neighbours and customers' },
    language: 'Telugu'
  },s.studentToken);
  assert.equal(disc.status, 200);
  assert.ok(disc.body.demoNotice);
  assert.ok(disc.body.candidates.some(c => c.id === 'electronics-repair'));
  assert.ok(disc.body.candidates.every(c => c.evidence && c.proficiency && c.confidence));

  const conf = await s.call('POST', '/api/skills/confirm', {
    studentId: 'STU-AP-02418',
    confirmedSkills: disc.body.candidates.map(c => ({ ...c, confirmed: true }))
  },s.studentToken);
  assert.equal(conf.status, 200);

  const saved = await s.call('POST', '/api/careers/save', { studentId: 'STU-AP-02418', careerCode: '7421', saved: true },s.studentToken);
  assert.equal(saved.status, 200);
  assert.ok(saved.body.savedCareers.includes('7421'));

  const prog = await s.call('POST', '/api/learning/progress', { studentId: 'STU-AP-02418', careerCode: '7421', stageIndex: 1, completed: true },s.studentToken);
  assert.equal(prog.status, 200);
  assert.ok(prog.body.learningProgress['7421'].includes(1));
});

test('V3 Eligibility: four-state distinction including missing information', () => {
  const opp = { rules: { minAge: 15, maxIncome: 250000, state: 'Andhra Pradesh' } };
  assert.equal(eligible({ age: 16, annualIncome: 100000, state: 'Andhra Pradesh' }, opp).status, 'Eligible');
  assert.equal(eligible({ age: 16, annualIncome: null, state: 'Andhra Pradesh' }, opp).status, 'Insufficient Information');
  assert.equal(eligible({ age: 12, annualIncome: null, state: 'Andhra Pradesh' }, opp).status, 'Not Eligible');
});

test('V2 Application Tracker: guards Approved/Benefit received behind 2-org milestone verification', async t => {
  const s = await start(); t.after(s.stop);
  const save = await s.call('POST', '/api/applications', {
    studentId: 'STU-AP-02418', opportunityId: 'opp-02', status: 'Preparing Documents', documentsChecked: ['Aadhaar or School ID']
  },s.studentToken);
  assert.equal(save.status, 200);

  const premature = await s.call('POST', '/api/applications', {
    studentId: 'STU-AP-02418', opportunityId: 'opp-02', status: 'Approved'
  },s.studentToken);
  assert.equal(premature.status, 422);

  const { body: { claim } } = await s.call('POST', '/api/claims', { studentId: 'STU-AP-02418', opportunityId: 'opp-02' },s.studentToken);
  const m1=await s.call('POST', '/api/milestone', { claimId: claim.id },s.facultyToken);
  assert.equal(m1.status,200);

  const approved = await s.call('POST', '/api/applications', {
    studentId: 'STU-AP-02418', opportunityId: 'opp-02', status: 'Approved'
  },s.studentToken);
  assert.equal(approved.status, 422,'one verified organisation cannot provide two independent attestations');
});

test('V2 Trust: credential revocation is recorded on ledger and fails verification cleanly', async t => {
  const s = await start(); t.after(s.stop);
  const rev = await s.call('POST', '/api/credentials/revoke', {credentialId:'CRED-AP-0001',reason:'Superseded by updated marksheet'},s.adminToken);
  assert.equal(rev.status, 200);

  const ver = await s.call('POST', '/api/verify', { token: 'CRED-AP-0001' },s.studentToken);
  assert.equal(ver.status, 200);
  assert.equal(ver.body.valid, false);
  assert.equal(ver.body.checks.find(c => c.label === 'Document matches its sealed hash').ok, true);
  assert.equal(ver.body.checks.find(c => c.label === 'Not revoked').ok, false);
  assert.equal(ver.body.chain.valid, true);
});
