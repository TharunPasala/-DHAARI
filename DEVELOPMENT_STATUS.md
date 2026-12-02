# DHAARI V3 — admin, verification, API access, and security report

## Administrator permissions update (migration 004)

- Granular administrator permissions (`verification`, `api_review`, `content`, `credentials`, `finance`, `audit`) enforced server-side on every admin route; owner-only controls unchanged. Least-privilege defaults for new administrators.
- Finance maker–checker: ordinary administrators' refunds/payouts above a configurable threshold and all billing-plan changes need platform-owner approval; self-approval is blocked; revoked administrators' pending requests are cancelled.
- Verification document access requires a stated reason recorded in the audit log; verification queue flags requests past a configurable SLA.
- Audit log filtering, paging and owner review markers.
- Owner can re-permission and reinstate administrators; revocation now also ends sessions in the database.
- Local `admin:transfer-owner` command for platform-ownership transfer with backup and audit.
- Full definitions and duties: [ADMIN_ROLES.md](ADMIN_ROLES.md).

## Implemented

- Added a dedicated administrator sign-in API and interface. Ordinary login, OTP login, recovery, and public registration cannot create or authenticate admin accounts. Platform-owner setup uses the one-time `npm run admin:bootstrap` command and has no source-coded credentials.
- Administrator bearer sessions are limited to two hours, stored in `sessionStorage` by the browser, and persisted/revocable on the server. Super-admin-only APIs provision or revoke ordinary admins, configure retention, and manage a separate platform developer key set.
- Added student, employer, NGO, school, and faculty verification submissions. Role-specific document requirements are enforced before approval. The app stores government IDs encrypted and displays only the document type and final four characters.
- Added PDF/JPEG/PNG uploads up to 10 MB, signature checking, AES-256-GCM encryption at rest, per-file wrapped keys, admin-only retrieval, consent recording, status history, rejection/additional-information notes, user resubmission, owner-controlled retention, and user/super-admin document deletion. Submitted files live outside the static web root.
- Added an administrator verification queue with secure document download and review actions. Approval is blocked until required document types are present. Verification decisions update user/organisation state and audit logs; invalidated organisation status revokes active organisation API keys.
- Added employer/NGO API applications with purpose, systems, expected usage, requested scopes, status history, and applicant-facing review notes. Production API key creation requires an approved application and a verified organisation. Approval limits scopes and requests per minute.
- Expanded the administrator API review queue with requester contact details, submission and decision dates, requested/approved scopes, rate limits, use restrictions, decision notes, accept/reject/review/request-information actions, and active-key revocation. Organisation workspaces now show accessible approval/rejection notices with administrator notes and a refresh control.
- Organisation keys are cryptographically random, stored as SHA-256 hashes, shown only at creation, listed without secret values, revocable by organisation administrators and platform administrators, and monitored with request counts/last-used metadata. API activity is audited. Existing keys are revoked by migration because they were created before the explicit approval gate.
- Added separate platform-owner developer keys with one-time display, hashed storage, scopes, rate limiting, usage logs, and immediate revocation. Organisation and developer credentials cannot be used interchangeably.
- Added `GET /api/docs` and [API_INTEGRATION.md](API_INTEGRATION.md). Only implemented partner endpoints are documented: `GET /api/v1/opportunities` and `GET /api/v1/analytics`.
- Centralised sign-in/register/recovery/language/admin view routing; added browser history support and deep-link restoration. Role navigation is filtered for usability and every protected API independently enforces access.
- Added database migration `003_admin_verification_api` while preserving existing V3 user, organisation, and business tables. It removes the known seeded demo admin, revokes legacy API keys, and adds verification documents, API requests, developer keys/logs, settings, and administrator sessions.

## Test and verification results

Commands run from the project root:

