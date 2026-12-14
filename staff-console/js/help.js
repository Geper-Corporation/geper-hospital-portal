// Ask an Administrator: how staff below the Administrator reach their own hospital's Administrators,
// and the Administrators' inbox of those requests. The server checks every call again.
// Pure ...Html() functions build the screens; register(ctx) wires loaders, forms and buttons into app.js.
import { esc, fmtDateTime, qs } from "./util.js";
import { page, section, table, dl, field, form, notice, badge, link } from "./ui.js";
import {
  chatMessage, initials, warningNotice, labelFor, SUPPORT_CATEGORY_LABELS, SUPPORT_PRIORITY_LABELS, CODES as SUPPORT_CODES,
} from "./admin.js";

// ---------- Labels ----------

export const REQUEST_CATEGORY_LABELS = Object.freeze({
  access: "Access or permissions",
  how_to: "How do I...",
  problem: "Something is not working",
  change: "A change to my account",
  other: "Something else",
});

export const REQUEST_STATUS_LABELS = Object.freeze({ open: "Waiting on an Administrator", answered: "Answered", resolved: "Resolved" });
const ADMIN_STATUS_LABELS = Object.freeze({ open: "Needs a reply", answered: "Waiting on staff", resolved: "Resolved" });
const TONES = { open: "warn", answered: "neutral", resolved: "ok" };

// Which support-ticket category fits a request's category best, for the hand-on form.
const TICKET_CATEGORY_FOR = { access: "sign_in_or_access", how_to: "other", problem: "other", change: "sign_in_or_access", other: "other" };

export const CODES = Object.freeze({
  invalid_request_subject: "Give the request a subject of 1 to 200 characters.",
  invalid_request_category: "Choose what the request is about.",
  invalid_request_body: "Write your message in 1 to 5,000 characters.",
  invalid_request_reply: "Write a reply before you send it.",
  invalid_request_status: "Choose a status from the list.",
  request_already_resolved: "This request is already resolved.",
  request_already_escalated: "This request was already passed on to GEPER Labs support.",
  no_administrator: "Your hospital has no Administrator to ask yet. Ask GEPER Labs to set one up.",
  ...SUPPORT_CODES,
});

function backLink(href, text) {
  return `<p>${link(href, text)}</p>`;
}

function errorNotice(data) {
  return data && data.error ? notice(data.error, "danger") : "";
}

// ---------- Who to ask (Your account, and the top of every Ask page) ----------

export function adminContactsHtml(data, { heading = true, ask = true } = {}) {
  if (!data || data.error) return data && data.error ? notice("Couldn't load who your Administrators are. Try again later.", "warn") : "";
  const people = data.administrators || [];
  const cards = people.length
    ? `<ul class="contact-list">${people.map((a) => {
        const name = a.name || a.email;
        return `<li class="contact-card"><span class="contact-avatar" aria-hidden="true">${esc(initials(name))}</span><span class="contact-text"><strong>${esc(name)}</strong><a href="mailto:${esc(a.email)}">${esc(a.email)}</a></span></li>`;
      }).join("")}</ul>`
    : `<p class="hint">${data.you_are_administrator ? "You are the only Administrator of your hospital." : "Your hospital has no Administrator yet."}</p>`;
  const lead = data.you_are_administrator
    ? "The other Administrators of your hospital."
    : "Your hospital's Administrators look after accounts, roles and settings. Ask them here, or email them.";
  const action = ask && !data.you_are_administrator && people.length
    ? `<p class="help-actions"><a class="btn btn-primary" href="#/help/new">Ask an Administrator</a> <a class="btn" href="#/help">Your requests</a></p>`
    : "";
  const body = `<p>${esc(lead)}</p>${cards}${action}`;
  return heading ? section("Need help?", body, { id: "need-help" }) : body;
}

// ---------- Staff side ----------

export function myRequestsHtml(data, contacts, query = {}) {
  const rows = (data && data.requests) || [];
  const list = table([
    { label: "Reference", render: (r) => `<a href="#/help/${encodeURIComponent(String(r.request_id))}">${esc(r.reference)}</a>` },
    { label: "Subject", render: (r) => esc(r.subject) },
    { label: "About", render: (r) => esc(r.category_label || labelFor(REQUEST_CATEGORY_LABELS, r.category)) },
    { label: "Status", render: (r) => badge(labelFor(REQUEST_STATUS_LABELS, r.status), TONES[r.status] || "neutral") },
    { label: "Updated", render: (r) => esc(fmtDateTime(r.updated_at)) },
  ], rows, { emptyText: "You haven't asked anything yet." });
  const statusOptions = [["", "Any status"], ...Object.entries(REQUEST_STATUS_LABELS)];
  const filter = rows.length || query.status
    ? `<form data-form="help-filter" class="inline-form" novalidate>${field("status", "Status", { options: statusOptions, value: query.status || "" })}<div class="form-actions"><button class="btn" type="submit">Show</button></div></form>`
    : "";
  return page("Ask an Administrator", adminContactsHtml(contacts, { heading: false, ask: false }) + errorNotice(data) + filter + list,
    { actions: `<a class="btn btn-primary" href="#/help/new">New request</a>`, lede: "Ask your hospital's Administrators for access, a change to your account, or help with the system." });
}

