#!/usr/bin/env python3
"""Package ./site into an itch.io-ready HTML5 zip archive (index.html at zip root).

Stdlib only; no network. Default output goes to _itch_extract/FrameForge2D-itch-patched.zip
so binary archives stay excluded from git history.
"""
from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
DEFAULT_OUT = ROOT / "_itch_extract" / "FrameForge2D-itch-patched.zip"


def pack(out_path: Path) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in SITE.rglob("*") if p.is_file() and p.name != ".DS_Store")
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for f in files:
            arcname = f.relative_to(SITE).as_posix()
            zf.write(f, arcname)
    assert any(f.relative_to(SITE).as_posix() == "index.html" for f in files), "index.html missing at zip root"
    print(f"Packed {len(files)} files -> {out_path} ({out_path.stat().st_size} bytes)")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()
    return pack(args.out)


if __name__ == "__main__":
    raise SystemExit(main())
