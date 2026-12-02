'use strict';
const crypto = require('crypto');
const { generateApiKey, hashApiKey } = require('./security');

const ALLOWED_SCOPES = ['read:opportunities', 'read:analytics'];
const SUBSCRIPTION_PLANS = [
  { id: 'student_free', name: 'Student Access', priceInr: 0, note: 'Always free for students' },
  { id: 'organisation_plans', name: 'Verified organisation plans', priceInr: null, note: 'Administrator-configurable prices and limits.' }
];

function createApiClient(db, audit, user, input) {
  if (!user.org_id || !user.org_admin || !['employer','ngo'].includes(user.role)) throw Object.assign(new Error('Authorised employer or NGO organisation administrator required.'), { status: 403 });
  const org = db.prepare('SELECT * FROM organisations WHERE id = ?').get(user.org_id);
  if (!org || org.verification_status !== 'Verified') {
    throw Object.assign(new Error('Only verified organisations can generate API credentials.'), { status: 403 });
  }

  const approval=input.approvalRequestId?db.prepare("SELECT * FROM api_integration_requests WHERE id=? AND org_id=? AND status='Approved'").get(input.approvalRequestId,user.org_id):null;
  if(!approval)throw Object.assign(new Error('A specifically approved API integration request is required before key generation.'),{status:403});

  const name = String(input.name || `${org.name} API Client`).trim().slice(0, 80);
  const allowedScopes=JSON.parse(approval.approved_scopes_json||'[]');
  const requestedScopes = Array.isArray(input.scopes) ? input.scopes.filter(s => allowedScopes.includes(s)) : allowedScopes;
  if (!requestedScopes.length) throw Object.assign(new Error('At least one valid scope is required.'), { status: 422 });

  const { raw, prefix, hash } = generateApiKey();
  const id = `CLI-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  db.prepare(
     `INSERT INTO api_clients (id, org_id, name, key_prefix, key_hash, scopes_json, rate_limit_per_min, status, subscription_tier, created_at,approval_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?)`
  ).run(id, org.id, name, prefix, hash, JSON.stringify(requestedScopes), approval.rate_limit_per_min, org.subscription_tier || 'partner_standard', now,approval.id);

  audit(user.id, user.role, 'API_CLIENT_CREATED', 'api_client', id, `Org=${org.id}; scopes=${requestedScopes.join(',')}`);
  return { client: db.prepare('SELECT id, org_id, name, key_prefix, scopes_json, rate_limit_per_min, status, subscription_tier, created_at,approval_request_id,last_used_at FROM api_clients WHERE id = ?').get(id), apiKey: raw };
}

function revokeApiClient(db, audit, user, clientId) {
  const client = db.prepare('SELECT * FROM api_clients WHERE id = ?').get(clientId);
  if (!client) throw Object.assign(new Error('API client not found.'), { status: 404 });
  if (user.role !== 'admin' && (!user.org_admin||client.org_id !== user.org_id)) {
    throw Object.assign(new Error('Not authorised to revoke this API client.'), { status: 403 });
  }
  db.prepare('UPDATE api_clients SET status = ? WHERE id = ?').run('Revoked', clientId);
  audit(user.id, user.role, 'API_CLIENT_REVOKED', 'api_client', clientId, 'API key revoked');
  return { ok: true, id: clientId, status: 'Revoked' };
}

function createIntegrationRequest(db,audit,user,input){
  if(!user.org_id||!user.org_admin||!['employer','ngo'].includes(user.role))throw Object.assign(new Error('Only employer and NGO organisation administrators can request API access.'),{status:403});
  const purpose=String(input.purpose||'').trim(),expectedUsage=String(input.expectedUsage||'').trim(),systems=String(input.systems||'').trim();
  if(purpose.length<20||expectedUsage.length<10||systems.length<3)throw Object.assign(new Error('Describe the purpose, expected usage, and systems being connected.'),{status:422});
  const scopes=[...new Set((Array.isArray(input.scopes)?input.scopes:[]).filter(s=>ALLOWED_SCOPES.includes(s)))];
  if(!scopes.length)throw Object.assign(new Error('Select at least one supported permission.'),{status:422});
  const now=new Date().toISOString(),id=`AIR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  db.prepare(`INSERT INTO api_integration_requests(id,org_id,requester_id,purpose,expected_usage,systems,additional_info,requested_scopes_json,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,'Pending Review',?,?)`).run(id,user.org_id,user.id,purpose.slice(0,2000),expectedUsage.slice(0,1000),systems.slice(0,1000),String(input.additionalInfo||'').slice(0,2000),JSON.stringify(scopes),now,now);
  audit(user.id,user.role,'API_INTEGRATION_REQUESTED','api_integration_request',id,`Org=${user.org_id}; scopes=${scopes.join(',')}`);
  return db.prepare('SELECT * FROM api_integration_requests WHERE id=?').get(id);
}

