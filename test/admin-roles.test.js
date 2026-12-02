'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');
const { hashPassword } = require('../lib/security');
const { openDatabase } = require('../db/database');
const { ALL_PERMISSIONS, DEFAULT_NEW_ADMIN_PERMISSIONS } = require('../lib/admin-permissions');

const NOW = Date.parse('2026-11-20T00:00:00Z');
const TS = '2026-11-15T00:00:00.000Z';

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhaari-roles-'));
  const app = createApp({ dbPath: path.join(dir, 'dhaari.sqlite'), uploadDir: path.join(dir, 'videos'), privateDocumentDir: path.join(dir, 'private-documents'), now: () => NOW });
  app.db.prepare("INSERT INTO users(id,role,admin_level,name,mobile,email,password_hash,verified,verification_status,language,created_at) VALUES('TEST-OWNER','admin','superadmin','Test Owner','9999990000','owner@test.local',?,1,'Verified','English',?)").run(hashPassword('OwnerTest123'), TS);
  await new Promise(r => app.server.listen(0, r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body, token, extraHeaders = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})), raw: res };
  };
  const owner = (await call('POST', '/api/auth/admin/login', { identifier: 'owner@test.local', password: 'OwnerTest123' })).body.token;
  async function makeAdmin(email, permissions) {
    const created = await call('POST', '/api/admin/admins', { name: email.split('@')[0], email, password: 'AdminPass123', ...(permissions ? { permissions } : {}) }, owner);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const login = await call('POST', '/api/auth/admin/login', { identifier: email, password: 'AdminPass123' });
    assert.equal(login.status, 200);
    return { id: created.body.id, token: login.body.token, permissions: created.body.permissions };
  }
  function seedTransaction(id, amount) {
    app.db.prepare("INSERT INTO transactions(id,org_id,kind,status,amount_inr,description,created_at,updated_at) VALUES(?,'org-employer','subscription','Successful',?,'Test subscription',?,?)").run(id, amount, TS, TS);
  }
  return { app, call, owner, makeAdmin, seedTransaction, base, stop: () => new Promise(r => app.server.close(r)) };
}

test('New administrators get least-privilege defaults and the permission catalogue is exposed', async t => {
  const s = await start(); t.after(s.stop);
  const a = await s.makeAdmin('ops@test.local');
  assert.deepEqual(a.permissions, DEFAULT_NEW_ADMIN_PERMISSIONS.slice());
  const list = await s.call('GET', '/api/admin/admins', null, s.owner);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.catalogue.permissions.map(p => p.id), ALL_PERMISSIONS.slice());
  const row = list.body.admins.find(x => x.id === a.id);
  assert.deepEqual(row.permissions, DEFAULT_NEW_ADMIN_PERMISSIONS.slice());
  assert.equal(row.status, 'Active');
  const me = await s.call('GET', '/api/bootstrap', null, a.token);
  assert.deepEqual(me.body.user.adminPermissions, DEFAULT_NEW_ADMIN_PERMISSIONS.slice());
  assert.equal((await s.call('POST', '/api/admin/admins', { name: 'Dup', email: 'ops@test.local', password: 'AdminPass123' }, s.owner)).status, 409);
  assert.equal((await s.call('POST', '/api/admin/admins', { name: 'Bad', email: 'bad@test.local', password: 'AdminPass123', permissions: ['root'] }, s.owner)).status, 422);
});

