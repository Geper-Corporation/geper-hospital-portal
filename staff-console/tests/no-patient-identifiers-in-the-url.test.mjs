// QA2-01. A clinician searching for a patient types a name or a hospital record number. Those used to be reflected into
// the address bar (#/patients?q=...&mrn=...), which left them in the address bar and in the browser's history on a
// workstation a whole department shares -- and the paging links put them back in on every page. The console's own rule
// is the opposite: "Do not include patient names, MRNs, dates of birth or report contents" (docs/STAFF_CONSOLE.md).
//
// The search terms now live in the console's own state (app.js, state.patientSearch) and only the page offset goes in
// the fragment. These tests hold that line: the first is real behaviour through the view, the rest read app.js, which
// cannot be imported here because it touches the document as it loads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { patientsHtml } from "../js/clinic.js";

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, "..", "js", "app.js"), "utf8");

const me = { roles: ["Orderer"], capabilities: ["patient.read", "patient.create"] };
const page = { items: [{ patient_id: "p1", full_name: "Asha Verma", mrn: "MRN-4417" }], total: 200, limit: 50, offset: 0 };
const query = { q: "Asha Verma", mrn: "MRN-4417", offset: "0" };

test("paging carries the offset and never the name or the MRN", () => {
  const html = patientsHtml(me, page, query);
  const links = html.match(/#\/patients\?[^"']*/g) ?? [];
  assert.ok(links.length > 0, "there should be a paging link to check");
  for (const link of links) {
    assert.match(link, /^#\/patients\?offset=\d+$/, `a paging link carried more than the offset: ${link}`);
  }
});

test("the search form still shows what the clinician typed", () => {
  // the terms must survive in the FORM: holding them out of the URL is not allowed to empty the fields
  const html = patientsHtml(me, page, query);
  assert.ok(html.includes("Asha Verma"), "the name should still be in the form");
  assert.ok(html.includes("MRN-4417"), "the MRN should still be in the form");
});

test("searching navigates to a fragment with no patient identifier in it", () => {
  const action = app.match(/"patient-search"\([\s\S]*?\n {2}\},/);
  assert.ok(action, "the patient-search action should still be there");
  assert.doesNotMatch(action[0], /go\(\s*["'`]#\/patients["'`]\s*\+/, "the action builds a fragment out of the terms again");
  assert.match(action[0], /state\.patientSearch\s*=/, "the action should keep the terms in state");
});

test("the terms are read from state, not from the fragment", () => {
  assert.match(app, /const \{ q, mrn \} = state\.patientSearch;/, "the patients route should read the terms from state");
  assert.doesNotMatch(app, /\{ q: query\.q, mrn: query\.mrn/, "the request is being built from the fragment again");
});

test("both endings forget the terms, the timeout as well as the button", () => {
  // signOut cleared its own state and the 401 path cleared almost nothing, which is how this kind of thing survives on
  // a shared workstation: the usual ending is a timeout, not the Sign out button.
  const signOut = app.match(/async "sign-out"\(\)[\s\S]*?\n {2}\},/);
  const toSignIn = app.match(/function toSignIn\(\)[\s\S]*?\n\}/);
  assert.ok(signOut && toSignIn, "both session endings should still be there");
  for (const [name, body] of [["sign-out", signOut[0]], ["toSignIn", toSignIn[0]]]) {
    assert.match(body, /patientSearch = \{ q: "", mrn: "" \}/, `${name} should forget the search terms`);
  }
});
