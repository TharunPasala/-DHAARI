'use strict';
// Transfers platform ownership (super-admin) to an existing active administrator.
// Local operator command: requires machine access, the current owner's password,
// and typed confirmation. Creates a private database backup first.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { verifyPassword } = require('../lib/security');
const { openDatabase } = require('../db/database');
const { ALL_PERMISSIONS } = require('../lib/admin-permissions');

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
        return reject(new Error('Ownership transfer cancelled.'));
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

function transferOwnership(db, audit, { ownerEmail, ownerPassword, targetEmail }) {
  ownerEmail = String(ownerEmail || '').toLowerCase();
  targetEmail = String(targetEmail || '').toLowerCase();
  if (ownerEmail === targetEmail) throw new Error('The new owner must be a different administrator.');
  const owner = db.prepare("SELECT id,password_hash FROM users WHERE lower(email)=? AND role='admin' AND admin_level='superadmin'").get(ownerEmail);
  if (!owner || !verifyPassword(ownerPassword, owner.password_hash)) throw new Error('Current platform-owner credentials were not accepted. No changes were made.');
  const target = db.prepare("SELECT id FROM users WHERE lower(email)=? AND role='admin' AND admin_level='admin' AND verified=1").get(targetEmail);
  if (!target) throw new Error('The new owner must already be an active (not revoked) administrator. No changes were made.');
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE users SET admin_level='superadmin',admin_permissions=? WHERE id=?").run(JSON.stringify(ALL_PERMISSIONS), target.id);
    db.prepare("UPDATE users SET admin_level='admin',admin_permissions=? WHERE id=?").run(JSON.stringify(ALL_PERMISSIONS), owner.id);
    db.prepare('UPDATE admin_sessions SET revoked_at=? WHERE user_id IN (?,?) AND revoked_at IS NULL').run(now, owner.id, target.id);
    db.prepare("UPDATE admin_approvals SET status='Cancelled',decided_at=?,decision_reason='Cancelled during platform-ownership transfer' WHERE requested_by=? AND status='Pending'").run(now, target.id);
    audit(owner.id, 'superadmin', 'PLATFORM_OWNERSHIP_TRANSFERRED', 'user', target.id, `Ownership transferred from ${ownerEmail} to ${targetEmail} through local operator CLI`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ownerId: owner.id, newOwnerId: target.id };
}

if (require.main === module) (async () => {
  const databasePath = path.join(__dirname, '..', 'data', 'dhaari_v3.sqlite');
  if (!fs.existsSync(databasePath)) throw new Error(`DHAARI database not found: ${databasePath}`);
  console.log('Platform-ownership transfer. Stop the DHAARI server before continuing.');
  const ownerEmail = (await ask('Current platform-owner email: ')).toLowerCase();
  const ownerPassword = await ask('Current platform-owner password (hidden): ', true);
  const targetEmail = (await ask('New owner email (must be an active administrator): ')).toLowerCase();
  const confirmation = await ask(`Type TRANSFER to make ${targetEmail} the platform owner: `);
  if (confirmation !== 'TRANSFER') throw new Error('Confirmation text did not match. No changes were made.');
  if (ownerEmail === targetEmail) throw new Error('The new owner must be a different administrator.');

  const backupPath = `${databasePath}.before-owner-transfer-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
  const checkpoint = new DatabaseSync(databasePath);
  try { checkpoint.exec('PRAGMA wal_checkpoint(FULL)'); } finally { checkpoint.close(); }
  fs.copyFileSync(databasePath, backupPath, fs.constants.COPYFILE_EXCL);

  const { db, audit } = openDatabase(databasePath);
  try {
    transferOwnership(db, audit, { ownerEmail, ownerPassword, targetEmail });
    console.log(`${targetEmail} is now the platform owner. ${ownerEmail} remains an administrator with all operational permissions;`);
    console.log('the new owner can narrow or revoke that access from the Admin Workspace. Both accounts must sign in again.');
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

module.exports = { transferOwnership };
