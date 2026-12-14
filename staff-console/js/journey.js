// Patient journey: one line per patient from consent to a released report.
// Pure functions. The stages are worked out from what the console already reads
// (the order's state, its samples' QC status and its reports' states); nothing here
// is stored, and the server checks every action again when the person takes it.
import { esc, fmtDateTime } from "./util.js";
import { STAGE_LABELS, RUN_ERROR_LABELS } from "./lab.js";
import { page, notice, empty, badge } from "./ui.js";
import { roleSet } from "./access.js";

export const STAGES = Object.freeze([
  { key: "consent", label: "Consent" },
  { key: "ordered", label: "Test ordered" },
  { key: "sample", label: "Sample received" },
  { key: "qc", label: "Quality check" },
  { key: "analysis", label: "Analysis" },
  { key: "interpretation", label: "Interpretation" },
  { key: "approval", label: "Approval" },
  { key: "released", label: "Released" },
]);

const REPORT_RANK = { draft: 0, returned: 0, under_review: 1, approved: 2, released: 3 };

// The report that speaks for an order: a live one if there is one, newest first.
export function currentReport(reports) {
  const list = (Array.isArray(reports) ? reports : []).filter((r) => r && !r.is_retracted && !r.superseded_by);
  list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return list[0] || null;
}

// The latest sample of an order (a failed QC can be followed by a new sample).
export function currentSample(samples) {
  const list = (Array.isArray(samples) ? samples : []).slice();
  list.sort((a, b) => String(b.received_at || b.created_at || "").localeCompare(String(a.received_at || a.created_at || "")));
  return list[0] || null;
}

// stages({ consented, order, samples, reports }) -> [{ key, label, status, at }]
// status: "done" | "current" | "failed" | "cancelled" | "upcoming"
// The newest pipeline run of a sample (Start analysis), or null.
export function currentRun(runs) {
  const list = (Array.isArray(runs) ? runs : []).slice();
  list.sort((a, b) => String(b.requested_at || "").localeCompare(String(a.requested_at || "")));
  return list[0] || null;
}

export function stages({ consented = false, order = null, samples = [], reports = [], runs } = {}) {
  const sample = currentSample(samples);
  const report = currentReport(reports);
  const rank = report ? (REPORT_RANK[report.state] ?? 0) : -1;
  const placed = Boolean(order && order.state && order.state !== "draft");
  const done = {
    consent: Boolean(consented || (order && order.consent_id)),
    ordered: placed,
    sample: Boolean(sample),
    qc: Boolean(sample && sample.qc_status === "passed"),
    analysis: Boolean(report),
    interpretation: rank >= 1,
    approval: rank >= 2,
    released: rank >= 3,
  };
  const at = {
    ordered: order && order.placed_at,
    sample: sample && sample.received_at,
    qc: sample && sample.qc_recorded_at,
    analysis: report && report.created_at,
    interpretation: report && report.interpreted_at,
    approval: report && report.approved_at,
    released: report && report.released_at,
  };
  const cancelled = Boolean(order && order.state === "cancelled");
  const qcFailed = Boolean(sample && sample.qc_status === "failed");
  let seenCurrent = false;
  return STAGES.map((s) => {
    let status;
    if (done[s.key]) status = "done";
    else if (seenCurrent) status = "upcoming";
    else {
      seenCurrent = true;
      if (cancelled) status = "cancelled";
      else if (s.key === "qc" && qcFailed) status = "failed";
      else status = "current";
    }
    const out = { ...s, status, at: done[s.key] ? at[s.key] || null : null };
    if (s.key === "analysis" && status === "current") {
      const run = currentRun(runs);
      if (run && run.status === "running") out.progress = typeof run.progress_pct === "number" ? run.progress_pct : 0;
      if (run && (run.status === "failed" || run.status === "cancelled")) out.status = "failed";
    }
    return out;
  });
}

