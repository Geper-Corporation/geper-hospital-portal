// Checks that every API call the staff console makes exists in GEPER's published API description
// (docs/api/clinical-openapi.json in kislay-prasad/GEPER). Fails when the console calls a path or method GEPER does not have,
// so a route renamed or removed in GEPER shows up here as a red check, not as a broken screen at a hospital.
//
//   node scripts/check-api-contract.mjs [path-or-https-url-of-openapi.json]
//
// Default: GEPER's master branch on GitHub. Only plain Node 20+ (fetch, fs); no dependencies.
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "staff-console", "js");
const DEFAULT_SPEC = "https://raw.githubusercontent.com/kislay-prasad/GEPER/master/docs/api/clinical-openapi.json";

// One API call: api.get("/x"), api.post(`/x/${id}`, ...), also "/x" + qs(...). Hrefs to API downloads are GETs too.
const CALL = /\bapi\.(get|post|put|patch|delete)\(\s*(["'`])(\/[^"'`]*?)\2/g;
const HREF = /href="(\/admin\/[^"?#]*)"[^>]*\bdownload\b/g;

export function normalise(path) {
  return path
    .split("?")[0]
    .replace(/\$\{[^}]*\}/g, "{}")
    .replace(/\{[^}/]*\}/g, "{}")
    .replace(/\/+$/, "") || "/";
}

export function callsIn(text) {
  const out = [];
  for (const m of text.matchAll(CALL)) out.push({ method: m[1], path: normalise(m[3]) });
  for (const m of text.matchAll(HREF)) out.push({ method: "get", path: normalise(m[1].replace(/\$\{[^}]*\}/g, "{}")) });
  return out;
}

export function specIndex(spec) {
  const index = new Set();
  for (const [path, ops] of Object.entries(spec.paths || {})) {
    for (const method of Object.keys(ops)) index.add(`${method} ${normalise(path)}`);
  }
  return index;
}

async function loadSpec(where) {
  if (/^https:\/\//.test(where)) {
    const res = await fetch(where);
    if (!res.ok) throw new Error(`could not read ${where}: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(readFileSync(where, "utf8"));
}

async function main() {
  const where = process.argv[2] || DEFAULT_SPEC;
  const index = specIndex(await loadSpec(where));
  const missing = new Map();
  let total = 0;
  for (const name of readdirSync(SOURCE).filter((f) => f.endsWith(".js")).sort()) {
    for (const c of callsIn(readFileSync(join(SOURCE, name), "utf8"))) {
      total += 1;
      const key = `${c.method} ${c.path}`;
      if (!index.has(key)) missing.set(key, [...(missing.get(key) || []), name]);
    }
  }
  if (missing.size) {
    console.error(`The staff console calls ${missing.size} route(s) that GEPER's API description (${where}) does not have:`);
    for (const [key, files] of [...missing].sort()) console.error(`  ${key.toUpperCase().split(" ")[0]} ${key.split(" ")[1]}   (${[...new Set(files)].join(", ")})`);
    process.exit(1);
  }
  console.log(`All ${total} API calls in staff-console/js match GEPER's API description.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(2); });
