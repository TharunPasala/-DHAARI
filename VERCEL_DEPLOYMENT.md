# Deploy DHAARI on Vercel with the Render backend

Use Vercel for the frontend and Render for the API. The API remains one persistent Node.js service because it uses SQLite and local files for videos and encrypted verification documents. The Vercel project proxies `/api/*` directly to Render using an external rewrite; it does not route API request bodies through a Vercel Function.

## 1. Update the GitHub repository

Download and extract the latest DHAARI project ZIP. Copy its files into the local folder for the GitHub repository you already created, replacing same-named project files. Keep that folder's hidden `.git` directory. The archive intentionally does not contain `.env`, SQLite runtime data, uploaded files, or private documents.

From PowerShell opened in the repository folder, review and push the deployment files:

```powershell
git status
git add .
git commit -m "Add Vercel and persistent backend deployment"
git push
```

The repository now contains `render.yaml` for the API and `vercel.cjs` for Vercel routing.

## 2. Deploy the backend first

1. In Render, create a **Blueprint** from this GitHub repository.
2. Review the `dhaari-api` service. The Blueprint uses Node.js 22, a health check at `/api/health`, and a 1 GB persistent disk mounted at `/var/data` for SQLite, videos, and private documents.
3. Generate a 64-character hexadecimal document key locally:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Enter it as `DHAARI_DOCUMENT_ENCRYPTION_KEY` when prompted by Render. Save it securely; losing it can make encrypted documents unreadable. Render generates `DHAARI_AUTH_SECRET`.
4. Create the service and wait for it to become healthy. Note its origin, for example `https://dhaari-api.onrender.com`.
5. Open that origin's `/api/health` path and confirm it returns JSON with `"ok":true`.

Persistent disks require a paid Render web-service plan. See Render's [persistent disk documentation](https://render.com/docs/disks) and review the current cost before creating the service.

## 3. Create the platform owner

After the service has started, open its **Shell** in Render and run:

```sh
npm run admin:bootstrap
```

Enter the owner's name, email, optional mobile, and a strong password. This one-time command runs against the deployed SQLite database. Save the credentials in a password manager. There is no seeded/default admin.

## 4. Import the repository into Vercel

1. In Vercel, choose **Add New → Project**, then import the same GitHub repository.
2. Keep the project root as the repository root. The included `vercel.cjs` selects the static `public` directory and sets the framework to **Other**.
3. Before the first production deploy, add this environment variable in **Project Settings → Environment Variables**:

   - Name: `DHAARI_API_ORIGIN`
   - Value: the Render origin only, such as `https://dhaari-api.onrender.com`
   - Environments: Production (also select Preview if preview deployments should use the same backend)

   Do not add a path such as `/api` to the value. Vercel reads this variable when it evaluates `vercel.cjs` during deployment. If you change it later, redeploy; environment changes do not alter existing deployments.
4. Deploy. Vercel will serve `public/` and proxy requests under `/api/` to the Render API while keeping the browser on the Vercel domain.
5. Check `https://<your-vercel-domain>/api/health`; it should return the Render health JSON. Then open the site and test sign-in/registration.

Vercel documents [external rewrites](https://vercel.com/docs/routing/rewrites) as a way to proxy requests to another origin. This avoids Vercel Function request-body limits for the app's document and video upload routes.

## 5. Open the admin portal

On the Vercel site, select **Administrator sign in** above the regular sign-in tabs. Use the platform-owner credentials created in Render's Shell. After signing in, use the Admin Workspace to provision other administrator accounts with limited permissions.

## OTP behavior

The app currently runs in demo OTP mode: the backend generates a short-lived code and displays it on screen. It does not send SMS or email; the existing `SMS_PROVIDER_*` and `SMTP_*` variables do not implement delivery. Real messaging requires a provider adapter and provider credentials.

## Why the backend stays on Render

Vercel's frontend proxy does not make the SQLite backend persistent. The Render service uses a persistent disk; Render documents that its persistent disks are available on paid services. Keep this as a single backend instance with the current SQLite and local-file storage design.
