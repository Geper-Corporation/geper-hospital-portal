// Checks that every API call the staff console makes exists in GEPER's published API description
// (docs/api/clinical-openapi.json in Geper-Corporation/GEPER). Fails when the console calls a path or method GEPER does not have,
// so a route renamed or removed in GEPER shows up here as a red check, not as a broken screen at a hospital.
//
//   node scripts/check-api-contract.mjs [path-or-https-url-of-openapi.json]
//
// Default: GEPER's master branch on GitHub. GEPER is a private repository: set GEPER_READ_TOKEN to a read-only token for it
// ("Contents: read" on Geper-Corporation/GEPER) and the default is read through GitHub's API; the token goes nowhere else.
// Only plain Node 20+ (fetch, fs); no dependencies.
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "staff-console", "js");
const DEFAULT_SPEC = "https://raw.githubusercontent.com/Geper-Corporation/GEPER/master/docs/api/clinical-openapi.json";
const DEFAULT_SPEC_API = "https://api.github.com/repos/Geper-Corporation/GEPER/contents/docs/api/clinical-openapi.json?ref=master";

// Where to read GEPER's API description from, and with which headers. The token is only ever sent to GitHub's API.
export function specSource(arg, token) {
  if (arg) return { where: arg, headers: {} };
  if (token) {
    return {
      where: DEFAULT_SPEC_API,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" },
    };
  }
  return { where: DEFAULT_SPEC, headers: {} };
}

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

async function loadSpec(where, headers = {}) {
  if (/^https:\/\//.test(where)) {
    const res = await fetch(where, { headers });
    if (!res.ok) throw new Error(`could not read ${where}: HTTP ${res.status}${headers.Authorization ? " (check GEPER_READ_TOKEN)" : ""}`);
    return res.json();
  }
  return JSON.parse(readFileSync(where, "utf8"));
}

async function main() {
  const { where, headers } = specSource(process.argv[2], (process.env.GEPER_READ_TOKEN || "").trim());
  const index = specIndex(await loadSpec(where, headers));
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
