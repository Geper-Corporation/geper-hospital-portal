// Lab: sample receipt, QC, QC corrections and analysis requests.
import { esc, fmtDateTime, label, QC_LABELS } from "./util.js";
import { page, table, section, idLink, dl, field, form, notice, badge, pager } from "./ui.js";
import { can } from "./access.js";

export const SAMPLE_TYPES = [["blood", "Blood"], ["saliva", "Saliva"], ["tissue", "Tissue"], ["dna", "Extracted DNA"]];

export function labHtml(me, pageData, query) {
  const filters = `<form data-form="sample-filter" class="inline-form" novalidate>
    ${field("qc_status", "QC", { options: [["", "Any"], ["pending", "QC pending"], ["passed", "QC passed"], ["failed", "QC failed"]], value: query.qc_status || "" })}
    <div class="form-actions"><button class="btn" type="submit">Filter</button></div></form>`;
  const list = table(
    [
      { label: "Sample", render: (s) => idLink("lab/samples", s.sample_id) },
      { label: "Order", render: (s) => idLink("orders", s.order_id) },
      { label: "Type", render: (s) => esc(label(Object.fromEntries(SAMPLE_TYPES), s.type)) },
      { label: "Received", render: (s) => esc(fmtDateTime(s.received_at)) },
      { label: "QC", render: (s) => qcBadge(s.qc_status) },
    ],
    pageData.items,
    { emptyText: "No samples match." },
  );
  return page("Lab samples", filters + list + pager(pageData, (o) => `#/lab?${new URLSearchParams({ ...query, offset: String(o) })}`), {
    lede: can(me, "sample.receive") ? "To receive a sample, open its order and choose Receive sample." : "",
  });
}

export function qcBadge(status) {
  const tone = status === "passed" ? "ok" : status === "failed" ? "danger" : "neutral";
  return badge(label(QC_LABELS, status || "pending"), tone);
}

export function receiveHtml(orderId, { error = "" } = {}) {
  return page("Receive a sample", notice(error, "danger") + `<p>For order ${idLink("orders", orderId)}.</p>` +
    form("sample-receive",
      field("sample_type", "Sample type", { options: SAMPLE_TYPES, required: true }) +
      field("condition_on_receipt", "Condition on arrival", { type: "textarea", hint: "For example, haemolysed, leaking or warm." }),
      { submit: "Record receipt", data: { order: orderId }, cancel: `<a class="btn" href="#/orders/${esc(orderId)}">Cancel</a>` }));
}

// The server decides QC-correction decisions; the UI only hides the buttons from the two people it would refuse.
export function sampleHtml(me, { sample, corrections, analyses, sequencing }, { error = "", editing = "" } = {}) {
  const facts = dl([
    ["Sample ID", `<code id="sample-id-full" class="wrap">${esc(sample.sample_id)}</code> <button type="button" class="btn btn-small" data-action="copy-text" data-target="sample-id-full">Copy</button>`],
    ["Order", idLink("orders", sample.order_id)],
    ["Type", esc(label(Object.fromEntries(SAMPLE_TYPES), sample.type))],
    ["Received", esc(fmtDateTime(sample.received_at))],
    ["Condition on arrival", esc(sample.condition_on_receipt || "Not recorded")],
    ["QC", qcBadge(sample.qc_status)],
    ["QC recorded", esc(sample.qc_recorded_at ? fmtDateTime(sample.qc_recorded_at) : "Not yet")],
    sample.qc_reason ? ["QC reason", esc(sample.qc_reason)] : null,
  ]);
  const blocks = [];
  if (can(me, "sample.qc") && (!sample.qc_status || sample.qc_status === "pending")) {
    blocks.push(section("Record QC", form("sample-qc",
      field("qc_status", "Result", { options: [["passed", "Passed"], ["failed", "Failed"]], required: true }) +
      field("qc_reason", "Reason", { type: "textarea", hint: "Needed when QC fails." }),
      { submit: "Record QC result", data: { id: sample.sample_id } })));
  }
  const pendingCorrection = (corrections || []).find((c) => !c.decision);
  if (can(me, "sample.qc") && sample.qc_status === "failed" && !pendingCorrection) {
    blocks.push(section("Ask for this QC result to be corrected", `<p>A failed QC result can only change through a request that a different Approver decides.</p>` +
      form("qc-correction", field("reason", "Why the result should change", { type: "textarea", required: true }), { submit: "Send the request", data: { id: sample.sample_id } })));
  }
  if (corrections && corrections.length) {
    blocks.push(section("QC correction history", table(
      [
        { label: "Requested", render: (c) => esc(fmtDateTime(c.requested_at || c.created_at)) },
        { label: "Reason", key: "reason" },
        { label: "Decision", render: (c) => esc(c.decision ? `${c.decision}${c.decision_reason ? `: ${c.decision_reason}` : ""}` : "Waiting for an Approver") },
        {
          label: "",
          render: (c) => {
            if (c.decision || !roleHas(me, "approver")) return "";
            // The history doesn't say who asked or who recorded the failure, so the server's two-person refusal is shown if it applies.
            return `<a class="btn btn-small" href="#/lab/samples/${esc(sample.sample_id)}?decide=${esc(c.request_id)}">Decide</a>`;
          },
        },
      ],
      corrections,
    )));
  }
  if (editing && editing.startsWith("decide:")) {
    const id = editing.slice(7);
    blocks.push(section("Decide the QC correction", form("qc-decision",
      field("decision", "Decision", { options: [["approved", "Approve the correction"], ["rejected", "Reject it"]], required: true }) +
      field("reason", "Reason", { type: "textarea", required: true }),
      { submit: "Record the decision", data: { id, sample: sample.sample_id } })));
  }
  if (sequencing !== undefined) blocks.push(sequencingSection(me, sample, sequencing));
  if (analyses !== undefined) blocks.push(analysisSection(me, sample, analyses));
  return page(`Sample ${String(sample.sample_id).slice(0, 8)}`, notice(error, "danger") + facts + blocks.join(""));
}

