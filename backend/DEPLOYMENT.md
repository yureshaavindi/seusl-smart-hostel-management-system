# Render backend deployment

- Create a Node web service with root directory `backend`, build command
  `npm ci`, and start command `npm start`.
- Select a supported Node.js LTS version satisfying `package.json`'s engine
  requirement. The server already listens on the host-provided `PORT`.
- Configure `NODE_ENV` as `production`, `MONGODB_URI`, a strong `JWT_SECRET`
  (at least 32 characters), and `FRONTEND_ORIGINS` in Render's environment
  settings. Review `ACADEMIC_YEAR` for the intended academic year.
- `FRONTEND_ORIGINS` is a comma-separated list of exact frontend origins
  (scheme, hostname, and port if applicable; no path or trailing slash).
  Production does not add localhost or LAN origins automatically. Missing
  configuration denies browser origins; origin-less health checks still work.

## Reverse proxies and login rate limits

`TRUST_PROXY_CIDRS` optionally contains a comma-separated list of verified
proxy IP addresses/CIDRs. It defaults to no proxy trust. Boolean values,
hop counts, wildcard values, and `/0` networks are rejected at startup.

Render traffic passes through its edge/load-balancer infrastructure. A Vercel
API rewrite can introduce another upstream proxy, so do not assume a fixed
number of hops or trust the leftmost `X-Forwarded-For` value.

Before enabling this setting, confirm the actual service's peer addresses and
forwarded-header behavior with Render. Include only proxy networks verified
for the inbound path, starting with the immediate peer. Continue upstream only
where those proxies preserve a trustworthy chain. Confirm that the nearest
trusted proxy sanitizes `X-Forwarded-For`, `X-Forwarded-Proto`, and
`X-Forwarded-Host`, and that clients cannot bypass it. Do not substitute Render's
outbound database-access IP ranges for inbound proxy ranges.

In staging, verify that two clients resolve to distinct IPs and that supplying
a forged extra leftmost address cannot change the resolved client IP. Until
this is verified, leave proxy trust disabled; rate limits may group clients
under a proxy's address. Correct proxy configuration is required before
opening login to public users. Use a shared rate-limit store if scaling to
multiple backend processes/instances.

See [Render networking](https://render.com/articles/how-render-handles-ddos-attacks)
and [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies.html).

## Authentication and release checks

Keep the frontend's `/api` calls behind a same-origin Vercel rewrite to this
backend. Existing production cookies remain HttpOnly, Secure, and SameSite=Lax.
Calling an unrelated Render origin directly from the browser needs a separate
cookie/CSRF design review; an origin allowlist alone does not make cross-site
cookies work.

Configure Atlas network access for the backend and verify `/api/health` reports
`database: connected`; HTTP 200 alone does not confirm database readiness.
Test login, logout, and authenticated requests in staging over HTTPS. Database
tests require an explicitly isolated `MONGODB_TEST_URI`. Do not run provisioning,
migrations, repairs, or index synchronization automatically during deployment.
