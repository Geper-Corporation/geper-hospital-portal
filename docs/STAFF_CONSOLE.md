# Staff console: serving and scope

The hospital staff console lives in `staff-console/` in this repository (the API it calls is GEPER's clinical service, in the GEPER repository). It is plain HTML, CSS and JavaScript modules with no build step and
no dependencies. It talks only to the clinical API on the same host.

## Why it must be same-origin

The staff session is an httponly `__Host-` cookie with `SameSite=Strict`, and the API's origin guard refuses state-changing requests
from any other origin (`forbidden_origin`). So the console must be served by the same proxy, on the same host and scheme, as the API.
Serve it at `/staff/`. That path does not clash with any API route (`/admin/staff` is a different path), with Soma (`/soma`, `/api/`,
`/static/`) or with `/ext/`.

## nginx

Add this inside the existing `server` block from `DEPLOYMENT_SECURITY_HEADERS.md`, above `location /`. An `add_header` inside a
`location` replaces the server-level headers, so they are repeated here.

The `log_format` goes at the top of the file, beside the other `http`-level directives, and the patient portal uses the same one. It
logs `$uri` where nginx's default `combined` format logs `$request`, which means **the query string is not written to the log**. The
console itself keeps patient names and MRNs out of the address bar, but a patient search still reaches the API as
`GET /clinic/patients?q=...&mrn=...`, and with the default format every one of those searches would be a patient name sitting in a
plain-text log file. Keep this format on any host that proxies the clinical API. Logging on the API's own host is configured there,
not here.

```nginx
log_format geper_min '$remote_addr [$time_iso8601] "$request_method $uri" $status $body_bytes_sent "$http_user_agent"';

location = /staff { return 301 /staff/; }
location /staff/ {
    alias /srv/geper/frontend/staff-console/;
    index index.html;
    # A reset link may point at /staff/reset-password; every unknown path gets the console, which routes on the fragment.
    try_files $uri $uri/ /staff/index.html;
    access_log /var/log/nginx/access.log geper_min;
    add_header Cache-Control            "no-store"                                 always;
    add_header X-Content-Type-Options   "nosniff"                                  always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains"     always;
    add_header X-Frame-Options          "DENY"                                     always;
    add_header Referrer-Policy          "no-referrer"                              always;
    add_header X-Robots-Tag             "noindex, nofollow"                        always;
    add_header Content-Security-Policy  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
}
```

Copy only `index.html`, `favicon.png`, `logo.png`, `logo-mark.png`, `staff.css` and `js/` to the served folder. `tests/` and `package.json` are not needed there.

## What is in this release

Sign-in (password, authenticator code, hospital choice, first-time authenticator set-up, forced password change), the worklist,
patients (search, register with duplicate handling, MRN, corrected details, consent), orders, lab (receive, QC, QC corrections,
analysis requests), reports (interpretation, sign-off, signed files, release, corrected reports, history), corrected-report notices,
exceptions, knowledge search and your account. Soma opens at `/soma` in its own tab; it is not framed.

Also in this release:

* **Administration** (`#/admin`): staff directory, user detail (identity, roles with an authenticator code for Approver and
  Administrator, disable, unlock, set-up code, two-administrator recovery, password reset invitation), invitations (token shown
  once), patient portal logins, tests catalogue, organisation and system status (read only), activity, and the hospital network
  ranges.
* **GEPER support** (`#/support`): contact (support@geper.in), raise a ticket with an optional screenshot or log, the ticket thread,
  reply, close and reopen.
* **Audit and compliance** (`#/audit`): audit log, legal holds, data principal requests, breach incidents and their reports
  (buttons say "Record that ..." because the console records events and files nothing), final report reconciliation.
* **Retractions** (`#/retractions`) and **procedure documents** (`#/documents`: list, approve, retire). Uploading a document from the
  console does not work yet: the API needs an embedding for every chunk, which only GEPER's ingest tool makes today.
* **Hospital monitors only.** Below 1024 pixels wide the console hides itself and asks for a hospital workstation. Before sign-in it
  asks `GET /auth/staff-network` and, outside the hospital's allowed networks, says so instead of showing the form.

* **Accepting an invitation and finishing a password reset** (`#/activate`, before sign-in): the person opens the link with the
  token in its fragment, or pastes the activation token their Administrator was shown, and chooses their own password. A new account
  then adds the authenticator app and is signed in; a reset only sets the password. See "Accepting an invitation" below.
* **Alerts** (`#/alerts`): each person's own alerts (new order, report ready for sign-off, failed analysis), with the unread count
  beside Alerts in the sidebar. Opening one marks it read and goes to the order or report.
* **GEPER support access and request files** (`#/support/...`): an Administrator gives GEPER support read-only or "read and make safe
  fixes" access on one request for a few hours, sees the fixes support made, and ends the access. Where requests travel as signed
  files, each request has a file to download and email, reply files are imported on the requests list, and link mode has Sync.

The interpretation review, sign-off and approval parts are left as they were for the owner to rework.

The GEPER support console for GEPER's own staff is a separate app in the GEPER repository, `frontend/support-console/` (see its README).

## Decisions built in

* **Sign-off watermark.** The sign-off screen shows a "pending review before real use" watermark until a named clinical reviewer
  has signed off the flow. Remove `SIGNOFF_WATERMARK` from `js/review.js` when that happens.
* **Patient summary switch.** `PATIENT_SUMMARY_SHOWN_TO_PATIENTS` in `js/review.js` is `false`, so the seal button reads "Seal the
  summary (kept on record)". Set it to `true` when the hospital decides patients see summaries.
* **Synthetic data banner.** Shown only beside analysis requests on the sample screen.
* **Approval binding.** Before Approve is offered, the console recomputes SHA-256 of the canonical document and claims and checks
  them against the server's hashes, then sends both hashes with the approval. A `review_changed` answer reloads the report and is
  never retried automatically.

## Hospital network only

The clinical API refuses staff sign-in, and every authenticated staff route (`/auth/me` and `/auth/me/roles` included), to any
caller whose address is outside the hospital's network. The API's refusal is the real control. The patient portal, the platform
plane and the probes (`/healthz`, `/readyz`) are not affected.

**Where the allow-list lives.** Each organisation has its own list of CIDR ranges (table `staff_network_ranges`, migration 0049,
row-level security like every tenant table). The Administrator keeps it:

| Route | What it does |
|---|---|
| `GET /admin/network-ranges` | the active ranges, `setup_networks_in_use`, and `your_address_allowed` |
| `POST /admin/network-ranges` `{"cidr", "label", "totp_code"}` | adds a range (201) |
| `POST /admin/network-ranges/{range_id}/remove` `{"totp_code"}` | removes a range (kept on record as removed) |

Adding and removing need a fresh authenticator code (step-up, purpose `network_range_change`) and are audited
(`staff_network_range_added`, `staff_network_range_removed`). An invalid range, `*` or any `/0` is refused. Host bits are
cleared, so `10.20.1.7/16` is stored as `10.20.0.0/16`. Any change that would leave the Administrator's own current address
outside the list is refused (`network_range_lockout`), so the first range must contain the address you are working from.

The caller's address is resolved exactly as for the login throttle and the audit log: `X-Forwarded-For` is believed only from a
peer in `CLINICAL_TRUSTED_PROXIES` (`docs/DEPLOYMENT_SECURITY_HEADERS.md`). Behind a reverse proxy, set that, or every caller looks
like the proxy.

**Setup step (fresh install).** An organisation whose list is empty allows nobody, until an Administrator has added a range.
To get the first Administrator in:

1. Set `CLINICAL_STAFF_SETUP_NETWORKS` (in `.env.clinical`, passed through by `docker-compose.clinical.yml`) to the installer's
   network, for example `10.20.30.0/24`. It is validated like `CLINICAL_TRUSTED_PROXIES`: a malformed entry, `*` or any `/0`
   refuses to start the service and fails `/readyz` as `staff_setup_networks_invalid`.
2. Apply migration 0049, start the service, and activate and sign in as the first Administrator from that network.
3. Add the hospital's ranges with `POST /admin/network-ranges`.
4. Clear `CLINICAL_STAFF_SETUP_NETWORKS` and restart. The setup networks apply only to an organisation whose own list is still
   empty, so once a range exists they no longer apply to it.

For local development, `CLINICAL_STAFF_SETUP_NETWORKS=127.0.0.1/32` lets a fresh database sign in from the same machine. There is
no switch that turns the gate off.

**Sign-in.** Before any credential is checked, an address that is in no organisation's list (and not in the setup networks) is
refused, so a password is never tried from outside. After the password and authenticator code are accepted, the user's own
organisation's list is checked before the session is created; a refusal there is recorded as a failed sign-in. The same checks
apply to first-time authenticator set-up and invitation activation, and nothing is written when they refuse. `GET
/auth/staff-network` answers `{"allowed": true|false}` without a session, so the console can explain the refusal before showing a
sign-in form.

**Error codes.** All refusals are `403` with a coded body:

| `code` | Meaning |
|---|---|
| `outside_hospital_network` | "This is only available on the hospital network." |
| `hospital_network_not_configured` | No ranges exist and no setup networks are set: an administrator must finish network setup. |
| `invalid_network_range` (400) | The CIDR is not a valid network, or is `/0`. |
| `invalid_network_label` (400) | The label is empty or longer than 200 characters. |
| `network_range_exists` (409) | That range is already on the list. |
| `network_range_lockout` (409) | The change would lock out the Administrator's current address. |

**Optional: also restrict at nginx (defence in depth).** This does not replace the API's check, and it must be kept in step with
the list by hand. Inside the `server` block, for the API's staff routes and the console:

```nginx
# Defence in depth only: the clinical API's own check is the real control.
location /staff/ {
    allow 10.20.0.0/16;     # the hospital's networks, the same ranges as in the console
    allow 192.168.50.0/24;
    deny  all;
    # ... the alias, try_files and add_header lines from "nginx" above
}
```

Do not put a blanket `deny` in front of the API itself: the patient portal and the probes are served by the same API and must
stay reachable.

## GEPER support

A hospital Administrator can contact GEPER support and raise a ticket when something is wrong. Only an Administrator can do this;
any other role gets 403 and the refusal is audited. The routes are staff routes, so the hospital-network rule above applies to them.

**Contact.** The address comes from `CLINICAL_SUPPORT_EMAIL`, default `support@geper.in`. There is no telephone number. If the value
is not one plain email address, the API refuses to start and /readyz answers 503 `support_email_invalid`.

**Patient data.** Every ticket screen must show: "Do not include patient names, MRNs, dates of birth or report contents." The API
returns this text as `patient_data_warning`. It does not check the text for patient data, because the repository's MRN format is
too permissive to tell an MRN from ordinary words.

| Method and path | Body | Answer |
|---|---|---|
| `GET /admin/support/contact` | | `200 {email, categories, priorities, max_attachment_bytes, attachment_types, patient_data_warning}` |
| `GET /admin/support/tickets?status=&limit=&offset=` | | `200 {tickets: [summary]}`, newest change first, own organisation only (`limit` 1 to 200, default 50) |
| `POST /admin/support/tickets` | `{subject, category, priority, description, attachment?}` | `201` the ticket |
| `GET /admin/support/tickets/{ticket_id}` | | `200` the ticket and its whole thread |
| `GET /admin/support/tickets/{ticket_id}/attachment` | | `200` the file, as a download (`404` if there is none) |
| `POST /admin/support/tickets/{ticket_id}/replies` | `{body}` | `200` the ticket |
| `POST /admin/support/tickets/{ticket_id}/close` | | `200` the ticket |
| `POST /admin/support/tickets/{ticket_id}/reopen` | | `200` the ticket |

* `subject`: 1 to 200 characters. `description` and a reply `body`: 1 to 10,000 characters.
* `category`: `sign_in_or_access`, `reports`, `lab_or_samples`, `analysis`, `integration`, `performance` or `other`.
* `priority`: `low`, `normal`, `high` or `urgent`.
* `attachment` (optional, one per ticket): `{file_name, content_type, content_base64}`. `content_type` must be `image/png`,
  `image/jpeg` or `text/plain`, at most 2 MB, and the bytes must match the type: a PNG or JPEG signature, or UTF-8 text with no NUL
  byte.
* Statuses: `open`, `in_progress`, `waiting_on_hospital`, `resolved`, `closed`. The hospital can reply while a ticket is open, in
  progress or waiting on the hospital. A reply while it is waiting on the hospital moves it back to GEPER (`in_progress` if someone
  is assigned, otherwise `open`). The hospital can close any ticket that is not closed. It can reopen a resolved or closed ticket
  within 14 days of that status change, and the ticket goes back to `open`.
* The ticket answer has `ticket_id`, `reference` (`GS-` and eight characters, for quoting), the fields above, `status`,
  `created_by`, `created_by_name`, the times, `assigned_to`, `attachment` (name, type, size, time), `messages` (replies and status
  changes, oldest first), `can_reply`, `can_close`, `can_reopen`, `reopen_until` and `patient_data_warning`.
* A GEPER author is shown as "GEPER support (name)", with the operator's display name. The operator's id never reaches the hospital.
* Refusals: `400 {detail, code}` for invalid input (`invalid_support_subject`, `invalid_support_category`,
  `invalid_support_priority`, `invalid_support_description`, `invalid_support_reply`, `invalid_support_status`,
  `invalid_attachment`, `attachment_too_large`, `attachment_type_refused`); `409 {detail, code}` for the wrong state
  (`support_ticket_not_open`, `support_ticket_already_closed`, `support_ticket_not_reopenable`, `support_reopen_window_passed`);
  `404 {"detail": "Not found."}` for a ticket of another organisation or one that does not exist; `403` for a role other than
  Administrator; `422` for an unknown field.
* Audit: `support_contact_read`, `support_tickets_list`, `support_ticket_created` (category, priority, whether there is a file),
  `support_ticket_read`, `support_attachment_read` (type and size), `support_ticket_replied`, `support_ticket_closed`,
  `support_ticket_reopened`. No subject, description, reply or file name is written to the audit log.

GEPER's operators work the tickets in the platform console; see `docs/onboarding/PLATFORM_OPERATOR_GUIDE.md`, section 13.

**Support access** (on each open request, `can_grant_access`). `POST /admin/support/tickets/{id}/access {hours?, allow_actions}`
gives GEPER support access for `hours` (1 to `support_access_max_hours`, default `support_access_default_hours` from the contact
answer) to this hospital's settings, staff accounts and error log, never patient data. `allow_actions: true` also lets support
unlock an account, reset a non-Administrator's sign-in (the person is emailed a link to choose their own password) and correct the
postal address. `POST .../access/revoke` ends it. The ticket answer carries `support_access` and `support_actions`, which the
console shows. The console asks the Administrator to confirm before it gives access.

**Request files** (`tickets_mode` `offline` or `link`). Each request has `GET /admin/support/tickets/{id}/export`, a signed file to
email to GEPER support; `POST /admin/support/import-reply {file}` takes GEPER's reply file (the console sends the file's text);
`POST /admin/support/sync` (link mode only) sends the open requests over the approved link and imports the replies. With
`tickets_mode` `off` the screen says to email GEPER support instead.

