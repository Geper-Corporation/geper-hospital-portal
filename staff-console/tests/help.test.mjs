// Ask an Administrator screens: plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as help from "../js/help.js";
import { visibleSections } from "../js/access.js";
import { ICON_NAMES } from "../js/icons.js";

const evil = `<img src=x onerror=alert(1)>`;
const h1s = (html) => (html.match(/<h1[\s>]/g) || []).length;

const contacts = (extra = {}) => ({
  administrators: [{ name: "Meera Iyer", email: "meera@hospital.test" }, { name: null, email: "ravi@hospital.test" }],
  you_are_administrator: false,
  categories: [{ value: "access", label: "Access or permissions" }, { value: "other", label: "Something else" }],
  patient_data_warning: "Do not include patient names, MRNs, dates of birth or report contents.",
  ...extra,
});

const request = (extra = {}) => ({
  request_id: "r-1", reference: "REQ-AB12CD34", subject: "Need the Approver role", category: "access", category_label: "Access or permissions",
  body: "I start signing reports next week.", status: "open", created_by: "u-1", created_by_name: "Tara Tech",
  created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z", status_changed_at: "2026-12-01T09:00:00Z",
  support_ticket: null, can_reply: true, can_resolve: true, can_escalate: true,
  patient_data_warning: "Do not include patient names, MRNs, dates of birth or report contents.",
  messages: [
    { message_id: "m1", kind: "reply", body: "Done. Sign out and in again.", author_side: "administrator", author: "Meera Iyer", created_at: "2026-12-01T10:00:00Z" },
    { message_id: "m2", kind: "status_change", body: null, from_status: "open", to_status: "answered", author_side: "administrator", author: "Meera Iyer", created_at: "2026-12-01T10:00:00Z" },
  ],
  ...extra,
});

test("every staff role but the Administrator gets Ask an Administrator; the Administrator gets the inbox", () => {
  for (const role of ["Orderer", "Lab technician", "Interpreter", "Approver", "Auditor", "Legal and Privacy"]) {
    const ids = visibleSections({ roles: [role], capabilities: [] }).map((s) => s.id);
    assert.ok(ids.includes("help"), role);
    assert.ok(!ids.includes("requests"), role);
  }
  const admin = visibleSections({ roles: ["Administrator"], capabilities: [] }).map((s) => s.id);
  assert.ok(admin.includes("requests") && !admin.includes("help"));
  assert.ok(ICON_NAMES.includes("help") && ICON_NAMES.includes("requests"));
});

test("who to ask shows names and mailto links, and the address when there is no name", () => {
  const html = help.adminContactsHtml(contacts());
  assert.match(html, /Need help\?/);
  assert.match(html, /<strong>Meera Iyer<\/strong><a href="mailto:meera@hospital\.test">meera@hospital\.test<\/a>/);
  assert.match(html, /<strong>ravi@hospital\.test<\/strong>/);
  assert.match(html, /href="#\/help\/new"/);
  const asAdmin = help.adminContactsHtml(contacts({ you_are_administrator: true }));
  assert.ok(!asAdmin.includes("#/help/new"));
  assert.match(help.adminContactsHtml(contacts({ administrators: [] })), /no Administrator yet/);
  assert.equal(help.adminContactsHtml(null), "");
});

test("each screen has one heading and escapes everything", () => {
  const screens = [
    help.myRequestsHtml({ requests: [] }, contacts()),
    help.requestNewHtml(contacts()),
    help.myRequestHtml(request()),
    help.inboxHtml({ requests: [] }),
    help.inboxRequestHtml(request()),
    help.escalateHtml(request(), null),
  ];
  for (const html of screens) assert.equal(h1s(html), 1);
  const bad = request({ subject: evil, body: evil, created_by_name: evil, reference: evil, messages: [{ kind: "reply", body: evil, author: evil, author_side: "sender" }] });
  for (const html of [
    help.adminContactsHtml(contacts({ administrators: [{ name: evil, email: evil }] })),
    help.myRequestsHtml({ requests: [{ request_id: evil, reference: evil, subject: evil, category: evil, status: evil }] }, null),
    help.myRequestHtml(bad), help.inboxRequestHtml(bad), help.escalateHtml(bad, null),
    help.inboxHtml({ requests: [{ request_id: evil, reference: evil, subject: evil, created_by_name: evil, status: "open" }] }),
  ]) assert.ok(!html.includes(evil), html);
});

test("the request forms carry the patient-data warning", () => {
  assert.match(help.requestNewHtml(contacts()), /Do not include patient names/);
  assert.match(help.myRequestHtml(request()), /data-form="help-reply"[\s\S]*Do not include patient names/);
  assert.match(help.inboxRequestHtml(request()), /data-form="request-reply"/);
  assert.match(help.escalateHtml(request(), null), /GEPER Labs sees only what you send here/);
});

test("the sender's own messages sit on the right on their page, the Administrators' in the inbox", () => {
  const mine = help.myRequestHtml(request());
  assert.match(mine, /chat-msg chat-hospital[\s\S]*Tara Tech/);
  assert.match(mine, /chat-msg chat-geper[\s\S]*Meera Iyer/);
  const inbox = help.inboxRequestHtml(request());
  assert.match(inbox, /chat-msg chat-geper[\s\S]*Tara Tech/);
  assert.match(inbox, /chat-msg chat-hospital[\s\S]*Meera Iyer/);
});

test("buttons follow what the server allows, and a linked ticket is shown", () => {
  const done = request({ status: "resolved", can_resolve: false, can_escalate: false, support_ticket: { ticket_id: "t-9", reference: "GS-1234ABCD", escalated_at: "2026-12-02T00:00:00Z" } });
  const inbox = help.inboxRequestHtml(done);
  assert.ok(!inbox.includes("request-resolve") && !inbox.includes("/escalate"));
  assert.match(inbox, /href="#\/support\/t-9">GS-1234ABCD/);
  assert.match(help.myRequestHtml(done), /<code>GS-1234ABCD<\/code>/);
  assert.match(help.myRequestHtml(done), /Reply and it goes back/);
  const open = help.inboxRequestHtml(request());
  assert.match(open, /data-action="request-resolve"/);
  assert.match(open, /href="#\/requests\/r-1\/escalate"/);
});

test("the hand-on form starts from the request's words and a fitting category", () => {
  const html = help.escalateHtml(request(), { categories: ["sign_in_or_access", "other"], priorities: ["normal", "high"] });
  assert.match(html, /value="Need the Approver role"/);
  assert.match(html, /I start signing reports next week\./);
  assert.match(html, /<option value="sign_in_or_access" selected>/);
});
