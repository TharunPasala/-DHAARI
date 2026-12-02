'use strict';
const crypto = require('crypto');

const VALID_STATUSES = ['Pending', 'Under Review', 'Verified', 'Rejected', 'Suspended', 'Expired','Additional Information Required'];

function getVerificationIntegrations() {
  return {
    digilocker: {
      configured: !!(process.env.DIGILOCKER_CLIENT_ID && process.env.DIGILOCKER_CLIENT_SECRET),
      mode: process.env.DIGILOCKER_CLIENT_ID ? 'live' : 'not_configured'
    },
    apiSetu: {
      configured: !!(process.env.API_SETU_KEY && process.env.API_SETU_CLIENT_ID),
      mode: process.env.API_SETU_KEY ? 'live' : 'not_configured'
    },
    universityApi: {
      configured: !!process.env.UNIVERSITY_VERIFY_ENDPOINT,
      mode: process.env.UNIVERSITY_VERIFY_ENDPOINT ? 'live' : 'not_configured'
    },
    manualAdminReview: { configured: true, mode: 'active' }
  };
}

function submitVerification(db, audit, user, input) {
  const role = user.role;
  if(input.privacyConsent!==true)throw Object.assign(new Error('Consent to encrypted verification processing is required.'),{status:422});
  if (!['student','faculty', 'school', 'ngo', 'employer'].includes(role)) {
    throw Object.assign(new Error('Verification is not available for this account type.'), { status: 400 });
  }

  if(role==='student'&&(!input.identityDocType||!input.governmentDocumentId))throw Object.assign(new Error('Student identity document type and government document ID are required.'),{status:422});
  if(['ngo','employer','school'].includes(role)&&(!input.identityDocType||!input.governmentDocumentId||!input.registrationNumber||!input.representativeName))throw Object.assign(new Error('Organisation registration ID, representative identity, and representative name are required.'),{status:422});

  // Role-specific document requirements
  if (role === 'faculty' && (!input.identityDocRef || !input.qualificationDocRef || !input.institutionName)) {
    throw Object.assign(new Error('Faculty verification requires identity document reference, degree/qualification reference, and institution name.'), { status: 422 });
  }
  if (role === 'faculty' && user.org_id) {
    const school = db.prepare("SELECT id FROM organisations WHERE id=? AND type='school'").get(user.org_id);
    const name = String(input.institutionName || '').trim();
    if (!school || !name) throw Object.assign(new Error('Faculty affiliation must match the linked school organisation.'), { status: 422 });
    const linked = db.prepare('SELECT name FROM organisations WHERE id=?').get(user.org_id);
    if (name.toLowerCase() !== String(linked.name).toLowerCase()) throw Object.assign(new Error('Institution name must match the school linked to this account.'), { status: 422 });
  }
  if(role==='faculty'&&(!input.identityDocType||!input.governmentDocumentId))throw Object.assign(new Error('Faculty identity document type and government document ID are required.'),{status:422});

  const id = `VER-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO verification_requests
     (id, user_id, org_id, role, status, identity_doc_ref, qualification_doc_ref, org_doc_ref, institution_name, subject_expertise, experience_years, verification_method, degree_verified, affiliation_verified, identity_doc_type, government_id_enc, government_id_last4, representative_name, income_doc_ref, privacy_consent, consent_recorded_at, created_at)
     VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?, 'manual_admin_review', 0, 0, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id, user.id, user.org_id || null, role,
    String(input.identityDocRef || '').slice(0, 120),
    String(input.qualificationDocRef || '').slice(0, 120),
    String(input.orgDocRef || '').slice(0, 120),
    String(input.institutionName || '').slice(0, 120),
    String(input.subjectExpertise || '').slice(0, 120),
    Number.isInteger(Number(input.experienceYears)) ? Number(input.experienceYears) : null,
    String(input.identityDocType||'').slice(0,40),String(input.governmentIdEncrypted||''),String(input.governmentDocumentId||'').replace(/\s/g,'').slice(-4),String(input.representativeName||'').slice(0,100),String(input.incomeDocRef||'').slice(0,120),
    now,now
  );

  db.prepare('UPDATE users SET verification_status = ? WHERE id = ?').run('Pending', user.id);
  if(user.org_id&&['ngo','employer','school'].includes(role))db.prepare('UPDATE organisations SET registration_number=?,verification_status=? WHERE id=?').run(String(input.registrationNumber).slice(0,100),'Pending',user.org_id);
  audit(user.id, user.role, 'VERIFICATION_SUBMITTED', 'verification_request', id, `Submitted ${role} verification`);
  return db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(id);
}

function listVerifications(db, statusFilter) {
  const fields=`vr.id,vr.user_id,vr.org_id,vr.role,vr.status,vr.identity_doc_ref,vr.qualification_doc_ref,vr.org_doc_ref,vr.institution_name,vr.subject_expertise,vr.experience_years,vr.verification_method,vr.degree_verified,vr.affiliation_verified,vr.reviewer_id,vr.review_reason,vr.reviewed_at,vr.expires_at,vr.identity_doc_type,vr.government_id_last4,vr.representative_name,vr.income_doc_ref,vr.additional_info_note,vr.created_at,u.name AS applicant_name,u.email AS applicant_email,u.mobile AS applicant_mobile`;
  if (statusFilter && VALID_STATUSES.includes(statusFilter)) {
    return db.prepare(
      `SELECT ${fields}
       FROM verification_requests vr JOIN users u ON vr.user_id = u.id
       WHERE vr.status = ? ORDER BY vr.created_at DESC`
    ).all(statusFilter);
  }
  return db.prepare(
    `SELECT ${fields}
     FROM verification_requests vr JOIN users u ON vr.user_id = u.id
     ORDER BY vr.created_at DESC`
  ).all();
}

function decideVerification(db, audit, adminUser, requestId, decision) {
  if (!VALID_STATUSES.includes(decision.status)) {
    throw Object.assign(new Error(`Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}`), { status: 422 });
  }
  const reqRow = db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(requestId);
  if (!reqRow) throw Object.assign(new Error('Verification request not found.'), { status: 404 });

  const now = new Date().toISOString();
  const isVerified = decision.status === 'Verified';
  const degreeVerified = isVerified && reqRow.role === 'faculty' ? (decision.degreeVerified !== false ? 1 : 0) : (decision.degreeVerified ? 1 : 0);
  const affiliationVerified = isVerified ? (decision.affiliationVerified !== false ? 1 : 0) : 0;

  db.prepare(
    `UPDATE verification_requests
     SET status = ?, degree_verified = ?, affiliation_verified = ?, reviewer_id = ?, review_reason = ?, reviewed_at = ?, expires_at = ?
     WHERE id = ?`
  ).run(
    decision.status, degreeVerified, affiliationVerified, adminUser.id,
    String(decision.reason || '').slice(0, 300), now,
    decision.expiresAt || null, requestId
  );

  const effectiveStatus=decision.status==='Additional Information Required'?'Under Review':decision.status;
  db.prepare('UPDATE users SET verification_status = ? WHERE id = ?').run(effectiveStatus, reqRow.user_id);

  // Only update organisation status when the request is for an organisation account itself (not individual faculty)
  if (reqRow.org_id && ['school', 'ngo', 'employer'].includes(reqRow.role)) {
    db.prepare('UPDATE organisations SET verification_status = ? WHERE id = ?').run(effectiveStatus, reqRow.org_id);
    if(effectiveStatus!=='Verified')db.prepare("UPDATE api_clients SET status='Revoked' WHERE org_id=? AND status='Active'").run(reqRow.org_id);
  }

  audit(adminUser.id, adminUser.role, 'VERIFICATION_DECIDED', 'verification_request', requestId, `Status=${decision.status}; reason=${decision.reason || ''}`);
  return db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(requestId);
}

module.exports = {
  VALID_STATUSES,
  getVerificationIntegrations,
  submitVerification,
  listVerifications,
  decideVerification
};
