// Accepting an invitation and finishing a password reset: plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as activate from "../js/activate.js";
import { ApiError } from "../js/api.js";
import { credentialsHtml } from "../js/signin.js";
import { activationLink, invitationIssuedHtml } from "../js/admin.js";

const evil = `<img src=x onerror=alert(1)>`;
const TOKEN = "Abc_def-0123456789abcdefghijklmnopqrstuvwxy";

const seen = (purpose = "staff_member") => ({ org_name: "City Hospital", email: "tara@city.test", purpose, roles: purpose === "password_reset" ? [] : ["Lab technician"], expires_at: "2026-12-20T10:00:00Z" });

// A fake console context: records calls and what was mounted.
function harness(answers) {
  const calls = [];
  const mounted = [];
  const state = { activation: null };
  let signedIn = 0;
  const api = {
    async post(path, body) {
      calls.push([path, body]);
      const a = answers[path];
      if (a instanceof Error) throw a;
      return typeof a === "function" ? a(body) : a;
    },
  };
  const ctx = { api, state, mount: (h) => mounted.push(h), go: (h) => mounted.push(`GO ${h}`), afterSignIn: async () => { signedIn += 1; } };
  const r = activate.register(ctx);
  return { r, calls, mounted, state, signedIn: () => signedIn };
}

test("the token is read from #token= (the reset email) and from #/activate?token=, and nothing else", () => {
  assert.equal(activate.tokenFromHash(`#token=${TOKEN}`), TOKEN);
  assert.equal(activate.tokenFromHash(`#/activate?token=${TOKEN}`), TOKEN);
  assert.equal(activate.tokenFromHash("#/reports/1"), null);
  assert.equal(activate.tokenFromHash("#token="), null);
  assert.equal(activate.tokenFromHash("#token=<script>"), null);
  assert.equal(activate.tokenFromHash(""), null);
});

test("the sign-in page links to the activation page", () => {
  assert.match(credentialsHtml(), /href="#\/activate"/);
});

test("every activation screen escapes server text", () => {
  const bad = { org_name: evil, email: evil, purpose: evil, roles: [evil], expires_at: evil };
  const pages = [
    activate.tokenEntryHtml({ error: evil }),
    activate.resetHtml(bad, { error: evil }),
    activate.accountHtml(bad, { error: evil, values: { full_name: evil } }),
    activate.authenticatorHtml({ secret: evil, provisioning_uri: evil, backup_codes: [evil] }, { error: evil }),
  ];
  for (const p of pages) assert.ok(!p.includes("<img"), p.slice(0, 200));
});

test("a refused token gets one plain answer; a weak password gets the rule", () => {
  assert.match(activate.refusalText(new ApiError(400, "invalid_or_expired_invitation", "x")), /expired, was already used or was withdrawn/);
  assert.match(activate.refusalText(new ApiError(422, "password_policy_refused", "x", { message: "at least 12 characters" })), /at least 12 characters/);
  assert.match(activate.refusalText(new ApiError(429, null, "x")), /Wait a minute/);
});

test("a password reset: inspect, then the new password, then sign in", async () => {
  const h = harness({ "/auth/activate/inspect": seen("password_reset"), "/auth/password-reset/complete": null });
  await h.r.handlers["activate-token"]({ token: `  ${TOKEN}  ` });
  assert.deepEqual(h.calls[0], ["/auth/activate/inspect", { token: TOKEN }]);
  assert.match(h.mounted.at(-1), /Choose a new password/);
  assert.match(h.mounted.at(-1), /City Hospital/);

  await h.r.handlers["activate-reset"]({ new_password: "correct horse battery", confirm_password: "different" });
  assert.match(h.mounted.at(-1), /don&#39;t match/);
  assert.equal(h.calls.length, 1, "nothing sent while the passwords differ");

  await h.r.handlers["activate-reset"]({ new_password: "correct horse battery", confirm_password: "correct horse battery" });
  assert.deepEqual(h.calls[1], ["/auth/password-reset/complete", { token: TOKEN, new_password: "correct horse battery" }]);
  assert.match(h.mounted.at(-1), /Password saved/);
  assert.equal(h.state.activation, null, "the token and password are dropped");
});

test("a new account: password, then the authenticator, then the first code signs in", async () => {
  const begun = { secret: "JBSWY3DPEHPK3PXP", provisioning_uri: "otpauth://totp/x", backup_codes: ["aaaa-bbbb"], ticket: "T1", email: "tara@city.test", org_name: "City Hospital", purpose: "staff_member" };
  const h = harness({ "/auth/activate/inspect": seen(), "/auth/activate/begin": begun, "/auth/activate/complete": null });
  h.state.activation = { token: TOKEN }; // as if it came from the link
  await h.r.screens.activate();
  assert.match(h.mounted.at(-1), /Set up your account/);
  assert.match(h.mounted.at(-1), /Lab technician/);

  await h.r.handlers["activate-begin"]({ full_name: "Tara Tech", password: "correct horse battery", confirm_password: "correct horse battery" });
  assert.deepEqual(h.calls[1], ["/auth/activate/begin", { token: TOKEN, password: "correct horse battery", full_name: "Tara Tech" }]);
  assert.match(h.mounted.at(-1), /JBSW Y3DP EHPK 3PXP/);
  assert.match(h.mounted.at(-1), /aaaa-bbbb/);

  await h.r.handlers["activate-complete"]({ totp_code: "123 456" });
  assert.deepEqual(h.calls[2], ["/auth/activate/complete", { token: TOKEN, password: "correct horse battery", ticket: "T1", totp_code: "123456", full_name: "Tara Tech" }]);
  assert.equal(h.signedIn(), 1);
  assert.equal(h.state.activation, null);
});

test("an expired token goes back to the token page with the plain answer", async () => {
  const h = harness({ "/auth/activate/inspect": new ApiError(400, "invalid_or_expired_invitation", "x") });
  await h.r.handlers["activate-token"]({ token: TOKEN });
  assert.match(h.mounted.at(-1), /Activation token/);
  assert.match(h.mounted.at(-1), /has expired/);
  assert.equal(h.state.activation, null);
});

test("a malformed token is refused in the browser without a call", async () => {
  const h = harness({});
  await h.r.handlers["activate-token"]({ token: "short" });
  assert.equal(h.calls.length, 0);
  assert.match(h.mounted.at(-1), /Paste the whole activation token/);
});

test("an invitation can also be handed over as a link with the token in the fragment", () => {
  assert.equal(activationLink("https://city.test/staff/", "abc"), "https://city.test/staff/#token=abc");
  assert.equal(activationLink("https://city.test/staff/?x=1#/admin", "abc"), "https://city.test/staff/#token=abc");
  assert.equal(activationLink("javascript:alert(1)", "abc"), "");
  const html = invitationIssuedHtml({ email: "a@x", purpose: "staff_member", roles: ["Orderer"], activation_token: TOKEN }, { consoleUrl: "https://city.test/staff/" });
  assert.match(html, new RegExp(`https://city.test/staff/#token=${TOKEN}`));
  assert.match(html, /Copy link/);
});
