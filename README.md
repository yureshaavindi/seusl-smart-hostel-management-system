# SEUSL Smart University Hostel Management System

## Overview

A MERN stack personal project for managing university hostel applications, room and bed allocations, annual fees, maintenance complaints, and communication between students and hostel staff.

The system provides separate Student, Sub-Warden, and Administrator interfaces, with a React frontend and a MongoDB-backed Express API. It models Male and Female hostel sections, each containing five villas, and uses the existing brown and cream visual theme.

This is an independent portfolio and learning project, not an official university service. Core workflows persist in MongoDB; remaining browser-local demonstration features are identified below. Online card payments are simulated and never charge money.

## Key Features

- **Public website:** accommodation information, live room availability, registration guidance, university contact information, and emergency calling links.
- **Homepage:** local hostel photographs rotate every five seconds with a one-second fade, manual navigation dots, and reduced-motion support.
- **Account registration:** separate Student and Sub-Warden forms, server-side validation, password hashing, and Administrator approval.
- **Role-based access:** authenticated dashboards and server-side role, account-status, student-ownership, and hostel/villa checks.
- **Room allocation:** transactional approval and first-free-bed allocation in the requested room, with unique active-bed and active-student constraints.
- **Inventory visibility:** allocation-derived availability, bed labels, and read-only occupancy discrepancy reporting.
- **Annual fees:** equal sharing by standard room capacity, student receipt submissions, Administrator verification, and verified cash receipts recorded by Sub-Wardens.
- **Maintenance complaints:** allocation-scoped submissions, staff updates, action history, and student notifications.
- **Communication:** private student–warden conversations, replies, read states, and recipient-specific inbox removal.
- **Announcements and rules:** scoped publication, student visibility, and persistent in-app notifications.
- **Account recovery:** Administrator-reviewed Student/Sub-Warden password requests and separate key-based Administrator recovery.

### Implemented Features and Demonstration Boundaries

| Area | Current implementation |
| --- | --- |
| Registration, login, approval, allocations, and room availability | Express API and MongoDB |
| Annual fee obligations, receipt verification, and cash records | Express API and MongoDB |
| Complaints, announcements, hostel rules, messages, and notifications | Express API and MongoDB |
| Warden profile updates | MongoDB-backed updates to permitted contact/profile fields |
| Reports and CSV export | Browser-local demonstration data; not an authoritative financial or occupancy report |
| Administrator Applications view | Includes a legacy browser-local demonstration workflow; use Registrations for actual account approval and allocation |
| Some settings, optional hostel-office contacts, and student profile editing | Browser-local demonstration state; not all settings control the API |
| Online card checkout | Simulation only; no bank or payment gateway integration |
| Complaint photos and AI review | Private image attachments and optional AI suggestions for staff review |
| Email, SMS, and push notifications | Not implemented; messages and notifications remain inside the website |

Use synthetic accounts and data when demonstrating the project. Browser-local settings do not replace backend environment configuration or database records.

## Technology Stack

| Layer | Technologies used |
| --- | --- |
| Frontend | React 18, Vite 5, JavaScript ES modules, HTML, existing CSS |
| Icons | Lucide React |
| Backend | Node.js, Express 5 |
| Database | MongoDB Atlas or another transaction-capable MongoDB deployment, Mongoose 9 |
| Authentication | JSON Web Tokens with `jsonwebtoken`, `bcryptjs`, `cookie-parser` |
| Validation and HTTP protection | Zod, Helmet, CORS, `express-rate-limit` |
| Configuration | `dotenv` and runtime environment variables |
| Tests | Node.js test runner, strict assertions, React server rendering, and isolated MongoDB integration tests |

The frontend uses the existing pathname-based navigation and components. There is no additional router, animation library, or payment SDK dependency.

## User Roles

| Role | Main responsibilities |
| --- | --- |
| **Student** | Register with an accommodation preference, view a confirmed allocation, submit fee references and complaints, contact the assigned warden, and read applicable announcements and rules. |
| **Sub-Warden** | Register for a hostel/villa position, review assigned-villa students and applications, manage complaints, record received cash payments, reply to student messages, publish scoped announcements, and update permitted profile fields. |
| **Administrator** | Approve/reject registrations, reconcile eligible unallocated students, manage users and hostel configuration, review fee receipts, manage complaints and announcements, review password-reset requests, and inspect database-backed summaries. |

