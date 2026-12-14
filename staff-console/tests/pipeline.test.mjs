import { test } from "node:test";
import assert from "node:assert/strict";
import * as lab from "../js/lab.js";
import * as j from "../js/journey.js";

const labTech = { roles: ["Lab technician"], capabilities: ["sample.read", "sample.qc", "pipeline.start", "pipeline.read", "analysis.request", "analysis.read"] };
const approver = { roles: ["Approver"], capabilities: ["sample.read", "pipeline.read", "analysis.read"] };
const sample = (qc = "passed") => ({ sample_id: "s1-aaaa-bbbb", order_id: "o1", type: "blood", qc_status: qc });
const files = [{ fastq_set_id: "f1", r1_name: "s1_L001_R1_001.fastq.gz", r2_name: "s1_L001_R2_001.fastq.gz", state: "detected", detected_at: "2026-12-02T10:00:00Z" }];
const run = (status, extra = {}) => ({ run_id: "r1", status, assembly: "GRCh38", requested_at: "2026-12-02T11:00:00Z", ...extra });

test("the sample page shows the full sample ID with a Copy button", () => {
  const html = lab.sampleHtml(labTech, { sample: sample(), corrections: [] });
  assert.match(html, /<code id="sample-id-full"[^>]*>s1-aaaa-bbbb<\/code>/);
  assert.ok(html.includes('data-action="copy-text"') && html.includes('data-target="sample-id-full"'));
});

test("Start analysis appears for a QC-passed sample with files and no active run", () => {
  const html = lab.sampleHtml(labTech, { sample: sample(), corrections: [], sequencing: { sets: files, runs: [] } });
  assert.ok(html.includes('data-form="pipeline-start"') && html.includes("Start analysis"));
  assert.ok(html.includes("s1_L001_R1_001.fastq.gz"));
});

test("Start analysis is held back while QC is pending, without files, during a run, and for readers", () => {
  const noButton = (me, s, seq) => !lab.sampleHtml(me, { sample: s, corrections: [], sequencing: seq }).includes('data-form="pipeline-start"');
  assert.ok(noButton(labTech, sample("pending"), { sets: files, runs: [] }));
  assert.ok(noButton(labTech, sample(), { sets: [], runs: [] }));
  assert.ok(noButton(labTech, sample(), { sets: [{ ...files[0], state: "rejected" }], runs: [] }));
  assert.ok(noButton(labTech, sample(), { sets: files, runs: [run("running", { stage: "alignment", progress_pct: 50 })] }));
  assert.ok(noButton(approver, sample(), { sets: files, runs: [] }));
});

test("a running run shows its stage and progress; a stopped one says why", () => {
  const running = lab.runStatus(run("running", { stage: "variant_calling", progress_pct: 70 }));
  assert.ok(running.includes("<progress") && running.includes("Calling variants") && running.includes("70%"));
  const stopped = lab.runStatus(run("cancelled", { last_error_code: "consent_withdrawn" }));
  assert.ok(stopped.includes("withdrew consent"));
});

test("the journey's Analysis step follows the pipeline run", () => {
  const order = { order_id: "o1", patient_id: "p1", consent_id: "c1", state: "in_progress", placed_at: "2026-12-01T09:00:00Z" };
  const samples = [{ sample_id: "s1", order_id: "o1", qc_status: "passed", received_at: "2026-12-02T09:00:00Z" }];
  const base = { consented: true, order, samples, reports: [] };
  assert.equal(j.nextStep(base).automatic, true); // runs unknown: as before
  assert.equal(j.nextStep({ ...base, runs: [] }).role, "lab_technician");
  const going = { ...base, runs: [run("running", { stage: "alignment", progress_pct: 50 })] };
  assert.match(j.nextStep(going).text, /Aligning to the reference, 50%/);
  assert.equal(j.stages(going).find((s) => s.key === "analysis").progress, 50);
  assert.ok(j.stepperHtml(j.stages(going)).includes("jstep-progress"));
  const stopped = { ...base, runs: [run("cancelled", { last_error_code: "consent_withdrawn" })] };
  assert.equal(j.nextStep(stopped).alert, true);
  assert.equal(j.stages(stopped).find((s) => s.key === "analysis").status, "failed");
});

test("the Interpretation step is dated", () => {
  const order = { order_id: "o1", patient_id: "p1", consent_id: "c1", state: "in_progress", placed_at: "2026-12-01T09:00:00Z" };
  const samples = [{ sample_id: "s1", order_id: "o1", qc_status: "passed", received_at: "2026-12-02T09:00:00Z" }];
  const reports = [{ report_id: "r1", state: "under_review", created_at: "2026-12-03T09:00:00Z", interpreted_at: "2026-12-03T15:00:00Z" }];
  const step = j.stages({ consented: true, order, samples, reports }).find((s) => s.key === "interpretation");
  assert.equal(step.status, "done");
  assert.equal(step.at, "2026-12-03T15:00:00Z");
});

test("a hung run and a failed pipeline QC say what happened", () => {
  const hung = lab.runStatus(run("failed", { last_error_code: "pipeline_no_progress" }));
  assert.match(hung, /no progress for too long/);
  const qc = lab.runStatus(run("failed", { last_error_code: "pipeline_qc_failed" }));
  assert.match(qc, /own quality check failed/);
  assert.match(qc, /lab&#39;s QC passed|lab's QC passed/);
});
