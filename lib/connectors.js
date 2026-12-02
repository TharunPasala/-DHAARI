'use strict';
const crypto = require('crypto');

const CONNECTORS = [
  {
    id: 'api_setu',
    name: 'API Setu (Govt of India)',
    envVars: ['API_SETU_KEY', 'API_SETU_CLIENT_ID'],
    configured: () => !!(process.env.API_SETU_KEY && process.env.API_SETU_CLIENT_ID)
  },
  {
    id: 'myscheme',
    name: 'myScheme Portal',
    envVars: ['MYSCHEME_API_KEY'],
    configured: () => !!process.env.MYSCHEME_API_KEY
  },
  {
    id: 'data_gov_in',
    name: 'data.gov.in Open Government Data',
    envVars: ['DATA_GOV_IN_API_KEY'],
    configured: () => !!process.env.DATA_GOV_IN_API_KEY
  },
  {
    id: 'nsp',
    name: 'National Scholarship Portal (NSP)',
    envVars: ['NSP_PARTNER_KEY'],
    configured: () => !!process.env.NSP_PARTNER_KEY
  },
  {
    id: 'admin_catalogue',
    name: 'Admin Verified Scheme Catalogue',
    envVars: [],
    configured: () => true
  }
];

function getConnectorStatuses() {
  return CONNECTORS.map(c => ({
    id: c.id,
    name: c.name,
    configured: c.configured(),
    mode: c.configured() ? (c.id === 'admin_catalogue' ? 'active' : 'live') : 'not_configured',
    requiredEnv: c.envVars
  }));
}

function addAdminVerifiedScheme(db, audit, adminUser, input) {
  if (!adminUser || adminUser.role !== 'admin') {
    throw Object.assign(new Error('Only platform administrators can publish verified schemes.'), { status: 403 });
  }
  const title = String(input.title || '').trim();
  const department = String(input.department || '').trim();
  const officialUrl = String(input.officialUrl || '').trim();
  const deadline = String(input.deadline || '').trim();
  if (!title || !department || !officialUrl || !deadline) {
    throw Object.assign(new Error('Title, department, officialUrl, and deadline are required.'), { status: 422 });
  }

  const id = `sch-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO schemes
     (id, title, department, type, amount, start_date, deadline, location, description, rules_json, required_documents_json, official_url, source_name, source_connector, last_synced_at, last_verified_at, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin_catalogue', ?, ?, 0)`
  ).run(
    id, title.slice(0, 140), department.slice(0, 120), String(input.type || 'Scholarship'),
    Number(input.amount || 0), input.startDate || now.slice(0, 10), deadline,
    String(input.location || 'All India'), String(input.description || '').slice(0, 500),
    JSON.stringify(input.rules || {}), JSON.stringify(input.requiredDocuments || []),
    officialUrl, String(input.sourceName || 'Official Department Notification'), now, now
  );
  audit(adminUser.id, adminUser.role, 'SCHEME_PUBLISHED', 'scheme', id, `Published "${title}" from ${department}`);
  return db.prepare('SELECT * FROM schemes WHERE id = ?').get(id);
}

module.exports = { getConnectorStatuses, addAdminVerifiedScheme };