function roleHas(me, role) {
  return Boolean(me && Array.isArray(me.roles) && me.roles.some((r) => String(r).toLowerCase() === role));
}

export const SYNTHETIC_BANNER = "Synthetic data only. Real patient files must not be sent for analysis until the data-protection decision is made.";

export function analysisStatus(a) {
  const s = String(a.status || "");
  const tone = s === "completed" || s === "accepted" ? "ok" : s === "failed" ? "danger" : "neutral";
  let text = badge(s.replace(/_/g, " ") || "unknown", tone);
  if (a.attempts) text += ` <span class="hint">${esc(a.attempts)} of 8 tries${a.next_attempt_at ? `, next ${esc(fmtDateTime(a.next_attempt_at))}` : ""}</span>`;
  if (a.last_error_code) text += ` <span class="hint">Last error: ${esc(a.last_error_code)}</span>`;
  return text;
}

function analysisSection(me, sample, analyses) {
  const list = analyses && analyses.error
    ? notice(analyses.error, "danger")
    : table(
        [
          { label: "Requested", render: (a) => esc(fmtDateTime(a.requested_at)) },
          { label: "Assembly", key: "assembly" },
          { label: "VCF", render: (a) => `<code class="wrap">${esc(a.vcf_path)}</code>` },
          { label: "Status", render: analysisStatus },
          { label: "Interpretation", render: (a) => (a.interpretation_id ? `<code>${esc(String(a.interpretation_id).slice(0, 8))}</code>` : "Not yet") },
        ],
        (analyses && analyses.items) || analyses || [],
        { emptyText: "No analysis requested yet." },
      );
  const canSend = can(me, "analysis.request") && sample.qc_status === "passed";
  const sendForm = canSend
    ? form("analysis-request",
        field("vcf_path", "VCF file path", { required: true, maxlength: 1024 }) +
        field("assembly", "Reference genome", { options: [["GRCh38", "GRCh38"], ["GRCh37", "GRCh37"]], required: true }) +
        field("sample_ref", "Sample name inside the VCF", { required: true, maxlength: 256 }),
        { submit: "Send for analysis", data: { id: sample.sample_id } })
    : can(me, "analysis.request") ? `<p class="hint">Analysis can be requested once QC has passed.</p>` : "";
  // The usual way in is Start analysis (Sequencing data, above); typing a VCF's path is for a VCF made elsewhere.
  const byHand = canSend ? `<details class="by-hand"><summary>Send a VCF made elsewhere, by hand</summary>${sendForm}</details>` : sendForm;
  return section("Analysis requests", `<p class="synthetic-banner" role="note">${esc(SYNTHETIC_BANNER)}</p>` + list + byHand);
}

// ─── Sequencing data: the FASTQ files the scanner found, and Start analysis (pipeline runs) ───────────────────────────────

export const RUN_STATUS_LABELS = {
  queued: "Waiting to start",
  running: "Running",
  completed: "Finished, sent for interpretation",
  failed: "Failed",
  cancelled: "Stopped",
};