export function requestNewHtml(contacts, { values = {} } = {}) {
  const c = contacts && !contacts.error ? contacts : {};
  const cats = (c.categories && c.categories.length ? c.categories.map((x) => [x.value, x.label]) : Object.entries(REQUEST_CATEGORY_LABELS));
  const who = (c.administrators || []).map((a) => a.name || a.email).filter(Boolean);
  const to = who.length ? `<p class="hint">Goes to ${esc(who.join(", "))}. They are emailed when you send it.</p>` : "";
  const body = warningNotice(c.patient_data_warning) + to + form("help-new",
    field("subject", "Subject", { required: true, maxlength: 200, value: values.subject || "", hint: "For example: I need the Approver role." }) +
    field("category", "What is it about?", { options: cats, required: true, value: values.category || "" }) +
    field("body", "Your message", { type: "textarea", rows: 7, required: true, maxlength: 5000, value: values.body || "", hint: "What you need, and why." }),
    { submit: "Send to the Administrators" });
  return page("Ask an Administrator", body + backLink("#/help", "Back to your requests"));
}

function requestMessage(m, mine) {
  const admin = m.author_side === "administrator";
  const who = esc(m.author || (admin ? "Administrator" : "Staff member"));
  const when = esc(fmtDateTime(m.created_at));
  if (m.kind === "status_change") {
    return `<li class="chat-event"><p>${who} changed the status to ${esc(labelFor(mine ? REQUEST_STATUS_LABELS : ADMIN_STATUS_LABELS, m.to_status))}, ${when}.</p></li>`;
  }
  // "Mine" is on the right: the sender on their own page, the Administrators in the inbox.
  const right = mine ? !admin : admin;
  return chatMessage({ side: right ? "hospital" : "geper", who, when, avatar: initials(m.author || (admin ? "Administrator" : "Staff")), body: esc(m.body) });
}

function requestComposer(formName, id, warning, placeholder, hint) {
  return `<form data-form="${esc(formName)}" data-id="${esc(id)}" class="composer" novalidate>
      ${warning}
      <label for="f-body" class="visually-hidden">Your reply</label>
      <textarea id="f-body" name="body" rows="4" required maxlength="5000" placeholder="${esc(placeholder)}" aria-describedby="f-body-hint"></textarea>
      <div class="composer-bar">
        <p class="hint" id="f-body-hint">${esc(hint)}</p>
        <button type="submit" class="btn btn-primary">Send reply</button>
      </div>
    </form>`;
}

function requestThread(r, { mine }) {
  const opening = chatMessage({
    side: mine ? "hospital" : "geper", who: esc(r.created_by_name || "Staff member"), when: esc(fmtDateTime(r.created_at)),
    avatar: initials(r.created_by_name || "Staff"), body: esc(r.body),
  });
  const msgs = r.messages || [];
  const waiting = mine ? "No reply yet. An Administrator will answer here." : "No reply yet.";
  const composer = mine
    ? requestComposer("help-reply", r.request_id, warningNotice(r.patient_data_warning), "Write a reply to the Administrators", "Every Administrator of your hospital sees this request.")
    : requestComposer("request-reply", r.request_id, warningNotice(r.patient_data_warning), "Write a reply", "The person who asked is emailed when you reply.");
  return `<section class="chat" aria-labelledby="chat-title">
      <h2 id="chat-title" class="visually-hidden">Messages</h2>
      <ol class="chat-thread">${opening}${msgs.map((m) => requestMessage(m, mine)).join("")}</ol>
      ${msgs.length ? "" : `<p class="chat-empty">${esc(waiting)}</p>`}
      ${r.can_reply ? composer : ""}
    </section>`;
}

