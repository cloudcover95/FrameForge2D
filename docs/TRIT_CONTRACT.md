# FrameForge Trit-Pack & Knockback Contract (2D ↔ UE5)

SPDX-License-Identifier: MIT  
Copyright (c) 2026 JuniorCloud LLC and FrameForge contributors.

## 1. Canonical BitNet / Trit-Pack Invariants

When BitNet / Trit intent is active (`?trit=1`, `FFX.flags.trit === true`, or a guest payload merged via `site/sidecars/bitnetCloud.js` sets `trit: true`):

1. **Ternary Stick Quantization**:
   - Analog stick / directional axes pass through `trit(v, -0.2, 0.2)` and resolve strictly to `{-1, 0, +1}`.
   - Continuous intermediate float stick values are never reintroduced downstream in `adapter.js` or `extras.js`.

2. **BitNet Does Not Scale Knockback (`scale_knockback: false`)**:
   - BitNet scores **CPU intent logits only** (`role: "cpu_policy_logits_only"`, `ternary_packed_2bit` `[8, 16]`).
   - `mergeIntent()` forcibly rewrites any `guest.scale_knockback` flag to `false` and locks `out.scale_knockback = false`.
   - Under `trit=true`, knockback magnitude is deterministic and **never** multiplied by continuous float difficulty scalars (`0.62` / `1.12`), rage float scalars (`1.22`), or external AI policy weights. Both `FrameForge2D` (`adapter.js`, `engine/trit_tick_2d.py`) and `FrameForge` (UE5) share this exact boundary.

3. **Zero Multiplies in the `trit=true` Simulation Frame Tick**:
   - The `simTickTrit()` hot path (`BEGIN_TRIT_ZERO_MUL_HOT_PATH` .. `END_TRIT_ZERO_MUL_HOT_PATH` in `site/js/adapter.js`, `tritMatvec8x16` in `site/sidecars/bitnetCloud.js`, and `FFX.act` / `FFX.hitMul` in `site/js/extras.js`) executes **zero `*` multiplication operations**:
     - Policy inference uses 2-bit unpacked ternary weights (`00 -> 0`, `01 -> +1`, `10 -> -1`) with explicit skip-zero branches (`if (x === 0 || code === 0) continue`).
     - Grounded/air velocity integration, horizontal knockback decay, hitstop countdowns, swept platform/car collision, and elevator car stepping (`tritSpd = 0.25`) use skip-zero guards, bit-shifts (`>>`), additions/subtractions, and startup-precomputed launch angle tables (`LAUNCH_LUT`).

## 2. Four-Season Arena & Elevator Overlay Contract

- **Bloomreach**, **Alpine Glass** (`alpine`), **Sunarch** (`emberfall`), and **Neon Hearth** (`hearth`) share one legal floor (`id: "main", w: 168, h: 9`) and canonical horizontal/bottom blast envelope (`left: -232, right: 232, bottom: -128`).
- Elevator mode (`?elev=1`) operates strictly as an alternate platform + vertical camera overlay (`floors = [8, 28, 50, 74, 100, 128, 156]` + moving `car` lift, ceiling headroom `top: 236`) while preserving full-canvas clear, vertical parallax season backdrops, and a visible dark (`#120e14`) diagnostic fallback if stage initialization ever throws.

## 3. Control Plane & Verification Envelope

- Loopback bind only: `127.0.0.1` (`tools/serve_local.py`, `juniorhome/app.json` `watts_hint: 6`, `ue5_launch: false` below 80 W).
- Verification suite:
  - `python3 tools/check_json.py`
  - `python3 engine/trit_tick_2d.py --selftest`
  - `node tools/selftest_kernel.mjs`
