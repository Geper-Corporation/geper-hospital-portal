import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as j from "../js/journey.js";
import { visibleSections } from "../js/access.js";
import { ICON_NAMES } from "../js/icons.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "..", "js", "journey.js"), "utf8");

const order = (state = "sample_awaited", extra = {}) => ({ order_id: "o1", patient_id: "p1", consent_id: "c1", state, placed_at: "2026-12-01T09:00:00Z", ...extra });
const sample = (qc = "pending") => ({ sample_id: "s1", order_id: "o1", qc_status: qc, received_at: "2026-12-02T09:00:00Z", qc_recorded_at: qc === "pending" ? null : "2026-12-02T12:00:00Z" });
const report = (state) => ({ report_id: "r1", state, created_at: "2026-12-03T09:00:00Z", approved_at: ["approved", "released"].includes(state) ? "2026-12-04T09:00:00Z" : null, released_at: state === "released" ? "2026-12-05T09:00:00Z" : null });
const statuses = (input) => j.stages(input).map((s) => s.status);

const orderer = { roles: ["Orderer"], capabilities: ["order.read", "order.create", "patient.read", "sample.read"] };
const labTech = { roles: ["Lab technician"], capabilities: ["order.read", "sample.read", "sample.qc"] };
const interpreter = { roles: ["Interpreter"], capabilities: ["order.read", "report.list"] };
const approver = { roles: ["Approver"], capabilities: ["order.read", "report.approve"] };

test("eight stages, in order", () => {
  assert.deepEqual(j.STAGES.map((s) => s.key), ["consent", "ordered", "sample", "qc", "analysis", "interpretation", "approval", "released"]);
});

test("each step of the journey moves the current stage on by one", () => {
  const cases = [
    [{ consented: true }, 1, "Order a test", "orderer"],
    [{ order: order("draft") }, 1, "Place the order", "orderer"],
    [{ order: order() }, 2, "Receive the sample", "lab_technician"],
    [{ order: order(), samples: [sample()] }, 3, "Record the quality check", "lab_technician"],
    [{ order: order(), samples: [sample("passed")] }, 4, "Sequencing and analysis are running", "system"],
    [{ order: order(), samples: [sample("passed")], reports: [report("draft")] }, 5, "Review the result and submit it", "interpreter"],
    [{ order: order(), samples: [sample("passed")], reports: [report("under_review")] }, 6, "Check and approve (a second person)", "approver"],
    [{ order: order(), samples: [sample("passed")], reports: [report("approved")] }, 7, "Finalise the report and release it", "approver"],
  ];
  for (const [input, current, text, role] of cases) {
    const st = statuses(input);
    assert.equal(st.indexOf("current"), current, JSON.stringify(input));
    assert.ok(st.slice(0, current).every((s) => s === "done"));
    assert.ok(st.slice(current + 1).every((s) => s === "upcoming"));
    const step = j.nextStep(input);
    assert.equal(step.text, text);
    assert.equal(step.role, role);
  }
});

test("a released report completes every stage and says so", () => {
  const input = { order: order(), samples: [sample("passed")], reports: [report("released")] };
  assert.ok(statuses(input).every((s) => s === "done"));
  const step = j.nextStep(input);
  assert.equal(step.finished, true);
  assert.equal(j.stages(input).at(-1).at, "2026-12-05T09:00:00Z");
});

test("a patient with no consent starts at consent", () => {
  assert.equal(statuses({}).indexOf("current"), 0);
  assert.equal(j.nextStep({}).text, "Record the patient's consent");
});

test("a failed QC is a failure, never progress, and asks for a new sample", () => {
  const input = { order: order(), samples: [sample("failed")] };
  assert.equal(statuses(input)[3], "failed");
  assert.ok(!statuses(input).includes("current"));
  assert.equal(j.nextStep(input).alert, true);
});

test("a cancelled order stops the journey", () => {
  const input = { order: order("cancelled", { placed_at: null }) };
  assert.ok(statuses(input).includes("cancelled"));
  assert.equal(j.nextStep(input).terminal, true);
});

