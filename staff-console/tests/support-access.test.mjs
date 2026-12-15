// GEPER support's access on a request, the fixes it made, and request files for systems with no live link to GEPER.
// Plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as admin from "../js/admin.js";
import { ApiError } from "../js/api.js";

const evil = `<img src=x onerror=alert(1)>`;
const contact = (extra = {}) => ({
  email: "support@geper.in", categories: ["other"], priorities: ["normal"], max_attachment_bytes: 2097152, attachment_types: ["image/png"],
  patient_data_warning: "Do not include patient details.", tickets_enabled: true, tickets_mode: "on",
  support_access_default_hours: 4, support_access_max_hours: 24, ...extra,
});
const ticket = (extra = {}) => ({
  ticket_id: "t-1", reference: "GS-0001", subject: "Cannot sign in", category: "other", priority: "normal", description: "Details",
  status: "open", created_by: "u-1", created_by_name: "Asha Rao", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
  status_changed_at: "2026-12-02T00:00:00Z", assigned_to: null, attachment: null, messages: [], can_reply: true, can_close: true,
  can_reopen: false, reopen_until: null, support_access: null, can_grant_access: true, support_actions: [], patient_data_warning: "x", ...extra,
});

test("an open request offers support access, read only by default, with the hours", () => {
  const html = admin.supportTicketHtml(ticket(), contact());
  assert.match(html, /data-form="support-access-grant"/);
  assert.match(html, /id="f-allow-false" name="allow_actions" value="false" checked/);
  assert.match(html, /id="f-allow-true" name="allow_actions" value="true"(?! checked)/);
  assert.match(html, /name="hours" type="number" value="4"/);
  assert.match(html, /1 to 24 hours/);
  assert.match(html, /never see patient records/);
});

test("no grant form when the server says access can't be given", () => {
  const html = admin.supportTicketHtml(ticket({ can_grant_access: false }), contact());
  assert.ok(!html.includes("support-access-grant"));
});

test("live access shows who gave it, until when, whether fixes are allowed, and an End button", () => {
  const live = { grant_id: "g-1", granted_by_name: "Meera Iyer", granted_at: "2026-12-14T09:00:00Z", expires_at: "2026-12-14T13:00:00Z", allows_actions: true };
  const html = admin.supportTicketHtml(ticket({ support_access: live, can_grant_access: false }), contact());
  assert.match(html, /Meera Iyer/);
  assert.match(html, /Read and make safe fixes/);
  assert.match(html, /data-action="support-access-revoke" data-id="t-1"/);
  const ro = admin.supportAccessHtml(ticket({ support_access: { ...live, allows_actions: false } }), contact());
  assert.match(ro, /Read only/);
});

test("fixes support made are listed, with the old and new value of a changed setting", () => {
  const actions = [
    { action_id: "x1", action: "staff_unlocked", by: "GEPER support (Ravi)", target_user_id: "u-7", target_name: "Tara Tech", setting: null, old_value: null, new_value: null, created_at: "2026-12-14T10:00:00Z" },
    { action_id: "x2", action: "setting_changed", by: "GEPER support (Ravi)", target_user_id: null, target_name: null, setting: "city", old_value: "Madras", new_value: "Chennai", created_at: "2026-12-14T10:05:00Z" },
  ];
  const html = admin.supportActionsHtml(actions);
  assert.match(html, /Unlocked an account/);
  assert.match(html, /href="#\/admin\/users\/u-7"/);
  assert.match(html, /City, from <q>Madras<\/q> to <q>Chennai<\/q>/);
  assert.equal(admin.supportActionsHtml([]), "");
});

test("hours are checked before anything is sent", () => {
  assert.equal(admin.parseAccessHours(""), undefined);
  assert.equal(admin.parseAccessHours("6"), 6);
  assert.ok(Number.isNaN(admin.parseAccessHours("0")));
  assert.ok(Number.isNaN(admin.parseAccessHours("25", 24)));
  assert.ok(Number.isNaN(admin.parseAccessHours("2.5")));
});

test("offline: each request has a file to download, and the list can import a reply file", () => {
  const off = contact({ tickets_mode: "offline" });
  const t = admin.supportTicketHtml(ticket(), off);
  assert.match(t, /href="\/admin\/support\/tickets\/t-1\/export" download/);
  assert.match(t, /email it to support@geper.in/);
  const list = admin.supportListHtml({ tickets: [] }, off);
  assert.match(list, /data-form="support-import"/);
  assert.ok(!list.includes("support-sync"), "no sync without the approved link");
});

test("link mode: the list has Sync with GEPER Labs", () => {
  const list = admin.supportListHtml({ tickets: [] }, contact({ tickets_mode: "link" }));
  assert.match(list, /data-action="support-sync"/);
  assert.match(list, /data-form="support-import"/);
});