function listIntegrationRequests(db,user){
  const fields=`SELECT r.id,r.org_id,r.requester_id,r.purpose,r.expected_usage,r.systems,r.additional_info,r.requested_scopes_json,r.status,r.approved_scopes_json,r.rate_limit_per_min,r.usage_restrictions,r.reviewer_id,r.review_reason,r.reviewed_at,r.created_at,r.updated_at,o.name AS org_name,o.type AS org_type,o.verification_status AS org_verification_status,u.name AS requester_name`;
  const joins=`FROM api_integration_requests r JOIN organisations o ON o.id=r.org_id JOIN users u ON u.id=r.requester_id`;
  if(user.role==='admin')return db.prepare(`${fields},u.email AS requester_email,u.mobile AS requester_mobile,reviewer.name AS reviewer_name ${joins} LEFT JOIN users reviewer ON reviewer.id=r.reviewer_id ORDER BY r.created_at DESC`).all();
  if(!user.org_id)return [];
  return db.prepare(`${fields} ${joins} WHERE r.org_id=? ORDER BY r.created_at DESC`).all(user.org_id);
}

function decideIntegrationRequest(db,audit,admin,id,decision){
  const row=db.prepare('SELECT * FROM api_integration_requests WHERE id=?').get(id);
  if(!row)throw Object.assign(new Error('API integration request not found.'),{status:404});
  const status=String(decision.status||'');
  if(!['Under Review','Approved','Rejected','Additional Information Required'].includes(status))throw Object.assign(new Error('Invalid API application decision.'),{status:422});
  const org=db.prepare('SELECT verification_status FROM organisations WHERE id=?').get(row.org_id);
  const allowed=JSON.parse(row.requested_scopes_json||'[]');
  const scopes=[...new Set((Array.isArray(decision.scopes)?decision.scopes:[]).filter(s=>allowed.includes(s)))];
  const limit=decision.rateLimitPerMin===undefined?60:Number(decision.rateLimitPerMin);
  if(status==='Approved'&&(!org||org.verification_status!=='Verified'))throw Object.assign(new Error('Organisation verification must be approved before production API access.'),{status:409});
  if(status==='Approved'&&(!scopes.length||!Number.isInteger(limit)||limit<1||limit>10000))throw Object.assign(new Error('Approval requires permitted scopes and a rate limit from 1 to 10,000 requests per minute.'),{status:422});
  const reason=String(decision.reason||'').trim();if(!reason)throw Object.assign(new Error('A decision reason is required for the audit trail and applicant notification.'),{status:422});
  const now=new Date().toISOString();
  db.prepare(`UPDATE api_integration_requests SET status=?,approved_scopes_json=?,rate_limit_per_min=?,usage_restrictions=?,reviewer_id=?,review_reason=?,reviewed_at=?,updated_at=? WHERE id=?`)
    .run(status,JSON.stringify(status==='Approved'?scopes:[]),status==='Approved'?limit:null,String(decision.usageRestrictions||'').slice(0,1000),admin.id,reason.slice(0,1000),now,now,id);
  if(status==='Rejected')db.prepare("UPDATE api_clients SET status='Revoked' WHERE approval_request_id=?").run(id);
  audit(admin.id,admin.role,'API_INTEGRATION_DECIDED','api_integration_request',id,`Status=${status}; reason=${reason.slice(0,300)}`);
  return db.prepare('SELECT * FROM api_integration_requests WHERE id=?').get(id);
}