test("a returned report goes back to the Interpreter", () => {
  const input = { order: order(), samples: [sample("passed")], reports: [report("returned")] };
  assert.equal(statuses(input).indexOf("current"), 5);
  assert.equal(j.nextStep(input).role, "interpreter");
  assert.equal(j.nextStep(input).alert, true);
});

test("a retracted or superseded report does not speak for the order", () => {
  const old = { ...report("released"), report_id: "old", is_retracted: true };
  const live = { ...report("draft"), report_id: "new", created_at: "2026-12-01T00:00:00Z" };
  assert.equal(j.currentReport([old, live]).report_id, "new");
});

test("the newest sample is the one that counts", () => {
  const first = { ...sample("failed"), sample_id: "a", received_at: "2026-12-01T00:00:00Z" };
  const second = { ...sample("passed"), sample_id: "b", received_at: "2026-12-03T00:00:00Z" };
  assert.equal(j.currentSample([first, second]).sample_id, "b");
});

test("'Your turn' follows the role that takes the next step", () => {
  const step = j.nextStep({ order: order(), samples: [sample()] });
  assert.equal(j.isMine(labTech, step), true);
  assert.equal(j.isMine(orderer, step), false);
  assert.equal(j.isMine(approver, j.nextStep({ order: order(), samples: [sample("passed")], reports: [report("under_review")] })), true);
  assert.equal(j.isMine(interpreter, { role: "system" }), false);
});

test("rows: one per order, plus one per patient with no order yet", () => {
  const rows = j.journeyRows({
    patients: [{ patient_id: "p1", name: "A" }, { patient_id: "p2", name: "B" }],
    orders: [order()],
    samples: [sample()],
    reportsByOrder: { o1: [] },
    consentedPatients: ["p2"],
  });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.patient_id === "p2").step.text, "Order a test");
  assert.equal(rows.find((r) => r.patient_id === "p1").step.text, "Record the quality check");
});

test("the board filters to my turn and escapes server text", () => {
  const rows = j.journeyRows({
    patients: [{ patient_id: "p1", name: "<b>x</b>", mrn: "M&1" }],
    orders: [order()], samples: [sample()], reportsByOrder: {},
  });
  const html = j.boardHtml(labTech, rows, { filter: "mine" });
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /M&amp;1/);
  assert.match(html, /Your turn/);
  assert.equal((html.match(/<h1/g) || []).length, 1);
  assert.match(j.boardHtml(orderer, rows, { filter: "mine" }), /Nothing is waiting for you/);
});

test("the detail page offers the action only to the person whose turn it is", () => {
  const [r] = j.journeyRows({ patients: [{ patient_id: "p1", name: "A" }], orders: [order()], samples: [sample()], reportsByOrder: {} });
  assert.match(j.detailHtml(labTech, { row: r }), /#\/lab\/samples\/s1/);
  assert.doesNotMatch(j.detailHtml(orderer, { row: r }), /btn-primary/);
});

test("the demo sequencing button shows only on the demo server, at the analysis step", () => {
  const [r] = j.journeyRows({ patients: [{ patient_id: "p1", name: "A" }], orders: [order()], samples: [sample("passed")], reportsByOrder: {} });
  assert.match(j.detailHtml(labTech, { row: r, demo: true }), /data-form="demo-sequencing"/);
  assert.doesNotMatch(j.detailHtml(labTech, { row: r, demo: false }), /demo-sequencing/);
});

test("the journey section is visible to anyone who can read orders, and has an icon", () => {
  assert.ok(visibleSections(orderer).some((s) => s.id === "journey"));
  assert.ok(!visibleSections({ roles: ["Administrator"], capabilities: ["user.roles.manage"] }).some((s) => s.id === "journey"));
  assert.ok(ICON_NAMES.includes("journey"));
});

test("journey.js has no em dash or en dash, no exclamation marks in copy, no inline styles", () => {
  assert.doesNotMatch(src, /[–—]/);
  assert.doesNotMatch(src, /style=/);
  for (const m of src.matchAll(/"([^"\n]*[A-Za-z][^"\n]*)"/g)) assert.ok(!m[1].includes("!") || m[1].includes("!=="), m[1]);
});
