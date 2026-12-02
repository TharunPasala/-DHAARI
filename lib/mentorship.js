'use strict';
const crypto = require('crypto');

function requestMentorship(db, audit, facultyUser, { studentId, notes }) {
  if (facultyUser.role !== 'faculty' || facultyUser.verification_status !== 'Verified') {
    throw Object.assign(new Error('Only verified faculty members can request mentorship.'), { status: 403 });
  }
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) throw Object.assign(new Error('Student not found.'), { status: 404 });

  const existing = db.prepare(
    'SELECT * FROM mentorships WHERE faculty_user_id = ? AND student_id = ? AND status IN (?, ?)'
  ).get(facultyUser.id, studentId, 'Pending', 'Active');
  if (existing) throw Object.assign(new Error('An active or pending mentorship already exists for this student.'), { status: 409 });

  const sameSchool = !!(facultyUser.org_id && student.school_id && facultyUser.org_id === student.school_id);
  const id = `MNT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  // Condition A: Same verified school -> school-authorised assignment
  // Condition B: Different school -> Pending student acceptance (+ guardian consent if minor)
  const status = sameSchool ? 'Active' : 'Pending';
  const conditionType = sameSchool ? 'same_school' : 'external_request';

  db.prepare(
    `INSERT INTO mentorships (id, faculty_user_id, student_id, condition_type, status, school_verified, guardian_consent, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(id, facultyUser.id, studentId, conditionType, status, sameSchool ? 1 : 0, String(notes || '').slice(0, 300), now, now);

  audit(facultyUser.id, facultyUser.role, 'MENTORSHIP_REQUESTED', 'mentorship', id, `Student=${studentId}; type=${conditionType}; status=${status}`);
  return db.prepare('SELECT * FROM mentorships WHERE id = ?').get(id);
}

function respondMentorship(db, audit, studentUser, mentorshipId, { accept, guardianConsent }) {
  const m = db.prepare('SELECT * FROM mentorships WHERE id = ?').get(mentorshipId);
  if (!m) throw Object.assign(new Error('Mentorship request not found.'), { status: 404 });
  if (studentUser.role !== 'student' || studentUser.student_id !== m.student_id) {
    throw Object.assign(new Error('You can only respond to your own mentorship requests.'), { status: 403 });
  }
  if (m.status !== 'Pending') {
    throw Object.assign(new Error('This mentorship request is no longer pending.'), { status: 409 });
  }

  const student = db.prepare('SELECT age FROM students WHERE id = ?').get(m.student_id);
  if (accept && student && student.age !== null && student.age < 18 && !guardianConsent) {
    throw Object.assign(new Error('Guardian consent is required for students under 18 to accept external mentorship.'), { status: 422 });
  }

  const nextStatus = accept ? 'Active' : 'Rejected';
  const now = new Date().toISOString();
  db.prepare('UPDATE mentorships SET status = ?, guardian_consent = ?, updated_at = ? WHERE id = ?')
    .run(nextStatus, guardianConsent ? 1 : 0, now, mentorshipId);

  audit(studentUser.id, studentUser.role, 'MENTORSHIP_RESPONDED', 'mentorship', mentorshipId, `Status=${nextStatus}`);
  return db.prepare('SELECT * FROM mentorships WHERE id = ?').get(mentorshipId);
}

function revokeMentorship(db, audit, actor, mentorshipId) {
  const m = db.prepare('SELECT * FROM mentorships WHERE id = ?').get(mentorshipId);
  if (!m) throw Object.assign(new Error('Mentorship not found.'), { status: 404 });
  const isOwner = (actor.role === 'faculty' && m.faculty_user_id === actor.id)
    || (actor.role === 'student' && actor.student_id === m.student_id)
    || actor.role === 'admin';
  if (!isOwner) throw Object.assign(new Error('Not authorised to revoke this mentorship.'), { status: 403 });

  db.prepare('UPDATE mentorships SET status = ?, updated_at = ? WHERE id = ?').run('Revoked', new Date().toISOString(), mentorshipId);
  audit(actor.id, actor.role, 'MENTORSHIP_REVOKED', 'mentorship', mentorshipId, 'Mentorship revoked');
  return db.prepare('SELECT * FROM mentorships WHERE id = ?').get(mentorshipId);
}

function listMentorshipsForUser(db, user) {
  if (user.role === 'faculty') {
    return db.prepare(
      `SELECT m.*, s.name AS student_name, s.district, s.class_level
       FROM mentorships m JOIN students s ON m.student_id = s.id
       WHERE m.faculty_user_id = ? ORDER BY m.updated_at DESC`
    ).all(user.id);
  }
  if (user.role === 'student') {
    return db.prepare(
      `SELECT m.*, u.name AS faculty_name, u.org_id AS faculty_org_id
       FROM mentorships m JOIN users u ON m.faculty_user_id = u.id
       WHERE m.student_id = ? ORDER BY m.updated_at DESC`
    ).all(user.student_id);
  }
  if (user.role === 'admin') return db.prepare('SELECT * FROM mentorships ORDER BY updated_at DESC').all();
  return [];
}

function isActivelyMentoring(db, facultyUserId, studentId) {
  const row = db.prepare('SELECT 1 FROM mentorships WHERE faculty_user_id = ? AND student_id = ? AND status = ?')
    .get(facultyUserId, studentId, 'Active');
  return !!row;
}

module.exports = {
  requestMentorship,
  respondMentorship,
  revokeMentorship,
  listMentorshipsForUser,
  isActivelyMentoring
};