test('Each admin route is gated by its own permission', async t => {
  const s = await start(); t.after(s.stop);
  const verifier = await s.makeAdmin('verifier@test.local', ['verification']);
  const none = await s.makeAdmin('none@test.local', []);
  assert.equal((await s.call('GET', '/api/admin/verifications', null, verifier.token)).status, 200);
  for (const url of ['/api/admin/api-integration-requests', '/api/admin/api-clients', '/api/admin/api-activity', '/api/admin/audit-logs', '/api/admin/revenue', '/api/admin/approvals', '/api/marketplace/orders', '/api/org-api/clients']) {
    assert.equal((await s.call('GET', url, null, verifier.token)).status, 403, url);
  }
  assert.equal((await s.call('GET', '/api/admin/verifications', null, none.token)).status, 403);
  assert.equal((await s.call('POST', '/api/admin/schemes', { title: 'X' }, verifier.token)).status, 403);
  assert.equal((await s.call('POST', '/api/credentials/revoke', { credentialId: 'CRED-AP-0001', reason: 'test' }, verifier.token)).status, 403);
  assert.equal((await s.call('POST', '/api/videos/moderate', { videoId: 'x', status: 'Published' }, verifier.token)).status, 403);
  assert.equal((await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'x', status: 'Refunded' }, verifier.token)).status, 403);
  // Owner-only stays owner-only regardless of permissions.
  const all = await s.makeAdmin('all@test.local', ALL_PERMISSIONS.slice());
  for (const [m, url] of [['GET', '/api/admin/admins'], ['GET', '/api/admin/settings'], ['GET', '/api/admin/developer-keys'], ['POST', '/api/admin/audit-reviews'], ['POST', '/api/admin/approvals/decide']]) {
    assert.equal((await s.call(m, url, m === 'POST' ? {} : null, all.token)).status, 403, url);
  }
});

test('Owner can re-permission, revoke (ending sessions) and reinstate an administrator', async t => {
  const s = await start(); t.after(s.stop);
  const a = await s.makeAdmin('flex@test.local', ['verification']);
  assert.equal((await s.call('GET', '/api/admin/audit-logs', null, a.token)).status, 403);
  assert.equal((await s.call('POST', '/api/admin/admins/permissions', { userId: a.id, permissions: ['verification', 'audit'] }, s.owner)).status, 200);
  assert.equal((await s.call('GET', '/api/admin/audit-logs', null, a.token)).status, 200, 'new permission applies without signing in again');
  assert.equal((await s.call('POST', '/api/admin/admins/permissions', { userId: 'TEST-OWNER', permissions: [] }, s.owner)).status, 403);
  assert.equal((await s.call('POST', '/api/admin/admins/revoke', { userId: a.id, reason: 'Left the team' }, s.owner)).status, 200);
  assert.ok(s.app.db.prepare('SELECT 1 FROM admin_sessions WHERE user_id=? AND revoked_at IS NOT NULL').get(a.id), 'sessions are revoked in the database');
  assert.equal((await s.call('GET', '/api/admin/verifications', null, a.token)).status, 401);
  assert.equal((await s.call('POST', '/api/admin/admins/permissions', { userId: a.id, permissions: ['content'] }, s.owner)).status, 409, 'reinstating needs explicit intent');
  assert.equal((await s.call('POST', '/api/admin/admins/permissions', { userId: a.id, permissions: ['content'], reinstate: true }, s.owner)).status, 200);
  const relog = await s.call('POST', '/api/auth/admin/login', { identifier: 'flex@test.local', password: 'AdminPass123' });
  assert.equal(relog.status, 200);
  assert.deepEqual(relog.body.user.adminPermissions, ['content']);
});

