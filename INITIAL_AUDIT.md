# DHAARI V3 — Initial Frontend/Integration Audit

Audit basis: source inspection of the supplied ZIP before changes. Runtime and browser reproduction are pending at this stage.

## Existing functionality

- Node HTTP server, SQLite database/migrations, bearer token authentication, seed users, and JSON API routes.
- Student profile/onboarding, text/voice skill extraction, career recommendations, learning progress, sample scheme discovery, application tracking, trust ledger, and faculty facilitator student list have backend routes and a single-page frontend.
- Authentication supports mobile/email identifiers, password login, OTP flow, recovery, and a demo code when providers are not configured.
- Eight language choices and approximate state-to-language suggestions exist; localization currently covers a limited subset of visible strings.
- Verification, mentorship, video moderation/upload, organisation API, billing, and revenue APIs exist. Most do not have corresponding role-specific frontend screens.

## Critical errors

- `public/app.js` has an `await` expression inside a non-async document click callback for plan selection. This is a JavaScript parse error and prevents the application script from executing.
- Student registration inserts the student row before its parent user row while SQLite foreign keys are enabled. Registration can fail at the database constraint.
- The student registration UI sends no role and offers no role selector. Faculty, NGO, employer, and school accounts cannot be registered from the UI despite backend support.
- Student role provisioning inserts the student row before the user; role registration is not transactional.

## Missing frontend functionality

- No distinct welcome/Get Started transition: language selection and authentication are combined in the initial auth card.
- No password visibility control, account type selection, or institution registration option.
- No role-specific dashboards for faculty, NGO, employer, or institution. Only student/facilitator views plus billing/revenue exist.
- Mentorship, verification submissions/review, video upload/moderation, API credential dashboard, admin user/content/payment management, and notification/help/settings routes are absent or inaccessible in the UI.
- Educator paid-resource checkout and learner-facing marketplace catalogue are not present; backend records are only an API scaffold.

## Navigation and UI issues

- The brand uses `href="#home"` but the app does not define hash routing; refresh/deep-link behavior is not coordinated with authenticated state.
- Several controls display demo/sample content or hardcoded strings. Many application labels, errors, form labels, and modal text bypass the i18n dictionary.
- Location permission status messages and authentication success messages are hardcoded English.
- Role access is primarily hidden in the frontend; backend authorization remains the security boundary and must be checked for each relevant route.
- Incomplete organization/admin views are not signposted as unavailable.

## API and data mismatches to verify

- `APP_STATUSES` in the frontend uses lowercase labels while SQLite validates title-case status values; server normalization must be verified against every frontend option.
- UI checks the `facilitator` role while the database/backend use `faculty`; those paths are inconsistent.
- Frontend registration does not submit role, organisation name, or verification details expected by organisation/faculty workflows.
- Existing language choice is saved in localStorage and may be sent during initial registration, but profile preference persistence and post-login restoration need verification.
- Billing and admin revenue routes are not consistently rendered after registration/login for every role.

## Security and integration concerns

- No OTP delivery provider must be presented as sent; the UI needs to distinguish demo codes from configured delivery.
- Browser storage holds the bearer token in localStorage; this is an existing risk and needs a documented mitigation or safer session design.
- Consent-based candidate/beneficiary access and organisation-level dashboard data must be checked against backend role/resource authorization.
- External scholarship, SMS, identity, Neo4j, and payment integrations require credentials/approval; demo data must stay labelled.

## Runtime verification plan

- Run syntax checks and the existing test suite.
- Start the server on an isolated local port/database, inspect health and browser load, then exercise language switching, invalid auth, student registration/login, profile persistence, navigation, applications, and logout/session behavior.
- Check role denial and mobile layout where the available browser environment allows it.
