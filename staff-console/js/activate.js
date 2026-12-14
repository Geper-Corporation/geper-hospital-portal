// Accepting an invitation and finishing a password reset, before anyone is signed in.
// Pure ...Html() functions build the screens; register(ctx) wires them into app.js.
//
// THE TOKEN IS THE CREDENTIAL. It arrives one of two ways:
//   * in a link's fragment, `.../staff/#token=...` or `.../staff/reset-password#token=...` (the email GEPER support's
//     sign-in reset sends; the fragment never reaches a server log or a Referer header), or
//   * pasted by hand: the activation token an Administrator was shown once when they made the invitation.
// takeTokenFromLocation() reads the fragment once and app.js wipes it from the address bar and the history at once.
// The token, the password and the set-up ticket live only in memory for the few steps they are needed, then are dropped.
//
// API (GEPER clinical service, unauthenticated, one answer for every bad token: 400 `invalid_or_expired_invitation`):
//   POST /auth/activate/inspect          {token}                              -> {org_name, email, purpose, roles, expires_at}
//   POST /auth/activate/begin            {token, password, full_name?}        -> {secret, provisioning_uri, backup_codes, ticket, ...}
//   POST /auth/activate/complete         {token, password, full_name?, ticket, totp_code} -> 204 and the session cookie
//   POST /auth/password-reset/complete   {token, new_password}                -> 204 (sign in afterwards; the authenticator is unchanged)
import { esc, fmtDateTime } from "./util.js";
import { roleLabel } from "./access.js";

export const PURPOSE_LABELS = Object.freeze({
  initial_administrator: "First Administrator account",
  staff_member: "New staff account",
  password_reset: "Password reset",
});

// A token is 43 URL-safe characters; anything else after `#token=` is not ours to read.
const TOKEN_RE = /^[A-Za-z0-9_-]{16,256}$/;

// `#token=abc` (the reset email) or `#/activate?token=abc` is read; nothing else is.
export function tokenFromHash(hash) {
  const h = String(hash || "");
  let m = /^#token=([^&]*)/.exec(h);
  if (!m) m = /^#\/activate\?(?:.*&)?token=([^&]*)/.exec(h);
  if (!m) return null;
  let t;
  try { t = decodeURIComponent(m[1]); } catch { return null; }
  return TOKEN_RE.test(t) ? t : null;
}

export function cleanToken(text) {
  return String(text || "").replace(/\s+/g, "");
}

export function isResetPurpose(purpose) {
  return purpose === "password_reset";
}

// Turn an API refusal on these routes into one plain sentence. Every token cause is one answer on purpose.
export function refusalText(e) {
  const code = e && e.code;
  const status = e && e.status;
  if (code === "invalid_or_expired_invitation") return "This link or activation token has expired, was already used or was withdrawn. Ask your Administrator for a new one.";
  if (code === "password_policy_refused") {
    const why = e.body && typeof e.body.message === "string" ? e.body.message : "";
    return why ? `Choose a different password: ${why}` : "Choose a different password. It must be at least 12 characters and not a common one.";
  }
  if (code === "user_email_in_use") return "An account with this email address already exists at this hospital. Sign in instead, or ask your Administrator.";
  if (code === "service_unavailable") return "Accounts can't be set up right now. Try again in a minute.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status === 403 && e.message) return e.message;
  if (status === 0) return "Couldn't reach the server. Check the connection.";
  return "That didn't work. Check what you typed and try again.";
}

function errorBox(message) {
  return message ? `<p class="notice notice-danger" role="alert">${esc(message)}</p>` : "";
}

function input(name, labelText, { type = "text", autocomplete = "", value = "", required = true, hint = "", inputmode = "", maxlength = "" } = {}) {
  const id = `f-${name}`;
  return `<div class="field">
    <label for="${id}">${esc(labelText)}${required ? "" : ' <span class="optional">(optional)</span>'}</label>
    ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ""}
    <input id="${id}" name="${esc(name)}" type="${esc(type)}"${autocomplete ? ` autocomplete="${esc(autocomplete)}"` : ""}${inputmode ? ` inputmode="${esc(inputmode)}"` : ""}${maxlength ? ` maxlength="${esc(maxlength)}"` : ""}${required ? " required" : ""}${hint ? ` aria-describedby="${id}-hint"` : ""} value="${esc(value)}">
  </div>`;
}