test('Finance maker–checker: admin requests, owner approves, requester cannot self-approve, threshold applies', async t => {
  const s = await start(); t.after(s.stop);
  const fin = await s.makeAdmin('finance@test.local', ['finance']);
  s.seedTransaction('TXN-BIG', 4999);
  s.seedTransaction('TXN-SMALL', 300);

  assert.equal((await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'TXN-BIG', status: 'Refunded' }, fin.token)).status, 422, 'reason required for owner review');
  const req = await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'TXN-BIG', status: 'Refunded', reason: 'Customer cancelled within 7 days' }, fin.token);
  assert.equal(req.status, 202);
  const approvalId = req.body.pendingApproval.id;
  assert.equal(s.app.db.prepare('SELECT status FROM transactions WHERE id=?').get('TXN-BIG').status, 'Successful', 'nothing moves before approval');
  assert.equal((await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'TXN-BIG', status: 'Refunded', reason: 'Customer cancelled within 7 days' }, fin.token)).status, 409, 'no duplicate pending requests');

  const mine = await s.call('GET', '/api/admin/approvals', null, fin.token);
  assert.equal(mine.body.approvals.length, 1);
  assert.equal((await s.call('POST', '/api/admin/approvals/decide', { approvalId, status: 'Approved' }, fin.token)).status, 403);

  const approved = await s.call('POST', '/api/admin/approvals/decide', { approvalId, status: 'Approved', reason: 'Checked with provider' }, s.owner);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.approval.status, 'Approved');
  assert.equal(s.app.db.prepare('SELECT status FROM transactions WHERE id=?').get('TXN-BIG').status, 'Refunded');
  assert.equal((await s.call('POST', '/api/admin/approvals/decide', { approvalId, status: 'Approved' }, s.owner)).status, 409, 'cannot decide twice');

  // Threshold: small refunds execute directly once the owner sets a threshold.
  assert.equal((await s.call('POST', '/api/admin/settings', { key: 'finance_approval_threshold_inr', value: 500 }, s.owner)).status, 200);
  const small = await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'TXN-SMALL', status: 'Refunded' }, fin.token);
  assert.equal(small.status, 200);
  assert.equal(small.body.approval, 'within_threshold');

  // Plan changes always need approval from a finance admin; owner executes directly.
  const plan = { id: 'employer_starter', name: 'Employer Starter', customerCategory: 'employer', priceInr: 1, billingPeriod: 'month' };
  assert.equal((await s.call('POST', '/api/admin/billing/plans', { ...plan, reason: 'Promo price for pilot' }, fin.token)).status, 202);
  const before = s.app.db.prepare('SELECT price_inr FROM billing_plans WHERE id=?').get('employer_starter').price_inr;
  assert.equal(before, 4999);
  const direct = await s.call('POST', '/api/admin/billing/plans', { ...plan, priceInr: 5999 }, s.owner);
  assert.equal(direct.status, 200);
  assert.equal(direct.body.approval, 'owner_direct');

  // Rejection needs a reason; requester can cancel own pending request.
  const pendingPlan = (await s.call('GET', '/api/admin/approvals?status=Pending', null, s.owner)).body.approvals[0];
  assert.equal((await s.call('POST', '/api/admin/approvals/decide', { approvalId: pendingPlan.id, status: 'Rejected' }, s.owner)).status, 422);
  assert.equal((await s.call('POST', '/api/admin/approvals/cancel', { approvalId: pendingPlan.id }, fin.token)).status, 200);
  const audit = await s.call('GET', '/api/admin/audit-logs?action=FINANCE_APPROVAL', null, s.owner);
  assert.ok(audit.body.logs.length >= 3);
  assert.ok(audit.body.logs.every(l => l.action.includes('FINANCE_APPROVAL')));
});

test('Revoking an administrator cancels their pending finance requests', async t => {
  const s = await start(); t.after(s.stop);
  const fin = await s.makeAdmin('leaver@test.local', ['finance']);
  s.seedTransaction('TXN-LEAVE', 2000);
  const req = await s.call('POST', '/api/admin/billing/refunds', { transactionId: 'TXN-LEAVE', status: 'Refunded', reason: 'Requested before leaving' }, fin.token);
  assert.equal(req.status, 202);
  await s.call('POST', '/api/admin/admins/revoke', { userId: fin.id }, s.owner);
  assert.equal(s.app.db.prepare('SELECT status FROM admin_approvals WHERE id=?').get(req.body.pendingApproval.id).status, 'Cancelled');
});

