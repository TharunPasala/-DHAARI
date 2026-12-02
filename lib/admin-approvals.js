'use strict';
// Maker–checker control for money-moving administrator actions.
// - Platform owner actions execute directly (audited as owner actions).
// - Ordinary administrators with the `finance` permission may execute refunds and
//   payouts at or below the owner-configured threshold directly; anything above it,
//   and every billing-plan change, becomes a pending approval that only the platform
//   owner can approve. The requester can never approve their own request.
const crypto = require('crypto');
const { markPayoutPaid, updateRefund, configurePlan, validatePlanInput } = require('./billing');

const ACTIONS = Object.freeze({
  refund: { label: 'Refund status change', thresholded: true },
  payout: { label: 'Marketplace payout recorded as paid', thresholded: true },
  billing_plan: { label: 'Billing plan create/update', thresholded: false }
});

const err = (status, message) => Object.assign(new Error(message), { status });
const nowIso = () => new Date().toISOString();

function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS admin_approvals (
    id TEXT PRIMARY KEY,
    action_type TEXT NOT NULL CHECK (action_type IN ('refund','payout','billing_plan')),
    target_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    amount_inr INTEGER,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Cancelled','Failed')),
    requested_by TEXT NOT NULL REFERENCES users(id),
    request_reason TEXT NOT NULL,
    decided_by TEXT REFERENCES users(id),
    decision_reason TEXT,
    result_json TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_admin_approvals_status ON admin_approvals(status, created_at);`);
}

function financeThreshold(db) {
  const row = db.prepare("SELECT value FROM admin_settings WHERE key='finance_approval_threshold_inr'").get();
  const value = Number(row?.value ?? 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

// Validates the request against current data and returns { targetId, amountInr, payload }.
function describe(db, actionType, input) {
  input = input || {};
  if (actionType === 'refund') {
    if (!['Refund Pending', 'Refunded'].includes(input.status)) throw err(422, 'Invalid refund status.');
    const t = db.prepare("SELECT id,amount_inr FROM transactions WHERE id=? AND status IN ('Successful','Refund Pending')").get(String(input.transactionId || ''));
    if (!t) throw err(404, 'Successful or refund pending transaction not found.');
    return { targetId: t.id, amountInr: t.amount_inr, payload: { transactionId: t.id, status: input.status } };
  }
  if (actionType === 'payout') {
    const p = db.prepare('SELECT id,amount_inr,status FROM marketplace_payouts WHERE id=?').get(String(input.payoutId || ''));
    if (!p) throw err(404, 'Payout not found.');
    if (p.status !== 'Processing') throw err(409, 'Only settled marketplace payments can be marked paid.');
    return { targetId: p.id, amountInr: p.amount_inr, payload: { payoutId: p.id, providerReference: String(input.providerReference || '').slice(0, 120) } };
  }
  if (actionType === 'billing_plan') {
    const x = validatePlanInput(input);
    return { targetId: x.id, amountInr: x.priceInr, payload: x };
  }
  throw err(422, 'Unknown approval action.');
}

function execute(db, audit, actor, actionType, payload) {
  if (actionType === 'refund') return updateRefund(db, audit, actor, payload);
  if (actionType === 'payout') return markPayoutPaid(db, audit, actor, payload);
  if (actionType === 'billing_plan') return configurePlan(db, audit, actor, payload);
  throw err(422, 'Unknown approval action.');
}

// Entry point used by the finance routes. Returns [httpStatus, body].
function requestOrExecute(db, audit, user, actionType, input) {
  const info = describe(db, actionType, input);
  if (user.admin_level === 'superadmin') {
    return [200, { ...execute(db, audit, user, actionType, info.payload), approval: 'owner_direct' }];
  }
  const threshold = financeThreshold(db);
  if (ACTIONS[actionType].thresholded && info.amountInr <= threshold) {
    const result = execute(db, audit, user, actionType, info.payload);
    audit(user.id, 'admin', 'FINANCE_ACTION_WITHIN_THRESHOLD', actionType, info.targetId, `Amount=${info.amountInr}; threshold=${threshold}`);
    return [200, { ...result, approval: 'within_threshold' }];
  }
  const reason = String(input?.reason || '').trim();
  if (reason.length < 10) throw err(422, 'Give a reason of at least 10 characters for the platform owner to review.');
  const duplicate = db.prepare("SELECT id FROM admin_approvals WHERE action_type=? AND target_id=? AND status='Pending'").get(actionType, info.targetId);
  if (duplicate) throw err(409, `An approval request (${duplicate.id}) is already pending for this item.`);
  const id = `APR-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  db.prepare(`INSERT INTO admin_approvals(id,action_type,target_id,payload_json,amount_inr,status,requested_by,request_reason,created_at)
    VALUES(?,?,?,?,?,'Pending',?,?,?)`).run(id, actionType, info.targetId, JSON.stringify(info.payload), info.amountInr ?? null, user.id, reason.slice(0, 1000), nowIso());
  audit(user.id, 'admin', 'FINANCE_APPROVAL_REQUESTED', 'admin_approval', id, `${actionType} target=${info.targetId}; amount=${info.amountInr}`);
  return [202, { ok: true, pendingApproval: getApproval(db, id), message: 'Sent to the platform owner for approval.' }];
}