function authenticateApiKey(db, checkRate, rawKey, requiredScope, method, reqPath) {
  if (!rawKey) throw Object.assign(new Error('Missing X-API-Key header.'), { status: 401 });
  const hash = hashApiKey(rawKey);
  const client = db.prepare(`SELECT c.*,r.status AS approval_status,o.verification_status AS org_verification_status
    FROM api_clients c LEFT JOIN api_integration_requests r ON r.id=c.approval_request_id JOIN organisations o ON o.id=c.org_id WHERE c.key_hash=?`).get(hash);
  if (!client || client.status !== 'Active' || client.approval_status!=='Approved' || client.org_verification_status!=='Verified') {
    throw Object.assign(new Error('Invalid or revoked API key.'), { status: 401 });
  }
  const scopes = JSON.parse(client.scopes_json || '[]');
  if (requiredScope && !scopes.includes(requiredScope)) {
    db.prepare('INSERT INTO api_logs (client_id, method, path, status_code, created_at) VALUES (?, ?, ?, 403, ?)').run(client.id, method, reqPath, new Date().toISOString());
    throw Object.assign(new Error(`API key lacks required scope: ${requiredScope}`), { status: 403 });
  }
  const rate = checkRate(`api:${client.id}`, client.rate_limit_per_min, 60 * 1000);
  if (!rate.allowed) {
    db.prepare('INSERT INTO api_logs (client_id, method, path, status_code, created_at) VALUES (?, ?, ?, 429, ?)').run(client.id, method, reqPath, new Date().toISOString());
    throw Object.assign(new Error('API rate limit exceeded. Try again shortly.'), { status: 429 });
  }
  db.prepare('INSERT INTO api_logs (client_id, method, path, status_code, created_at) VALUES (?, ?, ?, 200, ?)').run(client.id, method, reqPath, new Date().toISOString());
  db.prepare('UPDATE api_clients SET last_used_at=? WHERE id=?').run(new Date().toISOString(),client.id);
  return { client, scopes };
}

function authenticateDeveloperApiKey(db,checkRate,rawKey,requiredScope,method,reqPath){
  if(!rawKey)throw Object.assign(new Error('Missing X-Developer-Key header.'),{status:401});
  const hash=hashApiKey(rawKey);
  const key=db.prepare(`SELECT k.*,u.admin_level,u.role FROM developer_api_keys k JOIN users u ON u.id=k.created_by WHERE k.key_hash=?`).get(hash);
  if(!key||key.status!=='Active'||key.role!=='admin'||key.admin_level!=='superadmin')throw Object.assign(new Error('Invalid or revoked developer key.'),{status:401});
  const scopes=JSON.parse(key.scopes_json||'[]');
  if(!scopes.includes(requiredScope)){db.prepare('INSERT INTO developer_api_logs(key_id,method,path,status_code,created_at) VALUES(?,?,?,403,?)').run(key.id,method,reqPath,new Date().toISOString());throw Object.assign(new Error(`Developer key lacks required scope: ${requiredScope}`),{status:403});}
  const rate=checkRate(`developer:${key.id}`,120,60000);
  if(!rate.allowed){db.prepare('INSERT INTO developer_api_logs(key_id,method,path,status_code,created_at) VALUES(?,?,?,429,?)').run(key.id,method,reqPath,new Date().toISOString());throw Object.assign(new Error('Developer API rate limit exceeded.'),{status:429});}
  const now=new Date().toISOString();db.prepare('UPDATE developer_api_keys SET last_used_at=? WHERE id=?').run(now,key.id);db.prepare('INSERT INTO developer_api_logs(key_id,method,path,status_code,created_at) VALUES(?,?,?,200,?)').run(key.id,method,reqPath,now);return{key,scopes};
}

module.exports = {
  ALLOWED_SCOPES,
  SUBSCRIPTION_PLANS,
  createApiClient,
  revokeApiClient,
  authenticateApiKey,
  createIntegrationRequest,
  listIntegrationRequests,
  decideIntegrationRequest,
  authenticateDeveloperApiKey
};