Sub-Warden accounts use the internal API role `warden`. Administrators are central and do not require a hostel assignment. There is no public Administrator registration endpoint; the first Administrator is provisioned separately.

## System Architecture

```mermaid
flowchart LR
    Browser[Browser: React frontend] -->|Relative /api requests| API[Express API]
    API --> Guards[Authentication, authorization and Zod validation]
    Guards --> Models[Mongoose models and services]
    Models --> Database[(MongoDB Atlas)]
```

During development, Vite proxies `/api` to the backend. API requests include the session cookie. Protected routes verify the JWT and recheck account status, role, and token version against the database.

The API uses MongoDB transactions for related operations such as account approval, bed allocation, fee-obligation creation, password changes, and selected notification writes. A standalone MongoDB server without transaction support is insufficient for these workflows; use Atlas or a replica set.

### Repository Structure

```text
.
├── public/images/       # Local homepage hostel photographs
├── src/
│   ├── api/             # API client and notification helpers
│   ├── App.jsx          # Application shell and dashboard navigation
│   ├── PublicSite.jsx   # Public pages and homepage hero
│   └── ...              # Role-specific components and styles
├── tests/               # Frontend and shared policy tests
├── backend/
│   ├── src/
│   │   ├── config/      # Database connection and frontend-origin configuration
│   │   ├── middleware/  # Authentication, authorization and login rate limiting
│   │   ├── models/      # Mongoose schemas
│   │   ├── routes/      # Express API routes
│   │   └── services/    # Inventory, availability and fee logic
│   ├── scripts/         # Explicit provisioning and maintenance commands
│   ├── tests/           # Backend and MongoDB integration tests
│   └── .env.example     # Configuration template; contains no working secrets
├── package.json
└── vite.config.js
```

## Main Workflows

### Registration and Approval

1. A Student or Sub-Warden submits the relevant registration form.
2. The API validates the details, hashes the password, and creates an inactive `Pending Approval` account.
3. An Administrator approves or rejects the registration and records the review.
4. Student approval validates the saved hostel/villa/room preference and assigns a bed in the same transaction.
5. If the requested room is unavailable or incompatible, the registration remains pending with a review-required reason. Another room is not silently substituted.
6. Approved, active users sign in through their matching role.

A room preference is not a reservation. Warden registration identifiers must match the selected hostel and villa, and a unique position key reserves one pending/approved primary Warden position per hostel/villa.

### Hostel Room and Bed Allocation

The canonical catalog contains **1,900 student rooms and 6,850 student beds** across both hostel sections.

| Configuration, per hostel section | Rooms | Beds | Annual room fee |
| --- | ---: | ---: | ---: |
| Each of Villas 1–4: Quad rooms | 200 | 800 | LKR 2,000 |
| Villa 5: Double rooms across H1/H2/H3 | 75 | 150 | LKR 1,000 |
| Villa 5: Single rooms across H1/H2/H3 | 75 | 75 | LKR 500 |
| **Total per section** | **950** | **3,425** | — |

Male and Female room identifiers use separate prefixes. Beds are represented by allocation labels from `B1` up to the room capacity. Ten dedicated Warden rooms are stored separately and do not reduce student capacity.

Approval and eligible-student reconciliation preserve transactional room updates and allocation history. Unique partial indexes enforce one active allocation per student and one active allocation per room/bed. Student removal releases the active allocation and cancels its current-year fee obligation while preserving history.

Normal room/contact/dashboard reads do not provision inventory or repair occupancy. Availability counts and available-bed labels are derived together. Ambiguous legacy records fail closed: uncertain beds are not offered for booking.

Admin room responses add `storedOccupiedBeds`, `activeAllocationCount`, `occupancyIssues`, and `availabilityUncertain` for investigation. In uncertain rooms, the response treats uncertain slots as unavailable so existing frontend totals cannot advertise them as free. Diagnostics never rewrite stored counters or allocations; an unsafe occupancy decrement returns a conflict and rolls back.

### Fee Management

The annual student contribution is the annual room fee divided by **standard capacity**, not current occupancy. The default catalog produces **LKR 500 per student per academic year** for all three room types.

