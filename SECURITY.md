# Security Policy — FrameForge 2D (`cloudcover95`)

## Runtime & Network Invariants
- **Strict Loopback Hosting:** Local preview servers (`tools/serve_local.py`, `make serve`, and `juniorhome/app.json`) bind strictly to `127.0.0.1`. Wildcard interface binds and container sockets are prohibited.
- **Self-Contained Offline Playability:** `site/` runs 100% offline with zero external UI frameworks or analytics beacons; only the pinned optional WebRTC party script (`peerjs@1.5.4` with `defer onerror="void 0"`) and isolated `pi.html` portal script are allowlisted.
- **Deterministic Ternary Policy Boundary:** `site/sidecars/bitnetCloud.js` scores 2-bit packed `[8, 16]` CPU intent logits only (`scale_knockback: false`, `0` runtime multiplications in `simTickTrit`).
- **Original Studio IP:** Roster (`Vesper`, `Quill`, `Relay`, `Forge`), stages (`Bloomreach`, `Alpine Glass`, `Sunarch`, `Neon Hearth`), and audio are original JuniorCloud LLC creations.

## Verification Gate
```bash
make gate
```

## Reporting Issues
Report security vulnerabilities privately via GitHub Security Advisories on `github.com/cloudcover95/FrameForge2D`.
