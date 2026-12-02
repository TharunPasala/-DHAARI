'use strict';
const crypto = require('crypto');

// Never use a hardcoded static secret in production; generate an ephemeral CSPRNG secret if env var is unset.
const PROCESS_SECRET = process.env.DHAARI_AUTH_SECRET || crypto.randomBytes(32).toString('hex');

function getAuthSecret() {
  return PROCESS_SECRET;
}

function validatePasswordStrength(password) {
  const s = String(password || '');
  if (s.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Password must include at least one letter and one number.';
  return null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !String(storedHash).includes(':')) return false;
  const [salt, expectedHex] = String(storedHash).split(':');
  const derived = crypto.scryptSync(String(password), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function createRateLimiter() {
  const buckets = new Map();
  return function checkRate(key, maxRequests = 30, windowMs = 60 * 1000) {
    const now = Date.now();
    const entry = buckets.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + windowMs;
    }
    entry.count += 1;
    buckets.set(key, entry);
    return {
      allowed: entry.count <= maxRequests,
      remaining: Math.max(0, maxRequests - entry.count),
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000)
    };
  };
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self)');
}

function generateApiKey() {
  const raw = `dhaari_live_${crypto.randomBytes(24).toString('hex')}`;
  return { raw, prefix: raw.slice(0, 18), hash: hashApiKey(raw) };
}

function hashApiKey(raw) {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

module.exports = {
  getAuthSecret,
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  createRateLimiter,
  applySecurityHeaders,
  generateApiKey,
  hashApiKey
};