function getApproval(db, id) {
  const row = db.prepare(`SELECT a.*,r.name AS requester_name,r.email AS requester_email,d.name AS decider_name
    FROM admin_approvals a JOIN users r ON r.id=a.requested_by LEFT JOIN users d ON d.id=a.decided_by WHERE a.id=?`).get(id);
  if (!row) return null;
  return { ...row, payload: JSON.parse(row.payload_json), label: ACTIONS[row.action_type]?.label || row.action_type };
}

function listApprovals(db, user, status) {
  const where = [];
  const args = [];
  if (status) { where.push('a.status=?'); args.push(status); }
  if (user.admin_level !== 'superadmin') { where.push('a.requested_by=?'); args.push(user.id); }
  const rows = db.prepare(`SELECT a.id FROM admin_approvals a ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.created_at DESC LIMIT 200`).all(...args);
  return rows.map(r => getApproval(db, r.id));
}

function decideApproval(db, audit, owner, id, decision) {
  if (owner.admin_level !== 'superadmin') throw err(403, 'Platform-owner access required.');
  const row = db.prepare('SELECT * FROM admin_approvals WHERE id=?').get(String(id || ''));
  if (!row) throw err(404, 'Approval request not found.');
  if (row.status !== 'Pending') throw err(409, `Approval request is already ${row.status}.`);
  if (row.requested_by === owner.id) throw err(403, 'The requester cannot approve their own request.');
  const status = decision?.status;
  if (!['Approved', 'Rejected'].includes(status)) throw err(422, 'Decision must be Approved or Rejected.');
  const reason = String(decision?.reason || '').trim();
  if (status === 'Rejected' && reason.length < 5) throw err(422, 'A rejection reason is required.');
  const at = nowIso();
  if (status === 'Rejected') {
    db.prepare("UPDATE admin_approvals SET status='Rejected',decided_by=?,decision_reason=?,decided_at=? WHERE id=?").run(owner.id, reason.slice(0, 1000), at, row.id);
    audit(owner.id, 'superadmin', 'FINANCE_APPROVAL_REJECTED', 'admin_approval', row.id, reason.slice(0, 300));
    return getApproval(db, row.id);
  }
  try {
    const result = execute(db, audit, owner, row.action_type, JSON.parse(row.payload_json));
    db.prepare("UPDATE admin_approvals SET status='Approved',decided_by=?,decision_reason=?,decided_at=?,result_json=? WHERE id=?").run(owner.id, reason.slice(0, 1000), at, JSON.stringify(result).slice(0, 4000), row.id);
    audit(owner.id, 'superadmin', 'FINANCE_APPROVAL_APPROVED', 'admin_approval', row.id, `${row.action_type} target=${row.target_id}`);
  } catch (e) {
    db.prepare("UPDATE admin_approvals SET status='Failed',decided_by=?,decision_reason=?,decided_at=?,result_json=? WHERE id=?").run(owner.id, reason.slice(0, 1000), at, JSON.stringify({ error: e.message }), row.id);
    audit(owner.id, 'superadmin', 'FINANCE_APPROVAL_FAILED', 'admin_approval', row.id, e.message);
    throw err(409, `Approved, but the action could not be completed: ${e.message}`);
  }
  return getApproval(db, row.id);
}

function cancelApproval(db, audit, user, id) {
  const row = db.prepare('SELECT * FROM admin_approvals WHERE id=?').get(String(id || ''));
  if (!row) throw err(404, 'Approval request not found.');
  if (row.requested_by !== user.id) throw err(403, 'Only the requester can cancel this request.');
  if (row.status !== 'Pending') throw err(409, `Approval request is already ${row.status}.`);
  db.prepare("UPDATE admin_approvals SET status='Cancelled',decided_at=? WHERE id=?").run(nowIso(), row.id);
  audit(user.id, user.admin_level, 'FINANCE_APPROVAL_CANCELLED', 'admin_approval', row.id, 'Cancelled by requester');
  return getApproval(db, row.id);
}

module.exports = { ACTIONS, ensureTable, financeThreshold, requestOrExecute, listApprovals, decideApproval, cancelApproval };
