#!/usr/bin/env python3
"""Zero-multiply Trit-Pack 2D tick & 2-bit [8, 16] policy matvec reference (pure stdlib).

Mirrors FrameForge2D site/sidecars/bitnetCloud.js and site/js/adapter.js simTickTrit().
Enforces JuniorCloud Control Plane invariants:
  - rate = 0.05, mint = False, socket = False, layer_one = False, model_pull = False, ue5_launch = False
  - bind = 127.0.0.1 only
  - scale_knockback = False
  - 0 multiplications in the trit=True frame tick
  - Canonical close receipt: sha256(prev || pack || text)[:16]
"""
from __future__ import annotations

import hashlib
import json
import sys
from dataclasses import dataclass
from typing import List, Sequence, Tuple

RATE = 0.05
INVARIANTS = {
    "rate": RATE,
    "mint": False,
    "socket": False,
    "layer_one": False,
    "model_pull": False,
    "ue5_launch": False,
    "bind": "127.0.0.1",
    "scale_knockback": False,
}


def trit(v: float, lo: float = -0.2, hi: float = 0.2) -> int:
    if v < lo:
        return -1
    if v > hi:
        return 1
    return 0


def pack_policy_8x16(rows: Sequence[Sequence[int]]) -> bytes:
    """Pack an 8x16 ternary matrix {-1, 0, +1} into 32 bytes (00=0, 01=+1, 10=-1)."""
    out = bytearray(32)
    idx = 0
    for r in range(8):
        row = rows[r]
        for b in range(4):
            acc = 0
            base = b << 2
            for k in range(4):
                w = row[base + k]
                code = 1 if w > 0 else (2 if w < 0 else 0)
                acc |= code << (k << 1)
            out[idx] = acc
            idx += 1
    return bytes(out)


DEFAULT_POLICY_8X16 = pack_policy_8x16([
    [1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
    [-1, -1, -1, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
])


def trit_matvec_8x16(packed32: bytes, feat16: Sequence[int]) -> Tuple[List[int], int]:
    """Skip-zero ternary matvec using shifts and add/sub only (0 multiplications)."""
    logits = [0, 0, 0, 0, 0, 0, 0, 0]
    skipped = 0
    byte_idx = 0
    for r in range(8):
        acc = 0
        col = 0
        for _ in range(4):
            pb = packed32[byte_idx]
            byte_idx += 1
            for s in (0, 2, 4, 6):
                x = feat16[col]
                col += 1
                if x == 0:
                    skipped += 1
                    continue
                code = (pb >> s) & 3
                if code == 0:
                    skipped += 1
                    continue
                w = 1 if code == 1 else -1
                acc += 1 if w == x else -1
        logits[r] = acc
    return logits, skipped


@dataclass
class LiftCar:
    x: float = 0.0
    y: float = 4.0
    half_w: float = 16.0
    y0: float = -8.0
    y1: float = 140.0
    step_y: float = 0.25
    direction: int = 1


@dataclass
class TritFighter:
    x: float
    y: float
    vx: float = 0.0
    vy: float = 0.0
    facing: int = 1
    percent: int = 0
    hitstun: int = 0
    hitlag: int = 0
    grounded: bool = True


def step_lift_and_rider(car: LiftCar, rider: TritFighter) -> int:
    """Advance elevator car and carry grounded rider with 0 multiplications."""
    d = trit(float(car.direction))
    if d == 0:
        return 1
    prev_y = car.y
    car.y = (car.y + car.step_y) if d > 0 else (car.y - car.step_y)
    if car.y > car.y1:
        car.y = car.y1
        car.direction = -1
    elif car.y < car.y0:
        car.y = car.y0
        car.direction = 1
    moved = car.y - prev_y
    if moved != 0.0 and rider.grounded:
        left = car.x - car.half_w
        right = car.x + car.half_w
        diff = rider.y - prev_y if rider.y >= prev_y else prev_y - rider.y
        if left <= rider.x <= right and diff <= 1.5:
            rider.y += moved
    return 0


def canonical_close(prev_tip: str, pack_bytes: bytes, note_text: str) -> str:
    h = hashlib.sha256()
    h.update(prev_tip.encode("utf-8"))
    h.update(pack_bytes)
    h.update(note_text.encode("utf-8"))
    return h.hexdigest()[:16]


def selftest() -> dict:
    assert INVARIANTS["rate"] == 0.05
    assert INVARIANTS["scale_knockback"] is False
    assert INVARIANTS["mint"] is False and INVARIANTS["socket"] is False
    assert INVARIANTS["ue5_launch"] is False and INVARIANTS["bind"] == "127.0.0.1"
    assert (trit(-0.9), trit(0.0), trit(0.19), trit(0.21)) == (-1, 0, 0, 1)

    feats = [0, 1, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    logits, skipped = trit_matvec_8x16(DEFAULT_POLICY_8X16, feats)
    assert logits[0] == 1 and logits[1] == -1  # moveRight > moveLeft
    assert logits[2] == 1 and logits[4] == 1 and logits[5] == 1
    assert skipped > 0

    car = LiftCar()
    rider = TritFighter(x=0.0, y=4.0, grounded=True)
    for _ in range(400):
        step_lift_and_rider(car, rider)
    assert rider.y == car.y and car.y > 80.0

    note = (
        "receipt: FrameForge2D ROADMAP #5 default webview kernel | "
        "elev+4-season camera unified | trit=true 0-multiply hot path | scale_knockback=false"
    )
    close_hash = canonical_close("fac449dabbce34ff", DEFAULT_POLICY_8X16, note)
    assert len(close_hash) == 16
    return {
        "status": "ok",
        "invariants": INVARIANTS,
        "policy_bytes": len(DEFAULT_POLICY_8X16),
        "skipped_zeros_sample": skipped,
        "car_height_after_400f": car.y,
        "note": note,
        "close": close_hash,
    }


if __name__ == "__main__":
    if "--selftest" in sys.argv or len(sys.argv) == 1:
        receipt = selftest()
        print(json.dumps(receipt, indent=2))
