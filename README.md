# DHAARI V3
website link:https://dhaari-wep3-8jsoxi7oa-dune-7d81.vercel.app

Student-focused Learning-to-Livelihood platform. Essential student access remains free.

Run on Node.js 22+. On Windows, create the platform-owner account once with `npm run admin:bootstrap`, then use `START_DHAARI.bat`. On other platforms, create `.env` from `.env.example` and run `npm start`. SQLite migrations apply at startup.

Administrator setup: [ADMIN_SETUP.md](ADMIN_SETUP.md). Administrator roles, permissions and duties: [ADMIN_ROLES.md](ADMIN_ROLES.md). Organisation integrations: [API_INTEGRATION.md](API_INTEGRATION.md). Verification, testing, security, and remaining work: [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

Netlify deployment: [NETLIFY_DEPLOYMENT.md](NETLIFY_DEPLOYMENT.md). Full backend deployment and admin setup: [BACKEND_DEPLOYMENT.md](BACKEND_DEPLOYMENT.md). Netlify hosts the frontend; deploy the Node.js API with persistent storage, then set `DHAARI_API_ORIGIN` in Netlify.

Vercel deployment with the same persistent backend: [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md).

Business model and gateway status: [BILLING_INTEGRATION.md](BILLING_INTEGRATION.md). Live payment processing is not enabled.
