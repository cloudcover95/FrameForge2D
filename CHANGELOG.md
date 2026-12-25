# Changelog — FrameForge 2D

All notable changes to `cloudcover95/FrameForge2D` are documented in this file.

## [0.4.2] - 2026-12-19

### Added
- Unified complete playable itch.io HTML5 Canvas runtime under `site/` (`js/adapter.js`, `js/kernel.json`, `css/app.css`, `index.html`, `stages.html`, `roster.html`, `host.html`, `manifest.webmanifest`, `thumb.jpg`, and 4 original `.mp3` tracks).
- Added zero-multiply ternary simulation verification in `engine/trit_tick_2d.py` (`--selftest`) and AST/runtime verifier `tools/selftest_kernel.mjs` (`0` static/runtime `*` ops in `simTickTrit` across 7 season IDs/aliases x 600 frames).
- Added `docs/TRIT_CONTRACT.md` formalizing 2D <-> UE5 `scale_knockback: false` and 2-bit `I2_S` `[8, 16]` CPU intent parity.
- Added `tools/pack_itch_zip.py` for reproducible itch.io archive packaging (`_itch_extract/FrameForge2D-itch-patched.zip`).
- Added `Makefile` (`make gate`, `make manifest`, `make pack`, `make serve`), `tools/audit_standards.py`, deterministic SHA-256 `juniorhome/release_manifest.json`, `SECURITY.md`, and `.editorconfig`.

### Fixed
- Fixed `?elev=1` white-screen bug by enforcing unconditional stage clear, vertical `camY` follow + full-height season sky/parallax rendering across all 4 seasons (`Bloomreach`, `Alpine Glass`, `Sunarch`, `Neon Hearth`), and `#120e14` diagnostic canvas fallback on init errors.
- Fixed `?elev=1` moving-car boarding collision (`collideTrit` selects highest supporting surface `bestP.y` and `rideLifts` carries grounded fighters cleanly above `y > 60`).
- Restored `startMatch` export in `site/js/net.js` and aligned `juniorhome/app.json` (`v0.4.2`, `127.0.0.1:8765`).
