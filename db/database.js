'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('../lib/security');
const { append } = require('../lib/ledger');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

function openDatabase(dbPath = path.join(__dirname, '..', 'data', 'dhaari_v3.sqlite')) {
  const dir = path.dirname(dbPath);
  if (dbPath !== ':memory:' && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);

  const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
  if (!userColumns.includes('org_admin')) db.exec('ALTER TABLE users ADD COLUMN org_admin INTEGER NOT NULL DEFAULT 0 CHECK (org_admin IN (0,1))');
  if (!userColumns.includes('admin_level')) db.exec("ALTER TABLE users ADD COLUMN admin_level TEXT NOT NULL DEFAULT 'none' CHECK (admin_level IN ('none','admin','superadmin'))");
  const transactionColumns = db.prepare('PRAGMA table_info(transactions)').all().map(column => column.name);
  if (transactionColumns.length && !transactionColumns.includes('educator_payout_inr')) db.exec('ALTER TABLE transactions ADD COLUMN educator_payout_inr INTEGER NOT NULL DEFAULT 0 CHECK (educator_payout_inr >= 0)');
  if (!db.prepare('SELECT 1 FROM migrations WHERE name=?').get('002_billing')) {
    const ts=new Date().toISOString();
    db.prepare('INSERT INTO migrations(name,applied_at) VALUES(?,?)').run('002_billing',ts);
    const add=db.prepare('INSERT OR IGNORE INTO billing_plans(id,name,customer_category,price_inr,billing_period,limits_json,features_json,active,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
    [
      ['employer_starter','Employer Starter','employer',4999,'month',{jobsPerMonth:5,candidateMatches:100,apiRequests:10000},['Job and internship postings','Consent based candidate matching']],
      ['employer_growth','Employer Growth','employer',14999,'month',{jobsPerMonth:25,candidateMatches:1000,apiRequests:100000},['Verified skill discovery','Workforce insights']],
      ['ngo_programme','NGO Programme','ngo',2999,'month',{programmes:3,beneficiaries:500,apiRequests:10000},['Programme management','Progress monitoring','Impact reports']],
      ['institution_core','Institution Core','school',9999,'month',{students:1000,faculty:50,apiRequests:25000},['Progress dashboards','Faculty and mentorship management']],
      ['institution_network','Institution Network','institution',24999,'month',{students:5000,faculty:250,apiRequests:100000},['Learning programme management','Institutional analytics']]
    ].forEach(([id,name,category,price,period,limits,features])=>add.run(id,name,category,price,period,JSON.stringify(limits),JSON.stringify(features),1,ts));
  }

  const migrated = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get('001_initial_v3');
  if (!migrated) {
    db.prepare('INSERT INTO migrations (name, applied_at) VALUES (?, ?)').run('001_initial_v3', new Date().toISOString());
    seedDatabase(db);
  }

  if (!db.prepare('SELECT 1 FROM migrations WHERE name=?').get('003_admin_verification_api')) {
    const cols = db.prepare('PRAGMA table_info(verification_requests)').all().map(c=>c.name);
    for (const [name, type] of [['identity_doc_type','TEXT'],['government_id_enc','TEXT'],['government_id_last4','TEXT'],['representative_name','TEXT'],['income_doc_ref','TEXT'],['additional_info_note','TEXT'],['privacy_consent','INTEGER NOT NULL DEFAULT 0'],['consent_recorded_at','TEXT']]) {
      if (!cols.includes(name)) db.exec(`ALTER TABLE verification_requests ADD COLUMN ${name} ${type}`);
    }
    const verifySql=String(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='verification_requests'").get()?.sql||'');
    if (!verifySql.includes('Additional Information Required')) {
      db.exec('PRAGMA foreign_keys=OFF');
      db.exec(`CREATE TABLE verification_requests_new (
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),org_id TEXT REFERENCES organisations(id),role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Under Review','Verified','Rejected','Suspended','Expired','Additional Information Required')),
        identity_doc_ref TEXT,qualification_doc_ref TEXT,org_doc_ref TEXT,institution_name TEXT,subject_expertise TEXT,experience_years INTEGER,
        verification_method TEXT NOT NULL DEFAULT 'manual_admin_review',external_ref_id TEXT,degree_verified INTEGER NOT NULL DEFAULT 0,
        affiliation_verified INTEGER NOT NULL DEFAULT 0,reviewer_id TEXT REFERENCES users(id),review_reason TEXT,reviewed_at TEXT,
        expires_at TEXT,identity_doc_type TEXT,government_id_enc TEXT,government_id_last4 TEXT,representative_name TEXT,income_doc_ref TEXT,additional_info_note TEXT,privacy_consent INTEGER NOT NULL DEFAULT 0,consent_recorded_at TEXT,created_at TEXT NOT NULL
      );
      INSERT INTO verification_requests_new SELECT id,user_id,org_id,role,status,identity_doc_ref,qualification_doc_ref,org_doc_ref,institution_name,
        subject_expertise,experience_years,verification_method,external_ref_id,degree_verified,affiliation_verified,reviewer_id,review_reason,
        reviewed_at,expires_at,identity_doc_type,government_id_enc,government_id_last4,representative_name,income_doc_ref,additional_info_note,privacy_consent,consent_recorded_at,created_at FROM verification_requests;
      DROP TABLE verification_requests; ALTER TABLE verification_requests_new RENAME TO verification_requests;
      CREATE INDEX IF NOT EXISTS idx_verif_status ON verification_requests(status);`);
      db.exec('PRAGMA foreign_keys=ON');
    }
    const clientCols = db.prepare('PRAGMA table_info(api_clients)').all().map(c=>c.name);
    if (!clientCols.includes('approval_request_id')) db.exec('ALTER TABLE api_clients ADD COLUMN approval_request_id TEXT');
    if (!clientCols.includes('last_used_at')) db.exec('ALTER TABLE api_clients ADD COLUMN last_used_at TEXT');
    const documentCols=db.prepare('PRAGMA table_info(verification_documents)').all().map(c=>c.name);
    if(documentCols.length&&!documentCols.includes('wrapped_key'))db.exec('ALTER TABLE verification_documents ADD COLUMN wrapped_key TEXT');
    db.exec(`
      CREATE TABLE IF NOT EXISTS verification_documents (
        id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES verification_requests(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id), document_type TEXT NOT NULL,
        original_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL,
        storage_name TEXT NOT NULL UNIQUE, wrapped_key TEXT, sha256 TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS api_integration_requests (
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organisations(id), requester_id TEXT NOT NULL REFERENCES users(id),
        purpose TEXT NOT NULL, expected_usage TEXT NOT NULL, systems TEXT NOT NULL, additional_info TEXT NOT NULL DEFAULT '',
        requested_scopes_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending Review'
          CHECK(status IN ('Pending Review','Under Review','Approved','Rejected','Additional Information Required')),
        approved_scopes_json TEXT NOT NULL DEFAULT '[]', rate_limit_per_min INTEGER, usage_restrictions TEXT NOT NULL DEFAULT '',
        reviewer_id TEXT REFERENCES users(id), review_reason TEXT, reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS developer_api_keys (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, key_prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Active','Revoked')),
        created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS developer_api_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,key_id TEXT NOT NULL REFERENCES developer_api_keys(id),
        method TEXT NOT NULL,path TEXT NOT NULL,status_code INTEGER NOT NULL,created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_settings (
        key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_by TEXT REFERENCES users(id),updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_sessions (
        jti TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,created_at TEXT NOT NULL,revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_verification_documents_request ON verification_documents(request_id);
      CREATE INDEX IF NOT EXISTS idx_api_integration_org ON api_integration_requests(org_id,status);
    `);
    const configuredRetention=Number(process.env.DHAARI_DOCUMENT_RETENTION_DAYS||365),initialRetention=Number.isInteger(configuredRetention)&&configuredRetention>=30&&configuredRetention<=3650?configuredRetention:365;
    db.prepare("INSERT OR IGNORE INTO admin_settings(key,value,updated_at) VALUES('document_retention_days',?,?)").run(String(initialRetention),new Date().toISOString());
    db.prepare("UPDATE users SET admin_level='admin' WHERE role='admin'").run();
    db.prepare('UPDATE verification_requests SET reviewer_id=NULL WHERE reviewer_id=?').run('USR-ADM-001');
    db.prepare("DELETE FROM users WHERE id='USR-ADM-001' AND role='admin'").run();
    db.prepare("UPDATE api_clients SET status='Revoked'").run();
    db.prepare('INSERT INTO migrations(name,applied_at) VALUES(?,?)').run('003_admin_verification_api',new Date().toISOString());
  }
  const verificationDocColumns=db.prepare('PRAGMA table_info(verification_documents)').all().map(c=>c.name);
  if(verificationDocColumns.length&&!verificationDocColumns.includes('wrapped_key'))db.exec('ALTER TABLE verification_documents ADD COLUMN wrapped_key TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS admin_sessions(jti TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at TEXT NOT NULL,created_at TEXT NOT NULL,revoked_at TEXT);`);

  // 004: granular administrator permissions + maker–checker approvals.
  const adminUserColumns = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!adminUserColumns.includes('admin_permissions')) db.exec("ALTER TABLE users ADD COLUMN admin_permissions TEXT NOT NULL DEFAULT '[]'");
  require('../lib/admin-approvals').ensureTable(db);
  if (!db.prepare('SELECT 1 FROM migrations WHERE name=?').get('004_admin_permissions')) {
    // Existing ordinary administrators keep every operational permission they had before
    // this release; the platform owner can narrow them from the Admin Workspace.
    const { ALL_PERMISSIONS } = require('../lib/admin-permissions');
    db.prepare("UPDATE users SET admin_permissions=? WHERE role='admin' AND admin_level='admin' AND admin_permissions='[]'").run(JSON.stringify(ALL_PERMISSIONS));
    const at = new Date().toISOString();
    const settings = db.prepare('INSERT OR IGNORE INTO admin_settings(key,value,updated_by,updated_at) VALUES(?,?,NULL,?)');
    settings.run('finance_approval_threshold_inr', '0', at);
    settings.run('verification_sla_hours', '48', at);
    db.prepare('INSERT INTO migrations(name,applied_at) VALUES(?,?)').run('004_admin_permissions', at);
  }

  function audit(actorId, actorRole, action, targetType, targetId, detail = '') {
    db.prepare(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(actorId || null, actorRole || null, action, targetType || null, targetId || null, String(detail || '').slice(0, 500), new Date().toISOString());
  }

  return { db, audit };
}

function seedDatabase(db) {
  const now = '2026-11-01T09:00:00.000Z';

  const insertOrg = db.prepare(
    'INSERT OR IGNORE INTO organisations (id, name, type, registration_number, state, district, verification_status, can_attest, subscription_tier, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertOrg.run('org-school', 'ZPHS Pedakakani', 'school', 'UDISE-281701001', 'Andhra Pradesh', 'Guntur', 'Verified', 1, 'institutional', now);
  insertOrg.run('org-training', 'Community Skills Network', 'training', 'NSDC-AP-2024-09', 'Andhra Pradesh', 'Guntur', 'Verified', 1, 'partner_standard', now);
  insertOrg.run('org-employer', 'Guntur Digital Services', 'employer', 'CIN-U72900AP2022', 'Andhra Pradesh', 'Guntur', 'Verified', 1, 'employer_pro', now);
  insertOrg.run('org-authority', 'Dhaari Demo Foundation', 'authority', 'TRUST-AP-001', 'Andhra Pradesh', 'Guntur', 'Verified', 0, 'free', now);
  insertOrg.run('org-bank', 'Demo Partner Bank', 'bank', 'RBI-DEMO-01', 'Andhra Pradesh', 'Guntur', 'Verified', 0, 'free', now);

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, role, org_id, student_id, name, mobile, email, password_hash, verified, verification_status, language, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertUser.run('USR-FAC-001', 'faculty', 'org-school', null, 'R. Madhavi', '9876500001', 'madhavi.teacher@dhaari.local', hashPassword('Teacher@1234'), 1, 'Verified', 'Telugu', now);
  insertUser.run('USR-STU-001', 'student', 'org-school', 'STU-AP-02418', 'Lakshmi Devi', '9876543210', 'lakshmi.demo@dhaari.local', hashPassword('Student@1234'), 1, 'Verified', 'Telugu', now);
  insertUser.run('USR-STU-002', 'student', 'org-school', 'STU-AP-02391', 'Suresh Kumar', '9876543211', 'suresh.demo@dhaari.local', hashPassword('Student@1234'), 1, 'Verified', 'Telugu', now);

  db.prepare(
    `INSERT OR IGNORE INTO verification_requests
     (id, user_id, org_id, role, status, identity_doc_ref, qualification_doc_ref, institution_name, subject_expertise, experience_years, verification_method, degree_verified, affiliation_verified, reviewer_id, review_reason, reviewed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('VER-0001', 'USR-FAC-001', 'org-school', 'faculty', 'Verified', 'DIGILOCKER-DEMO-ID-1', 'UNIV-DEGREE-BED-2018', 'ZPHS Pedakakani', 'Mathematics & Digital Skills', 8, 'manual_admin_review', 1, 1, null, 'Seeded demonstration faculty record', now, now);

  const insertStudent = db.prepare(
    `INSERT OR IGNORE INTO students
     (id, user_id, name, age, dob, gender, state, district, village, school_id, school_name, education_level, class_level, annual_income, income_range, category, marks, language, skills_json, confirmed_skills_json, interests_json, saved_careers_json, learning_progress_json, onboarding_complete, onboarding_step, consent_data, consent_guardian, consent_recorded_at, color, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertStudent.run(
    'STU-AP-02418', 'USR-STU-001', 'Lakshmi Devi', 16, '2010-04-12', 'Female',
    'Andhra Pradesh', 'Guntur', 'Pedakakani', 'org-school', 'ZPHS Pedakakani', 'Class 10', 10,
    120000, '₹1,00,000 – ₹2,50,000', 'OBC', 82, 'Telugu',
    JSON.stringify(['Phone and electronics repair', 'Bookkeeping', 'Communication']),
    JSON.stringify([{ id: 'electronics-repair', label: 'Phone and electronics repair', proficiency: 'Intermediate', confidence: 0.92, evidence: 'Fixes phones and chargers', confirmed: true }]),
    JSON.stringify(['Mobile repair', 'Small business']),
    JSON.stringify(['7421', '5221']), JSON.stringify({ '7421': [0] }),
    1, 4, 1, 1, now, 'peach', now
  );
  insertStudent.run(
    'STU-AP-02391', 'USR-STU-002', 'Suresh Kumar', 18, '2008-02-05', 'Male',
    'Andhra Pradesh', 'Palnadu', 'Narasaraopet', 'org-school', 'ZPHS Pedakakani', 'Class 11 / Inter', 11,
    90000, 'Below ₹1,00,000', 'SC', 68, 'Telugu',
    JSON.stringify(['Electrical wiring', 'Computer and internet use']),
    JSON.stringify([{ id: 'electrical-wiring', label: 'Electrical wiring', proficiency: 'Intermediate', confidence: 0.9, evidence: 'Repairs household fans and switches', confirmed: true }]),
    JSON.stringify(['Electrical work', 'Computers']),
    JSON.stringify(['7411']), JSON.stringify({}),
    1, 4, 1, 0, now, 'mint', now
  );

  // Seed initial verified mentorship (same school)
  db.prepare(
    'INSERT OR IGNORE INTO mentorships (id, faculty_user_id, student_id, condition_type, status, school_verified, guardian_consent, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('MNT-0001', 'USR-FAC-001', 'STU-AP-02418', 'same_school', 'Active', 1, 1, 'Assigned via ZPHS Pedakakani class roster', now, now);

  const insertScheme = db.prepare(
    `INSERT OR IGNORE INTO schemes
     (id, title, department, type, amount, start_date, deadline, location, description, rules_json, required_documents_json, official_url, source_name, source_connector, last_synced_at, last_verified_at, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertScheme.run(
    'opp-01', 'AP Skill Starter Grant (Demo)', 'Dhaari Demo Foundation', 'Skill grant', 10000, '2026-10-01', '2026-12-15', 'Andhra Pradesh',
    'A starter grant to help rural learners begin an accredited vocational course.',
    JSON.stringify({ minAge: 15, maxAge: 22, maxIncome: 250000, state: 'Andhra Pradesh' }),
    JSON.stringify(['Aadhaar or School ID', 'Income Certificate', 'Bank Passbook']),
    'https://scholarships.gov.in/', 'Admin Verified Catalogue (Demo)', 'admin_catalogue', now, now, 1
  );
  insertScheme.run(
    'opp-02', 'Girls in Trades Scholarship (Demo)', 'Dhaari Demo Foundation', 'Scholarship', 15000, '2026-10-01', '2026-11-30', 'Andhra Pradesh',
    'Support for young women pursuing a recognised technical or vocational pathway.',
    JSON.stringify({ minAge: 15, maxAge: 22, maxIncome: 300000, gender: 'Female', state: 'Andhra Pradesh' }),
    JSON.stringify(['Aadhaar or School ID', 'Class 9/10 Marks Memo', 'Income Certificate']),
    'https://myscheme.gov.in/', 'Admin Verified Catalogue (Demo)', 'admin_catalogue', now, now, 1
  );
  insertScheme.run(
    'opp-03', 'Rural Digital Apprenticeship (Demo)', 'Community Skills Network', 'Apprenticeship', 12000, '2026-10-15', '2027-01-20', 'Andhra Pradesh',
    'A paid, mentored introduction to device support and digital services.',
    JSON.stringify({ minAge: 16, maxAge: 24, minClass: 10, state: 'Andhra Pradesh' }),
    JSON.stringify(['Class 10 Pass Certificate', 'Aadhaar ID', 'Passport Photo']),
    'https://www.apprenticeshipindia.gov.in/', 'Admin Verified Catalogue (Demo)', 'admin_catalogue', now, now, 1
  );
  insertScheme.run(
    'opp-05', 'SC/OBC Post-Matric Skill Stipend (Demo)', 'State Welfare Demo Cell', 'Scholarship', 18000, '2026-10-10', '2026-12-28', 'Andhra Pradesh',
    'Monthly stipend support for SC, ST, and OBC learners entering Class 11 or ITI.',
    JSON.stringify({ minAge: 15, maxAge: 24, minClass: 10, maxIncome: 250000, categories: ['SC', 'ST', 'OBC'], state: 'Andhra Pradesh' }),
    JSON.stringify(['Caste Certificate', 'Income Certificate', 'Bonafide School Letter']),
    'https://scholarships.gov.in/', 'Admin Verified Catalogue (Demo)', 'admin_catalogue', now, now, 1
  );

  // Seed credential & ledger
  const credPayload = { id: 'CRED-AP-0001', studentId: 'STU-AP-02418', holder: 'Lakshmi Devi', title: 'Class 10 marks record', issuerOrg: 'org-school', fields: { classLevel: 10, marks: 82, year: 2026 }, issued: '2026-10-12T10:30:00.000Z' };
  db.prepare(
    'INSERT OR IGNORE INTO credentials (id, student_id, holder, title, issuer_org, fields_json, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(credPayload.id, credPayload.studentId, credPayload.holder, credPayload.title, credPayload.issuerOrg, JSON.stringify(credPayload.fields), credPayload.issued);

  const chain = [];
  append(chain, { type: 'Consent recorded', subject: 'STU-AP-02418', detail: 'Profile shared with Dhaari Demo Foundation', status: 'Recorded', org: 'org-authority', payload: { studentId: 'STU-AP-02418', sharedWith: 'org-authority' }, date: '2026-10-09T08:15:00.000Z' });
  append(chain, { type: 'Credential issued', subject: 'STU-AP-02418', detail: 'Class 10 marks record · issuer: ZPHS Pedakakani', status: 'Verified', org: 'org-school', ref: 'CRED-AP-0001', payload: credPayload, date: credPayload.issued });

  const insertLedger = db.prepare(
    'INSERT OR IGNORE INTO ledger_entries (seq, id, type, subject, detail, status, date, ref, payload_hash, org, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const e of chain) {
    insertLedger.run(e.seq, e.id, e.type, e.subject, e.detail, e.status, e.date, e.ref, e.payloadHash, e.org, e.prevHash, e.hash);
  }
}

module.exports = { openDatabase };
