// Staff alerts: plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as alerts from "../js/alerts.js";
import { visibleSections } from "../js/access.js";
import { ICON_NAMES } from "../js/icons.js";

const evil = `<img src=x onerror=alert(1)>`;
const alert = (extra = {}) => ({ alert_id: "a-1", kind: "report_ready", title: "A report is ready for sign-off", subject_type: "report", subject_id: "r-1", order_id: "o-1", created_at: "2026-12-14T10:00:00Z", read_at: null, read: false, ...extra });

test("each alert opens what it is about", () => {
  assert.equal(alerts.alertHref(alert()), "#/reports/r-1");
  assert.equal(alerts.alertHref(alert({ kind: "new_order", subject_type: "order", subject_id: "o-9" })), "#/orders/o-9");
  assert.equal(alerts.alertHref(alert({ kind: "analysis_failed", subject_type: "analysis_request", subject_id: "ar-1", order_id: "o-2" })), "#/orders/o-2");
  assert.equal(alerts.alertHref(alert({ subject_type: "analysis_request", order_id: null })), "");
});

test("the unread count shows only when there is something new", () => {
  assert.equal(alerts.unreadBadge(0), "");
  assert.match(alerts.unreadBadge(3), />3</);
  assert.match(alerts.unreadBadge(150), />99\+</);
});

test("the list marks unread alerts and offers Mark all read", () => {
  const html = alerts.alertsHtml({ alerts: [alert(), alert({ alert_id: "a-2", read: true, read_at: "2026-12-14T11:00:00Z" })], total: 2, unread: 1, limit: 50, offset: 0 });
  assert.match(html, /<h1/);
  assert.match(html, /Ready for sign-off/);
  assert.match(html, /data-action="alerts-read-all"/);
  assert.match(html, /data-action="alert-open" data-id="a-1" data-href="#\/reports\/r-1" data-read="false"/);
  assert.match(html, /Unread \(1\)/);
  const none = alerts.alertsHtml({ alerts: [], total: 0, unread: 0, limit: 50, offset: 0 }, { unread: "true" });
  assert.match(none, /No unread alerts/);
  assert.ok(!none.includes("alerts-read-all"));
});

test("alert text is escaped", () => {
  const html = alerts.alertsHtml({ alerts: [alert({ title: evil, kind: evil, alert_id: evil, subject_id: evil })], total: 1, unread: 1 });
  assert.ok(!html.includes("<img"));
});

test("every member of staff sees Alerts, with its own icon", () => {
  for (const role of ["Orderer", "Lab technician", "Interpreter", "Approver", "Administrator", "Auditor", "Legal and Privacy"]) {
    assert.ok(visibleSections({ roles: [role], capabilities: [] }).some((s) => s.id === "alerts"), role);
  }
  assert.ok(ICON_NAMES.includes("alerts"));
});

test("opening an unread alert marks it read, then goes to it", async () => {
  const calls = [];
  const went = [];
  const ctx = { api: { post: async (p) => { calls.push(p); return {}; }, get: async () => ({}) }, state: {}, mount() {}, go: (h) => went.push(h), render() {}, soft: (p) => p.catch((e) => ({ error: e.message })), qs: () => "" };
  const r = alerts.register(ctx);
  await r.actions["alert-open"]({ id: "a-1", href: "#/reports/r-1", read: "false" });
  assert.deepEqual(calls, ["/alerts/a-1/read"]);
  assert.deepEqual(went, ["#/reports/r-1"]);
  await r.actions["alert-open"]({ id: "a-2", href: "#/orders/o-1", read: "true" });
  assert.equal(calls.length, 1, "an alert already read is not marked again");
});
