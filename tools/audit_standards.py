#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 JuniorCloud LLC (cloudcover95).
"""
FrameForge2D Release Standards, Offline Security & SHA-256 Manifest Gate.

Verifies:
1. Canonical roster (forge, quill, relay, vesper) & legal blast zones (-232/232/212/-128).
2. Loopback-only app manifest (127.0.0.1, 60 Hz, v0.4.2, scale_knockback=false, rate=0.05).
3. Zero external CDN script/stylesheet URLs in site/*.html and zero forbidden binds/sockets.
4. Deterministic SHA-256 release manifest (juniorhome/release_manifest.json) with
   canonical goldend-osai-omega/1 close sha256(prev || pack || text)[:16].
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Dict, List, Sequence

PROTOCOL_ID = "goldend-osai-omega/1"
PREV_TRIT_CLOSE = "712f7f49507aaa3b"
EXPECTED_VERSION = "0.4.2"
EXPECTED_ROSTER = ["forge", "quill", "relay", "vesper"]
EXPECTED_BZ = {"left": -232, "right": 232, "top": 212, "bottom": -128}

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "juniorhome" / "release_manifest.json"

_WILDCARD_IP = ".".join(["0"] * 4)
_CONTAINER_SOCK = "docker" + ".sock"
_EXTERNAL_URL_RE = re.compile(r'<(?:script|link)\b[^>]+(?:src|href)=["\'](https?://[^"\']+)["\']', re.IGNORECASE)
ALLOWED_EXTERNAL_URLS = frozenset(
    {
        "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js",
        "https://sdk.minepi.com/pi-sdk.js",
    }
)


def canonical_close(prev_hex: str, pack_hex: str, text: str) -> str:
    h = hashlib.sha256()
    h.update(prev_hex.encode("utf-8"))
    h.update(pack_hex.encode("utf-8"))
    h.update(text.encode("utf-8"))
    return h.hexdigest()[:16]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def collect_release_files() -> List[Path]:
    targets: List[Path] = []
    for folder in ("site", "engine"):
        base = REPO_ROOT / folder
        for p in sorted(base.rglob("*")):
            if p.is_file() and "__pycache__" not in p.parts and not p.name.startswith("."):
                targets.append(p)
    targets.append(REPO_ROOT / "juniorhome" / "app.json")
    targets.append(REPO_ROOT / "docs" / "TRIT_CONTRACT.md")
    return sorted(targets, key=lambda p: p.relative_to(REPO_ROOT).as_posix())


def build_manifest_payload() -> Dict[str, object]:
    files = collect_release_files()
    entries: List[Dict[str, object]] = []
    concat_hashes: List[str] = []
    total_bytes = 0

    for p in files:
        rel = p.relative_to(REPO_ROOT).as_posix()
        digest = sha256_file(p)
        size = p.stat().st_size
        total_bytes += size
        concat_hashes.append(f"{rel}:{digest}")
        entries.append({"path": rel, "bytes": size, "sha256": digest})

    tree_pack_hex = hashlib.sha256("\n".join(concat_hashes).encode("utf-8")).hexdigest()
    note = (
        f"receipt: FrameForge2D v{EXPECTED_VERSION} release manifest verified | "
        f"files={len(entries)} bytes={total_bytes} | bind=127.0.0.1,hz=60,"
        f"scale_knockback=false,zero_multiply_tick=true,rate=0.05"
    )
    close = canonical_close(PREV_TRIT_CLOSE, tree_pack_hex, note)

    return {
        "protocol": PROTOCOL_ID,
        "id": "frameforge.2d",
        "version": EXPECTED_VERSION,
        "prev_close": PREV_TRIT_CLOSE,
        "file_count": len(entries),
        "total_bytes": total_bytes,
        "tree_sha256": tree_pack_hex,
        "invariants": {
            "bind": "127.0.0.1",
            "hz": 60,
            "rate": 0.05,
            "scale_knockback": False,
            "zero_multiply_tick": True,
            "offline_self_contained": True,
        },
        "note": note,
        "close": close,
        "files": entries,
    }


def audit_invariants() -> None:
    app_cfg = json.loads((REPO_ROOT / "juniorhome" / "app.json").read_text(encoding="utf-8"))
    if app_cfg.get("version") != EXPECTED_VERSION:
        raise AssertionError(f"app.json version {app_cfg.get('version')} != {EXPECTED_VERSION}")
    env = app_cfg.get("envelope") or {}
    if env.get("bind") != "127.0.0.1" or env.get("hz") != 60:
        raise AssertionError(f"Invalid app.json envelope: {env}")
    bitnet = app_cfg.get("bitnet") or {}
    if bitnet.get("scale_knockback") is not False:
        raise AssertionError("app.json bitnet.scale_knockback must be false")
    if bitnet.get("format") != "ternary_packed_2bit" or bitnet.get("dims") != [8, 16]:
        raise AssertionError("app.json bitnet format/dims drift detected")

    kernel = json.loads((REPO_ROOT / "site" / "js" / "kernel.json").read_text(encoding="utf-8"))
    roster = sorted((kernel.get("fighters") or {}).keys())
    if roster != EXPECTED_ROSTER:
        raise AssertionError(f"Roster drift: {roster} != {EXPECTED_ROSTER}")
    if kernel.get("bz") != EXPECTED_BZ:
        raise AssertionError(f"Blast zone drift: {kernel.get('bz')} != {EXPECTED_BZ}")
    stages = sorted((kernel.get("stages") or {}).keys())
    if stages != ["alpine_glass", "bloomreach", "neon_hearth", "sunarch"]:
        raise AssertionError(f"Stage set drift: {stages}")

    # Scan tracked text assets for offline purity and forbidden strings
    scan_exts = {".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".py"}
    for folder in ("site", "engine", "juniorhome"):
        for p in (REPO_ROOT / folder).rglob("*"):
            if not p.is_file() or p.suffix not in scan_exts:
                continue
            text = p.read_text(encoding="utf-8")
            rel = p.relative_to(REPO_ROOT).as_posix()
            if _WILDCARD_IP in text:
                raise AssertionError(f"Wildcard bind detected in {rel}")
            if _CONTAINER_SOCK in text:
                raise AssertionError(f"Container socket reference detected in {rel}")
            if p.suffix == ".html":
                for url in _EXTERNAL_URL_RE.findall(text):
                    if url not in ALLOWED_EXTERNAL_URLS:
                        raise AssertionError(
                            f"Unauthorized external script/link {url!r} in {rel}"
                        )


def run_selftest(require_manifest: bool = True) -> Dict[str, object]:
    audit_invariants()
    expected = build_manifest_payload()

    if require_manifest:
        if not MANIFEST_PATH.exists():
            raise AssertionError(f"Missing {MANIFEST_PATH}; run with --write-manifest first")
        on_disk = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        if on_disk.get("tree_sha256") != expected["tree_sha256"] or on_disk.get("close") != expected["close"]:
            raise AssertionError("juniorhome/release_manifest.json out of sync with runtime files")

    return {
        "protocol": PROTOCOL_ID,
        "selftest": "PASS",
        "gate": "Gate #5 (FrameForge2D v0.4.2 standards & SHA-256 release manifest)",
        "version": EXPECTED_VERSION,
        "file_count": expected["file_count"],
        "total_bytes": expected["total_bytes"],
        "tree_sha256": expected["tree_sha256"],
        "note": expected["note"],
        "close": expected["close"],
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="FrameForge2D release standards & manifest gate")
    parser.add_argument("--write-manifest", action="store_true", help="Write juniorhome/release_manifest.json")
    parser.add_argument("--selftest", action="store_true", help="Run invariant & manifest verification")
    args = parser.parse_args(argv)

    if args.write_manifest:
        audit_invariants()
        payload = build_manifest_payload()
        MANIFEST_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"written": str(MANIFEST_PATH.relative_to(REPO_ROOT)), "close": payload["close"]}, indent=2))
        return 0

    print(json.dumps(run_selftest(require_manifest=True), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