test('Opening a verification document requires a stated, audited reason', async t => {
  const s = await start(); t.after(s.stop);
  const student = (await s.call('POST', '/api/auth/login', { identifier: '9876543210', password: 'Student@1234' })).body.token;
  const sub = await s.call('POST', '/api/verification/submit', { identityDocType: 'Aadhaar', governmentDocumentId: '123456789012', privacyConsent: true }, student);
  const pdf = Buffer.from('%PDF-1.4\nREASON TEST\n%%EOF');
  const up = await s.call('POST', '/api/verification/documents', { requestId: sub.body.request.id, documentType: 'identity', fileName: 'id.pdf', mimeType: 'application/pdf', base64Data: pdf.toString('base64') }, student);
  const docId = up.body.document.id;
  const verifier = await s.makeAdmin('docs@test.local', ['verification']);
  const noReason = await fetch(`${s.base}/api/admin/verification-documents/${docId}`, { headers: { Authorization: `Bearer ${verifier.token}` } });
  assert.equal(noReason.status, 422);
  const shortReason = await fetch(`${s.base}/api/admin/verification-documents/${docId}`, { headers: { Authorization: `Bearer ${verifier.token}`, 'X-Access-Reason': 'check' } });
  assert.equal(shortReason.status, 422);
  const ok = await fetch(`${s.base}/api/admin/verification-documents/${docId}`, { headers: { Authorization: `Bearer ${verifier.token}`, 'X-Access-Reason': 'Identity check for request review' } });
  assert.equal(ok.status, 200);
  const contentAdmin = await s.makeAdmin('content@test.local', ['content']);
  const denied = await fetch(`${s.base}/api/admin/verification-documents/${docId}`, { headers: { Authorization: `Bearer ${contentAdmin.token}`, 'X-Access-Reason': 'Identity check for request review' } });
  assert.equal(denied.status, 403);
  const entry = s.app.db.prepare("SELECT detail,actor_id FROM audit_logs WHERE action='VERIFICATION_DOCUMENT_ACCESSED' ORDER BY id DESC LIMIT 1").get();
  assert.equal(entry.actor_id, verifier.id);
  assert.match(entry.detail, /reason=Identity check for request review/);
});

test('Verification queue flags requests past the SLA', async t => {
  const s = await start(); t.after(s.stop);
  const student = (await s.call('POST', '/api/auth/login', { identifier: '9876543210', password: 'Student@1234' })).body.token;
  const sub = await s.call('POST', '/api/verification/submit', { identityDocType: 'Aadhaar', governmentDocumentId: '123456789012', privacyConsent: true }, student);
  s.app.db.prepare('UPDATE verification_requests SET created_at=? WHERE id=?').run('2026-11-17T00:00:00.000Z', sub.body.request.id);
  const q = await s.call('GET', '/api/admin/verifications', null, s.owner);
  const row = q.body.requests.find(r => r.id === sub.body.request.id);
  assert.equal(row.overdue, true);
  assert.equal(row.slaHours, 48);
  await s.call('POST', '/api/admin/settings', { key: 'verification_sla_hours', value: 96 }, s.owner);
  const q2 = await s.call('GET', '/api/admin/verifications', null, s.owner);
  assert.equal(q2.body.requests.find(r => r.id === sub.body.request.id).overdue, false);
  assert.equal((await s.call('POST', '/api/admin/settings', { key: 'verification_sla_hours', value: 1 }, s.owner)).status, 422);
  assert.equal((await s.call('POST', '/api/admin/settings', { key: 'unknown', value: 1 }, s.owner)).status, 422);
});

