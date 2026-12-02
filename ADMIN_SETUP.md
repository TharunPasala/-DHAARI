# Administrator and private-document setup

## One-time platform-owner account

1. Install Node.js 22 LTS or newer and extract DHAARI into a writable private directory.
2. Open a terminal in the project folder and run `npm run admin:bootstrap` once. The command runs the SQLite migrations, asks for the platform owner's name, email, optional Indian mobile, and password, then creates a `superadmin` account. The password prompt is hidden. No administrator account is seeded, and no administrator password is stored in source code.
3. Keep the account details in an approved password manager. Start the application with `START_DHAARI.bat` and choose **Administrator sign in** from the sign-in screen.
4. The first owner can provision ordinary administrators from the Admin Workspace and choose their permissions (verification, API review, content, credentials, finance, audit). New administrators get verification, content and audit by default. Administrator accounts use the separate sign-in endpoint and expire after two hours. Sign-out revokes the session in the database.

For the hosted Netlify + Render deployment, bootstrap the owner from the deployed backend's Shell with `npm run admin:bootstrap` after the backend has started and created its database. See [BACKEND_DEPLOYMENT.md](BACKEND_DEPLOYMENT.md). Then open the Netlify site and choose **Administrator sign in**. There is no default or seeded admin account.

Who can do what, finance maker–checker approvals, and each role's duties are defined in [ADMIN_ROLES.md](ADMIN_ROLES.md).

The bootstrap command is only allowed when a platform owner does not already exist. If the owner account is lost, follow a controlled database recovery procedure with a verified backup and operator access; do not enable public administrator registration.

## Forgotten platform-owner password

Stop the DHAARI server, open a terminal in the project folder, and run `npm.cmd run admin:reset-password` in PowerShell (or `npm run admin:reset-password` in Command Prompt). Enter the platform-owner email and new password twice; password input is hidden. The command applies pending database migrations, resets the matching super-admin account, revokes its active admin sessions, records an audit event, and creates a private pre-reset database backup in `data`. If a legacy database has no super-admin, it recovers the matching existing administrator account as the platform owner. Do not share or include that backup in a release archive. Restart DHAARI with `START_DHAARI.bat` and sign in using the new password. This local command requires access to the machine and project database.

## Transferring platform ownership

Stop the DHAARI server and run `npm.cmd run admin:transfer-owner` in PowerShell (or `npm run admin:transfer-owner` in Command Prompt). Enter the current owner's email and password, the email of an existing active administrator who will become the new owner, and type `TRANSFER` to confirm. The command creates a private pre-transfer database backup in `data`, promotes the new owner, keeps the previous owner as an administrator with all operational permissions, revokes both accounts' administrator sessions, and records an audit event. Restart DHAARI; both people sign in again.

## Document encryption and retention

Verification documents are accepted as PDF, JPEG, or PNG, limited to 10 MB per file, checked against their file signatures, encrypted with AES-256-GCM, and stored outside the public web directory. Each file has its own data-encryption key; its wrapped key is erased when a document is deleted or expires. Only administrators with the `verification` permission can retrieve submitted documents, and each retrieval requires a stated reason that is written to the audit log. The application exposes masked identity numbers only.

For deployments, set `DHAARI_DOCUMENT_ENCRYPTION_KEY` to a securely generated 32-byte key encoded as 64 hexadecimal characters and store it in a secret manager. Back it up and protect it separately from the database and encrypted files. Without the environment key, the local demonstration creates `data/private-documents/.document-key`; keep that file private and out of source control and release archives. Losing the key makes stored files unreadable. Key rotation is not automated in this release.

Document retention defaults to 365 days and can be changed by the platform owner in Admin Workspace from 30 to 3,650 days. Expired file data is removed on server startup and the per-file wrapped key is erased. Account holders can request immediate deletion of their uploaded document files in the verification screen; the minimal status and audit history remains. Deleting verified organisation documents places the organisation under review and revokes its active API keys.

These controls are technical safeguards and do not constitute a legal-compliance certification. The deploying organisation must set a retention period and notices appropriate to its purposes and applicable obligations.
