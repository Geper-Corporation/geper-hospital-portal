// Staff alerts: GEPER tells the right people when something needs them (a new order, a report ready for sign-off, a failed
// analysis). Each person sees only their own alerts. Pure ...Html() functions; register(ctx) wires them into app.js.
//
// API (GEPER clinical service, any signed-in staff member, own alerts only):
//   GET  /alerts?unread_only=&limit=&offset=   -> {alerts: [alert], total, unread, limit, offset}, newest first
//   POST /alerts/{alert_id}/read               -> the alert
//   POST /alerts/read-all                      -> {marked}
// An alert: {alert_id, kind, title, subject_type, subject_id, order_id, created_at, read_at, read}. It never carries a patient's name
// or a result; the link opens the order or report, where the usual permissions apply.
import { esc, fmtDateTime, qs } from "./util.js";
import { page, table, badge, notice, pager } from "./ui.js";

export const KIND_LABELS = Object.freeze({
  analysis_failed: "Analysis failed",
  report_ready: "Ready for sign-off",
  new_order: "New order",
});

const KIND_TONES = Object.freeze({ analysis_failed: "danger", report_ready: "warn", new_order: "neutral" });

// Where an alert takes you. A failed analysis opens its order (the order shows its samples and their analyses).
export function alertHref(a) {
  const x = a || {};
  const id = encodeURIComponent(String(x.subject_id || ""));
  if (x.subject_type === "report" && x.subject_id) return `#/reports/${id}`;
  if (x.subject_type === "order" && x.subject_id) return `#/orders/${id}`;
  if (x.order_id) return `#/orders/${encodeURIComponent(String(x.order_id))}`;
  return "";
}

// The count shown beside "Alerts" in the sidebar: nothing when there is nothing new, "99+" past 99.
export function unreadBadge(n) {
  const k = Number(n) || 0;
  if (k <= 0) return "";
  return `<span class="nav-count" aria-label="${k} unread">${k > 99 ? "99+" : k}</span>`;
}

export function alertsHtml(data, query = {}) {
  const d = data || {};
  const rows = Array.isArray(d.alerts) ? d.alerts : [];
  const unreadOnly = query.unread === "true";
  const filters = `<nav class="tabs" aria-label="Which alerts">
      <a href="#/alerts"${unreadOnly ? "" : ' aria-current="page"'}>All</a>
      <a href="#/alerts?unread=true"${unreadOnly ? ' aria-current="page"' : ""}>Unread${d.unread ? ` (${esc(d.unread)})` : ""}</a>
    </nav>`;
  const list = table([
    { label: "What", render: (a) => `${a.read ? "" : `<span class="visually-hidden">Unread: </span>`}${badge(KIND_LABELS[a.kind] || a.kind, a.read ? "muted" : KIND_TONES[a.kind] || "neutral")}` },
    { label: "Alert", render: (a) => (a.read ? esc(a.title) : `<strong>${esc(a.title)}</strong>`) },
    { label: "When", render: (a) => esc(fmtDateTime(a.created_at)) },
    {
      label: "",
      render: (a) => {
        const href = alertHref(a);
        if (!href) return a.read ? "" : `<button type="button" class="btn" data-action="alert-read" data-id="${esc(a.alert_id)}">Mark read</button>`;
        return `<button type="button" class="btn${a.read ? "" : " btn-primary"}" data-action="alert-open" data-id="${esc(a.alert_id)}" data-href="${esc(href)}" data-read="${a.read ? "true" : "false"}">Open</button>`;
      },
    },
  ], rows, { emptyText: unreadOnly ? "No unread alerts." : "No alerts yet. You'll see one here when a new order, a report for sign-off or a failed analysis needs you." });
  const nav = pager({ total: Number(d.total) || 0, limit: Number(d.limit) || 50, offset: Number(d.offset) || 0 },
    (offset) => "#/alerts" + qs({ unread: unreadOnly ? "true" : "", offset }));
  const actions = d.unread ? `<button type="button" class="btn" data-action="alerts-read-all">Mark all read</button>` : "";
  return page("Alerts", (d.error ? notice(d.error, "danger") : "") + filters + list + nav,
    { actions, lede: "Things that need you: new orders for the lab, reports ready for sign-off and analyses that failed. Only you see your alerts." });
}

export function register(ctx) {
  const { api, state, mount, go, render, soft, qs: q } = ctx;
  const enc = encodeURIComponent;

  const screens = {
    async alerts(parts, query) {
      const data = await soft(api.get("/alerts" + q({ unread_only: query.unread === "true" ? "true" : "", limit: 50, offset: query.offset })));
      if (data && !data.error) state.unreadAlerts = Number(data.unread) || 0;
      mount(alertsHtml(data, query));
    },
  };

  const actions = {
    async "alert-open"(d) {
      if (d.read !== "true") await soft(api.post(`/alerts/${enc(d.id)}/read`));
      go(d.href || "#/alerts");
    },
    async "alert-read"(d) { await api.post(`/alerts/${enc(d.id)}/read`); render(); },
    async "alerts-read-all"() { await api.post("/alerts/read-all"); render(); },
  };

  return { screens, handlers: {}, actions };
}
