'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath=path.join(__dirname,'.env');
if(fs.existsSync(envPath)) for(const line of fs.readFileSync(envPath,'utf8').split(/\r?\n/)){
 const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
 if(m&&!Object.hasOwn(process.env,m[1]))process.env[m[1]]=m[2].replace(/^(['"])(.*)\1$/,'$2');
}

const { openDatabase } = require('./db/database');
const { append, verifyChain, payloadHash } = require('./lib/ledger');
const { eligible } = require('./lib/eligibility');
const { validateProfile } = require('./lib/validate');
const { loadGraph, extractSkills, discoverSkills, recommend } = require('./lib/skills');
const {
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  createRateLimiter,
  applySecurityHeaders
} = require('./lib/security');
const {
  isSmsConfigured,
  isEmailConfigured,
  normalizeMobile,
  normalizeEmail,
  generateOtp,
  signToken,
  verifyToken
} = require('./lib/auth');
const {
  getVerificationIntegrations,
  submitVerification,
  listVerifications,
  decideVerification
} = require('./lib/verification');
const {
  isVerifiedFacultyWithDegree,
  uploadLectureVideo,
  listVideos,
  moderateVideo,
  reportVideo
} = require('./lib/videos');
const {
  requestMentorship,
  respondMentorship,
  revokeMentorship,
  listMentorshipsForUser,
  isActivelyMentoring
} = require('./lib/mentorship');
const { getConnectorStatuses, addAdminVerifiedScheme } = require('./lib/connectors');
const { createApiClient, revokeApiClient, authenticateApiKey, authenticateDeveloperApiKey, createIntegrationRequest, listIntegrationRequests, decideIntegrationRequest } = require('./lib/org-api');
const {billingSummary,beginSubscription,createMarketplaceOrder,listMarketplaceOrders,decideDemoPayment,markPayoutPaid,updateRefund,adminRevenue,listPlans}=require('./lib/billing');
const {storeDocument,readDocument,deleteDocument,MAX_DOCUMENT_BYTES,encryptSensitiveString}=require('./lib/secure-documents');
const {ALLOWED_SCOPES}=require('./lib/org-api');
const {gatewayStatus}=require('./lib/payment-gateways');
const {permissionsOf,hasPermission,normalizePermissions,DEFAULT_NEW_ADMIN_PERMISSIONS,catalogue:permissionCatalogue}=require('./lib/admin-permissions');
const {requestOrExecute,listApprovals,decideApproval,cancelApproval,financeThreshold}=require('./lib/admin-approvals');
const { getNeo4jStatus } = require('./lib/neo4j');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DAY = 24 * 60 * 60 * 1000;
const APP_STATUSES = [
  'Saved', 'Preparing Documents', 'Ready to Apply', 'Applied',
  'Under Review', 'Approved', 'Rejected', 'Benefit Received'
];

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

const claimSeal = c => ({ id: c.id, schemeId: c.scheme_id, studentId: c.student_id, amount: c.amount, date: c.created_at });
const credentialSeal = c => ({
  id: c.id, studentId: c.student_id, holder: c.holder, title: c.title,
  issuerOrg: c.issuer_org, fields: JSON.parse(c.fields_json), issued: c.issued_at
});

function rowToStudent(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    age: row.age,
    dob: row.dob,
    gender: row.gender,
    state: row.state,
    district: row.district,
    village: row.village,
    schoolId: row.school_id,
    school: row.school_name,
    educationLevel: row.education_level,
    classLevel: row.class_level,
    annualIncome: row.annual_income,
    incomeRange: row.income_range,
    category: row.category,
    marks: row.marks,
    language: row.language,
    skills: JSON.parse(row.skills_json || '[]'),
    confirmedSkills: JSON.parse(row.confirmed_skills_json || '[]'),
    interests: JSON.parse(row.interests_json || '[]'),
    savedCareers: JSON.parse(row.saved_careers_json || '[]'),
    learningProgress: JSON.parse(row.learning_progress_json || '{}'),
    onboardingComplete: !!row.onboarding_complete,
    onboardingStep: row.onboarding_step,
    consent: { dataSharing: !!row.consent_data, guardianConsent: !!row.consent_guardian, recordedAt: row.consent_recorded_at },
    color: row.color,
    updatedAt: row.updated_at
  };
}

function rowToScheme(row) {
  return {
    id: row.id,
    title: row.title,
    org: row.department,
    department: row.department,
    type: row.type,
    amount: row.amount,
    startDate: row.start_date,
    deadline: row.deadline,
    location: row.location,
    description: row.description,
    rules: JSON.parse(row.rules_json || '{}'),
    requiredDocuments: JSON.parse(row.required_documents_json || '[]'),
    officialUrl: row.official_url,
    sourceName: row.source_name,
    sourceConnector: row.source_connector,
    lastSyncedAt: row.last_synced_at,
    lastVerified: row.last_verified_at,
    isDemo: !!row.is_demo
  };
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    role: u.role,
    adminLevel: u.role==='admin' ? (u.admin_level||'admin') : undefined,
    adminPermissions: u.role==='admin' ? permissionsOf(u) : undefined,
    orgId: u.org_id || null,
    orgAdmin: !!u.org_admin,
    studentId: u.student_id || null,
    name: u.name,
    mobile: u.mobile || null,
    email: u.email || null,
    verified: !!u.verified,
    verificationStatus: u.verification_status,
    language: u.language || 'English'
  };
}

const WRITABLE_ROOT = process.env.VERCEL ? '/tmp/dhaari' : ROOT;

function createApp({
  dbPath = process.env.DHAARI_DATABASE_PATH || path.join(WRITABLE_ROOT, 'data', 'dhaari_v3.sqlite'),
  storePath,
  graphPath = path.join(ROOT, 'data', 'skill-graph.json'),
  uploadDir = process.env.DHAARI_VIDEO_UPLOAD_DIR || path.join(WRITABLE_ROOT, 'uploads', 'videos'),
  privateDocumentDir = process.env.DHAARI_PRIVATE_DOCUMENT_DIR || path.join(WRITABLE_ROOT, 'data', 'private-documents'),
  now = () => Date.now()
} = {}) {
  // Backwards-compatible isolated test harnesses used storePath before the V3 SQLite API.
  if (storePath && dbPath === path.join(ROOT, 'data', 'dhaari_v3.sqlite')) dbPath = path.join(path.dirname(storePath), 'dhaari_v3.sqlite');
  const { db, audit } = openDatabase(dbPath);
  if (process.env.DHAARI_OWNER_EMAIL && process.env.DHAARI_OWNER_PASSWORD) {
    const ownerExists = db.prepare("SELECT 1 FROM users WHERE role='admin' AND admin_level='superadmin' LIMIT 1").get();
    if (!ownerExists) {
      const ownerEmail = String(process.env.DHAARI_OWNER_EMAIL).trim().toLowerCase();
      const ownerName = String(process.env.DHAARI_OWNER_NAME || 'Platform Owner').trim();
      const ownerId = `USR-OWNER-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      db.prepare(`INSERT INTO users(id,role,admin_level,name,mobile,email,password_hash,verified,verification_status,language,created_at)
        VALUES(?,'admin','superadmin',?,NULL,?,?,1,'Verified','English',?)`).run(
        ownerId, ownerName, ownerEmail, hashPassword(process.env.DHAARI_OWNER_PASSWORD), new Date(now()).toISOString()
      );
      audit(ownerId, 'superadmin', 'SUPERADMIN_BOOTSTRAPPED', 'user', ownerId, 'Auto-bootstrapped from environment variables');
    }
  }
  const graph = loadGraph(JSON.parse(fs.readFileSync(graphPath, 'utf8')));
  const pendingOtps = new Map();
  const revokedTokens = new Set();
  const checkRate = createRateLimiter();

  const retentionSetting=db.prepare("SELECT value FROM admin_settings WHERE key='document_retention_days'").get();
  const retentionDays=Math.max(30,Math.min(3650,Number(retentionSetting?.value||process.env.DHAARI_DOCUMENT_RETENTION_DAYS||365)));
  const cutoff=new Date(now()-retentionDays*24*60*60*1000).toISOString();
  const expiredDocs=db.prepare('SELECT id,storage_name FROM verification_documents WHERE deleted_at IS NULL AND created_at<?').all(cutoff);
  for(const doc of expiredDocs){deleteDocument(privateDocumentDir,doc.storage_name);db.prepare('UPDATE verification_documents SET deleted_at=?,wrapped_key=NULL WHERE id=?').run(new Date(now()).toISOString(),doc.id);}
  if(expiredDocs.length)audit(null,'system','VERIFICATION_DOCUMENT_RETENTION_PURGE','verification_document',null,`Deleted ${expiredDocs.length} expired documents; retention=${retentionDays} days`);

  function loadChain() {
    return db.prepare('SELECT * FROM ledger_entries ORDER BY seq ASC').all().map(r => ({
      seq: r.seq, id: r.id, type: r.type, subject: r.subject, detail: r.detail,
      status: r.status, date: r.date, ref: r.ref, payloadHash: r.payload_hash,
      org: r.org, prevHash: r.prev_hash, hash: r.hash
    }));
  }

  function appendLedger(entryData) {
    const chain = loadChain();
    const entry = append(chain, entryData);
    db.prepare(
      'INSERT INTO ledger_entries (seq, id, type, subject, detail, status, date, ref, payload_hash, org, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(entry.seq, entry.id, entry.type, entry.subject, entry.detail, entry.status, entry.date, entry.ref, entry.payloadHash, entry.org, entry.prevHash, entry.hash);
    return entry;
  }

  function requireAuth(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) throw new HttpError(401, 'Authentication required. Please sign in.');
    const payload = verifyToken(token, revokedTokens);
    if (!payload) throw new HttpError(401, 'Session expired or invalid. Please sign in again.');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    if (!user) throw new HttpError(401, 'Account not found.');
    if ((user.role==='admin') !== (payload.adminSession===true) || (user.role==='admin' && !['admin','superadmin'].includes(user.admin_level))) throw new HttpError(401,'Administrator session is invalid. Please sign in again.');
    if(payload.adminSession){const session=db.prepare('SELECT 1 FROM admin_sessions WHERE jti=? AND user_id=? AND revoked_at IS NULL AND expires_at>?').get(payload.jti,user.id,new Date(now()).toISOString());if(!session)throw new HttpError(401,'Administrator session expired or revoked. Please sign in again.');}
    return { user, tokenPayload: payload };
  }

  function requireAdmin(req){const auth=requireAuth(req);if(auth.user.role!=='admin'||!['admin','superadmin'].includes(auth.user.admin_level))throw new HttpError(403,'Administrator access required.');return auth;}
  function requireSuperAdmin(req){const auth=requireAdmin(req);if(auth.user.admin_level!=='superadmin')throw new HttpError(403,'Platform-owner access required.');return auth;}
  function requirePermission(req,permission){const auth=requireAdmin(req);if(!hasPermission(auth.user,permission))throw new HttpError(403,`Administrator permission "${permission}" is required.`);return auth;}
  function adminSetting(key,fallback){const row=db.prepare('SELECT value FROM admin_settings WHERE key=?').get(key);return row?row.value:fallback;}

  function assertStudentAccess(auth, targetStudentId) {
    const u = auth.user;
    if (u.role === 'admin') return;
    if (u.role === 'student') {
      if (u.student_id !== targetStudentId) throw new HttpError(403, 'Students can only access their own profile.');
      return;
    }
    if (u.role === 'faculty') {
      if (!isActivelyMentoring(db, u.id, targetStudentId)) {
        throw new HttpError(403, 'Faculty can only access students they are actively mentoring.');
      }
      return;
    }
    throw new HttpError(403, 'Not authorised to access student profile.');
  }

  function findStudentRow(id) {
    const row = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'Student not found.');
    return row;
  }

  function profileCompleteness(s) {
    const fields = ['name', 'age', 'gender', 'district', 'classLevel', 'annualIncome', 'category', 'marks', 'skills', 'interests'];
    const filled = fields.filter(f => Array.isArray(s[f]) ? s[f].length : s[f] !== null && s[f] !== undefined && s[f] !== '').length;
    return Math.round((filled / fields.length) * 100);
  }

  function issueOtp(key, mode) {
    const code = generateOtp();
    pendingOtps.set(key, { code, attempts: 0, expiresAt: now() + 10 * 60 * 1000 });
    // No delivery adapters are implemented in this project yet. Never imply a provider sent a code.
    return { demoMode: true, demoCode: code, channel: mode };
  }

  function verifyOtp(key, code) {
    const rec = pendingOtps.get(key);
    if (!rec || rec.expiresAt < now()) throw new HttpError(422, 'Verification code expired. Please request a new code.');
    rec.attempts += 1;
    if (rec.attempts > 5) {
      pendingOtps.delete(key);
      throw new HttpError(429, 'Too many incorrect verification attempts. Please request a new code.');
    }
    if (String(code || '').trim() !== rec.code) throw new HttpError(422, 'Incorrect verification code.');
    pendingOtps.delete(key);
  }

  function findUserByIdentifier(identifier) {
    const mobile = normalizeMobile(identifier);
    const email = normalizeEmail(identifier);
    if (mobile) return { user: db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile), key: `mobile:${mobile}`, mode: 'mobile', normalized: mobile };
    if (email) return { user: db.prepare('SELECT * FROM users WHERE email = ?').get(email), key: `email:${email}`, mode: 'email', normalized: email };
    return { user: null, key: null, mode: null, normalized: null };
  }

  function registerUser(input, clientIp) {
    const rate = checkRate(`reg:${clientIp}`, 15, 60 * 1000);
    if (!rate.allowed) throw new HttpError(429, 'Too many registration attempts. Please wait a minute.');

    const role = input.role || 'student';
    if (role === 'admin') throw new HttpError(403, 'Administrator accounts cannot be self-registered.');
    if (!['student', 'faculty', 'school', 'ngo', 'employer'].includes(role)) {
      throw new HttpError(422, 'Invalid account role.');
    }

    const mode = input.mode === 'email' ? 'email' : 'mobile';
    const name = String(input.name || '').trim();
    if (!name || name.length > 60) throw new HttpError(422, 'Name is required (up to 60 characters).');

    const pwError = validatePasswordStrength(input.password);
    if (pwError) throw new HttpError(422, pwError);

    const normalized = mode === 'mobile' ? normalizeMobile(input.identifier) : normalizeEmail(input.identifier);
    if (!normalized) throw new HttpError(422, mode === 'mobile' ? 'Enter a valid 10-digit Indian mobile number.' : 'Enter a valid email address.');

    const existing = mode === 'mobile'
      ? db.prepare('SELECT 1 FROM users WHERE mobile = ?').get(normalized)
      : db.prepare('SELECT 1 FROM users WHERE email = ?').get(normalized);
    if (existing) throw new HttpError(409, 'An account with this contact already exists.');

    const userId = `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const ts = new Date(now()).toISOString();
    const verificationStatus = 'Pending';
    let studentId = null;
    let orgId = null;

    db.exec('BEGIN IMMEDIATE');
    try {
    if (role === 'student') {
      studentId = `STU-IN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    } else if (['school', 'ngo', 'employer'].includes(role)) {
      orgId = `ORG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO organisations (id, name, type, state, district, verification_status, can_attest, created_at)
         VALUES (?, ?, ?, ?, ?, 'Pending', 0, ?)`
      ).run(orgId, String(input.orgName || name).slice(0, 80), role, String(input.state || ''), String(input.district || ''), ts);
    } else if (role === 'faculty') {
      const schoolName = String(input.orgName || '').trim().slice(0, 80);
      const school = schoolName && db.prepare("SELECT id FROM organisations WHERE type='school' AND lower(name)=lower(?) ORDER BY CASE verification_status WHEN 'Verified' THEN 0 ELSE 1 END LIMIT 1").get(schoolName);
      if (school) orgId = school.id;
    }

    db.prepare(
      `INSERT INTO users (id, role, org_id, org_admin, student_id, name, mobile, email, password_hash, verified, verification_status, language, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(
      userId, role, orgId, orgId ? 1 : 0, studentId, name,
      mode === 'mobile' ? normalized : null,
      mode === 'email' ? normalized : null,
      hashPassword(input.password), verificationStatus, input.language || 'English', ts
    );

    if (studentId) {
      db.prepare(
        `INSERT INTO students (id, user_id, name, language, onboarding_complete, onboarding_step, updated_at)
         VALUES (?, ?, ?, ?, 0, 1, ?)`
      ).run(studentId, userId, name, input.language || 'English', ts);
    }
    db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    audit(userId, role, 'USER_REGISTERED', 'user', userId, `Role=${role}; verificationStatus=${verificationStatus}`);
    const ver = issueOtp(`${mode}:${normalized}`, mode);
    return { ok: true, identifier: normalized, mode, verificationStatus, ...ver };
  }

  function verifyAccount(input) {
    const { user, key } = findUserByIdentifier(input.identifier);
    if (!user) throw new HttpError(404, 'Account not found.');
    verifyOtp(key, input.code);
    db.prepare('UPDATE users SET verified = 1 WHERE id = ?').run(user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const token = signToken({ sub: updated.id, role: updated.role, studentId: updated.student_id });
    return { ok: true, token, user: publicUser(updated) };
  }

  function loginUser(input, clientIp, adminOnly=false) {
    const rate = checkRate(`${adminOnly?'admin-login':'login'}:${clientIp}`, adminOnly?8:20, 60 * 1000);
    if (!rate.allowed) throw new HttpError(429, 'Too many sign-in attempts. Please wait a minute.');

    const { user, key, mode } = findUserByIdentifier(input.identifier);
    if (!user || (adminOnly ? user.role!=='admin'||!['admin','superadmin'].includes(user.admin_level) : user.role==='admin')) throw new HttpError(401, 'Invalid credentials.');
    if(adminOnly&&(input.requestOtp||input.otp))throw new HttpError(400,'Administrator sign-in requires a password and administrator authentication entry.');

    if (input.requestOtp) {
      const ver = issueOtp(key, mode);
      return { ok: true, otpSent: true, ...ver };
    }
    if (input.otp) {
      verifyOtp(key, input.otp);
      db.prepare('UPDATE users SET verified = 1 WHERE id = ?').run(user.id);
      const token = signToken({ sub: user.id, role: user.role, studentId: user.student_id,adminSession:user.role==='admin',adminLevel:user.admin_level },undefined,adminOnly?2*60*60*1000:7*24*60*60*1000);
      audit(user.id, user.role, 'USER_LOGIN_OTP', 'user', user.id, 'Signed in with OTP');
      return { ok: true, token, user: publicUser(user) };
    }

    if (!verifyPassword(input.password || '', user.password_hash)) {
      throw new HttpError(401, 'Invalid credentials.');
    }
    if (!user.verified) {
      const ver = issueOtp(key, mode);
      return { ok: false, requiresVerification: true, ...ver, error: 'Please verify your contact first.' };
    }
    const token = signToken({ sub: user.id, role: user.role, studentId: user.student_id,adminSession:user.role==='admin',adminLevel:user.admin_level },undefined,adminOnly?2*60*60*1000:7*24*60*60*1000);
    if(adminOnly){const sessionPayload=verifyToken(token,revokedTokens);const createdAt=new Date(now()).toISOString();db.prepare('INSERT INTO admin_sessions(jti,user_id,expires_at,created_at) VALUES(?,?,?,?)').run(sessionPayload.jti,user.id,new Date(sessionPayload.exp).toISOString(),createdAt);db.prepare('DELETE FROM admin_sessions WHERE expires_at<?').run(new Date(now()-30*24*60*60*1000).toISOString());}
    audit(user.id, user.role, 'USER_LOGIN', 'user', user.id, 'Signed in with password');
    return { ok: true, token, user: publicUser(user) };
  }

  function recoverAccount(input) {
    const { user, key, mode } = findUserByIdentifier(input.identifier);
    if (!user) throw new HttpError(404, 'Account not found.');
    if(user.role==='admin')throw new HttpError(403,'Administrator password recovery must use the platform-owner recovery procedure.');
    if (!input.code) {
      const ver = issueOtp(`recover:${key}`, mode);
      return { ok: true, step: 'code_sent', ...ver };
    }
    verifyOtp(`recover:${key}`, input.code);
    const pwError = validatePasswordStrength(input.newPassword);
    if (pwError) throw new HttpError(422, pwError);
    db.prepare('UPDATE users SET password_hash = ?, verified = 1 WHERE id = ?').run(hashPassword(input.newPassword), user.id);
    audit(user.id, user.role, 'PASSWORD_RECOVERED', 'user', user.id, 'Password reset');
    return { ok: true, message: 'Password updated. You can now sign in.' };
  }

  function bootstrap(auth, requestedStudentId) {
    const u = auth.user;
    let student = null;
    if(requestedStudentId&&u.role==='student'&&requestedStudentId!==u.student_id)throw new HttpError(403,'Students can only access their own profile.');
    if (u.role === 'student') {
      student = rowToStudent(findStudentRow(u.student_id));
    } else if (u.role === 'faculty' && requestedStudentId) {
      assertStudentAccess(auth, requestedStudentId);
      student = rowToStudent(findStudentRow(requestedStudentId));
    } else if (u.role === 'admin' && requestedStudentId) {
      student = rowToStudent(findStudentRow(requestedStudentId));
    }

    const schemes = db.prepare('SELECT * FROM schemes ORDER BY deadline ASC').all().map(rowToScheme);
    const opportunities = student
      ? schemes.map(o => ({
          ...o,
          ...eligible(student, o),
          claimed: !!db.prepare('SELECT 1 FROM claims WHERE scheme_id = ? AND student_id = ?').get(o.id, student.id)
        }))
      : schemes;

    const claims = student ? db.prepare('SELECT * FROM claims WHERE student_id = ?').all(student.id).map(c => ({ ...c, attestations: JSON.parse(c.attestations_json) })) : [];
    const applications = student ? db.prepare('SELECT * FROM applications WHERE student_id = ?').all(student.id).map(a => ({ ...a, documentsChecked: JSON.parse(a.documents_checked_json) })) : [];
    const chain = loadChain();
    const ledger = student ? chain.filter(e => e.subject === student.id).reverse() : [];

    return {
      user: publicUser(u),
      profile: student,
      opportunities: opportunities.map(o=>({...o,legacyStatus:o.statusCode||o.status})),
      claims,
      applications,
      students: ['faculty','school','admin'].includes(u.role)
        ? (u.role==='admin'?db.prepare('SELECT * FROM students ORDER BY name').all():u.role==='school'?db.prepare('SELECT * FROM students WHERE school_id=? ORDER BY name').all(u.org_id):db.prepare(`SELECT s.* FROM students s JOIN mentorships m ON m.student_id=s.id WHERE m.faculty_user_id=? AND m.status='Active' ORDER BY s.name`).all(u.id)).map(rowToStudent)
        : [],
      facilitator: u.role === 'faculty' ? (()=>{const apps=db.prepare(`SELECT a.*,s.deadline FROM applications a JOIN schemes s ON s.id=a.scheme_id WHERE a.student_id IN (SELECT student_id FROM mentorships WHERE faculty_user_id=? AND status='Active')`).all(u.id);const due=apps.filter(a=>{const days=(new Date(a.deadline)-new Date(now()))/DAY;return days>=0&&days<=14;});return {students:db.prepare("SELECT COUNT(*) c FROM mentorships WHERE faculty_user_id=? AND status='Active'").get(u.id).c,needingAssistance:0,dueSoon:due.length,nextDeadline:due.sort((a,b)=>a.deadline.localeCompare(b.deadline))[0]||null};})():u.role==='admin'?(()=>{const apps=db.prepare(`SELECT a.*,s.deadline FROM applications a JOIN schemes s ON s.id=a.scheme_id`).all();const due=apps.filter(a=>{const days=(new Date(a.deadline)-new Date(now()))/DAY;return days>=0&&days<=14;});return {students:db.prepare('SELECT COUNT(*) c FROM students').get().c,needingAssistance:0,dueSoon:due.length,nextDeadline:due.sort((a,b)=>a.deadline.localeCompare(b.deadline))[0]||null};})():null,
      ledger,
      chain: verifyChain(chain),
      orgs: db.prepare('SELECT id, name, type, verification_status, can_attest FROM organisations').all(),
      careers: student ? recommend(graph, student) : [],
      mentorships: listMentorshipsForUser(db, u),
      videos: u.role === 'admin'
        ? listVideos(db,{includeAll:true})
        : u.role === 'faculty'
          ? db.prepare('SELECT v.*, u.name AS faculty_name FROM videos v JOIN users u ON u.id=v.faculty_user_id WHERE v.faculty_user_id=? ORDER BY v.created_at DESC').all(u.id)
          : listVideos(db,{includeAll:false}),
      connectors: getConnectorStatuses(),
      neo4j: getNeo4jStatus(),
      integrations: getVerificationIntegrations(),
      subscriptionPlans: [{id:'student_free',name:'Student Access',priceInr:0,note:'Always free for students'},...listPlans(db)],
      billing: u.org_id&&u.org_admin&&['employer','ngo','school'].includes(u.role)&&db.prepare("SELECT 1 FROM organisations WHERE id=? AND verification_status='Verified'").get(u.org_id)?billingSummary(db,u.org_id):null,
      summary: student ? {
        matched: opportunities.filter(o => o.eligible).length,
        potential: opportunities.filter(o => o.status === 'Potentially Eligible' || o.status === 'Insufficient Information').length,
        value: opportunities.filter(o => o.eligible && !o.claimed).reduce((a, o) => a + o.amount, 0),
        verified: ledger.filter(x => x.status === 'Verified').length,
        completeness: profileCompleteness(student)
      } : {}
    };
  }

  function body(req) {
    return new Promise((resolve, reject) => {
      let s = '';
    const limit = req.url.startsWith('/api/videos/upload') ? 70e6 : req.url.includes('/verification/') ? 45e6 : 5e6;
      req.on('data', c => { s += c; if (s.length > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); } });
      req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
      req.on('error', reject);
    });
  }

  function send(res, code, payload) {
    applySecurityHeaders(res);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  }

  const routes = {
    'GET /api/health': () => [200, { ok: true, version: '3.0.0', neo4j: getNeo4jStatus(), connectors: getConnectorStatuses() }],
    'POST /api/auth/register': async (req) => [201, registerUser(await body(req), req.socket.remoteAddress)],
    'POST /api/auth/verify': async (req) => [200, verifyAccount(await body(req))],
    'POST /api/auth/resend': async (req) => {
      const { user, key, mode, normalized } = findUserByIdentifier((await body(req)).identifier);
      if (!user) throw new HttpError(404, 'Account not found.');
      return [200, { ok: true, identifier: normalized, ...issueOtp(key, mode) }];
    },
    'POST /api/auth/login': async (req) => {
      const r = loginUser(await body(req), req.socket.remoteAddress);
      return [r.requiresVerification ? 403 : 200, r];
    },
    'POST /api/auth/admin/login': async (req) => [200,loginUser(await body(req),req.socket.remoteAddress,true)],
    'POST /api/auth/recover': async (req) => [200, recoverAccount(await body(req))],
    'POST /api/auth/logout': async (req) => {
      const auth = requireAuth(req);
      if (auth.tokenPayload.jti) revokedTokens.add(auth.tokenPayload.jti);
      if(auth.tokenPayload.adminSession)db.prepare('UPDATE admin_sessions SET revoked_at=? WHERE jti=?').run(new Date(now()).toISOString(),auth.tokenPayload.jti);
      return [200, { ok: true }];
    },
    'GET /api/auth/me': (req) => {
      const auth = requireAuth(req);
      const profile = auth.user.student_id ? rowToStudent(findStudentRow(auth.user.student_id)) : null;
      return [200, { user: publicUser(auth.user), profile }];
    },

    'GET /api/bootstrap': (req, url) => [200, bootstrap(requireAuth(req), url.searchParams.get('student'))],
    'GET /api/facilitator': req=>{const auth=requireAuth(req);if(!['faculty','school','admin'].includes(auth.user.role))throw new HttpError(403,'Facilitator access required.');const rows=auth.user.role==='admin'?db.prepare('SELECT * FROM students ORDER BY name').all():auth.user.role==='school'?db.prepare('SELECT * FROM students WHERE school_id=? ORDER BY name').all(auth.user.org_id):db.prepare(`SELECT s.* FROM students s JOIN mentorships m ON m.student_id=s.id WHERE m.faculty_user_id=? AND m.status='Active' ORDER BY s.name`).all(auth.user.id);return [200,{students:rows.map(rowToStudent)}];},
    'POST /api/skills/extract': async req=>{requireAuth(req);const input=await body(req);const ids=extractSkills(graph,String(input.text||''));const labels=ids.map(id=>graph.graph.skills.find(s=>s.id===id)?.label).filter(Boolean);return [200,{skills:labels,candidates:labels,followUpQuestions:[]}];},
    'POST /api/preferences': async req=>{
      const auth=requireAuth(req),input=await body(req);
      const supported=['English','Telugu','Hindi','Tamil','Kannada','Marathi','Malayalam','Urdu'];
      if(!supported.includes(input.language))throw new HttpError(422,'Unsupported language preference.');
      db.prepare('UPDATE users SET language=? WHERE id=?').run(input.language,auth.user.id);
      if(auth.user.student_id)db.prepare('UPDATE students SET language=?,updated_at=? WHERE id=?').run(input.language,new Date(now()).toISOString(),auth.user.student_id);
      return [200,{ok:true,language:input.language}];
    },
    'POST /api/students': async req=>{
      const auth=requireAuth(req),u=auth.user,input=await body(req);
      if(u.role!=='faculty'||u.verification_status!=='Verified'||!u.org_id)throw new HttpError(403,'Verified faculty with a school affiliation is required.');
      const name=String(input.name||'').trim(),age=Number(input.age),classLevel=Number(input.classLevel),district=String(input.district||'').trim();
      if(!name||name.length>60||!Number.isInteger(age)||age<10||age>35||!Number.isInteger(classLevel)||classLevel<1||classLevel>16||!district)throw new HttpError(422,'Enter a student name, age, completed class, and district.');
      const guardianConsent=age>=18||input.guardianConsent===true;
      if(!guardianConsent)throw new HttpError(422,'Guardian consent is required before adding a student under 18.');
      const org=db.prepare('SELECT verification_status,name FROM organisations WHERE id=?').get(u.org_id);
      if(!org||org.verification_status!=='Verified')throw new HttpError(403,'Verified school affiliation is required.');
      const ts=new Date(now()).toISOString(),studentId=`STU-IN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      db.prepare(`INSERT INTO students(id,name,age,gender,state,district,school_id,school_name,class_level,language,consent_guardian,consent_recorded_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(studentId,name,age,String(input.gender||'Prefer not to say'),String(input.state||''),district,u.org_id,org.name,classLevel,String(input.language||u.language||'English'),guardianConsent?1:0,ts,ts);
      const mentorId=`MNT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      db.prepare(`INSERT INTO mentorships(id,faculty_user_id,student_id,condition_type,status,school_verified,guardian_consent,notes,created_at,updated_at) VALUES(?,?,?,'same_school','Active',1,?,?,?,?)`).run(mentorId,u.id,studentId,guardianConsent?1:0,'Added to verified school roster by faculty',ts,ts);
      audit(u.id,u.role,'SCHOOL_STUDENT_ADDED','student',studentId,`School=${u.org_id}; guardianConsent=${guardianConsent}`);
      return [201,{ok:true,student:{id:studentId,name,age,district,classLevel}}];
    },

    'POST /api/profile': async (req, url) => {
      const auth = requireAuth(req);
      const input = await body(req);
      const targetId = url.searchParams.get('student') || input.studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      const existing = rowToStudent(findStudentRow(targetId));
      const { value, errors } = validateProfile(input, { partial: true });
      if (errors.length) throw new HttpError(422, 'Some profile details need fixing', errors);

      const ts = new Date(now()).toISOString();
      const merged = { ...existing, ...value };
      const cData = input.consent ? (input.consent.dataSharing ? 1 : 0) : (existing.consent.dataSharing ? 1 : 0);
      const cGuard = input.consent ? (input.consent.guardianConsent ? 1 : 0) : (existing.consent.guardianConsent ? 1 : 0);

      db.prepare(
        `UPDATE students SET name=?, age=?, dob=?, gender=?, state=?, district=?, village=?, school_name=?, education_level=?, class_level=?,
         annual_income=?, income_range=?, category=?, marks=?, language=?, skills_json=?, interests_json=?, onboarding_complete=?, onboarding_step=?,
         consent_data=?, consent_guardian=?, consent_recorded_at=?, updated_at=? WHERE id=?`
      ).run(
        merged.name, merged.age, merged.dob || '', merged.gender, merged.state || '', merged.district || '', merged.village || '',
        merged.school || '', merged.educationLevel || '', merged.classLevel, merged.annualIncome, merged.incomeRange || '',
        merged.category, merged.marks, merged.language, JSON.stringify(merged.skills || []), JSON.stringify(merged.interests || []),
        merged.onboardingComplete ? 1 : 0, merged.onboardingStep || 1, cData, cGuard, ts, ts, targetId
      );

      appendLedger({ type: 'Consent recorded', subject: targetId, detail: 'Student profile updated · consent recorded', status: 'Recorded', payload: { studentId: targetId, fields: Object.keys(value).sort(), at: ts } });
      return [200, { ok: true, profile: rowToStudent(findStudentRow(targetId)) }];
    },

    'GET /api/skills/catalog': async (req) => {
      requireAuth(req);
      const g = graph.graph;
      const skills = g.skills.map(sk => ({
        id: sk.id, label: sk.label, description: sk.description || '', category: sk.category || 'Other',
        careers: g.occupations.filter(o => o.skills.includes(sk.id)).map(o => ({ code: o.code, title: o.title }))
      }));
      return [200, { total: skills.length, categories: [...new Set(skills.map(x => x.category))], skills }];
    },
    'POST /api/skills/discover': async (req) => {
      requireAuth(req);
      return [200, discoverSkills(graph, await body(req))];
    },
    'POST /api/skills/confirm': async (req) => {
      const auth = requireAuth(req);
      const input = await body(req);
      const targetId = input.studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      if (!Array.isArray(input.confirmedSkills)) throw new HttpError(422, 'confirmedSkills must be an array.');
      const cleaned = input.confirmedSkills.filter(s => s && s.label && s.confirmed !== false).slice(0, 15);
      const labels = [...new Set(cleaned.map(s => String(s.label).trim()))];
      db.prepare('UPDATE students SET confirmed_skills_json = ?, skills_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(cleaned), JSON.stringify(labels), new Date(now()).toISOString(), targetId);
      return [200, { ok: true, profile: rowToStudent(findStudentRow(targetId)) }];
    },
    'POST /api/careers/save': async (req) => {
      const auth = requireAuth(req);
      const input = await body(req);
      const targetId = input.studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      const s = rowToStudent(findStudentRow(targetId));
      const set = new Set(s.savedCareers || []);
      if (input.saved === false) set.delete(input.careerCode);
      else set.add(input.careerCode);
      const arr = [...set];
      db.prepare('UPDATE students SET saved_careers_json = ? WHERE id = ?').run(JSON.stringify(arr), targetId);
      return [200, { savedCareers: arr }];
    },
    'POST /api/learning/progress': async (req) => {
      const auth = requireAuth(req);
      const input = await body(req);
      const targetId = input.studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      const s = rowToStudent(findStudentRow(targetId));
      const lp = s.learningProgress || {};
      const set = new Set(lp[input.careerCode] || []);
      if (input.completed) set.add(Number(input.stageIndex));
      else set.delete(Number(input.stageIndex));
      lp[input.careerCode] = [...set].sort((a, b) => a - b);
      db.prepare('UPDATE students SET learning_progress_json = ? WHERE id = ?').run(JSON.stringify(lp), targetId);
      return [200, { learningProgress: lp }];
    },

    'POST /api/applications': async (req) => {
      const auth = requireAuth(req);
      const input = await body(req);
      const targetId = input.studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      const scheme = db.prepare('SELECT * FROM schemes WHERE id = ?').get(input.opportunityId || input.schemeId);
      if (!scheme) throw new HttpError(404, 'Scheme not found.');
      const nextStatus = input.status || 'Saved';
      if (!APP_STATUSES.includes(nextStatus)) throw new HttpError(422, 'Invalid application status.');

      if (nextStatus === 'Approved' || nextStatus === 'Benefit Received') {
        const claim = db.prepare('SELECT * FROM claims WHERE student_id = ? AND scheme_id = ?').get(targetId, scheme.id);
        const att = claim ? JSON.parse(claim.attestations_json) : [];
        if (att.length < 2) throw new HttpError(422, 'Cannot mark Approved or Benefit Received without two verified organisation attestations.');
      }

      const ts = new Date(now()).toISOString();
      const existing = db.prepare('SELECT * FROM applications WHERE student_id = ? AND scheme_id = ?').get(targetId, scheme.id);
      if (!existing) {
        const id = `APP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        db.prepare(
          `INSERT INTO applications (id, student_id, scheme_id, scheme_title, official_url, status, documents_checked_json, notes, user_reported, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(id, targetId, scheme.id, scheme.title, scheme.official_url, nextStatus, JSON.stringify(input.documentsChecked || []), String(input.notes || '').slice(0, 300), ts, ts);
      } else {
        db.prepare(
          'UPDATE applications SET status = ?, documents_checked_json = ?, notes = ?, updated_at = ? WHERE id = ?'
        ).run(nextStatus, JSON.stringify(input.documentsChecked || JSON.parse(existing.documents_checked_json)), String(input.notes ?? existing.notes).slice(0, 300), ts, existing.id);
      }
      return [200, { ok: true, application: db.prepare('SELECT * FROM applications WHERE student_id = ? AND scheme_id = ?').get(targetId, scheme.id) }];
    },

    'POST /api/claims': async (req) => {
      const auth = requireAuth(req);
      const { studentId, opportunityId } = await body(req);
      const targetId = studentId || auth.user.student_id;
      assertStudentAccess(auth, targetId);
      const student = rowToStudent(findStudentRow(targetId));
      const schemeRow = db.prepare('SELECT * FROM schemes WHERE id = ?').get(opportunityId);
      if (!schemeRow) { if(String(opportunityId||'').startsWith('opp-'))throw new HttpError(422,'Opportunity is not eligible or unavailable.'); throw new HttpError(404, 'Opportunity not found.'); }
      const scheme = rowToScheme(schemeRow);
      const resElig = eligible(student, scheme);
      if (!resElig.eligible) throw new HttpError(422, 'Not eligible yet', resElig.reasons.map(r => ({ field: 'eligibility', issue: r })));
      if (db.prepare('SELECT 1 FROM claims WHERE scheme_id = ? AND student_id = ?').get(scheme.id, targetId)) {
        throw new HttpError(409, 'This entitlement has already been claimed.');
      }
      const id = `ENT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const ts = new Date(now()).toISOString();
      db.prepare('INSERT INTO claims (id, scheme_id, scheme_title, student_id, student_name, amount, status, attestations_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, scheme.id, scheme.title, targetId, student.name, scheme.amount, 'Application started', '[]', ts);
      const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(id);
      appendLedger({ type: 'Entitlement created', subject: targetId, detail: `${scheme.title} · ₹${scheme.amount.toLocaleString('en-IN')} · single-use`, status: 'Verified', ref: id, org: 'org-authority', payload: claimSeal(claim) });
      return [201, { ok: true, claim }];
    },

    'POST /api/milestone': async (req) => {
      const auth = requireAuth(req);
      if (!['admin', 'faculty', 'school', 'ngo', 'employer'].includes(auth.user.role) || auth.user.verification_status !== 'Verified') {
        throw new HttpError(403, 'Only authenticated and verified organisations can attest milestones.');
      }
      const { claimId } = await body(req);
      const orgId = auth.user.org_id;
      if (!orgId) throw new HttpError(403, 'No organisation linked to your account.');
      const org = db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId);
      if (!org || !org.can_attest) throw new HttpError(403, 'Your organisation is not authorised to attest milestones.');
      const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(claimId);
      if (!claim) throw new HttpError(404, 'Entitlement not found.');
      const attestations = JSON.parse(claim.attestations_json || '[]');
      if (attestations.some(a => a.orgId === orgId)) throw new HttpError(409, 'Your organisation has already attested this milestone.');
      if (attestations.length >= 2) throw new HttpError(409, 'Milestone already verified.');

      const ts = new Date(now()).toISOString();
      attestations.push({ orgId, org: org.name, date: ts });
      const verified = attestations.length >= 2;
      const status = verified ? 'Milestone verified · release approved' : 'Awaiting second attestation';
      db.prepare('UPDATE claims SET attestations_json = ?, status = ? WHERE id = ?').run(JSON.stringify(attestations), status, claimId);
      appendLedger({ type: 'Milestone attested', subject: claim.student_id, detail: `${claim.scheme_title} · attested by ${org.name}`, status: verified ? 'Verified' : 'Recorded', ref: claimId, org: orgId, payload: { claimId, orgId, date: ts } });
      audit(auth.user.id, auth.user.role, 'MILESTONE_ATTESTED', 'claim', claimId, `Org=${orgId}`);
      return [200, { ok: true, claim: { ...claim, attestations, status } }];
    },

    'POST /api/credentials/revoke': async (req) => {
      const auth = requireAuth(req);
      if (auth.user.role !== 'admin' && auth.user.verification_status !== 'Verified') {
        throw new HttpError(403, 'Only verified issuing organisations or administrators can revoke credentials.');
      }
      if (auth.user.role === 'admin' && !hasPermission(auth.user, 'credentials')) throw new HttpError(403, 'Administrator permission "credentials" is required.');
      const { credentialId, reason } = await body(req);
      const cred = db.prepare('SELECT * FROM credentials WHERE id = ?').get(credentialId);
      if (!cred) throw new HttpError(404, 'Credential not found.');
      if (auth.user.role !== 'admin' && auth.user.org_id !== cred.issuer_org) {
        throw new HttpError(403, 'Only the issuing organisation or an administrator can revoke this credential.');
      }
      if (cred.revoked) throw new HttpError(409, 'Credential is already revoked.');
      const ts = new Date(now()).toISOString();
      db.prepare('UPDATE credentials SET revoked = 1, revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE id = ?')
        .run(ts, auth.user.id, String(reason || 'Revoked').slice(0, 120), credentialId);
      appendLedger({ type: 'Credential revoked', subject: cred.student_id, detail: `${cred.title} revoked`, status: 'Recorded', ref: cred.id, org: auth.user.org_id || 'org-authority', payload: { credentialId: cred.id, at: ts } });
      audit(auth.user.id, auth.user.role, 'CREDENTIAL_REVOKED', 'credential', credentialId, reason);
      return [200, { ok: true, credentialId, revoked: true }];
    },

    'POST /api/verify': async (req) => {
      const t = String((await body(req)).token || '').trim().toUpperCase();
      if (!t) throw new HttpError(422, 'Enter a credential, entitlement or transaction ID.');
      const chain = loadChain();
      const chainStatus = verifyChain(chain);
      let entry = chain.find(e => e.id === t);
      const ref = entry ? entry.ref : t;
      const cred = db.prepare('SELECT * FROM credentials WHERE id = ?').get(ref);
      const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(ref);
      const doc = cred ? credentialSeal(cred) : (claim && claimSeal(claim));
      if (!doc) return [200, { valid: false, message: 'No matching credential or entitlement found.', chain: chainStatus }];
      if (!entry || !entry.ref || entry.type === 'Credential revoked') {
        entry = chain.find(e => e.ref === ref && (e.type === 'Credential issued' || e.type === 'Entitlement created'));
      }
      const checks = [
        { label: 'Record is anchored on the ledger', ok: !!entry },
        { label: 'Document matches its sealed hash', ok: !!entry && entry.payloadHash === payloadHash(doc) },
        { label: 'Ledger chain is intact', ok: chainStatus.valid }
      ];
      if (cred) checks.push({ label: 'Not revoked', ok: !cred.revoked });
      const credential=cred?{id:cred.id,txId:entry?.id,kind:'Credential',holder:cred.holder,title:cred.title,amount:null,issuer:db.prepare('SELECT name FROM organisations WHERE id=?').get(cred.issuer_org)?.name||'',revoked:!!cred.revoked}:claim?{id:claim.id,txId:entry?.id,kind:'Entitlement',holder:claim.student_name,title:claim.scheme_title,amount:claim.amount,issuer:'DHAARI'}:null;
      return [200, { valid: checks.every(c => c.ok), credential, checks, chain: chainStatus, message: checks.every(c=>c.ok)?'Credential verified.':cred?.revoked?'Credential has been revoked.':'Credential verification failed.' }];
    },

    // Verification & Admin
    'GET /api/verification/status': (req) => {
      const u=requireAuth(req).user;
      const requests=db.prepare(`SELECT id,role,status,review_reason,additional_info_note,created_at,reviewed_at,government_id_last4 AS identity_doc_last4,identity_doc_type FROM verification_requests WHERE user_id=? ORDER BY created_at DESC`).all(u.id);
      return [200,{requests:requests.map(r=>({...r,documents:db.prepare('SELECT id,document_type,original_name,mime_type,size_bytes,created_at FROM verification_documents WHERE request_id=? AND deleted_at IS NULL ORDER BY created_at').all(r.id)}))}];
    },
    'POST /api/verification/documents': async req=>{
      const auth=requireAuth(req),u=auth.user,input=await body(req),requestId=String(input.requestId||''),record=db.prepare('SELECT * FROM verification_requests WHERE id=? AND user_id=?').get(requestId,u.id);
      if(!record)throw new HttpError(404,'Verification request not found.');
      if(!['Pending','Rejected','Additional Information Required','Under Review'].includes(record.status))throw new HttpError(409,'Documents cannot be added to a completed request.');
      const allowed=record.role==='student'?['identity','income']:['ngo','employer','school'].includes(record.role)?['representative_identity','registration','income']:['identity','qualification'];
      const docType=String(input.documentType||'');if(!allowed.includes(docType))throw new HttpError(422,'Document type is not applicable to this verification request.');
      const stored=storeDocument(privateDocumentDir,input),id=`DOC-${crypto.randomBytes(8).toString('hex').toUpperCase()}`,extension=input.mimeType==='application/pdf'?'pdf':input.mimeType==='image/jpeg'?'jpg':'png',originalName=`${docType}.${extension}`;
      db.prepare('INSERT INTO verification_documents(id,request_id,user_id,document_type,original_name,mime_type,size_bytes,storage_name,wrapped_key,sha256,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,record.id,u.id,docType,originalName,input.mimeType,stored.sizeBytes,stored.storageName,stored.wrappedKey,stored.sha256,new Date(now()).toISOString());
      db.prepare("UPDATE verification_requests SET status='Pending',review_reason=NULL,additional_info_note=NULL WHERE id=? AND status IN ('Rejected','Additional Information Required')").run(record.id);
      db.prepare("UPDATE users SET verification_status='Pending' WHERE id=? AND verification_status IN ('Rejected','Under Review')").run(u.id);
      if(record.org_id&&['ngo','employer','school'].includes(record.role))db.prepare("UPDATE organisations SET verification_status='Pending' WHERE id=? AND verification_status IN ('Rejected','Under Review')").run(record.org_id);
      audit(u.id,u.role,'VERIFICATION_DOCUMENT_UPLOADED','verification_document',id,`Request=${record.id}; type=${docType}; encrypted storage`);
      return [201,{ok:true,document:{id,documentType:docType,fileName:originalName,mimeType:input.mimeType,sizeBytes:stored.sizeBytes,status:'Received'}}];
    },
    'POST /api/verification/documents/delete-own': req=>{const auth=requireAuth(req),rows=db.prepare('SELECT id,request_id,storage_name FROM verification_documents WHERE user_id=? AND deleted_at IS NULL').all(auth.user.id),at=new Date(now()).toISOString();for(const doc of rows){deleteDocument(privateDocumentDir,doc.storage_name);db.prepare('UPDATE verification_documents SET deleted_at=?,wrapped_key=NULL WHERE id=?').run(at,doc.id);db.prepare("UPDATE verification_requests SET status='Additional Information Required',additional_info_note='Submitted documents were deleted at the account holder’s request.' WHERE id=?").run(doc.request_id);}db.prepare("UPDATE users SET verification_status='Under Review' WHERE id=?").run(auth.user.id);if(['ngo','employer','school'].includes(auth.user.role)&&auth.user.org_id){db.prepare("UPDATE organisations SET verification_status='Under Review' WHERE id=?").run(auth.user.org_id);db.prepare("UPDATE api_clients SET status='Revoked' WHERE org_id=? AND status='Active'").run(auth.user.org_id);}audit(auth.user.id,auth.user.role,'VERIFICATION_DOCUMENTS_DELETED','verification_document',null,`Account holder deleted ${rows.length} submitted documents`);return [200,{ok:true,deleted:rows.length,deletedAt:at,notice:'Document bytes were deleted. The minimal verification and audit history remains.'}];},
    'POST /api/admin/verification-documents/delete': async req=>{const auth=requireSuperAdmin(req),input=await body(req),doc=db.prepare('SELECT * FROM verification_documents WHERE id=? AND deleted_at IS NULL').get(input.documentId);if(!doc)throw new HttpError(404,'Document not found.');deleteDocument(privateDocumentDir,doc.storage_name);const at=new Date(now()).toISOString();db.prepare('UPDATE verification_documents SET deleted_at=?,wrapped_key=NULL WHERE id=?').run(at,doc.id);audit(auth.user.id,'superadmin','VERIFICATION_DOCUMENT_DELETED','verification_document',doc.id,'Sensitive verification document cryptographically erased by platform owner');return [200,{ok:true,id:doc.id,deletedAt:at}];},
    'POST /api/verification/submit': async (req) => {
      const auth = requireAuth(req);
      const input=await body(req);
      if(input.privacyConsent!==true)throw new HttpError(422,'Consent to encrypted verification processing is required.');
      const existing=db.prepare('SELECT id,status,role,created_at FROM verification_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(auth.user.id);
      if(existing&&['Pending','Under Review'].includes(existing.status))return [200,{ok:true,reused:true,request:{id:existing.id,status:existing.status,role:existing.role,created_at:existing.created_at},requiredDocuments:existing.role==='student'?['identity']:['identity','registration']}];
      if(existing?.status==='Verified')throw new HttpError(409,'Your latest verification is already approved. Delete your submitted documents before requesting a new review.');
      if(input.governmentDocumentId && (String(input.governmentDocumentId).trim().length<4||String(input.governmentDocumentId).length>100))throw new HttpError(422,'Enter a valid government document ID.');
      input.governmentIdEncrypted=input.governmentDocumentId?encryptSensitiveString(privateDocumentDir,input.governmentDocumentId):'';
      const request=submitVerification(db,audit,auth.user,input);
      const safeRequest={id:request.id,status:request.status,role:request.role,created_at:request.created_at};
      return [201,{ok:true,request:safeRequest,requiredDocuments:auth.user.role==='student'?['identity']:['identity','registration']}];
    },
    'GET /api/org-api/integration-requests': (req) => {const auth=requireAuth(req);if(!auth.user.org_admin&&!['admin'].includes(auth.user.role))throw new HttpError(403,'Organisation administrator access required.');if(auth.user.role==='admin'&&!hasPermission(auth.user,'api_review'))throw new HttpError(403,'Administrator permission "api_review" is required.');return [200,{requests:listIntegrationRequests(db,auth.user)}];},
    'POST /api/org-api/integration-requests': async (req) => {const auth=requireAuth(req);return [201,{request:createIntegrationRequest(db,audit,auth.user,await body(req))}];},
    'GET /api/admin/api-integration-requests': req=>{requirePermission(req,'api_review');return [200,{requests:listIntegrationRequests(db,{role:'admin'})}];},
    'POST /api/admin/api-integration-requests/decide': async req=>{const auth=requirePermission(req,'api_review'),input=await body(req);return [200,{request:decideIntegrationRequest(db,audit,auth.user,input.requestId,input)}];},
    'GET /api/admin/verifications': (req, url) => {
      requirePermission(req,'verification');
      const slaHours=Number(adminSetting('verification_sla_hours','48'))||48;
      const requests=listVerifications(db,url.searchParams.get('status')).map(r=>({...r,ageHours:Math.floor((now()-new Date(r.created_at).getTime())/36e5),overdue:['Pending','Under Review'].includes(r.status)&&(now()-new Date(r.created_at).getTime())>slaHours*36e5,slaHours,documents:db.prepare('SELECT id,document_type,original_name,mime_type,size_bytes,created_at FROM verification_documents WHERE request_id=? AND deleted_at IS NULL ORDER BY created_at').all(r.id)}));
      return [200,{requests}];
    },
    'POST /api/admin/verifications/decide': async (req) => {
      const auth = requirePermission(req,'verification');
      const input = await body(req);
      const target=db.prepare('SELECT user_id FROM verification_requests WHERE id=?').get(input.requestId);
      if(target&&target.user_id===auth.user.id)throw new HttpError(403,'Administrators cannot decide their own verification request.');
      if(input.status==='Verified'){
        const vr=db.prepare('SELECT * FROM verification_requests WHERE id=?').get(input.requestId);
        if(!vr)throw new HttpError(404,'Verification request not found.');
        const required=vr.role==='student'?['identity']:['ngo','employer','school'].includes(vr.role)?['representative_identity','registration']:['identity','qualification'];
        for(const type of required)if(!db.prepare('SELECT 1 FROM verification_documents WHERE request_id=? AND document_type=? AND deleted_at IS NULL').get(vr.id,type))throw new HttpError(409,`Required ${type.replace('_',' ')} document has not been submitted.`);
      }
      return [200, { ok: true, request: decideVerification(db, audit, auth.user, input.requestId, input) }];
    },
    'POST /api/admin/schemes': async (req) => {
      const auth = requirePermission(req,'content');
      return [201, { ok: true, scheme: addAdminVerifiedScheme(db, audit, auth.user, await body(req)) }];
    },
    'GET /api/admin/audit-logs': (req, url) => {
      requirePermission(req,'audit');
      const q=url.searchParams,where=[],args=[];
      if(q.get('action')){where.push('action LIKE ?');args.push(`%${q.get('action').slice(0,80)}%`);}
      if(q.get('actor')){where.push('actor_id=?');args.push(q.get('actor').slice(0,80));}
      if(q.get('targetType')){where.push('target_type=?');args.push(q.get('targetType').slice(0,80));}
      if(q.get('targetId')){where.push('target_id=?');args.push(q.get('targetId').slice(0,120));}
      if(q.get('from')){where.push('created_at>=?');args.push(q.get('from').slice(0,40));}
      if(q.get('to')){where.push('created_at<=?');args.push(q.get('to').slice(0,40));}
      if(q.get('before')&&Number.isSafeInteger(Number(q.get('before')))){where.push('id<?');args.push(Number(q.get('before')));}
      const limit=Math.max(1,Math.min(500,Number(q.get('limit'))||100));
      const logs=db.prepare(`SELECT * FROM audit_logs ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY id DESC LIMIT ${limit}`).all(...args);
      const lastReview=db.prepare("SELECT id,actor_id,detail,created_at,target_id FROM audit_logs WHERE action='AUDIT_LOG_REVIEWED' ORDER BY id DESC LIMIT 1").get()||null;
      const reviewedUpTo=lastReview?Number(lastReview.target_id)||0:0;
      const unreviewed=db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE id>? AND action<>'AUDIT_LOG_REVIEWED'").get(reviewedUpTo).c;
      return [200, { logs, lastReview, unreviewedSinceLastReview:unreviewed, nextBefore: logs.length===limit?logs[logs.length-1].id:null }];
    },
    'POST /api/admin/audit-reviews': async req=>{const auth=requireSuperAdmin(req),input=await body(req),upTo=db.prepare('SELECT COALESCE(MAX(id),0) m FROM audit_logs').get().m;audit(auth.user.id,'superadmin','AUDIT_LOG_REVIEWED','audit_log',String(upTo),String(input.notes||'Reviewed').slice(0,400));return [201,{ok:true,reviewedUpTo:upTo}];},
    'GET /api/admin/settings': req=>{requireSuperAdmin(req);return [200,{settings:db.prepare('SELECT key,value,updated_at FROM admin_settings ORDER BY key').all()}];},
    'POST /api/admin/settings': async req=>{const auth=requireSuperAdmin(req),input=await body(req);const SETTING_RULES={document_retention_days:[30,3650,'Document retention must be configured between 30 and 3,650 days.'],finance_approval_threshold_inr:[0,1000000,'Finance approval threshold must be between ₹0 and ₹10,00,000.'],verification_sla_hours:[12,720,'Verification SLA must be between 12 and 720 hours.']};const rule=SETTING_RULES[input.key];if(!rule)throw new HttpError(422,'Unknown platform setting.');if(!Number.isInteger(Number(input.value))||Number(input.value)<rule[0]||Number(input.value)>rule[1])throw new HttpError(422,rule[2]);const at=new Date(now()).toISOString();db.prepare('INSERT INTO admin_settings(key,value,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at').run(input.key,String(input.value),auth.user.id,at);audit(auth.user.id,'superadmin','ADMIN_SETTING_UPDATED','admin_setting',input.key,`Value=${input.value}`);return [200,{ok:true,key:input.key,value:String(input.value)}];},
    'GET /api/admin/api-clients': req=>{requirePermission(req,'api_review');return [200,{clients:db.prepare(`SELECT c.id,c.org_id,o.name AS org_name,c.name,c.key_prefix,c.scopes_json,c.rate_limit_per_min,c.status,c.created_at,c.last_used_at,c.approval_request_id,(SELECT COUNT(*) FROM api_logs l WHERE l.client_id=c.id) AS total_requests FROM api_clients c JOIN organisations o ON o.id=c.org_id ORDER BY c.created_at DESC`).all()}];},
    'GET /api/admin/api-activity': req=>{requirePermission(req,'api_review');return [200,{logs:db.prepare(`SELECT l.id,l.method,l.path,l.status_code,l.created_at,c.id AS client_id,c.name AS client_name,c.key_prefix,c.org_id,o.name AS org_name FROM api_logs l LEFT JOIN api_clients c ON c.id=l.client_id LEFT JOIN organisations o ON o.id=c.org_id ORDER BY l.id DESC LIMIT 200`).all()}];},
    'POST /api/admin/api-clients/revoke': async req=>{const auth=requirePermission(req,'api_review'),input=await body(req);return [200,revokeApiClient(db,audit,auth.user,input.clientId)];},
    'GET /api/admin/developer-keys': req=>{requireSuperAdmin(req);return [200,{keys:db.prepare('SELECT id,name,key_prefix,scopes_json,status,created_at,last_used_at,revoked_at FROM developer_api_keys ORDER BY created_at DESC').all()}];},
    'GET /api/admin/developer-api-activity': req=>{requireSuperAdmin(req);return [200,{logs:db.prepare(`SELECT l.id,l.method,l.path,l.status_code,l.created_at,k.id AS key_id,k.name AS key_name,k.key_prefix FROM developer_api_logs l JOIN developer_api_keys k ON k.id=l.key_id ORDER BY l.id DESC LIMIT 200`).all()}];},
    'POST /api/admin/developer-keys': async req=>{const auth=requireSuperAdmin(req),input=await body(req),name=String(input.name||'').trim().slice(0,80);if(!name)throw new HttpError(422,'Developer credential name is required.');const raw=`dhaari_dev_${crypto.randomBytes(32).toString('hex')}`,id=`DEV-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,prefix=raw.slice(0,20),scopes=JSON.stringify(['read:opportunities','read:analytics']);db.prepare('INSERT INTO developer_api_keys(id,name,key_prefix,key_hash,scopes_json,status,created_by,created_at) VALUES(?,?,?,?,?,\'Active\',?,?)').run(id,name,prefix,crypto.createHash('sha256').update(raw).digest('hex'),scopes,auth.user.id,new Date(now()).toISOString());audit(auth.user.id,'superadmin','DEVELOPER_KEY_CREATED','developer_api_key',id,'Platform-owner developer key generated');return [201,{key:{id,name,key_prefix:prefix,status:'Active',scopes_json:scopes},secret:raw}];},
    'POST /api/admin/developer-keys/revoke': async req=>{const auth=requireSuperAdmin(req),input=await body(req);const found=db.prepare('SELECT id FROM developer_api_keys WHERE id=?').get(input.keyId);if(!found)throw new HttpError(404,'Developer key not found.');db.prepare("UPDATE developer_api_keys SET status='Revoked',revoked_at=? WHERE id=?").run(new Date(now()).toISOString(),found.id);audit(auth.user.id,'superadmin','DEVELOPER_KEY_REVOKED','developer_api_key',found.id,'Platform-owner developer key revoked');return [200,{ok:true,id:found.id,status:'Revoked'}];},
    'GET /api/admin/admins': req=>{requireSuperAdmin(req);return [200,{catalogue:permissionCatalogue(),admins:db.prepare("SELECT id,role,name,email,mobile,admin_level,admin_permissions,verified,created_at,(SELECT MAX(created_at) FROM admin_sessions s WHERE s.user_id=users.id) AS last_sign_in_at FROM users WHERE role='admin' ORDER BY created_at").all().map(a=>({...a,permissions:permissionsOf(a.admin_level==='none'?{...a,admin_level:'admin'}:a),status:a.admin_level==='none'?'Revoked':'Active',role:undefined}))}];},
    'POST /api/admin/admins': async req=>{const auth=requireSuperAdmin(req),input=await body(req),name=String(input.name||'').trim(),email=normalizeEmail(input.email),password=String(input.password||'');if(!name||!email)throw new HttpError(422,'Administrator name and valid email are required.');const pwError=validatePasswordStrength(password);if(pwError)throw new HttpError(422,pwError);const permissions=input.permissions===undefined?DEFAULT_NEW_ADMIN_PERMISSIONS.slice():normalizePermissions(input.permissions);if(db.prepare('SELECT 1 FROM users WHERE lower(email)=?').get(email))throw new HttpError(409,'An account with this email already exists. Reinstate or re-permission it instead.');const id=`USR-ADM-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;db.prepare("INSERT INTO users(id,role,admin_level,admin_permissions,name,email,password_hash,verified,verification_status,language,created_at) VALUES(?,'admin','admin',?,?,?,?,1,'Verified','English',?)").run(id,JSON.stringify(permissions),name,email,hashPassword(password),new Date(now()).toISOString());audit(auth.user.id,'superadmin','ADMIN_CREATED','user',id,`Administrator ${email} created; permissions=${permissions.join(',')||'none'}`);return [201,{ok:true,id,name,email,adminLevel:'admin',permissions}];},
    'POST /api/admin/admins/permissions': async req=>{const auth=requireSuperAdmin(req),input=await body(req);const target=db.prepare("SELECT id,admin_level,email FROM users WHERE id=? AND role='admin'").get(input.userId);if(!target)throw new HttpError(404,'Administrator account not found.');if(target.admin_level==='superadmin')throw new HttpError(403,'The platform owner always holds every permission.');const permissions=normalizePermissions(input.permissions||[]);const reinstate=target.admin_level==='none';if(reinstate&&input.reinstate!==true)throw new HttpError(409,'This administrator is revoked. Send reinstate=true to restore access.');db.prepare("UPDATE users SET admin_permissions=?,admin_level='admin',verified=1 WHERE id=?").run(JSON.stringify(permissions),target.id);audit(auth.user.id,'superadmin',reinstate?'ADMIN_REINSTATED':'ADMIN_PERMISSIONS_UPDATED','user',target.id,`Permissions=${permissions.join(',')||'none'}`);return [200,{ok:true,id:target.id,permissions,status:'Active'}];},
    'POST /api/admin/admins/revoke': async req=>{const auth=requireSuperAdmin(req),input=await body(req);if(input.userId===auth.user.id)throw new HttpError(422,'The platform owner cannot revoke their own administrator access.');const target=db.prepare("SELECT id,admin_level FROM users WHERE id=? AND role='admin'").get(input.userId);if(!target)throw new HttpError(404,'Administrator account not found.');if(target.admin_level==='superadmin')throw new HttpError(403,'Use platform-owner transfer procedures; super-admin privileges cannot be revoked here.');const at=new Date(now()).toISOString();db.prepare("UPDATE users SET admin_level='none',verified=0 WHERE id=?").run(target.id);db.prepare('UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(at,target.id);db.prepare("UPDATE admin_approvals SET status='Cancelled',decided_at=?,decision_reason='Requester administrator access revoked' WHERE requested_by=? AND status='Pending'").run(at,target.id);audit(auth.user.id,'superadmin','ADMIN_REVOKED','user',target.id,String(input.reason||'Administrator access revoked').slice(0,300));return [200,{ok:true,id:target.id,status:'Revoked'}];},

    'GET /api/billing': (req) => {
      const u=requireAuth(req).user;
      if(!u.org_id||!u.org_admin||!['employer','ngo','school'].includes(u.role))throw new HttpError(403,'Organisation billing administrator access required.');
      const org=db.prepare('SELECT verification_status FROM organisations WHERE id=?').get(u.org_id);
      if(!org||org.verification_status!=='Verified')throw new HttpError(403,'Verified organisation status is required.');
      return [200,{...billingSummary(db,u.org_id),payment:gatewayStatus()}];
    },
    'POST /api/billing/subscribe': async req=>[201,beginSubscription(db,audit,requireAuth(req).user,await body(req))],
    'POST /api/admin/billing/plans': async req=>{const auth=requirePermission(req,'finance');return requestOrExecute(db,audit,auth.user,'billing_plan',await body(req));},
    'POST /api/admin/billing/demo-payment': async req=>[200,decideDemoPayment(db,audit,requirePermission(req,'finance').user,await body(req))],
    'POST /api/admin/billing/refunds': async req=>{const auth=requirePermission(req,'finance');return requestOrExecute(db,audit,auth.user,'refund',await body(req));},
    'GET /api/marketplace/orders': req=>{
      const u=requireAuth(req).user;if(!['student','faculty','admin'].includes(u.role))throw new HttpError(403,'Marketplace order access unavailable.');
      if(u.role==='admin'&&!hasPermission(u,'finance'))throw new HttpError(403,'Administrator permission "finance" is required.');
      if(u.role==='faculty'&&u.verification_status!=='Verified')throw new HttpError(403,'Verified educator access required.');
      return [200,{orders:listMarketplaceOrders(db,u)}];
    },
    'POST /api/marketplace/orders': async req=>[201,createMarketplaceOrder(db,audit,requireAuth(req).user,await body(req))],
    'POST /api/admin/marketplace/payouts/paid': async req=>{const auth=requirePermission(req,'finance');return requestOrExecute(db,audit,auth.user,'payout',await body(req));},
    'GET /api/admin/approvals': (req,url)=>{const auth=requireAdmin(req);if(auth.user.admin_level!=='superadmin'&&!hasPermission(auth.user,'finance'))throw new HttpError(403,'Administrator permission "finance" is required.');return [200,{approvals:listApprovals(db,auth.user,url.searchParams.get('status')),thresholdInr:financeThreshold(db)}];},
    'POST /api/admin/approvals/decide': async req=>{const auth=requireSuperAdmin(req),input=await body(req);return [200,{ok:true,approval:decideApproval(db,audit,auth.user,input.approvalId,input)}];},
    'POST /api/admin/approvals/cancel': async req=>{const auth=requireAdmin(req),input=await body(req);return [200,{ok:true,approval:cancelApproval(db,audit,auth.user,input.approvalId)}];},
    'GET /api/admin/revenue': req=>{requirePermission(req,'finance');return [200,{...adminRevenue(db),payment:gatewayStatus()}];},

    // Faculty Videos
    'POST /api/videos/upload': async (req) => {
      const auth = requireAuth(req);
      return [201, { ok: true, video: uploadLectureVideo(db, audit, uploadDir, auth.user, await body(req)) }];
    },
    'GET /api/videos/public': (req) => {
      const auth=requireAuth(req);
      return [200, { videos: listVideos(db, { includeAll: false }).filter(v=>v.language===auth.user.language||!auth.user.language).map(v => ({ id:v.id,title:v.title,description:v.description,subject:v.subject,topic:v.topic,language:v.language,educationLevel:v.education_level,facultyName:v.faculty_name,status:v.status,createdAt:v.created_at,streamUrl:`/api/videos/${encodeURIComponent(v.id)}/stream` })) }];
    },
    'POST /api/videos/moderate': async (req) => {
      const auth = requireAuth(req);
      if (auth.user.role === 'admin' && !hasPermission(auth.user, 'content')) throw new HttpError(403, 'Administrator permission "content" is required.');
      const { videoId, status } = await body(req);
      return [200, { ok: true, video: moderateVideo(db, audit, auth.user, videoId, status) }];
    },
    'POST /api/videos/report': async (req) => {
      const auth = requireAuth(req);
      const { videoId, reason } = await body(req);
      return [200, { ok: true, video: reportVideo(db, audit, auth.user, videoId, reason) }];
    },

    // Mentorship
    'GET /api/mentorships': (req) => [200, { mentorships: listMentorshipsForUser(db, requireAuth(req).user) }],
    'POST /api/mentorships/request': async (req) => {
      const auth = requireAuth(req);
      return [201, { ok: true, mentorship: requestMentorship(db, audit, auth.user, await body(req)) }];
    },
    'POST /api/mentorships/respond': async (req) => {
      const auth = requireAuth(req);
      const input = await body(req);
      return [200, { ok: true, mentorship: respondMentorship(db, audit, auth.user, input.mentorshipId, input) }];
    },
    'POST /api/mentorships/revoke': async (req) => {
      const auth = requireAuth(req);
      const { mentorshipId } = await body(req);
      return [200, { ok: true, mentorship: revokeMentorship(db, audit, auth.user, mentorshipId) }];
    },

    // Offline Sync Queue
    'POST /api/sync': async (req) => {
      const auth = requireAuth(req);
      const { operations } = await body(req);
      if (!Array.isArray(operations)) throw new HttpError(422, 'operations must be an array.');
      const results = [];
      for (const op of operations) {
        if (!op.opId || !op.opType) continue;
        const dup = db.prepare('SELECT * FROM sync_queue WHERE op_id = ?').get(op.opId);
        if (dup) {
          results.push({ opId: op.opId, status: 'DuplicateSkipped' });
          continue;
        }
        const ts = new Date(now()).toISOString();
        if (op.opType === 'application_draft' && auth.user.student_id && op.payload && op.payload.schemeId) {
          const existingApp = db.prepare('SELECT updated_at FROM applications WHERE student_id = ? AND scheme_id = ?').get(auth.user.student_id, op.payload.schemeId);
          if (existingApp && op.clientTimestamp && existingApp.updated_at > op.clientTimestamp) {
            results.push({ opId: op.opId, status: 'ConflictServerNewer' });
            continue;
          }
          const scheme = db.prepare('SELECT * FROM schemes WHERE id = ?').get(op.payload.schemeId);
          if (scheme) {
            const id = `APP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
            db.prepare(
              `INSERT INTO applications (id, student_id, scheme_id, scheme_title, official_url, status, documents_checked_json, notes, user_reported, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
               ON CONFLICT(student_id, scheme_id) DO UPDATE SET status=excluded.status, notes=excluded.notes, updated_at=excluded.updated_at`
            ).run(id, auth.user.student_id, scheme.id, scheme.title, scheme.official_url, 'Preparing Documents', '[]', String(op.payload.notes || ''), ts, ts);
          }
        }
        db.prepare('INSERT INTO sync_queue (op_id, user_id, op_type, payload_json, client_timestamp, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(op.opId, auth.user.id, op.opType, JSON.stringify(op.payload || {}), op.clientTimestamp || ts, 'Synced', ts);
        results.push({ opId: op.opId, status: 'Synced' });
      }
      return [200, { ok: true, results }];
    },

    // Organisation API Platform
    'GET /api/org-api/clients': (req) => {
      const auth = requireAuth(req);
      if (!auth.user.org_id && auth.user.role !== 'admin') throw new HttpError(403, 'Organisation account required.');
      if(auth.user.role!=='admin'&&(!auth.user.org_admin||!['employer','ngo'].includes(auth.user.role)))throw new HttpError(403,'Employer or NGO organisation administrator access required.');
      if(auth.user.role==='admin'&&!hasPermission(auth.user,'api_review'))throw new HttpError(403,'Administrator permission "api_review" is required.');
      const rows = auth.user.role === 'admin'
        ? db.prepare('SELECT c.id,c.org_id,c.name,c.key_prefix,c.scopes_json,c.rate_limit_per_min,c.status,c.subscription_tier,c.created_at,c.approval_request_id,c.last_used_at,(SELECT COUNT(*) FROM api_logs l WHERE l.client_id=c.id) AS total_requests FROM api_clients c').all()
        : db.prepare('SELECT c.id,c.org_id,c.name,c.key_prefix,c.scopes_json,c.rate_limit_per_min,c.status,c.subscription_tier,c.created_at,c.approval_request_id,c.last_used_at,(SELECT COUNT(*) FROM api_logs l WHERE l.client_id=c.id) AS total_requests FROM api_clients c WHERE c.org_id = ?').all(auth.user.org_id);
      return [200, { clients: rows, plans: [{id:'student_free',name:'Student Access',priceInr:0,note:'Always free for students'},...listPlans(db)] }];
    },
    'POST /api/org-api/clients': async (req) => {
      const auth = requireAuth(req);
      return [201, createApiClient(db, audit, auth.user, await body(req))];
    },
    'POST /api/org-api/revoke': async (req) => {
      const auth = requireAuth(req);
      return [200, revokeApiClient(db, audit, auth.user, (await body(req)).clientId)];
    },
    'GET /api/docs': ()=>[200,{version:'v1',authentication:'Organisation clients send the secret in the X-API-Key request header. The platform-owner developer key uses the separate X-Developer-Key header and is not an organisation credential. Keys are issued once; organisation keys require organisation verification and explicit integration approval.',basePath:'/api/v1',rateLimits:'Per approved key; organisation limits are set by the administrator and shown in the organisation workspace. Developer keys are limited to 120 requests per minute.',endpoints:[{method:'GET',path:'/api/v1/opportunities',permission:'read:opportunities',description:'Returns the implemented opportunity catalogue.',requestExample:{headers:{'X-API-Key':'<server-side-secret>'}},example:{opportunities:[{id:'opp-demo',title:'Example opportunity',deadline:'2026-12-31'}]}},{method:'GET',path:'/api/v1/analytics',permission:'read:analytics',description:'Returns aggregate counts only; no student names or personal profile data.',requestExample:{headers:{'X-API-Key':'<server-side-secret>'}},example:{anonymisedMetrics:{totalStudents:0,totalSchemes:0}}}],errors:{401:'Missing, invalid, revoked, unapproved, or unverified API key.',403:'Approved key lacks required scope.',429:'Per-key request limit exceeded.'},integrationSteps:['Complete organisation document verification.','Submit intended purpose, systems, expected usage, and requested scopes.','Wait for DHAARI administrator review and explicit approval.','Generate a credential linked to the approved request.','Send requests over HTTPS with the appropriate key header; store secrets in a server-side secret manager.'] }],

    // Public Partner API v1 (X-API-Key authenticated)
    'GET /api/v1/opportunities': (req) => {
      if(req.headers['x-developer-key'])authenticateDeveloperApiKey(db,checkRate,req.headers['x-developer-key'],'read:opportunities','GET','/api/v1/opportunities');else authenticateApiKey(db, checkRate, req.headers['x-api-key'], 'read:opportunities', 'GET', '/api/v1/opportunities');
      return [200, { opportunities: db.prepare('SELECT id, title, department, type, amount, deadline, location, official_url, last_verified_at FROM schemes').all() }];
    },
    'GET /api/v1/analytics': (req) => {
      if(req.headers['x-developer-key'])authenticateDeveloperApiKey(db,checkRate,req.headers['x-developer-key'],'read:analytics','GET','/api/v1/analytics');else authenticateApiKey(db, checkRate, req.headers['x-api-key'], 'read:analytics', 'GET', '/api/v1/analytics');
      const totalStudents = db.prepare('SELECT COUNT(*) AS c FROM students').get().c;
      const totalSchemes = db.prepare('SELECT COUNT(*) AS c FROM schemes').get().c;
      return [200, { anonymisedMetrics: { totalStudents, totalSchemes } }];
    }
  };

  const corsOrigins = String(process.env.DHAARI_CORS_ORIGIN || '*').split(',').map(s => s.trim()).filter(Boolean);
  const applyCorsHeaders = (req, res) => {
    const reqOrigin = req.headers.origin;
    if (corsOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (reqOrigin && corsOrigins.includes(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Access-Reason, X-Api-Key, X-Developer-Key');
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        applyCorsHeaders(req, res);
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          return res.end();
        }
        const documentDownload=url.pathname.match(/^\/api\/admin\/verification-documents\/([A-Z0-9-]+)$/i);
        if(req.method==='GET'&&documentDownload){const docAuth=requirePermission(req,'verification'),accessReason=String(req.headers['x-access-reason']||'').trim();if(accessReason.length<10||accessReason.length>300)throw new HttpError(422,'State why you are opening this document (10–300 characters) in the X-Access-Reason header.');const doc=db.prepare('SELECT * FROM verification_documents WHERE id=? AND deleted_at IS NULL').get(documentDownload[1]);if(!doc)throw new HttpError(404,'Verification document not found.');const data=readDocument(privateDocumentDir,doc.storage_name,doc.wrapped_key);if(crypto.createHash('sha256').update(data).digest('hex')!==doc.sha256)throw new HttpError(500,'Stored document integrity check failed.');audit(docAuth.user.id,docAuth.user.admin_level,'VERIFICATION_DOCUMENT_ACCESSED','verification_document',doc.id,`Opened document type=${doc.document_type} for request=${doc.request_id}; reason=${accessReason.replace(/[\r\n]+/g,' ')}`);applySecurityHeaders(res);res.writeHead(200,{'Content-Type':doc.mime_type,'Content-Length':data.length,'Content-Disposition':`attachment; filename="${doc.document_type}-${doc.id}.bin"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(data);return;}
        const videoStream = url.pathname.match(/^\/api\/videos\/([A-Z0-9-]+)\/stream$/i);
        if (req.method === 'GET' && videoStream) {
          const auth = requireAuth(req);
          const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(videoStream[1]);
          if (!video) throw new HttpError(404, 'Learning resource not found.');
          if (video.status !== 'Published' && auth.user.role !== 'admin' && !(auth.user.role === 'faculty' && video.faculty_user_id === auth.user.id)) throw new HttpError(404, 'Learning resource not found.');
          const full = path.resolve(uploadDir, path.basename(video.file_path));
          if (!full.startsWith(path.resolve(uploadDir) + path.sep)) throw new HttpError(404, 'Learning resource not found.');
          let stat;try{stat=fs.statSync(full);}catch{throw new HttpError(404,'Learning resource not found.');}
          applySecurityHeaders(res);
          res.writeHead(200, { 'Content-Type': video.mime_type, 'Content-Length': stat.size, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
          const stream=fs.createReadStream(full);stream.on('error',()=>{if(!res.headersSent)send(res,404,{error:'Learning resource not found.'});else res.destroy();});stream.pipe(res);
          return;
        }
        const handler = routes[`${req.method} ${url.pathname}`];
        if (!handler) throw new HttpError(404, 'API route not found');
        const [code, payload] = await handler(req, url);
        return send(res, code, payload);
      }
      const file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const full = path.resolve(PUBLIC, file);
      if (!full.startsWith(PUBLIC + path.sep)) { applySecurityHeaders(res); res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(full, (err, data) => {
        if (err) { applySecurityHeaders(res); res.writeHead(404); return res.end('Not found'); }
        const mime = {
          '.html': 'text/html; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.js': 'text/javascript; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.svg': 'image/svg+xml'
        }[path.extname(full)] || 'application/octet-stream';
        applySecurityHeaders(res);
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
      });
    } catch (e) {
      if (e instanceof HttpError || e.status) return send(res, e.status || 400, { error: e.message, details: e.details });
      console.error(e);
      send(res, 500, { error: 'Something went wrong on our side.' });
    }
  });

  return { server, db };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  createApp().server.listen(PORT, () => console.log(`Dhaari V3 running at http://localhost:${PORT}`));
}

let vercelServer;
const handler = (req, res) => {
  if (!vercelServer) vercelServer = createApp().server;
  vercelServer.emit('request', req, res);
};
handler.createApp = createApp;
module.exports = handler;