function requestFacts(r, { mine }) {
  const t = r.support_ticket;
  return dl([
    ["Reference", `<code>${esc(r.reference)}</code>`],
    ["Status", badge(labelFor(mine ? REQUEST_STATUS_LABELS : ADMIN_STATUS_LABELS, r.status), TONES[r.status] || "neutral")],
    ["About", esc(r.category_label || labelFor(REQUEST_CATEGORY_LABELS, r.category))],
    ...(mine ? [] : [["Asked by", esc(r.created_by_name || "Not recorded")]]),
    ["Asked", esc(fmtDateTime(r.created_at))],
    ["Updated", esc(fmtDateTime(r.updated_at))],
    ...(t ? [["GEPER Labs ticket", mine ? `<code>${esc(t.reference)}</code>` : `<a href="#/support/${encodeURIComponent(String(t.ticket_id))}">${esc(t.reference)}</a>`]] : []),
  ]);
}

export function myRequestHtml(r) {
  const k = r || {};
  const resolve = k.can_resolve ? `<div class="ticket-actions"><button type="button" class="btn" data-action="help-resolve" data-id="${esc(k.request_id)}">Mark as resolved</button></div>` : "";
  const note = k.status === "resolved" ? `<p class="hint">Still need help? Reply and it goes back to the Administrators.</p>` : "";
  const side = `<aside class="ticket-side panel" aria-label="Request details"><h2>Details</h2>${requestFacts(k, { mine: true })}${resolve}${note}</aside>`;
  return page(k.subject || "Your request", `<div class="ticket-layout">${requestThread(k, { mine: true })}${side}</div>` + backLink("#/help", "Back to your requests"));
}

// ---------- Administrator side ----------

export function inboxHtml(data, query = {}) {
  const rows = (data && data.requests) || [];
  const statusOptions = [["", "Any status"], ...Object.entries(ADMIN_STATUS_LABELS)];
  const filter = `<form data-form="request-filter" class="inline-form" novalidate>${field("status", "Status", { options: statusOptions, value: query.status || "" })}<div class="form-actions"><button class="btn" type="submit">Show</button></div></form>`;
  const list = table([
    { label: "Reference", render: (r) => `<a href="#/requests/${encodeURIComponent(String(r.request_id))}">${esc(r.reference)}</a>` },
    { label: "From", render: (r) => esc(r.created_by_name || "Staff member") },
    { label: "Subject", render: (r) => esc(r.subject) },
    { label: "About", render: (r) => esc(r.category_label || labelFor(REQUEST_CATEGORY_LABELS, r.category)) },
    { label: "Status", render: (r) => badge(labelFor(ADMIN_STATUS_LABELS, r.status), TONES[r.status] || "neutral") + (r.support_ticket_reference ? ` <span class="hint">${esc(r.support_ticket_reference)}</span>` : "") },
    { label: "Updated", render: (r) => esc(fmtDateTime(r.updated_at)) },
  ], rows, { emptyText: query.status ? "No requests with this status." : "No requests from staff yet." });
  const limit = 50;
  const offset = Number(query.offset) || 0;
  const prev = offset > 0 ? `<a class="btn" href="${esc("#/requests" + qs({ status: query.status, offset: Math.max(0, offset - limit) }))}">Previous</a>` : "";
  const next = rows.length >= limit ? `<a class="btn" href="${esc("#/requests" + qs({ status: query.status, offset: offset + limit }))}">Next</a>` : "";
  const nav = prev || next ? `<nav class="pager" aria-label="Pages">${prev}${next}</nav>` : "";
  return page("Staff requests", errorNotice(data) + filter + list + nav,
    { lede: "What your staff have asked the Administrators. Reply, resolve, or pass a request on to GEPER Labs support." });
}

export function inboxRequestHtml(r) {
  const k = r || {};
  const id = k.request_id;
  const buttons = [
    k.can_escalate ? `<a class="btn" href="#/requests/${encodeURIComponent(String(id))}/escalate">Pass on to GEPER Labs</a>` : "",
    k.can_resolve ? `<button type="button" class="btn" data-action="request-resolve" data-id="${esc(id)}">Mark as resolved</button>` : "",
  ].filter(Boolean).join("");
  const side = `<aside class="ticket-side panel" aria-label="Request details"><h2>Details</h2>${requestFacts(k, { mine: false })}${buttons ? `<div class="ticket-actions">${buttons}</div>` : ""}</aside>`;
  return page(k.subject || "Staff request", `<div class="ticket-layout">${requestThread(k, { mine: false })}${side}</div>` + backLink("#/requests", "Back to staff requests"));
}

