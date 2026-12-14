// Registered hospital computers: sign-in screens and the Administrator's list. Plain `node --test`, no DOM. Data is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as admin from "../js/admin.js";
import * as signin from "../js/signin.js";
import { ApiError, friendlyMessage } from "../js/api.js";

test("a login refused for an unregistered computer leads to the computer screen", () => {
  for (const code of ["computer_not_registered", "computers_not_set_up"]) {
    const next = signin.nextStepAfterLogin(new ApiError(403, code, "x"));
    assert.deepEqual(next, { step: signin.STEPS.COMPUTER, code });
  }
  assert.equal(signin.nextStepAfterLogin(new ApiError(403, "outside_hospital_network", "x")).step, signin.STEPS.CREDENTIALS);
});

test("the computer screen says phones are refused and offers a registration code", () => {
  const html = signin.computerBlockedHtml();
  assert.match(html, /Phones, tablets and personal laptops/);
  assert.match(html, /data-form="computer-register"/);
  assert.match(html, /data-action="computer-continue"/);
  assert.match(signin.computerBlockedHtml({ code: "computers_not_set_up" }), /No hospital computers have been registered yet/);
  const done = signin.computerBlockedHtml({ registered: "<b>Desk 2</b>" });
  assert.match(done, /is now registered/);
  assert.ok(!done.includes("<b>Desk 2</b>"), "the name is escaped");
  assert.ok(!done.includes("computer-register"));
});

test("registration codes are tidied before they are sent", () => {
  assert.deepEqual(signin.computerRegisterBody({ code: " abcd efgh jk23 " }), { body: { code: "ABCD-EFGH-JK23" } });
  assert.deepEqual(signin.computerRegisterBody({ code: "ABCD-EFGH-JK23" }), { body: { code: "ABCD-EFGH-JK23" } });
  assert.ok(signin.computerRegisterBody({ code: "ABC" }).error);
  assert.ok(signin.computerRegisterBody({}).error);
});

test("every computer refusal has a plain sentence", () => {
  for (const code of ["computer_not_registered", "computers_not_set_up", "invalid_computer_code", "computer_lockout", "computer_already_registered", "invalid_computer_name"]) {
    assert.ok(!/^Something went wrong/.test(friendlyMessage(403, code)), code);
  }
});

test("the computers list shows states, this computer and the set-up warning", () => {
  const empty = admin.computersHtml({ computers: [], set_up: false, this_computer_id: null });
  assert.match(empty, /only Administrators can sign in/);
  assert.match(empty, /data-form="admin-computer-this"/);
  assert.match(empty, /data-form="admin-computer-add"/);

  const data = {
    set_up: true,
    this_computer_id: "c1",
    computers: [
      { computer_id: "c1", name: "Admin office", state: "registered", code_expires_at: null, added_by: "u1", added_at: "2026-12-01T09:00:00+00:00", registered_at: "2026-12-01T09:00:00+00:00" },
      { computer_id: "c2", name: "Pathology desk 2", state: "waiting", code_expires_at: "2026-12-01T09:15:00+00:00", added_by: "u1", added_at: "2026-12-01T09:00:00+00:00", registered_at: null },
      { computer_id: "c3", name: "<script>x</script>", state: "code_expired", code_expires_at: null, added_by: "u1", added_at: "2026-12-01T09:00:00+00:00", registered_at: null },
    ],
  };
  const html = admin.computersHtml(data);
  assert.match(html, /This computer/);
  assert.match(html, /Waiting for its code/);
  assert.match(html, /Code expired/);
  assert.ok(!html.includes("<script>x</script>"));
  assert.ok(!html.includes('data-form="admin-computer-this"'), "no 'register this computer' once it is registered");
  assert.equal((html.match(/data-form="admin-computer-remove"/g) || []).length, 3);
  assert.ok(!html.includes("only Administrators can sign in"));
});

test("the registration code is shown once with its expiry", () => {
  const html = admin.computerCodeHtml({ computer_id: "c2", name: "Pathology desk 2", code: "ABCD-EFGH-JK23", code_expires_at: "2026-12-01T09:15:00+00:00" });
  assert.match(html, /ABCD-EFGH-JK23/);
  assert.match(html, /shown only once/);
  assert.match(html, /Register this computer/);
  assert.match(html, /#\/admin\/computers/);
});

test("the administration landing links to hospital computers", () => {
  assert.ok(admin.ADMIN_AREAS.some(([href]) => href === "#/admin/computers"));
  assert.match(admin.CODES.computer_lockout, /computer you are using now/);
});
