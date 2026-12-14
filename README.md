# geper-hospital-portal

The screens hospital staff use. The APIs behind them are in the GEPER repository: the clinical service and Soma's web service.

| Folder | What it is |
|---|---|
| `staff-console/` | The hospital staff console: plain HTML, CSS and JavaScript modules, with no build step. It is served at `/staff/` and calls the clinical API (see `docs/STAFF_CONSOLE.md`). |
| `soma/static/` | Soma's web page, the genomics assistant: plain HTML, CSS and JavaScript modules. Soma's web service in GEPER (`soma-chatbot/soma/web/`) serves these files and answers their `/api/...` calls. |
| `docs/` | How the console is served, and the API routes it uses. |
| `scripts/` | The API contract check against GEPER, and the release build GEPER pins. |

## Tests

From the root of this repository:

```
node --test staff-console/tests/*.test.mjs
node --test soma/tests/*.test.mjs
```

## Ask an Administrator

Staff below Administrator cannot contact GEPER support. They see who their Administrators are on the Account screen, and they send
them requests from the **Help** screen. Administrators answer them in **Staff requests**, and can pass one on to GEPER support as a
ticket. In Soma, a request to the Administrators shows as a draft card; nothing is sent until the person presses
**Send to Administrators**. The routes are in GEPER's `docs/CLINICAL_DEPLOYMENT.md` ("Asking an Administrator").

The Soma card needs the `draft_admin_request` tool and the `/api/conversations/{id}/support-drafts/{id}/send-request` route in Soma's
web service. Those are not in GEPER yet.
