'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/ogg']);
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

function isVerifiedFacultyWithDegree(db, user) {
  if (!user || user.role !== 'faculty' || user.verification_status !== 'Verified') return false;
  const ver = db.prepare(
    'SELECT degree_verified, affiliation_verified FROM verification_requests WHERE user_id = ? AND status = ? ORDER BY reviewed_at DESC LIMIT 1'
  ).get(user.id, 'Verified');
  return !!(ver && ver.degree_verified === 1);
}

function uploadLectureVideo(db, audit, uploadDir, user, input) {
  if (!isVerifiedFacultyWithDegree(db, user)) {
    throw Object.assign(
      new Error('Only verified faculty members with a verified degree/qualification can upload lecture videos.'),
      { status: 403 }
    );
  }

  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  const subject = String(input.subject || '').trim();
  const topic = String(input.topic || '').trim();
  const language = String(input.language || 'English').trim();
  const educationLevel = String(input.educationLevel || 'Class 10').trim();
  const mimeType = String(input.mimeType || 'video/mp4').trim().toLowerCase();

  if (!title || !subject || !topic) {
    throw Object.assign(new Error('Title, subject, and topic are required.'), { status: 422 });
  }
  if (!ALLOWED_VIDEO_MIMES.has(mimeType)) {
    throw Object.assign(new Error('Unsupported video format. Allowed: video/mp4, video/webm, video/ogg.'), { status: 422 });
  }

  const rawBuffer = input.base64Data
    ? Buffer.from(String(input.base64Data), 'base64')
    : Buffer.from(String(input.demoContent || 'DHAARI-VIDEO-PLACEHOLDER'));

  if (rawBuffer.length > MAX_VIDEO_BYTES) {
    throw Object.assign(new Error('Video exceeds maximum allowed size (50 MB).'), { status: 413 });
  }

  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
  const ext = mimeType === 'video/webm' ? '.webm' : mimeType === 'video/ogg' ? '.ogg' : '.mp4';
  const id = `VID-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const filePath = path.join(uploadDir, `${id}${ext}`);
  fs.writeFileSync(filePath, rawBuffer);

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO videos
     (id, faculty_user_id, title, description, subject, topic, language, education_level, file_path, mime_type, size_bytes, status, report_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Moderation', 0, ?)`
  ).run(id, user.id, title.slice(0, 120), description.slice(0, 500), subject.slice(0, 60), topic.slice(0, 80), language, educationLevel, filePath, mimeType, rawBuffer.length, now);

  audit(user.id, user.role, 'VIDEO_UPLOADED', 'video', id, `Uploaded "${title}" (${mimeType}, ${rawBuffer.length} bytes)`);
  return db.prepare('SELECT * FROM videos WHERE id = ?').get(id);
}

function listVideos(db, { includeAll = false } = {}) {
  const sql = includeAll
    ? `SELECT v.*, u.name AS faculty_name FROM videos v JOIN users u ON v.faculty_user_id = u.id ORDER BY v.created_at DESC`
    : `SELECT v.*, u.name AS faculty_name FROM videos v JOIN users u ON v.faculty_user_id = u.id WHERE v.status = 'Published' ORDER BY v.created_at DESC`;
  return db.prepare(sql).all();
}

function moderateVideo(db, audit, actor, videoId, status) {
  const allowed = ['Pending Moderation', 'Published', 'Unpublished', 'Removed'];
  if (!allowed.includes(status)) throw Object.assign(new Error('Invalid video status.'), { status: 422 });
  const vid = db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId);
  if (!vid) throw Object.assign(new Error('Video not found.'), { status: 404 });
  if (actor.role !== 'admin' && vid.faculty_user_id !== actor.id) {
    throw Object.assign(new Error('Not authorised to moderate this video.'), { status: 403 });
  }
  if (actor.role !== 'admin' && status === 'Published') {
    throw Object.assign(new Error('Only platform administrators can publish moderated videos.'), { status: 403 });
  }
  db.prepare('UPDATE videos SET status = ? WHERE id = ?').run(status, videoId);
  audit(actor.id, actor.role, 'VIDEO_MODERATED', 'video', videoId, `Status=${status}`);
  return db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId);
}

function reportVideo(db, audit, user, videoId, reason) {
  const vid = db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId);
  if (!vid) throw Object.assign(new Error('Video not found.'), { status: 404 });
  db.prepare('UPDATE videos SET report_count = report_count + 1, status = CASE WHEN report_count + 1 >= 3 THEN ? ELSE status END WHERE id = ?')
    .run('Reported', videoId);
  audit(user.id, user.role, 'VIDEO_REPORTED', 'video', videoId, String(reason || 'Reported by user').slice(0, 200));
  return db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId);
}

module.exports = {
  isVerifiedFacultyWithDegree,
  uploadLectureVideo,
  listVideos,
  moderateVideo,
  reportVideo
};