// Who acts next, and what they do. `role` is the role that can take the step.
export function nextStep({ consented = false, order = null, samples = [], reports = [], runs } = {}) {
  const sample = currentSample(samples);
  const report = currentReport(reports);
  if (!order) {
    return consented
      ? { role: "orderer", who: "Orderer", text: "Order a test", stage: "ordered" }
      : { role: "orderer", who: "Orderer", text: "Record the patient's consent", stage: "consent" };
  }
  if (order.state === "cancelled") return { role: null, who: "Nobody", text: "Order cancelled", stage: "ordered", terminal: true };
  if (order.state === "draft") return { role: "orderer", who: "Orderer", text: "Place the order", stage: "ordered" };
  if (!sample) return { role: "lab_technician", who: "Lab technician", text: "Receive the sample", stage: "sample" };
  if (sample.qc_status === "failed") return { role: "lab_technician", who: "Lab technician", text: "QC failed: a new sample is needed", stage: "qc", alert: true };
  if (sample.qc_status !== "passed") return { role: "lab_technician", who: "Lab technician", text: "Record the quality check", stage: "qc" };
  if (!report) return analysisStep(runs);
  const s = report.state;
  if (s === "draft") return { role: "interpreter", who: "Interpreter", text: "Review the result and submit it", stage: "interpretation" };
  if (s === "returned") return { role: "interpreter", who: "Interpreter", text: "Returned by the Approver: revise and resubmit", stage: "interpretation", alert: true };
  if (s === "under_review") return { role: "approver", who: "Approver", text: "Check and approve (a second person)", stage: "approval" };
  if (s === "approved") return { role: "approver", who: "Approver", text: "Finalise the report and release it", stage: "released" };
  if (s === "released") return { role: null, who: "Done", text: "Report released to the care team and patient", stage: "released", terminal: true, finished: true };
  return { role: null, who: "", text: "Unknown state", stage: "" };
}

// The Analysis step. `runs` is undefined when the person cannot read pipeline runs: then the step is shown as automatic.
function analysisStep(runs) {
  if (runs === undefined) return { role: "system", who: "Sequencing pipeline", text: "Sequencing and analysis are running", stage: "analysis", automatic: true };
  const run = currentRun(runs);
  if (!run) return { role: "lab_technician", who: "Lab technician", text: "Start analysis once the sequencing files arrive", stage: "analysis" };
  if (run.status === "queued") return { role: "system", who: "Sequencing pipeline", text: "Analysis is waiting to start", stage: "analysis", automatic: true };
  if (run.status === "running") {
    const pct = Math.round(typeof run.progress_pct === "number" ? run.progress_pct : 0);
    const what = run.stage ? STAGE_LABELS[run.stage] || run.stage.replace(/_/g, " ") : "Starting";
    return { role: "system", who: "Sequencing pipeline", text: `Pipeline running: ${what}, ${pct}%`, stage: "analysis", automatic: true };
  }
  if (run.status === "completed") return { role: "system", who: "Interpretation service", text: "Variants found; the draft report is being prepared", stage: "analysis", automatic: true };
  const why = RUN_ERROR_LABELS[run.last_error_code] || "The analysis did not finish.";
  return { role: "lab_technician", who: "Lab technician", text: `Analysis stopped: ${why}`, stage: "analysis", alert: true };
}

export function isMine(me, step) {
  return Boolean(step && step.role && roleSet(me).has(step.role));
}

// Builds one row per order, plus one per patient who has no order yet.
// data: { patients?: [], orders: [], samples: [], reportsByOrder: {id: []}, consentedPatients: Set|[] }
export function journeyRows(data = {}) {
  const patients = new Map((data.patients || []).map((p) => [p.patient_id, p]));
  const consented = new Set(data.consentedPatients || []);
  const samplesBy = groupBy(data.samples || [], "order_id");
  const rows = [];
  const withOrder = new Set();
  for (const order of data.orders || []) {
    withOrder.add(order.patient_id);
    const input = {
      consented: consented.has(order.patient_id),
      order,
      samples: samplesBy.get(order.order_id) || [],
      reports: (data.reportsByOrder || {})[order.order_id] || [],
    };
    const sample = currentSample(input.samples);
    if (data.runsBySample && sample) input.runs = data.runsBySample[sample.sample_id];
    rows.push(row(patients.get(order.patient_id), order.patient_id, input));
  }
  for (const [id, p] of patients) {
    if (!withOrder.has(id)) rows.push(row(p, id, { consented: consented.has(id), order: null, samples: [], reports: [] }));
  }
  return rows;
}