- One annual obligation is maintained per student and academic year.
- A Student submits an amount and optional receipt reference for Administrator verification. The optional AI receipt scanner reads the paid amount, transaction reference, and receipt date from a JPEG, PNG, or WebP image up to 3 MiB. Students can review the scan and copy the amount and reference into the form. The configured AI provider checks that the photo shows a completed bank payment and extracts the visible details. The photo is saved when the student submits the payment or attaches it to a pending payment. The student and Administrator can open the saved receipt from Fee Records. The Administrator verifies the payment. Students can also submit the amount and reference manually.
- Only verified real payment records reduce the outstanding balance.
- Pending submissions reserve collection capacity to prevent overlapping collection.
- A Sub-Warden records cash already received from an eligible student in the assigned hostel/villa. The server generates a receipt and marks it verified immediately.
- Cash collection requires a UUID idempotency key; retries do not create duplicate receipts.
- Administrator review conditionally updates only a `Pending Verification` receipt. Duplicate or competing decisions return HTTP 409.
- If the decision is saved but its notification fails, the API still reports success with `notificationDelivered: false`; delivery is best effort and has no automatic retry queue.

**Pay Online (Demo) is entirely simulated.** It collects no card credentials, contacts no bank, and charges no money. Success, failure, cancellation, and pending outcomes are stored separately. Demo activity does not create real receipts, reduce balances, change collected totals, or reserve cash-collection capacity. Pending checkouts expire after 30 minutes. Historical `Demo Card` receipts remain stored but are excluded from real accounting.

### Complaints

Students with an active allocation submit a category, subject, and description. The server derives identity and room scope from the session and allocation. Assigned Wardens and Administrators receive in-app notifications.

Staff can update complaint status and notes, with an action history retained for review. Students can track their own complaints. Legacy status labels remain readable. Students can attach one JPEG, PNG, or WebP image up to 3 MiB and 16 megapixels. The backend re-encodes the image without metadata and stores it in MongoDB. Only the complaint owner, staff assigned to the complaint’s hostel and villa, and administrators can retrieve it.

### Hostel Assistant and Complaint AI

- **Hostel Help** on the public site answers questions about registration, room availability, fees, account recovery, complaints, public rules and contacts. Live availability and fees come from existing database-backed public services. Without AI connectivity, the widget can still answer common questions using the built-in public guide.
- **AI complaint analysis** runs after a student opts in and the complaint saves. The backend sends the subject, description and re-encoded photo, when present, to the configured AI provider. The model suggests a category, urgency and summary and describes visible damage. Administrators and the assigned hostel/villa staff can retry failed analysis and save a reviewed recommendation. The original category, status and action history remain under the existing workflow.
- Set the backend-only `GEMINI_API_KEY` in `backend/.env` or your deployment's secret settings and restart the backend. Gemini takes precedence when both API keys are set and uses `gemini-3.8-flash` by default. Existing OpenAI deployments can use `OPENAI_API_KEY` with `gpt-4.1-mini`. The backend needs HTTPS access to `generativelanguage.googleapis.com` for Gemini or `api.openai.com` for OpenAI. Complaint submission and private photo access also work without an AI provider.

### Announcements, Rules, Messages, and Notifications

- Administrators manage announcements; Wardens create student announcements for their assigned hostel/villa and may delete their own announcements.
- Wardens can manage only their own hostel rules within a validated assigned hostel/villa. Missing, invalid, unconfigured, or incompatible assignments are denied. Administrators retain global and hostel-wide rule scopes.
- Students see published rules applicable to their allocation. Rule publication and relevant important-rule changes notify affected students.
- Students message the Warden associated with their confirmed allocation; they cannot choose an arbitrary recipient. Wardens read and reply within their assigned scope.
- Inbox removal is recipient-specific; the stored thread and the other participant's copy remain.
- Notifications support marking one/all read and clearing a recipient's history. Opening the dropdown alone does not mark notifications read; accessible links open the relevant record.
- Notifications are in-app records, not email, SMS, or push messages.

Public Warden contact lookup displays only approved, active accounts whose phone number has been explicitly approved for public display. University-wide contacts are distinguished from optional hostel-specific contacts. The public Contact Us page has no general enquiry form; Administrators can still review existing contact enquiries. Emergency links open the phone dialer; the application does not dispatch emergency services or share a location.

### Password Changes and Recovery

Authenticated password changes conditionally match the observed password hash, token version, and active account state. The password update, version increment, and reset-token revocation share a transaction; a stale change returns HTTP 409 rather than overwriting a newer recovery decision.

