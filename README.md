# SEUSL Smart University Hostel Management System

React 18/Vite frontend with an Express 5 API and Mongoose connection. The warm earthy UI and hostel, room, complaint, announcement, and annual equal-sharing payment features remain. Registration, authentication, approval, room inventory, public availability, room allocation, annual fee obligations, payment receipt history, public warden contacts, private student-warden messages, warden profile updates, complaints, and announcements use MongoDB; some other dashboard areas still include local demonstration data.

## Run locally

Backend requires Node.js 20.19 or newer. Install and run it in one terminal:

```bash
npm --prefix backend install
cp -n backend/.env.example backend/.env
# Edit backend/.env with your MongoDB Atlas URI and a private JWT_SECRET.
npm --prefix backend run migrate:hostel-sections
npm --prefix backend run dev
```

Run the frontend in another terminal:

```bash
npm install
npm run dev
```

Vite proxies `/api/*` to `http://localhost:4000`. Set `API_PROXY_TARGET` if your API is hosted elsewhere locally. Verify the API with `curl http://localhost:4000/api/health`; the health response reports whether MongoDB is connected.

## Contact Us and contact messages

The public Contact Us page lists university-wide contact information for South Eastern University of Sri Lanka: the University Park, Oluvil address and map link, general telephone numbers, the Registrar's Office telephone and email, general fax, and official website. These are university contacts; no hostel-specific office number, email, hours, or contact person is implied. Public warden lookup uses the existing MongoDB warden assignments and displays only approved, active wardens whose phone number an administrator has explicitly approved for public display. The Contact Us page does not include a general message form.

Approved students can use **Contact My Warden** from the student dashboard to call the warden assigned to their confirmed villa or send a private website message. The server derives the student and warden from the authenticated account and active allocation; students cannot choose a recipient or access another student's conversations. Wardens use **Student Messages** to review messages from their assigned villa, view the student's permitted allocation/contact details, mark a message read, and reply. Message threads and in-app notifications are stored in MongoDB and remain available after a refresh. No SMS, email, or push message is sent. Previous general contact enquiries remain available to administrators.

Each hostel section/villa has a dedicated `WardenRoom` record (`V1` through `V5`), separate from `HostelRoom`, so staff accommodation never changes student room or bed counts. Inventory initialization safely upserts these records and links only an approved, active warden. Administrators manage the room association by updating the warden's assigned hostel and villa in **Users → Sub-Wardens**.

Test locally by starting MongoDB, the backend (`npm --prefix backend run dev`), and the frontend (`npm run dev`). Open `/contact` and select a hostel/villa; verify that only an administrator-approved public warden phone appears and that **Call Warden** opens a `tel:` link. Sign in as an approved student with a confirmed allocation, send a message from **Contact My Warden**, then sign in as its assigned warden and read/reply from **Student Messages**. Confirm that notifications, message history, and replies persist after refreshing. Run `npm --prefix backend test`, `npm test`, and `npm run build`; the MongoDB end-to-end coverage in `backend/tests/roomWorkflow.integration.test.js` runs only when `MONGODB_TEST_URI` points to an isolated test database. No database migration or new environment variable is required.

## Notifications, warden profile, messages, and announcements

Notifications are stored per recipient in MongoDB. Users can mark one or all notifications read, or clear only their own history; clearing is a soft state and does not delete records. Clicking an accessible notification opens its linked message, announcement, complaint, or payment record. Unavailable or out-of-scope records do not produce a navigation link. The dropdown refreshes periodically and does not mark notifications read merely by opening.

Wardens can view their MongoDB-backed profile and update their full name, email, phone number, and residential address. Assignment, role, registration number, approval status, gender, and staff room remain server-controlled. Profile updates are saved under the same MongoDB user ID, so relationships and login identity remain intact. Students and wardens can remove a conversation from their own inbox; the thread remains stored, the other participant retains their copy, and notifications for the deleting user's inbox are marked read.

Announcements are stored in the `announcements` collection and use the existing persistent `portalnotifications` collection. Admins can create, edit, and delete announcements; wardens can create villa-scoped student announcements and delete only their own; students have read-only access. Notification links open the specific announcement or conversation and are scoped to the signed-in user. Existing browser-local demonstration announcements are not imported automatically because they have no verified MongoDB author or audience.

