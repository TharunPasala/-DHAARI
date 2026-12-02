# Business model, billing, and payments

DHAARI uses a B2B/B2B2C model. Essential student services remain free. Verified employers, NGOs, schools, and educational institutions can subscribe to administrator-configurable plans. Plan prices, billing periods, features, and limits are stored in SQLite; administrators configure them through `POST /api/admin/billing/plans`. The account that registers an organisation becomes its billing administrator. Other organisation accounts and students cannot access billing data.

## Implemented

- Persistent plans, subscriptions, transaction records, invoices, payment history, API usage counts, and plan limits.
- Organisation billing API: `GET /api/billing`, `POST /api/billing/subscribe`.
- Revenue API: `GET /api/admin/revenue`, administrator only; reports actual received, pending payments, refunds, projected recurring, customer category revenue, marketplace commission, and subscription counts separately.
- Optional marketplace order records through `POST /api/marketplace/orders`, student and verified educator scoped history via `GET /api/marketplace/orders`, configurable commission basis points, payout status tracking, and recorded external payout references.
- Demo transaction settlement through `POST /api/admin/billing/demo-payment`, available only with `DHAARI_PAYMENT_MODE=sandbox`. Refund status tracking is provided through `POST /api/admin/billing/refunds`.
- All transaction changes are audit logged. No raw card details are collected or stored. Student personal data is not sold.

## Payment status and setup

**Real payments are not enabled or tested in this build.** Subscription and marketplace orders create pending demo transactions. Sandbox settlement requires explicit admin action and is labelled demo; it does not represent money collected.

Razorpay credentials require an approved account. Set `DHAARI_PAYMENT_MODE=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in server environment after approval. Credentials alone do not enable payment collection. Pending work: server-side order creation and checkout, raw-body HMAC webhook signature verification, idempotent event processing using `payment_webhook_events`, verified success/failure/refund/renewal handling, and provider integration testing. Never put gateway secrets in browser code.

The educator catalogue and actual bank payout/refund transfers are not implemented. Payout and refund states are audit/reconciliation records only. Plan limits are displayed and stored; enforcing them in opportunity/course services remains pending.

## Administrator finance controls

Revenue, orders, sandbox settlement, refunds, payouts and plan configuration require the administrator `finance` permission. The platform owner's actions execute directly. An ordinary administrator's refunds and payouts above the owner-configured threshold (default ₹0), and every billing-plan change, return `202` with a pending approval that only the platform owner can approve (`POST /api/admin/approvals/decide`). Requesters cannot approve their own requests. See [ADMIN_ROLES.md](ADMIN_ROLES.md#4-finance-makerchecker).