function row(patient, patientId, input) {
  const st = stages(input);
  return {
    patient_id: patientId,
    name: patient ? patient.name : "",
    mrn: patient ? patient.mrn : "",
    order: input.order,
    sample: currentSample(input.samples),
    report: currentReport(input.reports),
    stages: st,
    step: nextStep(input),
    reached: st.filter((s) => s.status === "done").length,
  };
}

function groupBy(list, key) {
  const m = new Map();
  for (const x of list) {
    if (!m.has(x[key])) m.set(x[key], []);
    m.get(x[key]).push(x);
  }
  return m;
}

// ---------- HTML ----------

const STATUS_WORDS = { done: "done", current: "in progress", failed: "failed", cancelled: "cancelled", upcoming: "not started" };

export function stepperHtml(st, { compact = false } = {}) {
  const items = st.map((s, i) => {
    const mark = s.status === "done" ? "✓" : s.status === "failed" || s.status === "cancelled" ? "!" : String(i + 1);
    const when = !compact && s.at ? `<span class="jstep-at">${esc(fmtDateTime(s.at))}</span>` : "";
    const bar = typeof s.progress === "number" ? `<progress class="jstep-progress" max="100" value="${esc(Math.round(s.progress))}" aria-label="Pipeline progress">${esc(Math.round(s.progress))}%</progress>` : "";
    return `<li class="jstep jstep-${esc(s.status)}"${s.status === "current" ? ' aria-current="step"' : ""}><span class="jstep-dot" aria-hidden="true">${esc(mark)}</span><span class="jstep-label">${esc(s.label)}<span class="visually-hidden">: ${esc(STATUS_WORDS[s.status] || s.status)}</span></span>${when}${bar}</li>`;
  }).join("");
  return `<ol class="jsteps${compact ? " jsteps-compact" : ""}">${items}</ol>`;
}

function patientLabel(r) {
  if (r.name) return esc(r.name);
  return `Patient <code>${esc(String(r.patient_id || "").slice(0, 8))}</code>`;
}

function stepBadge(me, step) {
  if (step.finished) return badge("Complete", "ok");
  if (step.alert) return badge("Needs attention", "danger");
  if (isMine(me, step)) return badge("Your turn", "neutral");
  if (step.automatic) return badge("Automatic", "muted");
  return "";
}

const FILTERS = [
  ["all", "All"],
  ["mine", "My turn"],
  ["active", "In progress"],
  ["done", "Released"],
];

export function filterRows(me, rows, filter) {
  if (filter === "mine") return rows.filter((r) => isMine(me, r.step));
  if (filter === "active") return rows.filter((r) => !r.step.terminal);
  if (filter === "done") return rows.filter((r) => r.step.finished);
  return rows;
}

export function summaryCounts(me, rows) {
  return {
    total: rows.length,
    mine: rows.filter((r) => isMine(me, r.step)).length,
    active: rows.filter((r) => !r.step.terminal).length,
    done: rows.filter((r) => r.step.finished).length,
  };
}

export function boardHtml(me, rows, { filter = "all", error = "" } = {}) {
  const counts = summaryCounts(me, rows);
  const tabs = FILTERS.map(([k, label]) => `<a class="jfilter" href="#/journey${k === "all" ? "" : `?filter=${k}`}"${k === filter ? ' aria-current="true"' : ""}>${esc(label)} <span class="jcount">${counts[k === "all" ? "total" : k]}</span></a>`).join("");
  const shown = filterRows(me, rows, filter).slice().sort((a, b) => (isMine(me, b.step) - isMine(me, a.step)) || (a.reached - b.reached));
  const cards = shown.map((r) => `<li class="jcard${isMine(me, r.step) ? " jcard-mine" : ""}">
      <div class="jcard-head">
        <a class="jcard-name" href="#/journey/${encodeURIComponent(r.patient_id)}${r.order ? `?order=${encodeURIComponent(r.order.order_id)}` : ""}">${patientLabel(r)}</a>
        ${r.mrn ? `<span class="jcard-mrn">${esc(r.mrn)}</span>` : ""}
        <span class="jcard-badge">${stepBadge(me, r.step)}</span>
      </div>
      ${stepperHtml(r.stages, { compact: true })}
      <p class="jcard-next"><span class="jcard-who">${esc(r.step.who)}</span> ${esc(r.step.text)}</p>
    </li>`).join("");
  const body = `${error ? notice(error, "danger") : ""}
    <nav class="jfilters" aria-label="Filter patients">${tabs}</nav>
    ${shown.length ? `<ul class="jboard">${cards}</ul>` : empty(filter === "mine" ? "Nothing is waiting for you." : "No patients to show.")}`;
  return page("Patient journey", body, { lede: "Every patient from consent to a released report. The highlighted ones are waiting for you." });
}

