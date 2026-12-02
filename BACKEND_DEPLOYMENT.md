# Deploy the complete DHAARI application

The Netlify site is the frontend. The API must run as a Node.js web service because DHAARI uses SQLite, process memory for short-lived OTPs, uploaded videos, and encrypted verification documents. This repository includes a Render Blueprint for that backend. Its persistent disk keeps the database and uploaded files across service restarts.

## 1. Push the project to a Git repository

Push this project to a private GitHub repository. Do not include `.env`, `data/*.sqlite`, `uploads/`, or private verification documents. The included `.gitignore` excludes these runtime files.

## 2. Create the API service on Render

1. In Render, create a Blueprint and select the repository containing `render.yaml`.
2. Review the `dhaari-api` web service. The Blueprint uses Node.js 22, runs `npm ci` and `npm start`, checks `/api/health`, and attaches a 1 GB persistent disk at `/var/data`.
3. Enter `DHAARI_DOCUMENT_ENCRYPTION_KEY` when Render prompts for the unsynced secret. Generate a value locally with:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Save it in a password manager. It must remain the same for as long as encrypted documents need to be read. Render generates `DHAARI_AUTH_SECRET` for the service.

4. Create the service. Wait until Render reports it healthy. Its API origin will look like `https://dhaari-api.onrender.com`. Visit `/api/health` on that origin and confirm it returns JSON with `ok: true`.

The Blueprint uses a paid Render web-service plan because Render requires a paid service for persistent disks. The disk is required here: without durable storage, user records, OTP-related state, videos, and verification documents would not have the persistence the app expects. Review Render's current plan and disk cost before creating the service.

## 3. Create the first platform owner

After the API service has started once, use the service's **Shell** from the Render dashboard and run:

```sh
npm run admin:bootstrap
```

Enter the platform owner's name, email, optional mobile number, and a strong password when prompted. Run it in the deployed service environment so it uses the same `DHAARI_DATABASE_PATH` on `/var/data`. This is a one-time command; it refuses to create a second platform owner. Store the credentials in a password manager.

## 4. Connect the frontend to the API

Choose one frontend host:

### Vercel

Follow [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) to import this same repository into Vercel and set `DHAARI_API_ORIGIN`. The Vercel configuration proxies `/api/*` to this backend.

### Netlify

In Netlify, open the site's environment variables and add `DHAARI_API_ORIGIN` with the Render API origin only, such as `https://dhaari-api.onrender.com`. Set its scope to **Builds**. Do not add `/api` to the value.

Trigger a new Netlify deploy. The build writes a same-origin proxy for `/api/*`. Verify `https://<your-site>.netlify.app/api/health` returns the backend's JSON health response.

## 5. Sign in to the admin portal

Open the Netlify site, choose **Administrator sign in** above the sign-in tabs, and use the platform-owner email and password created in step 3. The admin login is separate from ordinary user sign-in; admin accounts cannot use the public registration form. After the first login, the platform owner can create restricted administrator accounts from the Admin Workspace.

## OTP and recovery behavior

The current application uses demo OTPs. Signup, OTP login, and account recovery display the generated code on screen; they do not send SMS or email. The OTP is held in backend process memory for ten minutes, so use one backend instance. `SMS_PROVIDER_*` and `SMTP_*` are not delivery adapters; setting those values alone does not send messages. Real SMS/email requires implementing and configuring a provider integration.

## Important storage and operations notes

- Keep the persistent disk attached and preserve the encryption key. Losing the disk loses the SQLite database and uploaded files; changing the encryption key can make existing verification documents unreadable.
- The application currently stores videos and encrypted documents on the same persistent disk as SQLite. Back up the disk and encryption key separately and securely.
- Render persistent disks prevent horizontal scaling of the service. Keep the backend at one instance with this SQLite setup.
- Do not place administrator credentials, API secrets, database files, or uploaded documents in the Netlify frontend or its published `dist` directory.
