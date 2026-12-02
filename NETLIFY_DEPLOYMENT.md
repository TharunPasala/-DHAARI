# Deploy DHAARI with Netlify

Netlify hosts the static web app and provides the public site URL. DHAARI's API is a separate Node.js server: it uses `node:sqlite`, migrations, durable video uploads, and encrypted verification documents. Follow [BACKEND_DEPLOYMENT.md](BACKEND_DEPLOYMENT.md) to deploy the backend with persistent storage before connecting the Netlify frontend. A static-only deploy cannot support sign-in, API operations, or persistent records.

## 1. Deploy the backend

Deploy this repository to a host that supports Node.js 22 and a persistent writable disk. Set the start command to `npm start`, and configure these environment variables:

- `DHAARI_AUTH_SECRET`: a long, randomly generated secret (keep it private).
- `DHAARI_DOCUMENT_ENCRYPTION_KEY`: 64 hexadecimal characters for document encryption.
- `DHAARI_DATABASE_PATH`: an absolute path on the persistent disk, such as `/var/data/dhaari.sqlite`.
- `DHAARI_VIDEO_UPLOAD_DIR`: a persistent directory, such as `/var/data/videos`.
- `DHAARI_PRIVATE_DOCUMENT_DIR`: a private persistent directory, such as `/var/data/private-documents`.

Configure the host's persistent disk to cover those paths. Set `PORT` only if the host does not supply it. Keep the backend on HTTPS. Create the platform-owner account with `npm run admin:bootstrap` in the backend environment; do not use the demo accounts for production.

## 2. Deploy the frontend to Netlify

Import the repository into Netlify. The included `netlify.toml` sets the build command to `npm run build:netlify`, publishes `dist`, and selects Node.js 22. To get a static site URL before the backend is ready, deploy without the variable below. The frontend will publish, but sign-in and API features will be unavailable until the backend is connected.

In Netlify's site environment variables, add:

- `DHAARI_API_ORIGIN`: the backend's HTTPS origin only, for example `https://dhaari-api.example.com` (no path or trailing API route).

Trigger a new deploy. The build copies `public/` into `dist/` and, when configured, creates a proxy rule so same-origin `/api/*` browser requests reach the backend. Netlify will display the resulting `*.netlify.app` URL after the deploy completes.

## Data and secrets

Do not upload `.env`, SQLite files, uploaded videos, or private verification documents to the frontend deploy. The build intentionally publishes only `public/` plus the generated proxy configuration. Keep database backups and document-encryption keys private. The application currently uses local filesystem storage for videos and encrypted documents, so the backend host must provide persistent storage for both.

For local development, copy `.env.example` to `.env` and run `npm start` as described in [README.md](README.md).