// detail: { row, patient?, demo?: boolean }
export function detailHtml(me, { row: r, demo = false, error = "" } = {}) {
  if (!r) return page("Patient journey", notice(error || "Not found.", "danger"));
  const step = r.step;
  const links = [];
  if (r.order) links.push(`<a href="#/orders/${encodeURIComponent(r.order.order_id)}">Open the order</a>`);
  if (r.sample) links.push(`<a href="#/lab/samples/${encodeURIComponent(r.sample.sample_id)}">Open the sample</a>`);
  if (r.report) links.push(`<a href="#/reports/${encodeURIComponent(r.report.report_id)}">Open the report</a>`);
  if (r.name) links.push(`<a href="#/patients/${encodeURIComponent(r.patient_id)}">Patient record</a>`);
  const action = actionFor(me, r);
  const simulate = demo && step.stage === "analysis" && r.sample
    ? `<form class="jdemo" data-form="demo-sequencing" data-sample="${esc(r.sample.sample_id)}"><p class="jdemo-note">Demo only: there is no sequencer here, so this records a synthetic result the way the pipeline would.</p><button class="btn" type="submit">Simulate the sequencing result</button></form>`
    : "";
  const body = `${error ? notice(error, "danger") : ""}
    <section class="jhero" aria-labelledby="jnext-title">
      <p class="jhero-kicker">Next step</p>
      <h2 id="jnext-title" class="jhero-title">${esc(step.text)}</h2>
      <p class="jhero-who">${step.terminal ? "" : `By: <strong>${esc(step.who)}</strong>`} ${stepBadge(me, step)}</p>
      ${action}
      ${simulate}
    </section>
    <section aria-labelledby="jtimeline-title">
      <h2 id="jtimeline-title">Journey</h2>
      ${stepperHtml(r.stages)}
    </section>
    ${links.length ? `<p class="jlinks">${links.join(" · ")}</p>` : ""}`;
  return page(r.name || "Patient journey", body, { lede: r.mrn ? `MRN ${r.mrn}` : "", actions: `<a href="#/journey">All patients</a>` });
}

// The button that takes the person to the screen where they do their step.
export function actionFor(me, r) {
  if (!isMine(me, r.step)) return "";
  const s = r.step.stage;
  let href = "";
  let text = "";
  if (s === "consent") { href = `#/patients/${encodeURIComponent(r.patient_id)}?edit=consent`; text = "Record consent"; }
  else if (s === "ordered" && !r.order) { href = `#/orders/new?patient=${encodeURIComponent(r.patient_id)}`; text = "Order a test"; }
  else if (s === "ordered") { href = `#/orders/${encodeURIComponent(r.order.order_id)}`; text = "Open the order"; }
  else if (s === "sample") { href = `#/lab/receive/${encodeURIComponent(r.order.order_id)}`; text = "Receive the sample"; }
  else if (s === "qc" && r.sample) { href = `#/lab/samples/${encodeURIComponent(r.sample.sample_id)}`; text = "Record QC"; }
  else if (s === "analysis" && r.sample) { href = `#/lab/samples/${encodeURIComponent(r.sample.sample_id)}`; text = r.step.alert ? "Open the sample" : "Start analysis"; }
  else if (s === "interpretation" && r.report) { href = `#/reports/${encodeURIComponent(r.report.report_id)}/review`; text = "Review the result"; }
  else if (s === "approval" && r.report) { href = `#/reports/${encodeURIComponent(r.report.report_id)}/signoff`; text = "Review and approve"; }
  else if (s === "released" && r.report) { href = `#/reports/${encodeURIComponent(r.report.report_id)}/final`; text = "Finalise and release"; }
  return href ? `<p><a class="btn btn-primary" href="${esc(href)}">${esc(text)}</a></p>` : "";
}