## Accepting an invitation and finishing a password reset

Unauthenticated routes, each throttled and answered with one `400 invalid_or_expired_invitation` for every bad token:

| Step | Route | Body |
|---|---|---|
| Look at the token | `POST /auth/activate/inspect` | `{token}` -> hospital, email, purpose, roles, expiry |
| New account: password | `POST /auth/activate/begin` | `{token, password, full_name?}` -> authenticator key, backup codes, ticket |
| New account: first code | `POST /auth/activate/complete` | `{token, password, full_name?, ticket, totp_code}` -> 204 and the session |
| Password reset | `POST /auth/password-reset/complete` | `{token, new_password}` -> 204; sign in afterwards |

The token reaches the console in a link's fragment, `<console address>#token=<token>`, which no server log or Referer sees. The
console reads it once, keeps it in memory only, and replaces the address with `#/activate` at once, so it is not left in the
address bar or the history. The invitation screen offers this link beside the token. For the reset email GEPER support's safe fixes
send, set GEPER's `CLINICAL_STAFF_SIGN_IN_RESET_URL` to this console's address, for example `https://<host>/staff/reset-password`
(any path under `/staff/` gets the console). Without a link, the person pastes the token on "Have an activation token?" at sign-in.

## Releases

GEPER serves one pinned release of this console (`deployment/staff-portal/PORTAL_RELEASE` in GEPER, see GEPER's
`docs/STAFF_PORTAL_DEPLOYMENT.md`). Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`: the tests, the API contract check,
`scripts/build_release.py`, a check with GEPER's own `shared/staff_portal_release.py`, and a GitHub release with
`geper-hospital-portal-vX.Y.Z.tar.gz`. The release notes print the `release = vX.Y.Z sha256:...` line for GEPER's pin.

`node scripts/check-api-contract.mjs` checks every API path and method the console calls against GEPER master's
`docs/api/clinical-openapi.json` (or a file named on the command line); CI runs it on every push and pull request.

## Asking an Administrator (staff requests)

Staff below Administrator cannot contact GEPER support. They ask their own hospital's Administrators instead (migration 0050). Any
staff member can see who the Administrators are (the Account screen and the "Help" screen) and send them a request. Any
Administrator can answer it, mark it resolved, or pass it on to GEPER support as a ticket. Soma can draft a request with the
`draft_admin_request` tool; nothing is sent until the person presses "Send to Administrators".

The staff routes sit under `/help`, not `/staff`, because the console itself is served at `/staff/`.

| Method and path | Body | Answer |
|---|---|---|
| `GET /help/administrators` | | `200 {administrators: [{name, email}], you_are_administrator, categories, patient_data_warning}` (the caller is left out) |
| `GET /help/requests?status=&limit=&offset=` | | `200 {requests: [summary]}`: the caller's own requests |
| `POST /help/requests` | `{subject, category, body}` | `201` the request |
| `GET /help/requests/{request_id}` | | `200` the request and its thread (own requests only) |
| `POST /help/requests/{request_id}/replies` | `{body}` | `200` the request |
| `POST /help/requests/{request_id}/resolve` | | `200` the request |
| `GET /admin/staff-requests?status=&limit=&offset=` | | `200 {requests: [summary]}`: every request in the organisation (Administrator only) |
| `GET /admin/staff-requests/{request_id}` | | `200` the request and its thread |
| `POST /admin/staff-requests/{request_id}/replies` | `{body}` | `200` the request |
| `POST /admin/staff-requests/{request_id}/resolve` | | `200` the request |
| `POST /admin/staff-requests/{request_id}/escalate` | `{subject, category, priority, description}` | `200 {request, ticket}`: a GEPER support ticket, linked |

* `subject`: 1 to 200 characters. `body` and a reply: 1 to 5,000 characters. `category`: `access`, `how_to`, `problem`, `change` or
  `other`. The escalation body is a support ticket's body (see above).
* Statuses: `open`, `answered`, `resolved`. An Administrator's reply moves the request to `answered`; the sender's reply moves it
  back to `open`. Either side can resolve it; a resolved request takes no more replies. A request is passed on at most once.
* The request answer has `request_id`, `reference` (`REQ-` and eight characters), the fields above, `status`, `created_by`,
  `created_by_name`, the times, `messages`, `can_reply`, `can_resolve`, `can_escalate`, `support_ticket` (`ticket_id`, `reference`,
  `escalated_at`, or null) and `patient_data_warning`.
* Email: when email is set up (the same settings as support tickets), a new request and a sender's reply are sent to every
  Administrator; an Administrator's reply, a resolve and a hand-off are sent to the sender. An email never carries the request's
  text, only its reference, subject line and a link to the console.
* Refusals: `400 {detail, code}` (`invalid_request_subject`, `invalid_request_category`, `invalid_request_body`,
  `invalid_request_reply`, `invalid_request_status`); `409 {detail, code}` (`request_already_resolved`,
  `request_already_escalated`, `no_administrator`); `404 {"detail": "Not found."}` for someone else's request on `/help`, or another
  organisation's; `403` on `/admin/staff-requests` for a role other than Administrator.
* Audit: `administrators_listed`, `staff_requests_list_mine`, `staff_requests_list`, `staff_request_created`, `staff_request_read`,
  `staff_request_read_admin`, `staff_request_replied`, `staff_request_answered`, `staff_request_resolved`,
  `staff_request_resolved_admin`, `staff_request_escalated`. No subject, body or reply is written to the audit log.

## Tests

`node --test staff-console/tests/*.test.mjs` and `node --test soma/tests/*.test.mjs`, from the root of this repository.
`node scripts/check-api-contract.mjs` and `python3 -I scripts/build_release.py v0.0.0-test` check the API contract and the release build.