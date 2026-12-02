# DHAARI organisation API integration

## Approval lifecycle

Only employer and NGO organisation administrators can apply for API access. Registration does not create API credentials. Complete organisation verification first or submit the integration application while verification is in progress. An administrator must explicitly approve a request, limit its scopes, and set its requests-per-minute limit before an organisation administrator can create credentials. The backend checks organisation verification and approval again when each key is used.

Supported permissions:

- `read:opportunities`
- `read:analytics`

Applications can be `Pending Review`, `Under Review`, `Approved`, `Rejected`, or `Additional Information Required`. A decision includes an audit reason. Organisation administrators can review their application status and withdraw a credential. Administrators can inspect usage metadata and immediately revoke a key. Full key secrets are shown only once.

## Production API endpoints

Base path: `/api/v1`

| Method | Path | Permission | Response |
|---|---|---|---|
| `GET` | `/api/v1/opportunities` | `read:opportunities` | Opportunity catalogue rows; no student identity data |
| `GET` | `/api/v1/analytics` | `read:analytics` | Aggregate counts only |

Both endpoints require an approved, active organisation key in the `X-API-Key` header. The platform owner's separate developer credentials use `X-Developer-Key` and are not organisation credentials. Never place either secret in a URL, browser JavaScript, source code, or client-side application storage.

Example:

```sh
curl --fail-with-body \
  -H "X-API-Key: $DHAARI_ORG_API_KEY" \
  https://dhaari.example/api/v1/opportunities
```

The rate limit is attached to the approved request and is enforced per key. In this release the limiter is process-local, so production deployments must run a single application process or replace the limiter with shared storage before horizontal scaling.

## Error responses

- `401`: missing, invalid, revoked, unapproved, or unverified key.
- `403`: key does not have the required permission.
- `429`: the configured per-key request limit was exceeded.

The public documentation endpoint is `GET /api/docs`; it returns the current implemented endpoint list and authentication details. No write endpoint is documented or advertised because partner write APIs are not implemented.