// ---------- Loading (wired into the console by app.js) ----------

// Reads what the signed-in person may read, softly: a list the person cannot read is left out, never an error page.
export async function load(api, me, { soft, can, qs }) {
  const ok = (v) => (v && !v.error ? v : null);
  const [patients, orders, samples] = await Promise.all([
    can(me, "patient.read") ? soft(api.get("/clinic/patients" + qs({ limit: 200 }))) : null,
    soft(api.get("/clinic/orders" + qs({ limit: 200 }))),
    can(me, "sample.read") ? soft(api.get("/lab/samples" + qs({ limit: 200 }))) : null,
  ]);
  const orderItems = (ok(orders) || {}).items || [];
  const reportsByOrder = {};
  await Promise.all(orderItems.map(async (o) => {
    const r = ok(await soft(api.get(`/clinic/orders/${encodeURIComponent(o.order_id)}/reports`)));
    reportsByOrder[o.order_id] = r ? r.reports || [] : [];
  }));
  const patientItems = (ok(patients) || {}).items || [];
  const withOrder = new Set(orderItems.map((o) => o.patient_id));
  const consentedPatients = [];
  await Promise.all(patientItems.filter((p) => !withOrder.has(p.patient_id)).map(async (p) => {
    const c = ok(await soft(api.get(`/clinic/patients/${encodeURIComponent(p.patient_id)}/consents`)));
    if (c && (c.items || []).some((x) => x.status === "active")) consentedPatients.push(p.patient_id);
  }));
  for (const o of orderItems) if (o.consent_id) consentedPatients.push(o.patient_id);
  // Pipeline runs, only for samples waiting at the Analysis step (QC passed, no report yet).
  const sampleItems = (ok(samples) || {}).items || [];
  let runsBySample;
  if (can(me, "pipeline.read")) {
    runsBySample = {};
    const waiting = sampleItems.filter((x) => x.qc_status === "passed" && !(reportsByOrder[x.order_id] || []).length);
    await Promise.all(waiting.map(async (x) => {
      const r = await soft(api.get(`/lab/samples/${encodeURIComponent(x.sample_id)}/pipeline-runs`));
      runsBySample[x.sample_id] = Array.isArray(r) ? r : [];
    }));
  }
  const error = orders && orders.error ? orders.error : "";
  return { rows: journeyRows({ patients: patientItems, orders: orderItems, samples: sampleItems, reportsByOrder, consentedPatients, runsBySample }), error };
}

export function register(ctx) {
  const { api, state, mount, flash, render, soft } = ctx;
  const deps = { soft, can: ctx.can, qs: ctx.qs };
  let demo = null; // the demo server answers /demo/info; a real deployment does not
  const isDemo = async () => {
    if (demo === null) demo = await fetch("/demo/info", { credentials: "same-origin" }).then((r) => r.ok).catch(() => false);
    return demo;
  };
  return {
    screens: {
      async journey(parts, query) {
        const { rows, error } = await load(api, state.me, deps);
        if (!parts[1]) return mount(boardHtml(state.me, rows, { filter: query.filter || "all", error }));
        const mine = rows.filter((r) => r.patient_id === parts[1]);
        const r = mine.find((x) => x.order && x.order.order_id === query.order) || mine[0] || null;
        mount(detailHtml(state.me, { row: r, demo: await isDemo(), error: r ? "" : error || "This patient is not in your list." }));
      },
    },
    handlers: {
      async "demo-sequencing"(_v, d) {
        const res = await fetch(`/demo/samples/${encodeURIComponent(d.sample)}/sequencing-result`, { method: "POST", credentials: "same-origin" });
        if (!res.ok) throw new ctx.ApiError(res.status, "demo_failed", "The demo sequencing result was not recorded.");
        flash("Sequencing result recorded. A draft report is now with the Interpreter.");
        render();
      },
    },
  };
}