function card(title, inner, lede = "") {
  return `<section class="auth-card" aria-labelledby="auth-title">
    <h1 id="auth-title">${esc(title)}</h1>
    ${lede ? `<p class="lede">${esc(lede)}</p>` : ""}
    ${inner}
  </section>`;
}

// Step 0: no token yet (opened from the sign-in page). The person pastes the one they were given.
export function tokenEntryHtml({ error = null } = {}) {
  return card("Set your password", `${errorBox(error)}
    <form data-form="activate-token" novalidate>
      ${input("token", "Activation token", { autocomplete: "off", hint: "The token your Administrator gave you. If you got an email with a link, open the link instead." })}
      <button type="submit" class="btn btn-primary">Continue</button>
      <a class="btn" href="#/signin">Back to sign in</a>
    </form>`, "For a new staff account, or a password reset your Administrator or GEPER Labs support set up for you.");
}

function whoFacts(seen) {
  const s = seen || {};
  const roles = (s.roles || []).map(roleLabel).filter(Boolean).join(", ");
  const rows = [
    ["Hospital", esc(s.org_name)],
    ["Your email", esc(s.email)],
    ["For", esc(PURPOSE_LABELS[s.purpose] || s.purpose || "")],
    roles && !isResetPurpose(s.purpose) ? ["Roles", esc(roles)] : null,
    ["Works until", esc(fmtDateTime(s.expires_at))],
  ].filter(Boolean);
  return `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
}

// Step 1a: a password reset. A new password only; the authenticator app stays as it is.
export function resetHtml(seen, { error = null } = {}) {
  return card("Choose a new password", `${whoFacts(seen)}${errorBox(error)}
    <form data-form="activate-reset" novalidate>
      ${input("new_password", "New password", { type: "password", autocomplete: "new-password", hint: "At least 12 characters. Don't reuse a password from another site." })}
      ${input("confirm_password", "New password again", { type: "password", autocomplete: "new-password" })}
      <button type="submit" class="btn btn-primary">Save new password</button>
      <button type="button" class="btn" data-action="activate-cancel">Cancel</button>
    </form>
    <p class="small">Your authenticator app doesn't change. Every place you were signed in is signed out.</p>`, "Only you will know this password. Nobody at the hospital or at GEPER Labs can see it.");
}

// Step 1b: a new account. The person's own password and name; the authenticator comes next.
export function accountHtml(seen, { error = null, values = {} } = {}) {
  return card("Set up your account", `${whoFacts(seen)}${errorBox(error)}
    <form data-form="activate-begin" novalidate>
      ${input("full_name", "Your full name", { autocomplete: "name", required: false, maxlength: "200", value: values.full_name || "", hint: "As it should appear to colleagues and, for Approvers, on signed reports." })}
      ${input("password", "Choose a password", { type: "password", autocomplete: "new-password", hint: "At least 12 characters. Don't reuse a password from another site." })}
      ${input("confirm_password", "Password again", { type: "password", autocomplete: "new-password" })}
      <button type="submit" class="btn btn-primary">Continue</button>
      <button type="button" class="btn" data-action="activate-cancel">Cancel</button>
    </form>
    <p class="small">Next you add GEPER Labs to an authenticator app on your phone. You need it every time you sign in.</p>`, "Only you will know this password. Nobody at the hospital or at GEPER Labs can see it.");
}

// Step 2 of a new account: the authenticator secret and backup codes, shown once, then the first code.
export function authenticatorHtml(begun, { error = null } = {}) {
  const b = begun || {};
  const grouped = String(b.secret || "").replace(/(.{4})/g, "$1 ").trim();
  return card("Add GEPER Labs to your authenticator app", `${errorBox(error)}
    <ol class="steps">
      <li>In your authenticator app, choose to add an account by entering a key.</li>
      <li>Enter this key: <code class="secret" aria-label="Set-up key">${esc(grouped)}</code></li>
      <li>Type the 6-digit code the app shows below.</li>
    </ol>
    <details><summary>Set-up link for apps that accept one</summary><p class="mono wrap">${esc(b.provisioning_uri || "")}</p></details>
    <div class="backup">
      <h2>Your backup codes</h2>
      <p>Each code works once if you lose your phone. Store them somewhere safe now: this is the only time they are shown.</p>
      <ul class="codes">${(b.backup_codes || []).map((c) => `<li><code>${esc(c)}</code></li>`).join("")}</ul>
    </div>
    <form data-form="activate-complete" novalidate>
      ${input("totp_code", "Code from your authenticator app", { autocomplete: "one-time-code", inputmode: "numeric" })}
      <button type="submit" class="btn btn-primary">Finish and sign in</button>
    </form>`);
}

