'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'public','index.html'),'utf8');
const app=fs.readFileSync(path.join(root,'public','app.js'),'utf8');

test('UI contract: dedicated admin entry and single shared sign-in gate',()=>{
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="adminLoginBtn"/);
  assert.match(html,/id="adminLoginBackBtn"/);
  assert.match(html,/id="navAdmin" hidden/);
  assert.match(app,/\/api\/auth\/admin\/login/);
  assert.match(app,/function openAuthScreen\(/);
  assert.match(app,/addEventListener\('hashchange'/);
});

test('UI contract: verification, API review, monitoring, and owner-only management controls exist',()=>{
  for(const id of ['view-verification','verificationSubmitForm','verificationStatusList','orgApiRequestForm','orgApiForm','adminApiRequests','adminApiClients','adminApiActivity','adminPrivilegeCard','developerKeysCard','adminSettingsForm'])assert.match(html,new RegExp(`id="${id}"`));
  for(const route of ['/api/verification/submit','/api/verification/documents','/api/org-api/integration-requests','/api/admin/api-integration-requests/decide','/api/admin/developer-keys'])assert.ok(app.includes(route),`UI handler for ${route}`);
});

test('UI contract: admin permission, approval and audit-review controls are wired',()=>{
  const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
  const html=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8'),app=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  for(const id of ['adminApprovalsCard','adminApprovalsList','adminAuditFilterForm','adminAuditReviewForm','adminAuditMoreBtn','adminPermissionSummary','adminVerificationCard','adminApiRequestsCard','adminApiClientsCard','adminAuditCard','adminVideoCard'])assert.match(html,new RegExp(`id="${id}"`),`missing #${id}`);
  for(const name of ['financeApprovalThresholdInr','verificationSlaHours'])assert.match(html,new RegExp(`name="${name}"`));
  for(const route of ['/api/admin/approvals','/api/admin/approvals/decide','/api/admin/approvals/cancel','/api/admin/admins/permissions','/api/admin/audit-reviews','X-Access-Reason'])assert.ok(app.includes(route),`UI handler for ${route} missing`);
});