For Students/Sub-Wardens, Forgot Password submits a hashed proposed password for Administrator review. The response is generic for eligible and unknown accounts. Repeated submissions update the existing pending request; an outdated Admin review is rejected. Administrators must independently verify identity and record a verification note before approval. Approval applies the pending hash and invalidates prior sessions; rejection does not change the current password.

Administrator recovery uses a separately provisioned recovery key and short-lived, single-use reset authorization. The server stores the authorization hash and explicitly checks expiry and consumption; TTL cleanup is not the authorization check.

## Installation and Local Setup

### Prerequisites

- Node.js **20.19 or newer** and npm.
- Git.
- A MongoDB Atlas cluster or another transaction-capable replica set.
- A dedicated database for development and a separate test deployment/database access policy for integration tests.

### 1. Clone and Install

```bash
git clone https://github.com/yureshaavindi/seusl-smart-hostel-management-system.git
cd seusl-smart-hostel-management-system
npm ci
npm --prefix backend ci
```

### 2. Configure the Backend Locally

```bash
cp -n backend/.env.example backend/.env
```

Create the file only if it does not already exist. Edit the local copy to supply the required configuration. The application server loads `backend/.env` relative to its own location, including when launched from the repository root.

For Atlas, create a database user with appropriate limited permissions, configure Network Access for the development machine, and use a URI with an explicit database-name path. Use a private, random JWT signing secret of at least 32 characters. Keep database credentials, signing secrets, and AI API keys on the backend.

### 3. Provision a New Empty Inventory Explicitly

**Skip this step for an existing populated database.** Provision inventory before creating the first Administrator, because the command refuses databases containing existing records. Keep application writers stopped during setup.

Set `INVENTORY_PROVISION_URI` securely in the shell, targeting the intended empty development database, then run:

```bash
npm --prefix backend run provision:inventory -- --database=YOUR_NEW_EMPTY_DATABASE --confirm-empty-database
```

Replace the database-name placeholder with the same new database selected for the application. This command does not read `.env`, does not fall back to `MONGODB_URI`, and requires explicit confirmation. It creates inventory records and indexes, not accounts or automatic repairs. No public setup endpoint exists.

Inspect any failed or partial setup before retrying. Do not use this command to repair an existing deployment.

### 4. Provision the First Administrator

Configure the Administrator provisioning variables listed below in the local backend environment or shell, then run:

```bash
npm --prefix backend run provision:admin
```

The provisioning password must be 16–72 UTF-8 bytes. An optional recovery key must be 32–72 UTF-8 bytes. Store both securely and remove temporary provisioning credentials when no longer needed.

An existing Administrator's password is not overwritten by rerunning this command. Supplying a recovery key for an existing Administrator updates that recovery-key hash. This script is an explicit database operation, not part of normal server startup.

## Environment Variables

Names and purposes only; no working credentials or secret values are included here.

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Application database connection; include the intended database name. |
| `JWT_SECRET` | Private JWT signing secret. |
| `NODE_ENV` | Runtime mode; controls production cookie and origin behavior. |
| `PORT` | Backend listening port. |
| `FRONTEND_ORIGINS` | Comma-separated allowed frontend origins. |
| `STUDENT_REGISTRATION_REGEX` | Optional server-side student registration-number pattern. |
| `GEMINI_API_KEY` | Optional backend-only Google Gemini API key for the public assistant, receipt scanning, and opt-in complaint analysis. |
| `GEMINI_MODEL` | Optional Gemini model override that supports JSON and images. |
| `OPENAI_API_KEY` | Optional backend-only OpenAI API key, used when `GEMINI_API_KEY` is unset. |
| `HOSTEL_AI_MODEL` | Optional OpenAI model override for text and image analysis. |
| `ACADEMIC_YEAR` | Optional consecutive academic-year pair; otherwise derived from the current calendar year. |
| `API_PROXY_TARGET` | Optional Vite development API target; supply to the frontend process. |
| `ADMIN_NAME` | Administrator provisioning name. |
| `ADMIN_REGISTRATION_NUMBER` | Administrator provisioning login identifier. |
| `ADMIN_EMAIL` | Administrator provisioning email. |
| `ADMIN_PASSWORD` | Initial Administrator provisioning password. |
| `ADMIN_RECOVERY_KEY` | Optional separately stored Administrator recovery key. |
| `ADMIN_PHONE` | Optional Administrator provisioning contact field. |
| `ADMIN_ADDRESS` | Optional Administrator provisioning address field. |
| `INVENTORY_PROVISION_URI` | Explicit connection for empty-database inventory provisioning; supplied through the shell. |
| `MONGODB_TEST_URI` | Dedicated integration-test connection; supplied to the test process. |
| `HOSTEL_ASSIGNMENTS_FILE` | Optional private mapping-file path for the explicit legacy migration. |

