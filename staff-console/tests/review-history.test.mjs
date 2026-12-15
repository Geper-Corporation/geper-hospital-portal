import { test } from "node:test";
import assert from "node:assert/strict";
import { historyHtml } from "../js/review.js";

test("the History tab lists the reviewers' claims GEPER sends", () => {
  const html = historyHtml({
    claims: [{ id: "c1", claim_type: "disagree", variant_key: "chr7:117559590:G:A", classification: "VUS", reason: "Frequency too high", actor_id: "a1b2c3d4e5", recorded_at: "2026-12-14T10:00:00Z" }],
    returns: [],
    resolutions: [{ id: "r1", action: "acknowledged", actor_id: "f6", recorded_at: "2026-12-14T11:00:00Z" }],
  });
  assert.ok(!html.includes("Nothing recorded yet"));
  assert.ok(html.includes("Disagreed (chr7:117559590:G:A, VUS): Frequency too high"));
  assert.ok(html.includes("Override acknowledged"));
});

test("an empty history still says so", () => {
  assert.ok(historyHtml({ claims: [], returns: [], resolutions: [] }).includes("Nothing recorded yet"));
});
