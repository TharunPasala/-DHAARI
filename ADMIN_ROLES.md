# DHAARI — Administrator roles, privileges and duties

This file defines who can do what in the Admin Workspace, what each person is responsible for, and how the controls are enforced in code.

- Setup and recovery commands: [ADMIN_SETUP.md](ADMIN_SETUP.md)
- Permission rules: `lib/admin-permissions.js`
- Finance approvals: `lib/admin-approvals.js`
- Tests: `test/admin-roles.test.js`

---

## 1. Two levels of administrator

| | **Platform owner** (`superadmin`) | **Administrator** (`admin`) |
|---|---|---|
| How many | Exactly one | As many as needed |
| Created by | `npm run admin:bootstrap` (local machine, one time only) | Platform owner, from the Admin Workspace |
| Permissions | All six permissions, always | Only the permissions the owner grants |
| Owner-only controls | Yes | No, even if granted all six permissions |
| Sign-in | Separate administrator sign-in. Session lasts 2 hours | Same |
| Password recovery | `npm run admin:reset-password` (local machine only) | Owner revokes the account and reinstates it, or creates a new one |
| Can be revoked from the UI | No. Use ownership transfer | Yes, by the owner |

Administrators cannot self-register, and they cannot sign in through the ordinary student or organisation sign-in.

---

## 2. The six administrator permissions

Each administrator holds zero or more of these. The server checks the permission on every request, so hiding a button is never the only protection.

| Permission | What it allows | API routes |
|---|---|---|
| `verification` | 1. See the verification queue (with overdue flags)<br>2. Approve, reject, mark under review, or request more information<br>3. Open encrypted documents. A reason is required and is written to the audit log | `GET /api/admin/verifications`<br>`POST /api/admin/verifications/decide`<br>`GET /api/admin/verification-documents/:id` (+ `X-Access-Reason` header) |
| `api_review` | 1. Approve or reject organisation API integration requests (scopes, rate limit)<br>2. See all organisation API keys and their activity<br>3. Revoke organisation API keys | `GET/POST /api/admin/api-integration-requests[/decide]`<br>`GET /api/admin/api-clients`, `GET /api/admin/api-activity`<br>`POST /api/admin/api-clients/revoke`<br>admin view of `GET /api/org-api/clients`, `GET /api/org-api/integration-requests` |
| `content` | 1. Publish verified schemes<br>2. Publish, unpublish or remove educator videos | `POST /api/admin/schemes`<br>`POST /api/videos/moderate` |
| `credentials` | Revoke any issued credential on behalf of the platform | `POST /api/credentials/revoke` |
| `finance` | 1. View revenue and all marketplace orders<br>2. Settle sandbox demo payments<br>3. **Request** refunds, payouts and plan changes. These go through maker–checker (section 4) | `GET /api/admin/revenue`, `GET /api/marketplace/orders`<br>`POST /api/admin/billing/demo-payment`<br>`POST /api/admin/billing/refunds`, `POST /api/admin/marketplace/payouts/paid`, `POST /api/admin/billing/plans`<br>`GET /api/admin/approvals`, `POST /api/admin/approvals/cancel` |
| `audit` | Read, filter and page through the audit log | `GET /api/admin/audit-logs?action=&actor=&targetType=&targetId=&from=&to=&limit=&before=` |

**Default for a new administrator:** `verification`, `content`, `audit`.
The owner must grant `finance`, `api_review` and `credentials` explicitly.

Every administrator, whatever their permissions, can see the read-only overview of students and mentorships (`/api/bootstrap`, `/api/facilitator`).

---

## 3. Owner-only controls

These require `superadmin`. Granting permissions does not unlock them.

1. Create administrators, change their permissions, revoke them and reinstate them
2. Create and revoke platform developer API keys, and see their activity
3. Change platform settings:
   - Document retention: 30–3,650 days (default 365)
   - Finance approval threshold: ₹0–₹10,00,000 (default ₹0)
   - Verification SLA: 12–720 hours (default 48)
4. Delete any verification document
5. Approve or reject finance requests from administrators
6. Record audit-log reviews (`POST /api/admin/audit-reviews`)