`.env` files are ignored by Git. The backend template is a starting point; script-only and test-only variables are not necessarily present in that template. Never publish environment files, connection strings, reset authorizations, session cookies, or database exports.

## Running Frontend and Backend

Start the API in one terminal:

```bash
npm --prefix backend run dev
```

Start Vite in another terminal:

```bash
npm run dev
```

The default API address is `http://localhost:4000`; Vite normally starts at `http://localhost:5173` and prints its actual address. Relative `/api` requests are proxied to the backend. If the API runs elsewhere locally, supply `API_PROXY_TARGET` to the Vite process.

Check API availability and database state:

```bash
curl http://localhost:4000/api/health
```

For a frontend production build and local preview:

```bash
npm run build
npm run preview
```

`npm --prefix backend start` runs the API without watch mode. Vite preview inherits the configured API proxy, but does not start the backend; keep the API running and allow the preview origin in `FRONTEND_ORIGINS` when testing API calls. Preview is a local verification tool, not a production hosting setup. For deployment, configure `/api` routing, allowed frontend origins, HTTPS, and SPA route fallback separately.

### Testing on a Phone Over the Local Network

Use the network URL printed by Vite while both devices are on the same network. In non-production mode, the API permits the host machine's private network addresses on ports corresponding to configured loopback frontend origins. It does not authorize arbitrary private-network hosts or ports.

If the UI reports **Request origin is not allowed**, verify the exact scheme, hostname, and port, check `FRONTEND_ORIGINS`, and restart the backend after configuration changes. Production uses the explicit origin allowlist and does not expand it for LAN access. Do not solve origin failures by enabling wildcard credentialed access.

### Database Connection Troubleshooting

For `MongooseServerSelectionError`, check cluster availability, database-user permissions, URI encoding, Atlas Network Access, DNS SRV resolution, and outbound TLS access. Keep the selected database name explicit. The backend retries connection failures and redacts URI/credential-like values from diagnostic messages. Never paste a full URI or `.env` file into an issue report.

## Testing

Run backend tests:

```bash
npm --prefix backend test
```

Run only the frontend test directory, or use the root test command for both directories:

```bash
node --test tests/*.test.js
npm test
```

Build the frontend:

```bash
npm run build
```

Tests cover validation, role/ownership boundaries, room catalog invariants, read-only inventory access, fee policies, notification behavior, password recovery, conditional payment review, and password-change concurrency guards. Frontend tests include public-page rendering, dashboard navigation, API-client behavior, and password controls.

### MongoDB Integration Tests

Set `MONGODB_TEST_URI` securely for a **dedicated transaction-capable test environment**, then run the backend suite. The main room workflow also has a package shortcut:

```bash
npm --prefix backend run test:integration
```

That shortcut runs the room workflow file only; it does not replace the full backend suite. Individual focused tests can also be run directly, for example:

```bash
node --test backend/tests/passwordChange.integration.test.js
node --test backend/tests/wardenRuleAuthorization.integration.test.js
```

Integration tests create fixtures in randomized test databases and clean up those generated databases. The test account needs the corresponding database/collection permissions. Never provide production or shared-development credentials. Without `MONGODB_TEST_URI`, integration tests are skipped: real MongoDB transaction, concurrency, and persistence behavior must be reported as unverified rather than passed.

## Security and Data Handling

- Passwords use bcrypt; passwords and recovery-key hashes are excluded from normal user serialization.
- Signed session cookies are HttpOnly and SameSite=Lax; production enables the Secure flag. Password changes and approved recovery increment the account token version.
- JWT verification checks issuer, audience, role, account eligibility, and token version. Clearing the logout cookie is not a server-side denylist for previously copied JWTs.
- Zod validation, login/recovery throttling, Helmet, and explicit CORS handling are implemented. These are not a substitute for a production security assessment.
- Warden rule operations additionally validate the configured hostel/villa and hostel policy. That shared assignment guard is not yet applied uniformly to every other Warden operation.
- Review CSRF protection, TLS/proxy configuration, remaining rate limits, backup/access policies, and session revocation before a real deployment.
- Use synthetic screenshots and fixtures. Remove names, registration numbers, phone numbers, messages, cookies, and secrets before sharing images or logs.

