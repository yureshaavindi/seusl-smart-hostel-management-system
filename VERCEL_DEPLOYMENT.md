# Frontend deployment on Vercel

## Finalize the backend destination first

`vercel.json` contains an intentionally non-working placeholder:

```text
https://replace-with-render-backend.invalid/api/:path*
```

After deploying the backend to Render, copy its public HTTPS origin from the
Render dashboard. Replace only `https://replace-with-render-backend.invalid`
in `vercel.json` with that origin. Keep `/api/:path*` unchanged. The origin
must not include a trailing slash, an extra `/api`, a query, or credentials.
The placeholder is not an actual Render service and API calls will fail until
it is replaced. Static `vercel.json` does not interpolate environment variables;
setting `API_PROXY_TARGET` in Vercel will not replace this destination.

Keep the API rewrite first and the `/index.html` fallback last. Requests such
as `/api/auth/login` are forwarded to the same backend path, while `/login`,
`/student/dashboard`, `/warden/dashboard`, and `/admin/dashboard` load the React
application on direct visits and refreshes. Existing public images and generated
assets are served from the deployed static files.

## Project settings

- Import the repository as a Vercel project with the repository root as the
  project root (not `backend`).
- Framework: Vite; build command: `npm run build`; output directory: `dist`.
- Vite 7 requires Node.js 20.19+ on the 20.x line, or 22.12+ on newer lines.
  Select a supported Node.js LTS version satisfying that requirement for builds.
- The frontend needs no database URI, JWT secret, or other backend credentials.
  Never add these as `VITE_*` variables: Vite exposes those values to browsers.
- Local development remains `npm run dev`; `vite.config.js` continues to proxy
  `/api` to the local backend or the development `API_PROXY_TARGET` setting.

## Cookies and backend prerequisites

The API client continues calling relative `/api` URLs with `credentials:
'include'`. Vercel proxies the request instead of redirecting the browser to
Render. This preserves the existing same-origin cookie flow and keeps browser
API URLs on the frontend domain.

Configure the backend separately with production mode and the exact HTTPS
frontend origin in `FRONTEND_ORIGINS`. Approve preview origins explicitly only
when needed; do not broadly allow all Vercel projects. Preserve the existing
HttpOnly, Secure, SameSite=Lax cookies. No cookie or backend code changes are
part of this frontend setup.

Verify the complete inbound proxy chain before enabling backend proxy trust.
A Vercel rewrite adds an upstream proxy; confirm that client IPs used by login
rate limits are distinct and cannot be spoofed by forwarded headers. See
`backend/DEPLOYMENT.md` for backend configuration requirements.

## Checks before release

Locally run:

```sh
npm run build
npm test -- --test-concurrency=1 tests/*.test.js
```

The explicit test path runs frontend tests without discovering backend database
integration tests. Sequential execution avoids WebSocket port conflicts between
the existing Vite-based render tests. Vite preview uses local Vite behavior; it does not emulate
Vercel's external rewrite. Local tests/builds do not prove Render connectivity
or cookie forwarding on the hosted platform.

Once a staging deployment is explicitly authorized, verify:

1. The placeholder is replaced with the actual HTTPS backend origin.
2. `/api/health` returns backend JSON and reports a connected database.
3. Direct visits and refreshes on `/login` and all three dashboard routes load
   the application; dashboards still enforce their existing session checks.
4. Login sets the secure session cookie on the frontend domain; authenticated
   requests and logout work through `/api`.
5. Unknown API URLs return backend JSON errors rather than the SPA HTML.
6. The homepage retains all three hostel images, slideshow controls, and button
   interactions on desktop and mobile.

No deployment is performed by these local checks. Run `npm audit` before release;
do not expose the development server as the production service.

References: [Vercel external rewrites](https://vercel.com/docs/routing/rewrites)
and [Vite SPA routing on Vercel](https://vercel.com/docs/frameworks/frontend/vite).