export const STAGE_LABELS = {
  fastq_validation: "Checking the files",
  qc: "Read quality",
  alignment: "Aligning to the reference",
  variant_calling: "Calling variants",
  genomic_extensions: "Extra genomic checks",
  annotation: "Annotating",
  reporting: "Writing the result",
  completed: "Done",
};

export const RUN_ERROR_LABELS = {
  consent_withdrawn: "The patient withdrew consent. The pipeline was stopped and nothing was sent on.",
  order_cancelled: "The order was cancelled. The pipeline was stopped.",
  attempts_exhausted: "The pipeline could not be reached after several tries.",
  pipeline_reference_missing: "No reference genome is set up for this assembly. Ask your Administrator.",
  pipeline_run_failed: "The pipeline run failed. The lab has an exception to look at.",
  pipeline_no_vcf: "The pipeline finished without a result file.",
  pipeline_run_lost: "The pipeline no longer knows this run.",
  pipeline_no_progress: "The pipeline made no progress for too long and was stopped. You can start the analysis again.",
  pipeline_qc_failed: "The pipeline's own quality check failed the sequencing files, although the lab's QC passed them. Nothing was sent on; the lab has an exception to look at.",
  analysis_already_active: "An analysis request for this sample was already active.",
};

export function runStatus(r) {
  const s = String(r.status || "");
  const tone = s === "completed" ? "ok" : s === "failed" || s === "cancelled" ? "danger" : "neutral";
  let out = badge(label(RUN_STATUS_LABELS, s), tone);
  if (s === "running") {
    const pct = typeof r.progress_pct === "number" ? Math.max(0, Math.min(100, r.progress_pct)) : 0;
    out += ` <span class="run-progress"><progress max="100" value="${esc(pct)}" aria-label="Pipeline progress">${esc(pct)}%</progress> ` +
      `<span class="hint">${esc(r.stage ? label(STAGE_LABELS, r.stage) : "Starting")}, ${esc(Math.round(pct))}%</span></span>`;
  }
  if (s === "queued" && r.last_error_code) out += ` <span class="hint">Trying again${r.next_attempt_at ? ` at ${esc(fmtDateTime(r.next_attempt_at))}` : ""}.</span>`;
  if ((s === "failed" || s === "cancelled") && r.last_error_code) {
    out += ` <span class="hint">${esc(RUN_ERROR_LABELS[r.last_error_code] || r.last_error_code.replace(/_/g, " "))}</span>`;
  }
  return out;
}

export function sequencingSection(me, sample, { sets, runs }) {
  if (sets && sets.error) return section("Sequencing data", notice(sets.error, "danger"));
  const fileRows = Array.isArray(sets) ? sets : [];
  const runRows = Array.isArray(runs) ? runs : [];
  const files = table(
    [
      { label: "Found", render: (f) => esc(fmtDateTime(f.detected_at)) },
      { label: "Read 1", render: (f) => `<code class="wrap">${esc(f.r1_name)}</code>` },
      { label: "Read 2", render: (f) => `<code class="wrap">${esc(f.r2_name)}</code>` },
      { label: "State", render: (f) => badge(f.state === "rejected" ? "Rejected" : "Ready", f.state === "rejected" ? "danger" : "ok") },
    ],
    fileRows,
    { emptyText: "No sequencing files found yet. They appear here once the sequencer has written them to the lab's folder." },
  );
  const runList = runRows.length
    ? table(
        [
          { label: "Started", render: (r) => esc(fmtDateTime(r.requested_at)) },
          { label: "Assembly", key: "assembly" },
          { label: "Status", render: runStatus },
          { label: "Finished", render: (r) => esc(r.finished_at ? fmtDateTime(r.finished_at) : "") },
        ],
        runRows,
      )
    : "";
  const active = runRows.some((r) => r.status === "queued" || r.status === "running");
  const usable = fileRows.some((f) => f.state !== "rejected");
  let action = "";
  if (can(me, "pipeline.start")) {
    if (sample.qc_status !== "passed") action = `<p class="hint">Analysis can start once QC has passed.</p>`;
    else if (!usable) action = `<p class="hint">Start analysis appears once the sequencing files are found.</p>`;
    else if (active) action = `<p class="hint">Analysis is under way. This page shows its progress; refresh to update it.</p>`;
    else {
      action = form("pipeline-start",
        field("assembly", "Reference genome", { options: [["GRCh38", "GRCh38"], ["GRCh37", "GRCh37"]], required: true }),
        { submit: "Start analysis", data: { id: sample.sample_id } });
    }
  }
  return section("Sequencing data", files + runList + action);
}