| Owner-only route | Purpose |
|---|---|
| `GET/POST /api/admin/admins` | List admins with permissions, status and last sign-in; create an admin |
| `POST /api/admin/admins/permissions` | Change permissions; `reinstate: true` restores a revoked admin |
| `POST /api/admin/admins/revoke` | Revoke access |
| `GET/POST /api/admin/settings` | Platform settings |
| `GET/POST /api/admin/developer-keys[/revoke]`, `GET /api/admin/developer-api-activity` | Platform developer keys |
| `POST /api/admin/verification-documents/delete` | Erase a document |
| `POST /api/admin/approvals/decide` | Approve or reject a finance request |
| `POST /api/admin/audit-reviews` | Mark the audit log reviewed |

---

## 4. Finance maker–checker

Money-moving actions need two people once an ordinary administrator is involved.

| Who acts | Refund / payout ≤ threshold | Refund / payout > threshold | Billing plan change |
|---|---|---|---|
| Platform owner | Runs immediately (audited) | Runs immediately (audited) | Runs immediately (audited) |
| Admin with `finance` | Runs immediately (audited as within threshold) | **Pending approval** | **Pending approval** |

How it works:

1. The admin submits the action with a reason of at least 10 characters. The server returns `202` and a pending approval. Nothing changes yet.
2. Only one pending request is allowed per item. A second request for the same item gets `409`.
3. The owner sees the request in **Finance approvals** and chooses **Approve and execute** or **Reject**. Rejecting needs a reason.
4. Nobody can approve their own request. This still holds after an ownership transfer.
5. If the action can no longer run when it is approved (for example, a payout was already reconciled), the request is marked `Failed`. Nothing partial is applied.
6. The requester can cancel a pending request.
7. When an administrator is revoked, their pending requests are cancelled automatically.

The threshold starts at ₹0, so every administrator refund and payout needs owner approval until the owner raises it.

---

## 5. Duties

### Platform owner

1. **Weekly:** read the audit log. Filter by `FINANCE_`, `ADMIN_`, `VERIFICATION_DOCUMENT_ACCESSED` and `API_`. Then click **Mark audit log reviewed**. The workspace shows how many entries are waiting since the last review.
2. **Daily (on working days):** clear **Finance approvals**. Check each request against the payment provider before approving.
3. **Monthly:** review the administrator list. Remove permissions nobody is using. Revoke leavers on their last day. Check the last sign-in dates.
4. **On every new hire:** grant the fewest permissions that let the person do the job. Share the temporary password only through an approved secure channel.
5. Keep platform settings deliberate: retention matches your notices, the threshold matches your risk appetite, and the SLA is one you can meet.
6. Keep the owner password in a password manager. Protect `DHAARI_DOCUMENT_ENCRYPTION_KEY` and database backups separately.
7. Rotate or revoke developer keys that are no longer used.

### Administrator — `verification`

1. Clear the queue within the SLA. Requests past it show a red **Overdue** badge.
2. Open a document only to decide a request. Write a specific reason, for example "Identity check for VER-…". Never download documents for any other purpose.
3. Write a clear decision note for every outcome. The applicant sees the reason.
4. Do not decide a request that involves you or someone you know. Pass it to another verifier or the owner. The server blocks you from deciding your own request.

### Administrator — `api_review`

1. Approve only verified organisations, with the narrowest scopes and rate limit that meet the stated purpose.
2. Check API activity weekly. Revoke keys that show misuse or that are no longer needed, and record why.

### Administrator — `content`

1. Publish only schemes from an official source, with a working official link and deadline.
2. Act on reported videos within the SLA. Remove anything unsafe or misleading.

### Administrator — `credentials`

1. Revoke a credential only with evidence, such as an issuer request, fraud or an error. Always record the reason.

### Administrator — `finance`

1. Reconcile every refund and payout with the payment provider before you request it.
2. Give a reason the owner can verify, such as a ticket number or provider reference.
3. Never ask the owner to approve something you have not checked yourself.

### Administrator — `audit`

