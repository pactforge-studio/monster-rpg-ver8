"""Stage a validated GitHub Pages artifact for the separate Cloudflare preview."""
import hashlib
import json
import shutil
import sys
import tarfile
from pathlib import Path, PurePosixPath

MAX_BYTES = 25 * 1024 * 1024
MAX_FILES = 20_000
DIRECTORIES = {"images", "js", "css", "audio", "english", "life-quest"}
REQUIRED = {"index.html", "sw.js", "pwa-assets.js", "url-transfer.html",
            "manifest.webmanifest", "sound-manifest.json"}


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


# The optional sender is deployed only on GitHub. Do not run it in previews.
SENDER = {"move/index.html", "move/screen.mjs", "move/transfer.mjs", "move/guards.mjs"}


def unpack(archive, out, *, keep_sender=False):
    # Never extract scripts, symlinks or Cloudflare routing configuration at the site root.
    seen = set()
    with tarfile.open(archive, "r:") as tf:
        for member in tf:
            name = PurePosixPath(member.name)
            require(not name.is_absolute() and "\\" not in str(name) and
                    not any(part.startswith(".") for part in name.parts), "Unsafe path")
            if member.isdir():
                continue
            require(member.isfile() and not member.issparse(), "Expected a regular file")
            if str(name) in SENDER and not keep_sender:
                continue
            require(str(name) in REQUIRED or str(name) in SENDER or (len(name.parts) > 1 and name.parts[0] in DIRECTORIES),
                    f"Unexpected path {name}")
            require(name not in seen and len(seen) < MAX_FILES - 1, "Duplicate or too many files")
            require(0 <= member.size <= MAX_BYTES, f"Asset exceeds Free limit: {name}")
            seen.add(name)
            dest = out / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tf.extractfile(member) as src, dest.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    require(all(PurePosixPath(p) in seen for p in REQUIRED), "Incomplete release")
    return seen


def adapt_offline_routes(out, seen):
    # Pages redirects *.html requests. Fetch canonical URLs without relaxing the
    # worker's redirect, status or SHA-256 checks. Keep the original cache keys.
    worker = out / "sw.js"
    source = worker.read_text(encoding="utf-8")
    old = "fetch(url(r),{cache:'reload'})"
    new = r"""fetch(url(r).replace(/\/index\.html$/, '/').replace(/\.html$/, ''),{cache:'reload'})"""
    lookup = "const r=inventory.get(u.href);if(!r)return;"
    alias = "const r=inventory.get(u.href)||inventory.get(u.href+'.html');if(!r)return;"
    require(source.count(old) == 1 and source.count(lookup) == 1, "Review updated service worker")
    data = (out / "pwa-assets.js").read_text(encoding="utf-8").strip()
    require(data.startswith("self.PWA_ASSETS=") and data.endswith(";"), "Unexpected PWA manifest")
    spec = json.loads(data.removeprefix("self.PWA_ASSETS=")[:-1])
    paths = set()
    for row in spec["rows"]:
        p = PurePosixPath(row["p"])
        require(p in seen and p not in paths and str(p) == row["p"], f"Invalid inventory: {p}")
        f = out / p
        require(f.stat().st_size == row["n"] and hashlib.sha256(f.read_bytes()).hexdigest() == row["h"],
                f"Asset mismatch: {p}")
        paths.add(p)
    require(PurePosixPath("index.html") in paths, "Missing cached entry")
    worker.write_text(source.replace(old, new).replace(lookup, alias), encoding="utf-8")
    # Follow build-pwa.mjs when assigning a new cache version to this copy only.
    rows = json.dumps(spec["rows"], ensure_ascii=False, separators=(",", ":"))
    sw_hash = hashlib.sha256(worker.read_bytes()).hexdigest()
    version = hashlib.sha256((rows + sw_hash).encode()).hexdigest()[:24]
    spec["version"] = version
    inventory = json.dumps(spec, ensure_ascii=False, separators=(",", ":"))
    (out / "pwa-assets.js").write_text("self.PWA_ASSETS=" + inventory + ";\n", encoding="utf-8")


def stage(archive, out):
    out.mkdir(exist_ok=False)
    seen = unpack(archive, out)
    adapt_offline_routes(out, seen)
    # Keep preview sessions out of the live analytics, feedback and gift endpoints.
    (out / "_headers").write_text(
        "/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n"
        "  Content-Security-Policy: connect-src 'self'; form-action 'self'; frame-ancestors 'none'\n"
        "/sw.js\n  Cache-Control: no-cache\n/pwa-assets.js\n  Cache-Control: no-cache\n",
        encoding="utf-8",
    )
    largest = max(f.stat().st_size for f in out.rglob("*") if f.is_file())
    require(largest <= MAX_BYTES, "Generated asset exceeds Free limit")
    print(f"Ready: {len(seen)+1} files including headers, largest asset {largest} bytes")


if __name__ == "__main__":
    stage(Path(sys.argv[1]), Path(sys.argv[2]))
