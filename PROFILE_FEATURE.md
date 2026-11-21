# Profile and registration-number changes

All roles use `/api/profile` for their own profile. Only name, email, phone and
address can be edited there. Student email retains the Gmail registration rule.
Profile edits use `expectedUpdatedAt` to reject stale drafts with HTTP 409.
For legacy accounts without timestamps, an omitted version matches only a
persisted missing timestamp; it cannot bypass a newer account's timestamp check.
Passwords retain the existing bcrypt cost, 72-byte UTF-8 limit, transactional
revocation and password-reset race protection. Password confirmation is checked
in the UI; passwords and hashes never appear in profile responses or audit logs.

Students and Sub-Wardens submit a reason and new number through
`/api/profile/registration-number-requests`. A transaction sets an internal
account pointer and inserts a Pending request, Admin notifications and an audit
entry. The account pointer prevents multiple Pending requests even without a
new collection index. It is cleared only in the same transaction as a decision.
No existing accounts are backfilled or repaired.

Admins review through `/api/admin/registration-number-requests/:id`, supplying
the displayed request's `expectedUpdatedAt`. Only Pending requests can change.
Approval rechecks the user's current number, eligibility, role-specific format
and global uniqueness. User IDs do not change. Annual fee obligation identifier
caches update in the same transaction; allocations, applications, complaints,
payments and messages remain linked by ObjectId. Immutable demo receipts retain
their original identifier as history and resolve the current user via `student`.
Notifications and audit records are transactional: if either fails, the decision
rolls back. Different requests may propose the same unassigned number; approval
reserves it through the existing unique User index. A later approval conflicts.

Admins can change their own number at `/api/profile/registration-number` after
current-password verification. Existing Admin rules are nonempty, trimmed,
uppercase and at most 80 characters; no new Admin identifier pattern is imposed.
The conditional write checks the observed password hash and token version,
revokes other sessions and reset authorizations, and refreshes the current
HttpOnly session cookie after commit. Other sessions must sign in again.
Student/Sub-Warden approved changes retain current sessions because JWTs and
domain references use the unchanged user ID; future logins use the new number.

## Database preparation before deployment

No migration, index synchronization or production database operation was run.
New model: `RegistrationNumberChangeRequest`, collection
`registrationnumberchangerequests`. The new model disables automatic collection
and index creation. An authorized database operator should explicitly create
this **new collection** before transaction traffic, then create its declared
indexes using the reviewed schema: unique `user` filtered by `status: Pending`,
and `status, createdAt`. Do not use `syncIndexes()` on existing collections.

`User.registrationNumberChangeRequest` is an optional private ObjectId pointer;
legacy users need no update. Existing User registration-number and email unique
indexes must be present; verify them read-only before release. New notification
kind/reference and audit action enum values are code/schema additions and do not
require rewriting historical notifications or audits.

Transactions require a replica set or transaction-capable Atlas deployment.
There is intentionally no nontransactional fallback. Deploy backend support
before the new frontend. No website deployment or push is performed here.

## Verification

Run `npm test` from `backend` and `npm test -- --test-concurrency=1 tests/*.test.js`
plus `npm run build` from the repository root. Database integration tests require
an explicitly isolated `MONGODB_TEST_URI`; the new integration test generates a
unique `profile_test_*` database and cleans up only that database. Never point it
at application/production credentials or enable these tests during deployment.

Profile saves update the current dashboard's user state immediately. Other
pages fetch user references normally; the profile page refreshes on focus and
request history polls every 15 seconds while visible to discover Admin decisions.
This is polling, not real-time push delivery across all users' browsers.
Backend-custom student registration regexes remain authoritative; the profile
API supplies their public format to the change-request form for client validation.

Before release, manually check Student, Sub-Warden and Admin profiles on desktop
and mobile; duplicate email handling; all request statuses; Admin confirmations;
old/new registration-number login; and post-password-change sign-in. Existing
accounts with historically truncated bcrypt passwords retain their existing
verification behavior until they change their password normally.

## Files added or changed for this feature

Backend:

- `backend/src/routes/profile.js` (new self-service and Admin review endpoints)
- `backend/src/services/profilePolicy.js` (new shared validation and safe responses)
- `backend/src/models/RegistrationNumberChangeRequest.js` (new request/history model)
- `backend/src/models/User.js`, `PortalNotification.js`, `AuditLog.js` (supporting fields and enum values)
- `backend/src/routes/auth.js` (shared registration format; password field-error metadata)
- `backend/src/routes/messages.js` (authorized notification targets)
- `backend/src/app.js` (route mounting)
- `backend/tests/profile.test.js`, `backend/tests/profile.integration.test.js` (new tests)
- `backend/tests/passwordBytes.test.js` (updated assertions for password error metadata)

Frontend:

- `src/MyProfile.jsx`, `src/ProfileField.jsx`, `src/profileValidation.js`, `src/profile.css` (new profile UI and validation)
- `src/AdminRegistrationNumberRequests.jsx` (new review screen)
- `src/AccountPassword.jsx` (field errors, confirmation, success and redirect)
- `src/App.jsx`, `src/dashboardNavigation.js` (profile/review routes and menus)
- `src/portalMessageNavigation.js` (new notification navigation)
- `src/registrationValidation.js` (exports the existing email rule for reuse)
- `src/AdminFeeRecords.jsx`, `src/WardenFeeRecords.jsx` (current identifiers with labeled historical demo values)
- `tests/profileFeatures.test.js`, `tests/profileValidation.test.js` (new tests)
- `tests/dashboardNavigation.test.js`, `tests/publicRoutes.test.js` (new permitted pages)
- `PROFILE_FEATURE.md` (this implementation and database preparation guide)

The earlier registration-form validation changes are preserved and are separate
from this feature. No dependency or environment-file changes are required.