Student complaints are stored in `maintenancecomplaints`. A student can submit a complaint only with an active allocation; the backend gets the student's identity and room scope from the authenticated account and allocation. The assigned warden and administrators are notified. Wardens see and update complaints in their assigned hostel/villa, while administrators can filter and manage all complaints. Student, warden, and administrator updates are scoped and audited in each complaint's action history; changes notify the student without repeating notifications for unchanged submissions. Legacy `Open` and `Closed` complaint statuses remain readable and are mapped to Pending and Resolved in the staff interface. Optional image attachment was not added because the project has no existing secure upload mechanism.

Relevant endpoints include `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, `DELETE /api/notifications/clear`; `GET/PATCH /api/warden/profile`; `GET/POST /api/student/complaints`; `GET /api/warden/complaints`, `PATCH /api/warden/complaints/:id/status`; `GET /api/admin/complaints`, `PATCH /api/admin/complaints/:id/status`; `GET/POST /api/announcements`, `PATCH/DELETE /api/announcements/:id`; and `DELETE /api/student/messages/:id` or `/api/warden/messages/:id`. Notification and complaint records use MongoDB ObjectId references. No new environment variable or data migration is required; Mongoose creates the complaint collection/indexes and optional notification reference/clear-state fields compatibly.

To verify manually, sign in as a warden, update the four permitted profile fields, save, refresh, and confirm the values persist without changing the warden's room or assignment. As a student with an active allocation, submit a complaint and confirm its Pending record appears in the student tracker, the assigned warden's complaint list, and the admin list. Update it as the warden and admin, check the action history and student notifications, then click each notification to open the corresponding record. In the notification dropdown, test mark-all-read and confirmed clear, and verify another account's notifications are unaffected. Run `npm --prefix backend test`, `npm test`, and `npm run build`. The MongoDB workflow integration test is skipped unless `MONGODB_TEST_URI` points to an isolated database whose name contains `test`; it requires transaction-capable MongoDB/Atlas.

## MongoDB Atlas configuration

1. Create an Atlas project and cluster.
2. Create a database user with a strong password and only the permissions the application requires.
3. Add the development machine's IP to the Atlas Network Access list.
4. Copy the Atlas Drivers URI into `backend/.env` as `MONGODB_URI` and set the database name. Do not put the URI or other secrets in `VITE_*` variables.
5. Keep `.env` local. The root `.gitignore` excludes it. Never commit credentials.

`backend/.env.example` lists configuration names without secret values. Generate a private signing key locally (for example, with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) and put the output in `JWT_SECRET`. Do not share or commit it.

### MongoDB connection troubleshooting

The API loads `backend/.env` relative to `backend/src/server.js`, including when started from the repository root. The MongoDB setting is `MONGODB_URI`; the API health endpoint reports the connection state:

```bash
curl http://localhost:4000/api/health
```

On connection errors, the backend logs the safe driver error and up to three underlying server errors, redacting MongoDB URIs and credential-like values. It retries failed connections every five seconds and stops retrying after an intentional database disconnect. A URI without a database-name path uses the driver's default database; specify the intended database in the Atlas URI path to avoid connecting to an unexpected database.

For `MongooseServerSelectionError`, verify in Atlas that the cluster is running, the database user's username/password are correct and URL-encoded if they contain reserved characters, and the connecting machine's current public IP is allowed in **Network Access**. Also check that the database user has access to the selected database and that the network permits DNS SRV and outbound TLS connections. Never paste the URI, credentials, or full `.env` into issue reports or chat.

## Male and Female Hostel migration

Stop the running API before applying this idempotent migration:

```bash
npm --prefix backend run migrate:hostel-sections
```

The migration removes only the old unique index on `hostelvillas.name` so the same villa name can exist in each section; it does not delete records. It creates separate Male/Female hostel records, ten typed villa records, and any missing typed room inventory. New room IDs are prefixed `M-` or `F-`. Villa 5 follows the existing inventory layout of 50 rooms in each of H1/H2/H3 (25 double and 25 single per building), with the existing fees. `$setOnInsert` preserves typed room configuration already present.

Legacy students, wardens, villas, rooms, and allocations without `hostelType` remain unassigned and are excluded from section-specific workflows. The migration does not infer sections from gender or old villa labels. Review old records and explicitly map only those with a confirmed section. To supply reviewed mappings, create a private local JSON file and set `HOSTEL_ASSIGNMENTS_FILE=/absolute/path/to/assignments.json` when rerunning the migration. Example:

```json
{
  "villas": { "Villa 1": "male", "Villa 2": "male" },
  "rooms": { "V1-F1-R001": "male" },
  "users": {
    "SEU/IS/21/ICT/001": "male",
    "SW/G/V1/01": { "hostelType": "female", "assignedVilla": "Villa 1" }
  }
}
```

A student's preferred room must also be explicitly mapped to the same section. The migration checks gender, requires a villa for a warden, preserves every record, and never modifies Admin accounts. Keep the mapping file private and remove it when finished.

## Authentication and registration implemented

- Student and sub-warden registration validate server-side, reject duplicate registration numbers/emails, hash passwords with bcrypt, discard confirmation passwords, and create inactive `Pending Approval` accounts.
- Public administrator registration does not exist. Login requires a role, registration number, and password. Successful sessions use a signed, expiring JWT in an HttpOnly, SameSite=Lax cookie. Pending, rejected, suspended, and role-mismatched accounts cannot access protected API routes.
- Admin > Registrations reads the MongoDB queue, supports status/role/search filters, and records the reviewing administrator and time when approving or rejecting.
- A one-time administrator provisioning script is provided. Set `ADMIN_NAME`, `ADMIN_REGISTRATION_NUMBER`, `ADMIN_EMAIL`, and a unique `ADMIN_PASSWORD` (at least 16 characters) in the ignored backend environment file, then run `npm --prefix backend run provision:admin`. It hashes the password and is safe to rerun; an existing administrator is left unchanged. Remove the provisioning password from the environment after use if it is no longer required.
- Student section is derived from gender and checked by the API. Warden registration uses section-specific IDs (`SW/M/V1/01` or `SW/F/V1/01`) and requires Admin approval. One primary warden is enforced per hostel/villa, allowing one male and one female warden for Villa 1.

## Current integration boundary

The registration and login forms, dashboard session gate, admin registration review, room inventory, allocation, and public room availability use real API requests. Passwords are never written to frontend storage. Student room preferences do not reserve a bed. Admin approval and first-free-bed allocation are one MongoDB transaction. If the requested room is full or incompatible, the account stays pending with `allocationReviewStatus: Review Required`; the backend does not substitute another room. The room catalog is inserted with `$setOnInsert` and contains 950 rooms per hostel section: 800 four-person rooms in Villas 1–4 and 150 rooms in H1/H2/H3 for Villa 5. Legacy untyped room records are preserved and excluded until explicitly mapped.

Admin approval allocates the requested bed automatically, creates or updates the student’s annual fee obligation in the same MongoDB transaction, and unique active student and room-bed indexes prevent duplicate assignments. Annual room charges are LKR 2,000 for Villa 1–4 Quad rooms, LKR 1,000 for Villa 5 Double rooms, and LKR 500 for Villa 5 Single rooms. The contribution is divided by standard room capacity, producing LKR 500 per student. The `ACADEMIC_YEAR` backend setting can explicitly configure the year (for example `2026/2027`); if empty, the API uses the current calendar year and following year. Student fee views and payment receipt history, student payment submissions, and administrator receipt verification are database-backed. Complaints and some other dashboard areas still include demonstration/local behavior.

Dashboard routes require a valid approved session in the frontend and protected endpoints recheck role/status in MongoDB. Admin endpoints are admin-only; warden roster and room endpoints derive hostel and villa scope from the authenticated warden account; student allocation reads are scoped to the authenticated student. This is not a production security review; production deployment still requires an appropriate CSRF strategy and review of remaining data APIs.

## Tests

```bash
npm --prefix backend test
npm --prefix backend run test:integration
npm test
npm run build
```

Backend tests cover health, validation, authorization boundaries, and the complete two-section room catalog layout. Frontend tests cover annual fee rules and public route rendering. The MongoDB workflow test is skipped unless `MONGODB_TEST_URI` points to a dedicated test database; it creates and cleans up only its own temporary records. Do not point it at a shared/production database. You can also inspect the live availability with `curl 'http://localhost:4000/api/public/rooms?hostelType=male'` or replace `male` with `female`.

## Room workflow endpoints

- `GET /api/public/rooms?hostelType=male|female` — public, section-scoped available rooms only; no student data.
- `PATCH /api/admin/registrations/:id/review` — Admin approval atomically assigns the first free bed in the student's requested room; rejection never allocates.
- `GET /api/admin/students`, `GET /api/admin/rooms`, `GET /api/admin/allocations`, `GET /api/admin/dashboard/summary` — administrator-only read views.
- `GET /api/warden/students`, `GET /api/warden/rooms` — authenticated warden's assigned hostel and villa only.
- `GET /api/student/allocation`, `GET /api/student/dashboard` — authenticated student's own confirmed allocation and dashboard data.


## Annual fees and existing allocations

The API stores obligations in the `annualfeeobligations` collection and submitted receipts in `feepayments`. A unique student/academic-year index prevents duplicate obligations. Allocation approval and administrator reconciliation upsert the obligation in the same transaction as the bed allocation. Reallocation updates the obligation’s allocation and room snapshot while leaving its payment records linked; allocation cancellation marks the obligation cancelled and keeps its payment history.

To safely backfill or refresh obligations for all existing active, section-assigned allocations, set `ACADEMIC_YEAR` in `backend/.env` if needed and run:

```bash
npm --prefix backend run backfill:annual-fees
```

This command only upserts obligations and never deletes or resets students, allocations, or payment records. It can be rerun safely. Records with missing students, rooms, or mismatched hostel/room identifiers are skipped and counted for review.

Fee endpoints: `GET /api/student/fees`, `POST /api/student/fees/payments`, `GET /api/admin/fees`, and `PATCH /api/admin/fees/payments/:id/review`.

### Cash payment through a warden

Approved wardens can open **Fee Records** to view the current annual obligations and payment history for students in their assigned hostel and villa. They enter the received amount and payment date, with optional notes; the server generates a unique receipt number. After confirmation, a saved cash receipt is immediately marked verified, identifies the receiving warden, updates the student's verified paid amount and outstanding balance, and appears in student, warden, and administrator fee records.

The API enforces the warden's assigned hostel/villa and the student's approved active allocation, prevents cash amounts from exceeding the remaining balance after verified and pending payments, and requires an idempotency key so retries cannot create duplicate payments. MongoDB stores the receipt and audit event in the same transaction. Existing student-submitted receipts and records are retained and displayed separately from cash. Administrators can filter annual obligations by hostel, villa, and payment status.

- `GET /api/warden/fees` — assigned villa's current annual obligations and payment records.
- `POST /api/warden/fees/payments` — record `{ "obligationId", "amount", "paymentDate", "notes?" }` as a verified cash payment; send a UUID `Idempotency-Key` header.

To verify manually, start MongoDB and the API/frontend as described above, then sign in as an approved warden. Open **Fee Records**, choose an assigned student with an outstanding LKR 500 balance, enter LKR 500 and a payment date, and confirm the dialog. Confirm the generated receipt, zero balance, and cash record in the student's **Fee Records**, the warden's records, and Admin > **Fee Records**. Try an amount above the remaining balance and confirm it is rejected. Automated coverage is in `backend/tests/annualFees.test.js`, `backend/tests/api.test.js`, and `backend/tests/roomWorkflow.integration.test.js`; run `npm --prefix backend test` and, with an isolated `MONGODB_TEST_URI`, `npm --prefix backend run test:integration`.

### Online card payment demo

Student **Fee Records** also provides **Pay Online (Demo)**. The simulated checkout displays the authenticated student's fee details and provides Success, Failure, and Cancel outcomes without collecting card credentials or contacting a payment provider. It always states: **DEMO PAYMENT — No real money will be charged.** All demo outcomes remain in `demofeetransactions` and never create fee receipts or change verified paid amounts, outstanding balances, payment status, or collected totals. Pending demos expire after 30 minutes and do not reserve real collection capacity. Existing legacy `Demo Card` receipts are retained for audit and excluded from accounting; no data migration is required. Repeated completion requests return the existing outcome.

Admins can inspect and filter demo outcomes separately from cash and student-submitted receipts under **Online demo payment activity** in Fee Records. Wardens see demo transactions only for their assigned hostel/villa. API routes are `POST /api/student/fees/demo-transactions`, `POST /api/student/fees/demo-transactions/:transactionId/complete`, and the admin-only `GET /api/admin/fees/demo-transactions`. Student initiation accepts only an amount and requires an `Idempotency-Key` UUID; ownership, academic year, fee amount, allocation, balance, and role are checked by the backend.

For manual verification, sign in as an approved student with an outstanding balance. In **Fee Records**, click **Pay Online (Demo)**, enter an amount, then click **Continue to Demo Checkout**. Choose **Simulate Success** and confirm the success notice and unchanged paid/outstanding totals after the page refreshes. Repeat with a new transaction and choose **Simulate Failure** or **Cancel Payment** to confirm the transaction is retained and the balance is unchanged. No real card details should be entered. To run the end-to-end MongoDB scenarios (including duplicate requests, replay, partial payment, failure, cancellation, concurrent requests, and role-scoped visibility), configure `MONGODB_TEST_URI` to an isolated test database and run `npm --prefix backend run test:integration`.

## Hostel rules, notifications, and password security

The public Contact Us page and Warden **Contact Hostel Office** use the shared university-wide contact card. The warden page keeps any configured hostel-specific contacts in a separate section; those optional details currently come from the existing browser-local settings rather than a persistent hostel-settings API.

Hostel rules are stored in MongoDB. Administrators can manage all rules and their publication/scope; wardens can manage only rules they created for their assigned hostel and villa; students can read only published rules applicable to their allocation. Publishing a rule or changing an important published rule sends one notification per affected student and rule version. Relevant APIs are `GET/POST /api/hostel-rules`, `PATCH /api/hostel-rules/:id`, and `DELETE /api/hostel-rules/:id`.

Notification history and read/cleared states are persisted per user. Clicking a notification opens its linked record where available; opening the dropdown alone does not mark notifications read. Clear is a confirmed, recipient-scoped soft clear. Core controls are `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, and `DELETE /api/notifications/clear`. Notification links for payments include the payment record ID, including older academic-year payments.