export function resetDoneHtml() {
  return card("Password saved", `<p class="notice notice-ok" role="status">Your new password is set. Sign in with it and your authenticator app.</p>
    <a class="btn btn-primary" href="#/signin">Sign in</a>`);
}

// Check the two passwords in the browser before anything is sent.
export function passwordPair(v, key = "password") {
  const p = String((v && v[key]) || "");
  if (!p) return { error: "Choose a password." };
  if (p !== String((v && v.confirm_password) || "")) return { error: "The two passwords don't match." };
  return { password: p };
}

export function register(ctx) {
  const { api, state, mount, go } = ctx;

  // Everything secret for this flow sits here, and only here, and is dropped on every exit.
  const drop = () => { state.activation = null; };
  const cur = () => state.activation || null;

  async function inspect(token) {
    state.activation = { token };
    let seen;
    try {
      seen = await api.post("/auth/activate/inspect", { token });
    } catch (e) {
      drop();
      return mount(tokenEntryHtml({ error: refusalText(e) }));
    }
    state.activation = { token, seen };
    mount(isResetPurpose(seen.purpose) ? resetHtml(seen) : accountHtml(seen));
  }

  const screens = {
    async activate() {
      const a = cur();
      if (a && a.token && !a.seen) return inspect(a.token);
      if (a && a.seen) return mount(isResetPurpose(a.seen.purpose) ? resetHtml(a.seen) : accountHtml(a.seen));
      mount(tokenEntryHtml());
    },
  };

  const handlers = {
    async "activate-token"(v) {
      const token = cleanToken(v.token);
      if (!TOKEN_RE.test(token)) return mount(tokenEntryHtml({ error: "Paste the whole activation token. It is a long line of letters, numbers, - and _." }));
      await inspect(token);
    },
    async "activate-reset"(v) {
      const a = cur();
      if (!a || !a.seen) return go("#/activate");
      const r = passwordPair(v, "new_password");
      if (r.error) return mount(resetHtml(a.seen, { error: r.error }));
      try {
        await api.post("/auth/password-reset/complete", { token: a.token, new_password: r.password });
      } catch (e) {
        if (e.code === "invalid_or_expired_invitation") { drop(); return mount(tokenEntryHtml({ error: refusalText(e) })); }
        return mount(resetHtml(a.seen, { error: refusalText(e) }));
      }
      drop();
      mount(resetDoneHtml());
    },
    async "activate-begin"(v) {
      const a = cur();
      if (!a || !a.seen) return go("#/activate");
      const r = passwordPair(v);
      if (r.error) return mount(accountHtml(a.seen, { error: r.error, values: v }));
      const body = { token: a.token, password: r.password };
      if (v.full_name) body.full_name = v.full_name;
      let begun;
      try {
        begun = await api.post("/auth/activate/begin", body);
      } catch (e) {
        if (e.code === "invalid_or_expired_invitation") { drop(); return mount(tokenEntryHtml({ error: refusalText(e) })); }
        return mount(accountHtml(a.seen, { error: refusalText(e), values: v }));
      }
      state.activation = { ...a, password: r.password, full_name: v.full_name || "", ticket: begun.ticket };
      mount(authenticatorHtml(begun));
    },
    async "activate-complete"(v) {
      const a = cur();
      if (!a || !a.ticket) return go("#/activate");
      const code = String(v.totp_code || "").replace(/\s+/g, "");
      const body = { token: a.token, password: a.password, ticket: a.ticket, totp_code: code };
      if (a.full_name) body.full_name = a.full_name;
      try {
        await api.post("/auth/activate/complete", body);
      } catch (e) {
        const f = typeof document !== "undefined" ? document.querySelector("form[data-form='activate-complete']") : null;
        const text = e.code === "invalid_or_expired_invitation"
          ? "That code didn't work. Check the time on your phone and type the newest code. If it keeps failing, the invitation may have expired: ask your Administrator for a new one."
          : refusalText(e);
        if (f) {
          const old = f.parentElement.querySelector(".form-error");
          if (old) old.remove();
          f.insertAdjacentHTML("beforebegin", `<p class="notice notice-danger form-error" role="alert">${esc(text)}</p>`);
        }
        return;
      }
      drop();
      await ctx.afterSignIn();
    },
  };

  const actions = {
    "activate-cancel"() { drop(); go("#/signin"); },
  };

  return { screens, handlers, actions };
}