1. Escalate anything unusual to the owner, for example repeated document access, out-of-hours finance actions, or unexpected permission changes.

---

## 6. Account lifecycle

| Event | What to do | Effect |
|---|---|---|
| New administrator | Owner: Admin Workspace → **Create administrator**, tick permissions | Account created with the ticked permissions (default: verification, content, audit) |
| Change of duties | Owner: tick or untick permissions → **Save permissions** | Applies on the admin's next request. No sign-out needed |
| Administrator leaves | Owner: **Revoke admin access** | Access removed, active sessions ended, pending finance requests cancelled |
| Administrator returns | Owner: tick permissions → **Reinstate with these permissions** | Account restored with the same email |
| Owner forgets password | `npm run admin:reset-password` on the server machine | Password reset, owner sessions revoked, backup taken |
| Owner hands over the platform | `npm run admin:transfer-owner` on the server machine | See section 7 |

---

## 7. Transferring platform ownership

1. The new owner must already be an **active** administrator.
2. Stop the DHAARI server.
3. In the project folder, run `npm run admin:transfer-owner` (`npm.cmd run admin:transfer-owner` in PowerShell).
4. Enter the current owner's email and password, the new owner's email, and type `TRANSFER` to confirm.
5. The command then:
   - Saves a private database backup in `data/`
   - Makes the new account the platform owner
   - Keeps the old owner as an administrator with all six permissions. The new owner can narrow or revoke them
   - Signs out both accounts
   - Cancels the new owner's own pending finance requests, so they can never approve them
   - Writes `PLATFORM_OWNERSHIP_TRANSFERRED` to the audit log
6. Restart the server. Both people sign in again.

---

## 8. What the audit log records

Every privileged action writes an entry with who did it, their level, the target and a detail line. Key actions:

| Area | Actions |
|---|---|
| Admin accounts | `ADMIN_CREATED`, `ADMIN_PERMISSIONS_UPDATED`, `ADMIN_REVOKED`, `ADMIN_REINSTATED`, `PLATFORM_OWNERSHIP_TRANSFERRED`, `SUPERADMIN_PASSWORD_RESET_LOCAL` |
| Verification | `VERIFICATION_DECIDED`, `VERIFICATION_DOCUMENT_ACCESSED` (with reason), `VERIFICATION_DOCUMENT_DELETED`, `VERIFICATION_DOCUMENT_RETENTION_PURGE` |
| Finance | `FINANCE_APPROVAL_REQUESTED/APPROVED/REJECTED/CANCELLED/FAILED`, `FINANCE_ACTION_WITHIN_THRESHOLD`, `BILLING_REFUND_STATUS_UPDATED`, `MARKETPLACE_PAYOUT_RECORDED`, `BILLING_PLAN_CONFIGURED`, `BILLING_DEMO_PAYMENT_UPDATED` |
| API | `API_INTEGRATION_DECIDED`, API key revocations, developer key events |
| Content | `SCHEME_PUBLISHED`, `VIDEO_MODERATED`, `CREDENTIAL_REVOKED` |
| Oversight | `ADMIN_SETTING_UPDATED`, `AUDIT_LOG_REVIEWED` |

---

## 9. Upgrading an existing installation

Migration `004_admin_permissions` runs automatically on the next start. It:

1. Adds `users.admin_permissions` and the `admin_approvals` table
2. Gives **existing** ordinary administrators all six permissions, so nothing they could do before breaks. The owner should then narrow them (section 6)
3. Seeds the default settings: finance threshold ₹0 and verification SLA 48 hours

Behaviour changes to tell your team about:

1. Opening a verification document now asks for a reason.
2. Administrator refunds, payouts and plan changes now wait for owner approval, unless they are at or below the threshold.
3. Each Admin Workspace card appears only for administrators who hold the matching permission.

---

## 10. Limits of this release

1. There are six fixed permissions. Custom roles are not supported.
2. Approvals do not send email or push notifications. The owner checks the **Finance approvals** card.
3. Audit-log review is recorded but not enforced. Nothing blocks the platform if the weekly review is missed.
4. These are technical controls, not a legal-compliance certification.
