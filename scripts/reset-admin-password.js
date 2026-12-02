'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, validatePasswordStrength } = require('../lib/security');
const { openDatabase } = require('../db/database');

function ask(question, hidden = false) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    if (!hidden) return stdin.once('data', buffer => resolve(String(buffer).trim()));
    if (!stdin.isTTY || !stdin.setRawMode) return reject(new Error('Run this command in an interactive terminal so the password can be entered securely.'));
    stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    const onKey = buffer => {
      const key = String(buffer);
      if (key === '\u0003') {
        stdin.setRawMode(false);
        stdin.pause();
        return reject(new Error('Password reset cancelled.'));
      }
      if (key === '\r' || key === '\n') {
        stdin.off('data', onKey);
        stdin.setRawMode(false);
        stdin.pause();
        process.stdout.write('\n');
        return resolve(value);
      }
      if (key === '\u007f') value = value.slice(0, -1);
      else if (key >= ' ' && key <= '~') value += key;
    };
    stdin.on('data', onKey);
  });
}

(async () => {
  const databasePath = path.join(__dirname, '..', 'data', 'dhaari_v3.sqlite');
  if (!fs.existsSync(databasePath)) throw new Error(`DHAARI database not found: ${databasePath}`);
  const email = (await ask('Platform-owner email: ')).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter the platform-owner email used during bootstrap.');
  const password = await ask('New password (hidden): ', true);
  const confirmation = await ask('Confirm new password (hidden): ', true);
  if (password !== confirmation) throw new Error('The passwords did not match. No changes were made.');
  const strengthIssue = validatePasswordStrength(password);
  if (strengthIssue) throw new Error(strengthIssue);

  const backupPath = `${databasePath}.before-password-reset-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
  const checkpoint = new DatabaseSync(databasePath);
  try { checkpoint.exec('PRAGMA wal_checkpoint(FULL)'); } finally { checkpoint.close(); }
  fs.copyFileSync(databasePath, backupPath, fs.constants.COPYFILE_EXCL);

  // Run the same additive migrations used by the server before querying admin_level.
  const { db, audit } = openDatabase(databasePath);
  try {
    const hasOwner = !!db.prepare("SELECT 1 FROM users WHERE role='admin' AND admin_level='superadmin' LIMIT 1").get();
    const owner = hasOwner
      ? db.prepare("SELECT id FROM users WHERE lower(email)=? AND role='admin' AND admin_level='superadmin'").get(email)
      : db.prepare("SELECT id FROM users WHERE lower(email)=? AND role='admin'").get(email);
    if (!owner) throw new Error('No matching platform-owner account was found. No password was changed.');
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE users SET password_hash=?,admin_level='superadmin',verified=1 WHERE id=?").run(hashPassword(password), owner.id);
      db.prepare('UPDATE admin_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now, owner.id);
      audit(owner.id, 'superadmin', 'SUPERADMIN_PASSWORD_RESET_LOCAL', 'user', owner.id,
        hasOwner ? 'Password reset through local operator CLI' : 'Platform owner recovered through local operator CLI after schema migration');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    console.log(`Password reset for ${email}. Active administrator sessions were revoked.`);
    console.log(`A private database backup was saved at ${backupPath}`);
  } finally {
    db.close();
  }
})().catch(error => {
  process.stdin.setRawMode?.(false);
  process.stdin.pause();
  console.error(error.message);
  process.exitCode = 1;
});
