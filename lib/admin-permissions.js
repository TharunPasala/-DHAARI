'use strict';

// Granular administrator permissions.
// Platform owner (admin_level = 'superadmin') implicitly holds every permission
// plus owner-only powers (admin management, developer keys, settings, approvals).
// Ordinary administrators (admin_level = 'admin') hold only the permissions listed
// in users.admin_permissions (JSON array).

const PERMISSIONS = Object.freeze({
  verification: 'Review identity and organisation verification requests and open encrypted documents (reason required, audited).',
  api_review: 'Review organisation API integration requests, monitor API usage and revoke organisation API keys.',
  content: 'Publish verified schemes and moderate educator learning videos.',
  credentials: 'Revoke issued credentials on behalf of the platform.',
  finance: 'View revenue and orders, settle sandbox payments, and request refunds, payouts and plan changes (owner approval required above the threshold).',
  audit: 'Read and filter the audit log.'
});

const ALL_PERMISSIONS = Object.freeze(Object.keys(PERMISSIONS));

// Least-privilege default for newly created administrators. Finance, API review and
// credential revocation must be granted explicitly by the platform owner.
const DEFAULT_NEW_ADMIN_PERMISSIONS = Object.freeze(['verification', 'content', 'audit']);

const OWNER_ONLY_POWERS = Object.freeze([
  'Create, re-permission, revoke and reinstate administrators',
  'Create and revoke platform developer API keys',
  'Change platform settings (document retention, finance approval threshold, verification SLA)',
  'Delete any verification document',
  'Approve or reject finance requests raised by administrators',
  'Record audit-log reviews'
]);

function permissionsOf(user) {
  if (!user || user.role !== 'admin') return [];
  if (user.admin_level === 'superadmin') return ALL_PERMISSIONS.slice();
  if (user.admin_level !== 'admin') return [];
  try {
    const parsed = JSON.parse(user.admin_permissions || '[]');
    return Array.isArray(parsed) ? ALL_PERMISSIONS.filter(p => parsed.includes(p)) : [];
  } catch {
    return [];
  }
}

function hasPermission(user, permission) {
  return permissionsOf(user).includes(permission);
}

function normalizePermissions(input) {
  if (!Array.isArray(input)) {
    throw Object.assign(new Error('Permissions must be a list.'), { status: 422 });
  }
  const unique = [...new Set(input.map(String))];
  const unknown = unique.filter(p => !ALL_PERMISSIONS.includes(p));
  if (unknown.length) throw Object.assign(new Error(`Unknown administrator permission: ${unknown.join(', ')}`), { status: 422 });
  return ALL_PERMISSIONS.filter(p => unique.includes(p));
}

function catalogue() {
  return {
    permissions: ALL_PERMISSIONS.map(id => ({ id, description: PERMISSIONS[id] })),
    defaultForNewAdmin: DEFAULT_NEW_ADMIN_PERMISSIONS.slice(),
    ownerOnly: OWNER_ONLY_POWERS.slice()
  };
}

module.exports = {
  PERMISSIONS,
  ALL_PERMISSIONS,
  DEFAULT_NEW_ADMIN_PERMISSIONS,
  OWNER_ONLY_POWERS,
  permissionsOf,
  hasPermission,
  normalizePermissions,
  catalogue
};