export function escalateHtml(r, contact, { values = {} } = {}) {
  const k = r || {};
  const c = contact && !contact.error ? contact : {};
  const cats = (c.categories || Object.keys(SUPPORT_CATEGORY_LABELS)).map((x) => [x, labelFor(SUPPORT_CATEGORY_LABELS, x)]);
  const pris = (c.priorities || Object.keys(SUPPORT_PRIORITY_LABELS)).map((x) => [x, labelFor(SUPPORT_PRIORITY_LABELS, x)]);
  const intro = `<p>This opens a GEPER Labs support request from <strong>${esc(k.reference || "")}</strong>. Check the words below: GEPER Labs sees only what you send here, not the staff request.</p>`;
  const body = intro + warningNotice(c.patient_data_warning || k.patient_data_warning) + form("request-escalate",
    field("subject", "Subject", { required: true, maxlength: 200, value: values.subject ?? (k.subject || "") }) +
    field("category", "Category", { options: cats, required: true, value: values.category || TICKET_CATEGORY_FOR[k.category] || "other" }) +
    field("priority", "Priority", { options: pris, required: true, value: values.priority || "normal" }) +
    field("description", "What happened", { type: "textarea", rows: 8, required: true, maxlength: 10000, value: values.description ?? (k.body || ""), hint: "Remove anything about a patient before you send it." }),
    { submit: "Send to GEPER Labs", data: { id: String(k.request_id || "") } });
  return page("Pass on to GEPER Labs", body + backLink(`#/requests/${encodeURIComponent(String(k.request_id || ""))}`, "Back to the request"));
}

// ---------- Wiring ----------

export function register(ctx) {
  const { api, mount, flash, go, render, soft, need, ApiError } = ctx;
  const enc = encodeURIComponent;

  async function call(p) {
    try { return await p; } catch (e) {
      if (e instanceof ApiError && e.status !== 401 && e.code && CODES[e.code]) throw new ApiError(e.status, e.code, CODES[e.code], e.body);
      throw e;
    }
  }
  const bad = (text) => { throw new ApiError(400, "invalid", text); };
  const contacts = () => soft(api.get("/help/administrators"));

  const screens = {
    async help(parts, query) {
      if (parts[1] === "new") return mount(requestNewHtml(await contacts()));
      if (parts[1]) return mount(myRequestHtml(await api.get(`/help/requests/${enc(parts[1])}`)));
      const [c, data] = await Promise.all([contacts(), soft(api.get("/help/requests" + qs({ status: query.status, limit: 50 })))]);
      return mount(myRequestsHtml(data, c, query));
    },
    async requests(parts, query) {
      if (parts[1] && parts[2] === "escalate") {
        const [r, contact] = await Promise.all([api.get(`/admin/staff-requests/${enc(parts[1])}`), soft(api.get("/admin/support/contact"))]);
        return mount(escalateHtml(r, contact));
      }
      if (parts[1]) return mount(inboxRequestHtml(await api.get(`/admin/staff-requests/${enc(parts[1])}`)));
      return mount(inboxHtml(await soft(api.get("/admin/staff-requests" + qs({ status: query.status, limit: 50, offset: query.offset }))), query));
    },
  };

  const handlers = {
    "help-filter"(v) { go("#/help" + qs({ status: v.status })); },
    "request-filter"(v) { go("#/requests" + qs({ status: v.status })); },
    async "help-new"(v) {
      need(v, ["subject", "category", "body"]);
      if (v.subject.length > 200) bad(CODES.invalid_request_subject);
      if (v.body.length > 5000) bad(CODES.invalid_request_body);
      const made = await call(api.post("/help/requests", { subject: v.subject, category: v.category, body: v.body }));
      flash("Sent. Your Administrators will reply here, and you'll get an email.");
      go(made && made.request_id ? `#/help/${enc(made.request_id)}` : "#/help");
    },
    async "help-reply"(v, d) {
      need(v, ["body"]);
      await call(api.post(`/help/requests/${enc(d.id)}/replies`, { body: v.body }));
      flash("Reply sent."); render();
    },
    async "request-reply"(v, d) {
      need(v, ["body"]);
      await call(api.post(`/admin/staff-requests/${enc(d.id)}/replies`, { body: v.body }));
      flash("Reply sent."); render();
    },
    async "request-escalate"(v, d) {
      need(v, ["subject", "category", "priority", "description"]);
      const out = await call(api.post(`/admin/staff-requests/${enc(d.id)}/escalate`, { subject: v.subject, category: v.category, priority: v.priority, description: v.description }));
      flash(`Sent to GEPER Labs as ${out && out.ticket ? out.ticket.reference : "a support request"}. The person who asked has been told.`);
      go(`#/requests/${enc(d.id)}`);
    },
  };

  const actions = {
    async "help-resolve"(d) {
      await call(api.post(`/help/requests/${enc(d.id)}/resolve`));
      flash("Marked as resolved."); render();
    },
    async "request-resolve"(d) {
      await call(api.post(`/admin/staff-requests/${enc(d.id)}/resolve`));
      flash("Marked as resolved. The person who asked has been told."); render();
    },
  };

  return { screens, handlers, actions, contacts };
}