### Maintenance for Existing Databases

These commands are **not normal installation steps**. Review the target, backup strategy, data, and installed indexes first; run only with separate operator authorization.

| Command | Purpose and precautions |
| --- | --- |
| `npm --prefix backend run migrate:hostel-sections` | Legacy Male/Female section migration. Can drop the old villa-name-only unique index, create missing catalog records, and backfill eligible legacy data. Stop application writers and review mapping/backfill behavior before use; it is not an occupancy-repair command. |
| `npm --prefix backend run backfill:annual-fees` | Upsert annual obligations for valid active allocations in the configured year. Preserves payment records and skips inconsistent references, but still writes obligation data. |

The legacy migration can accept a private `HOSTEL_ASSIGNMENTS_FILE`. Review its source and mappings before use. Do not infer that every legacy account can be safely assigned a hostel merely from a label or gender; the migration also contains conditional backfill logic that must be reviewed for the target dataset.

For recovery-token indexes, retain the unique token-hash index, expiry TTL index, and user/consumed-at lookup index. The intended unique user/purpose partial filter is `{ consumedAt: null }`, covering missing and explicit-null unconsumed timestamps. Expired unconsumed documents can still occupy that unique slot until replaced or deleted.

Before installing an index on existing data, check duplicate user/purpose groups, duplicate token hashes, malformed documents, and conflicting installed index options. Mongoose may attempt index creation on connection, depending on configuration. Review this before starting against an existing database; do not use `syncIndexes()` as an unattended deployment shortcut. No automatic occupancy repair is provided.

## Screenshots

Screenshots are pending. Replace these placeholders with sanitized images of the actual application; the homepage hostel photographs are background assets, not UI screenshots.

| View | Suggested screenshot placeholder |
| --- | --- |
| Public homepage and slideshow | `docs/screenshots/homepage.png` — to be added |
| Mobile homepage | `docs/screenshots/homepage-mobile.png` — to be added |
| Student dashboard and allocation | `docs/screenshots/student-dashboard.png` — to be added |
| Sub-Warden dashboard | `docs/screenshots/warden-dashboard.png` — to be added |
| Administrator registration review | `docs/screenshots/admin-registrations.png` — to be added |
| Fee records and simulated checkout | `docs/screenshots/fee-records.png` — to be added |
| Complaints and messages | `docs/screenshots/complaints-messages.png` — to be added |

These are planned paths only; screenshot files are not included by this documentation update.

## Live Website and Repository

- **Live website:** `[Add the confirmed deployment URL here]`
- **GitHub repository:** [yureshaavindi/seusl-smart-hostel-management-system](https://github.com/yureshaavindi/seusl-smart-hostel-management-system)

The repository link comes from the configured Git remote. A live deployment URL has not been confirmed.

## Future Improvements

The following are proposals, not completed features:

- Replace remaining browser-local reports, application demonstrations, settings, and student profile editing with scoped backend workflows.
- Apply consistent assignment validation and account-aware abuse controls across remaining Warden and credential operations.
- Add server-side session revocation and stronger recovery/identity-verification controls.
- Introduce notification delivery retries and, if required, verified email or SMS delivery.
- Expand database integration coverage in CI against an isolated replica set.
- Add automated mobile/browser accessibility and responsive-layout checks.
- Integrate a real payment provider only as a separate, reviewed feature with verified callbacks and reconciliation; retain the simulated checkout as an explicitly labeled demo.

## Developer Learning Outcomes

This project demonstrates practical work with:

- Building a role-based React interface and connecting it to an Express API.
- Designing Mongoose models, relationships, unique indexes, and scoped queries.
- Using transactions and conditional updates to protect concurrent workflows.
- Separating stored counters, active allocations, and read-only discrepancy detection.
- Implementing password hashing, JWT cookie sessions, recovery review, and token-version invalidation.
- Modeling annual obligations, receipt verification, cash records, and isolated payment simulations.
- Writing validation, authorization, rollback, and concurrency regression tests.
- Maintaining responsive styling and reduced-motion behavior without additional animation libraries.
- Documenting setup, operational limits, and the boundary between implemented and demonstration functionality.
