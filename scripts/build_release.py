"""
scripts/build_release.py
────────────────────────
Builds one hospital staff portal release: the static files GEPER serves at /staff/, as `geper-hospital-portal-vX.Y.Z.tar.gz`.

    python3 -I scripts/build_release.py v0.1.0 [--out dist]

It copies the served files of `staff-console/` (index.html, favicon.png, logo.png, logo-mark.png, staff.css and js/; never tests/ or
package.json), writes `portal-release.json` and packs the archive with every file at its top level. Last it prints the line GEPER's
pin takes (deployment/staff-portal/PORTAL_RELEASE in Geper-Corporation/GEPER):

    release = v0.1.0 sha256:<64 hex characters>

THE CHECKSUM IS OF THE FILES, NOT OF THE ARCHIVE, defined exactly as GEPER's shared/staff_portal_release.py `tree_digest()` does:
for every regular file except ./portal-release.json, sorted by its path relative to the folder (UTF-8 bytes, `/`), the line
`<sha256 of the file, lower-case hex>  <relative path>\\n`; the digest is the SHA-256 of all those lines joined. Stdlib only.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONSOLE = os.path.join(ROOT, "staff-console")
SERVED = ("index.html", "favicon.png", "logo.png", "logo-mark.png", "staff.css", "js")
RELEASE_INFO_NAME = "portal-release.json"
RELEASE_INFO_FORMAT = "geper-staff-portal/v1"
VERSION_RE = re.compile(r"^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$")


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def files_under(root: str):
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            full = os.path.join(current, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            yield rel, full


def tree_digest(root: str) -> str:
    entries = []
    for rel, full in files_under(root):
        if rel == RELEASE_INFO_NAME:
            continue
        if os.path.islink(full) or not os.path.isfile(full):
            raise SystemExit(f"refusing {rel}: not a regular file")
        entries.append((rel.encode("utf-8"), sha256_file(full)))
    digest = hashlib.sha256()
    for rel_bytes, file_sha in sorted(entries):
        digest.update(file_sha.encode("ascii") + b"  " + rel_bytes + b"\n")
    return digest.hexdigest()


def stage(out_tree: str) -> None:
    if os.path.lexists(out_tree):
        shutil.rmtree(out_tree)
    os.makedirs(out_tree)
    for name in SERVED:
        src = os.path.join(CONSOLE, name)
        if os.path.isdir(src):
            shutil.copytree(src, os.path.join(out_tree, name))
        elif os.path.isfile(src):
            shutil.copyfile(src, os.path.join(out_tree, name))
        else:
            raise SystemExit(f"staff-console/{name} is missing")


def pack(tree: str, archive: str) -> None:
    """A reproducible .tar.gz: sorted members, fixed owner, mode and time, every path relative to the top."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for rel, full in sorted(files_under(tree)):
            info = tar.gettarinfo(full, arcname=rel)
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            info.mode = 0o644
            info.mtime = 0
            with open(full, "rb") as f:
                tar.addfile(info, f)
    with open(archive, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as gz:
        gz.write(buf.getvalue())


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Build a hospital staff portal release for GEPER to pin.")
    p.add_argument("version", help="vX.Y.Z, the tag being released")
    p.add_argument("--out", default=os.path.join(ROOT, "dist"))
    p.add_argument("--commit", default=os.environ.get("GITHUB_SHA", ""), help="the source commit, recorded in portal-release.json")
    a = p.parse_args(argv)
    if not VERSION_RE.match(a.version):
        print(f"{a.version!r} is not a version like v0.1.0", file=sys.stderr)
        return 2
    os.makedirs(a.out, exist_ok=True)
    tree = os.path.join(a.out, "tree")
    stage(tree)
    digest = tree_digest(tree)
    info = {"format": RELEASE_INFO_FORMAT, "version": a.version, "tree_sha256": digest}
    if a.commit:
        info["source_commit"] = a.commit
    with open(os.path.join(tree, RELEASE_INFO_NAME), "w", encoding="utf-8") as f:
        json.dump(info, f, indent=2, sort_keys=True)
        f.write("\n")
    archive = os.path.join(a.out, f"geper-hospital-portal-{a.version}.tar.gz")
    pack(tree, archive)
    with open(os.path.join(a.out, "PIN.txt"), "w", encoding="utf-8") as f:
        f.write(f"release = {a.version} sha256:{digest}\n")
    print(f"archive: {archive}")
    print(f"release = {a.version} sha256:{digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
