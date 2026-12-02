'use strict';
// Authentication and session helpers for DHAARI V2.
// Uses HMAC-SHA256 signed tokens and scrypt password hashes.
// When no external SMS/email provider is configured, runs in clearly-labelled DEMO mode.
const crypto = require('crypto');
const { getAuthSecret, verifyPassword } = require('./security');

const DEFAULT_SECRET = getAuthSecret();

function isSmsConfigured() {
  return !!(process.env.SMS_PROVIDER_KEY && process.env.SMS_PROVIDER_SENDER);
}
function isEmailConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER);
}

function normalizeMobile(v) {
  const digits = String(v || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits.length === 10 && /^[6-9]/.test(digits) ? digits : null;
}

function normalizeEmail(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s : null;
}

function generateOtp() {
  return String(crypto.randomInt(100000, 999999));
}

function signToken(payload, secret = DEFAULT_SECRET, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const data = { ...payload, exp: Date.now() + ttlMs, jti: crypto.randomBytes(8).toString('hex') };
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token, revokedSet, secret = DEFAULT_SECRET) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data || data.exp < Date.now()) return null;
    if (revokedSet && data.jti && revokedSet.has(data.jti)) return null;
    return data;
  } catch {
    return null;
  }
}

// Password verification is imported from ./security

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    role: u.role,
    studentId: u.studentId || null,
    name: u.name,
    mobile: u.mobile || null,
    email: u.email || null,
    verified: !!u.verified,
    language: u.language || 'English',
    orgId: u.orgId || null,
    cluster: u.cluster || null
  };
}

module.exports = {
  isSmsConfigured,
  isEmailConfigured,
  normalizeMobile,
  normalizeEmail,
  generateOtp,
  signToken,
  verifyToken,
  verifyPassword,
  publicUser
};