test('Audit log supports filters, paging and owner review markers', async t => {
  const s = await start(); t.after(s.stop);
  for (let i = 0; i < 5; i++) await s.makeAdmin(`a${i}@test.local`);
  const filtered = await s.call('GET', '/api/admin/audit-logs?action=ADMIN_CREATED&limit=2', null, s.owner);
  assert.equal(filtered.body.logs.length, 2);
  assert.ok(filtered.body.nextBefore);
  const older = await s.call('GET', `/api/admin/audit-logs?action=ADMIN_CREATED&limit=10&before=${filtered.body.nextBefore}`, null, s.owner);
  assert.equal(older.body.logs.length, 3);
  assert.equal(filtered.body.lastReview, null);
  assert.ok(filtered.body.unreviewedSinceLastReview >= 5);
  assert.equal((await s.call('POST', '/api/admin/audit-reviews', { notes: 'Weekly review' }, s.owner)).status, 201);
  const after = await s.call('GET', '/api/admin/audit-logs', null, s.owner);
  assert.equal(after.body.unreviewedSinceLastReview, 0);
  assert.match(after.body.lastReview.detail, /Weekly review/);
});

test('Migration 004 keeps existing ordinary admins working with all operational permissions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhaari-mig-'));
  const dbPath = path.join(dir, 'legacy.sqlite');
  let { db } = openDatabase(dbPath);
  db.prepare("INSERT INTO users(id,role,admin_level,name,email,password_hash,verified,verification_status,language,created_at) VALUES('LEGACY-ADM','admin','admin','Legacy','legacy@test.local','x',1,'Verified','English',?)").run(TS);
  db.prepare("UPDATE users SET admin_permissions='[]' WHERE id='LEGACY-ADM'").run();
  db.prepare("DELETE FROM migrations WHERE name='004_admin_permissions'").run();
  db.close();
  ({ db } = openDatabase(dbPath));
  assert.deepEqual(JSON.parse(db.prepare("SELECT admin_permissions FROM users WHERE id='LEGACY-ADM'").get().admin_permissions), ALL_PERMISSIONS.slice());
  assert.equal(db.prepare("SELECT value FROM admin_settings WHERE key='finance_approval_threshold_inr'").get().value, '0');
  db.close();
});

test('Ownership transfer requires owner credentials and an active admin, and swaps roles atomically', () => {
  const { transferOwnership } = require('../scripts/transfer-owner');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhaari-transfer-'));
  const { db, audit } = openDatabase(path.join(dir, 't.sqlite'));
  const add = db.prepare("INSERT INTO users(id,role,admin_level,name,email,password_hash,verified,verification_status,language,created_at) VALUES(?,'admin',?,?,?,?,?,'Verified','English',?)");
  add.run('OWN', 'superadmin', 'Owner', 'own@test.local', hashPassword('OwnerPass123'), 1, TS);
  add.run('NEXT', 'admin', 'Next', 'next@test.local', hashPassword('NextPass123'), 1, TS);
  add.run('GONE', 'none', 'Gone', 'gone@test.local', hashPassword('GonePass123'), 0, TS);
  assert.throws(() => transferOwnership(db, audit, { ownerEmail: 'own@test.local', ownerPassword: 'wrong', targetEmail: 'next@test.local' }), /credentials/);
  assert.throws(() => transferOwnership(db, audit, { ownerEmail: 'own@test.local', ownerPassword: 'OwnerPass123', targetEmail: 'gone@test.local' }), /active/);
  assert.equal(db.prepare("SELECT admin_level FROM users WHERE id='OWN'").get().admin_level, 'superadmin', 'failed attempts change nothing');
  transferOwnership(db, audit, { ownerEmail: 'own@test.local', ownerPassword: 'OwnerPass123', targetEmail: 'next@test.local' });
  assert.equal(db.prepare("SELECT admin_level FROM users WHERE id='NEXT'").get().admin_level, 'superadmin');
  assert.equal(db.prepare("SELECT admin_level FROM users WHERE id='OWN'").get().admin_level, 'admin');
  assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE admin_level='superadmin'").get().c, 1);
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action='PLATFORM_OWNERSHIP_TRANSFERRED'").get());
  db.close();
});
