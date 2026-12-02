# DHAARI V3 on Windows

Requirements: Windows 10/11, Node.js 22 LTS or newer, and a modern browser.

## First run

1. Extract the project to a writable folder.
2. Open PowerShell or Command Prompt in that folder and run `npm run admin:bootstrap` once to create the platform-owner account. See [ADMIN_SETUP.md](ADMIN_SETUP.md) for encryption-key, retention, and recovery guidance.
3. Run `START_DHAARI.bat`. It checks Node.js, installs dependencies, creates `.env` from the placeholder template only if absent, generates a persistent authentication secret only if the placeholder remains, starts the server, waits for `/api/health`, and opens the browser when ready.
4. Keep the DHAARI Server console open. Stop the server with Ctrl+C in that window.
5. Select **Administrator sign in** from the sign-in screen to enter the dedicated admin workspace.

If the platform owner forgets the password, stop the server and run `npm.cmd run admin:reset-password` in PowerShell (or `npm run admin:reset-password` in Command Prompt). See [ADMIN_SETUP.md](ADMIN_SETUP.md).

SQLite database files, uploaded videos, and encrypted verification documents are runtime data and are excluded from the release ZIP. Keep backups private and separate from the source tree. Never commit `.env`, database files, document-encryption keys, or uploaded identity documents.

## Demo accounts

Seeded demonstration accounts are student `9876543210` / `Student@1234` and faculty `9876500001` / `Teacher@1234`. There is no seeded administrator account or source-coded administrator password. The local OTP code is displayed for testing; no real SMS or email is sent.

## Available role routes

- Students: pathway, skill discovery, careers, opportunities, tracker, mentorship, free learning, and identity verification.
- Faculty: roster/mentorship, qualification and identity verification, learning video upload after review.
- Employers, NGOs, and schools: organisation workspace and document verification. Verified employer/NGO admins can request API access; no production credentials are issued until administrator approval. Verified organisation admins can access billing.
- Administrators: verification management, API approvals and monitoring, audit activity, content moderation, and revenue administration.
- Platform owner: administrator privilege management, retention settings, and separate developer credentials.

For organisation API setup, see [API_INTEGRATION.md](API_INTEGRATION.md). For functional coverage, security boundaries, and remaining integrations, see [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) and [BILLING_INTEGRATION.md](BILLING_INTEGRATION.md).

External SMS/email, DigiLocker/API Setu, university, scholarship, Neo4j, LLM/speech, and payment providers require separate approval and configuration. This build uses manual document review; it does not perform official document validation or collect real payments.