The login page's **Forgot Password?** flow accepts Student or Sub-Warden, a registration number, and matching new-password fields. `POST /api/auth/password-reset-requests` rate-limits requests and returns the same generic response whether an eligible account is found or not. The password is bcrypt-hashed before storage in a private `PasswordResetRequest` document and is never returned by the API. Only one request per user can be pending. Student and warden registration no longer asks for a recovery PIN.

Administrators review requests in the dashboard's **Password Reset Requests** section. Before approving, independently verify the account holder and record the verification method; approval atomically saves the pending password hash, invalidates existing sessions, and clears the pending hash. Rejection also clears the pending hash without changing the account password. Admin-only APIs are `GET /api/admin/password-reset-requests` and `PATCH /api/admin/password-reset-requests/:id` with `decision` (`Approved` or `Rejected`) and a verification note. Audit records include the request, reviewer, and outcome; they do not include passwords or registration numbers.

Admin account recovery remains separate and uses a provisioned recovery key. Generate a private random key (for example with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`) and set it as `ADMIN_RECOVERY_KEY` when running `npm --prefix backend run provision:admin`. For an existing administrator, provisioning with the same admin identifier updates only the stored key hash. The administrator key is bcrypt-hashed in MongoDB; store it securely and remove temporary environment copies after provisioning. Admin verification uses `POST /api/auth/admin-recovery/verify`.

Recovery tokens use a unique `{ user: 1, purpose: 1 }` index with `partialFilterExpression: { consumedAt: null }`. Missing and explicit-null timestamps both mean unconsumed; dated timestamps mean consumed. The token hash stays unique and private. Reset requests explicitly check expiry; the separate `expiresAt` TTL index is background cleanup, not an authorization check. Expired unconsumed documents still participate in uniqueness until replaced or deleted.

Before deploying this index change to an existing database, manually inspect the installed token indexes and check for duplicate user/purpose groups among documents matching `{ consumedAt: null }`, including expired tokens. Also check for duplicate token hashes and malformed legacy documents. Resolve any conflicts through a separately reviewed plan; this change includes no migration or automatic cleanup. If the matching index is absent, arrange its creation; if an index with the same name or key pattern has conflicting options, arrange an explicit reviewed replacement. Preserve the token-hash unique index, TTL index, and user/consumedAt lookup index. Mongoose may attempt index creation when the application connects, so complete this review before starting the updated application against an existing database. Do not run `syncIndexes()` as a deployment shortcut.

The dedicated token regression test runs with `node --test backend/tests/passwordResetToken.integration.test.js`. It accepts only `MONGODB_TEST_URI`, overrides the database name with a random test-only name, creates real indexes, and cleans up only that generated database. It never loads `.env` or falls back to `MONGODB_URI`. Use a dedicated transaction-capable test deployment with permission to create test databases. Without that test URI, database assertions are skipped and remain unverified.

To test student and warden recovery, submit a request with matching new-password fields, then sign in as an administrator and review it. Verify the generic response is the same for an unknown registration number, only the hash is stored and never returned, a duplicate pending request does not replace the first request, and the admin queue requires a verification note. Approve one request and reject another; verify the approved new password works, the old one fails, the previous session is invalidated, and a rejected password never becomes active. Also verify a second review is refused. Admin recovery still requires its separately provisioned key. Run the MongoDB integration tests with an isolated, transaction-capable `MONGODB_TEST_URI`; without it, the persistence workflow test is skipped. Existing user and allocation records are preserved.


### Read-only room availability and explicit empty-database setup

Room, contact, message, user-list, and dashboard GET requests no longer seed inventory, assign wardens, or repair occupancy. Startup still starts the API normally; an unprovisioned hostel returns HTTP 503 with `INVENTORY_NOT_PROVISIONED` from public room availability. Existing populated databases do not need reseeding or migration.

Availability counts and bed labels are derived together from active allocations. Admin room responses retain their existing fields and add `storedOccupiedBeds`, `activeAllocationCount`, `occupancyIssues`, and `availabilityUncertain`. Ambiguous room references, missing/invalid allocation status, untyped allocations, invalid/duplicate beds, duplicate active students, and counters suggesting unidentified occupants prevent booking the affected rooms. An unresolved allocation can conservatively block its entire plausible hostel/villa scope. These diagnostics never rewrite counters or allocations. In an uncertain room, the response counts uncertain slots as unavailable (`occupiedBeds = capacity - availableBeds`) so existing frontend totals cannot advertise them as free; `activeAllocationCount` preserves the observed allocation count for Admin review. Public and warden responses preserve their existing shapes. Availability is advisory; approval and reconciliation recheck it inside the existing transactions and retain unique active-bed/student indexes. Allocation changes increment the stored counter; they do not repair historical drift. Student removal refuses an unsafe decrement with HTTP 409 and rolls back.

For an explicitly authorized **new, empty, offline database only**, set `INVENTORY_PROVISION_URI` securely in the shell and run:

```sh
npm --prefix backend run provision:inventory -- --database=YOUR_NEW_EMPTY_DATABASE --confirm-empty-database
```

The command does not read `.env`, does not default to `MONGODB_URI`, and refuses databases containing existing application records. It creates the inventory collections/indexes and missing canonical records only. It never creates accounts, assigns existing wardens, or repairs allocations. Keep all application writers stopped until setup completes. A failed or partially completed setup requires operator inspection; do not use this command to repair or migrate an existing deployment. No public setup endpoint exists. Do not run the legacy hostel migration to resolve occupancy discrepancies.

Regression tests use no database unless `MONGODB_TEST_URI` is supplied. New inventory integration tests override its database with a randomized test name; real transaction/concurrency behavior remains unverified when those tests are skipped.