test("on (live) mode shows no file screens; off says to email", () => {
  const on = contact();
  assert.ok(!admin.supportTicketHtml(ticket(), on).includes("/export"));
  assert.ok(!admin.supportListHtml({ tickets: [] }, on).includes("support-import"));
  const offList = admin.supportListHtml({ tickets: [] }, contact({ tickets_enabled: false, tickets_mode: "off" }));
  assert.match(offList, /turned off on this system/);
  assert.ok(!offList.includes("#/support/new"));
});

test("support access and file screens escape server text", () => {
  const html = [
    admin.supportTicketHtml(ticket({ ticket_id: evil, support_access: { granted_by_name: evil, granted_at: evil, expires_at: evil, allows_actions: true }, support_actions: [{ action: evil, by: evil, target_name: evil, target_user_id: evil, setting: evil, old_value: evil, new_value: evil }] }), contact({ tickets_mode: "offline", email: evil })),
    admin.supportActionsHtml([{ action: "setting_changed", by: evil, setting: evil, old_value: evil, new_value: evil }]),
  ];
  for (const h of html) assert.ok(!h.includes("<img"), h.slice(0, 200));
});

function wired(answers, { confirm = true } = {}) {
  const calls = [];
  const flashes = [];
  globalThis.confirm = () => confirm;
  const ctx = {
    api: { post: async (p, b) => { calls.push([p, b]); const a = answers[p]; if (a instanceof Error) throw a; return a; }, get: async () => ({}) },
    mount() {}, flash: (t, tone) => flashes.push([t, tone]), go() {}, render() {}, soft: (p) => p, need() {}, ApiError,
  };
  return { r: admin.register(ctx), calls, flashes };
}

test("giving access sends the choice and the hours, only after the Administrator confirms", async () => {
  const w = wired({ "/admin/support/tickets/t-1/access": ticket() });
  await w.r.handlers["support-access-grant"]({ allow_actions: "true", hours: "6" }, { id: "t-1", max: "24" });
  assert.deepEqual(w.calls, [["/admin/support/tickets/t-1/access", { allow_actions: true, hours: 6 }]]);
  const no = wired({}, { confirm: false });
  await no.r.handlers["support-access-grant"]({ allow_actions: "false", hours: "" }, { id: "t-1", max: "24" });
  assert.equal(no.calls.length, 0);
  const ro = wired({ "/admin/support/tickets/t-1/access": ticket() });
  await ro.r.handlers["support-access-grant"]({ allow_actions: "false", hours: "" }, { id: "t-1", max: "24" });
  assert.deepEqual(ro.calls, [["/admin/support/tickets/t-1/access", { allow_actions: false }]]);
  await assert.rejects(() => ro.r.handlers["support-access-grant"]({ allow_actions: "false", hours: "30" }, { id: "t-1", max: "24" }), /1 to 24/);
});

test("a refused grant reads in plain words", async () => {
  const w = wired({ "/admin/support/tickets/t-1/access": new ApiError(409, "support_access_needs_shared_servers", "server text") });
  await assert.rejects(() => w.r.handlers["support-access-grant"]({ allow_actions: "false" }, { id: "t-1", max: "24" }), /only when it runs on GEPER&#39;s own servers|only when it runs on GEPER's own servers/);
});

test("importing a reply file sends its text; sync reports what moved", async () => {
  const w = wired({ "/admin/support/import-reply": ticket(), "/admin/support/sync": { sent: 2, replies_imported: 1, replies_refused: 0 } });
  const file = { size: 20, text: async () => '{"format":"reply"}' };
  await w.r.handlers["support-import"]({ reply_file: file });
  assert.deepEqual(w.calls[0], ["/admin/support/import-reply", { file: '{"format":"reply"}' }]);
  await w.r.actions["support-sync"]();
  assert.equal(w.calls[1][0], "/admin/support/sync");
  assert.match(w.flashes.at(-1)[0], /Sent 2 open requests\. 1 reply imported\./);
  await assert.rejects(() => w.r.handlers["support-import"]({ reply_file: { size: 0 } }), /Choose the reply file/);
});



test("hospital number lookup fills the patient id, or points to the existing login", () => {
  const { patientLoginsHtml, lookupResultHtml } = admin;
  const page = patientLoginsHtml();
  assert.ok(page.includes('data-form="admin-patient-lookup"') && page.includes('name="mrn"'));
  const found = patientLoginsHtml({ found: { patient_id: "p-123", patient_login_id: null, portal_login_disabled: null } });
  assert.match(found, /name="patient_id"[^>]*value="p-123"|value="p-123"[^>]*name="patient_id"/);
  const has = lookupResultHtml({ patient_id: "p-123", patient_login_id: "l-9", portal_login_disabled: true });
  assert.ok(has.includes("l-9") && has.includes("disabled"));
  const existing = patientLoginsHtml({ found: { patient_id: "p-123", patient_login_id: "l-9", portal_login_disabled: false } });
  assert.ok(!/value="p-123"/.test(existing));
});