```text
node --check server.js
node --check db/database.js
node --check lib/verification.js
node --check lib/org-api.js
node --check lib/secure-documents.js
node --check scripts/bootstrap-admin.js
node --check public/app.js
node --check public/i18n.js
npm test -- --test-concurrency=1
```

Latest automated result: **43 tests passed, 0 failed** (adds 11 administrator-permission tests in `test/admin-roles.test.js` and one UI contract check; earlier summary follows) (29 backend/security/integration tests plus 2 UI markup/handler contract checks). Coverage includes ordinary-vs-admin login, role escalation, admin management, persistent session revocation, encrypted document bytes, invalid file signatures, administrator-only retrieval, document deletion/key erasure, required document approval gates, organisation verification, API approval before key issuance, cross-organisation approval denial, scope enforcement, request rate limits, API revocation, developer keys, and legacy database migration. Existing student, mentorship, claims, ledger, learning, billing-boundary, and offline-sync tests also pass.

## Manual UI and launcher status

JavaScript syntax and the full automated suite are verified. The administrator sign-in route was inspected in a local browser. The already-running server continued to serve older CSS during final inspection, so restart it from the `DHAARI_FINAL` folder to load the updated fixed login overlay and cache version. Full visual/mobile and end-to-end API decision click-through checks were not completed. The supplied Windows BAT launcher is configured to wait for `/api/health` before opening the browser; it has not been run in a separate Windows desktop session during this pass.

## Security boundaries and operational limits

- Backend role checks use the database account role and current privilege level. Students and organisation users cannot acquire admin capabilities by switching profiles or changing route hashes.
- Document bytes are encrypted outside the static web directory; downloads require a valid administrator session and return `private, no-store` responses. Full government IDs and API secrets are excluded from review metadata, audit messages, and the API client listing.
- Identity-file deletion cryptographically erases the per-file wrapped key and removes the ciphertext file; a minimal verification/audit record remains. Default retention is 365 days and is owner-configurable from 30 to 3,650 days. The operator must choose a policy appropriate to their purposes; no legal-compliance certification is claimed.
- API rate limits are currently in-memory and per process. Use one server process or replace with shared rate-limit storage before horizontal scaling. API data is aggregate/opportunity data only; no student profile endpoint is published.
- The document master key must be backed up separately. Local demo mode creates `data/private-documents/.document-key`; production should set `DHAARI_DOCUMENT_ENCRYPTION_KEY` from a secret manager. Key rotation tooling is not included.
- Bearer authentication avoids cookie-based CSRF, while API keys are header-only. The existing server emits browser security headers and frontend content is escaped. Penetration testing, dependency auditing, external security review, and distributed-rate-limit testing have not been performed.

## Implemented but external or operationally incomplete

- Verification review is manual. DigiLocker, API Setu, university, PAN/Aadhaar validation, SMS/email, and notification delivery are not connected. Verification status is visible in the user's application dashboard, but there is no external email/SMS notifier.
- API anomaly detection is not automated; administrators can inspect activity logs and revoke keys.
- The platform-owner bootstrap command assumes a trusted local operator and machine access. Production deployment should use a controlled setup environment, secrets manager, TLS reverse proxy, backup policy, and operating-system access controls.
- The admin workflow, file storage, uploads, and document encryption are integration-tested locally. They are not independently audited for compliance with Indian data-protection requirements.
- Payment gateway checkout/webhooks remain demo-only as described in [BILLING_INTEGRATION.md](BILLING_INTEGRATION.md). Employer recruitment, NGO programme management, institutional analytics, paid course checkout, and some scholarship administration are existing product-scope gaps.

## Setup references

- Platform owner and document-security setup: [ADMIN_SETUP.md](ADMIN_SETUP.md)
- Organisation API request and usage: [API_INTEGRATION.md](API_INTEGRATION.md)
- Windows startup: [README_WINDOWS.md](README_WINDOWS.md)
- Initial source audit before modifications: [INITIAL_AUDIT.md](INITIAL_AUDIT.md)
