"""Swept AABB collision for 2D platform-fighter hitboxes (pure stdlib).

sweep(a, b, vel) returns (t, nx, ny): time of first contact in [0, 1] for box `a`
moving by `vel` over one frame against static box `b`, plus the contact normal.
Returns None when there is no hit. Boxes are (x, y, w, h) with (x, y) the min corner.
"""
from __future__ import annotations

from typing import Optional, Tuple

Box = Tuple[float, float, float, float]


def sweep(a: Box, b: Box, vel: Tuple[float, float]) -> Optional[Tuple[float, float, float]]:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    vx, vy = vel
    inf = float("inf")
    if vx > 0:
        x_in, x_out = bx - (ax + aw), (bx + bw) - ax
    else:
        x_in, x_out = (bx + bw) - ax, bx - (ax + aw)
    if vy > 0:
        y_in, y_out = by - (ay + ah), (by + bh) - ay
    else:
        y_in, y_out = (by + bh) - ay, by - (ay + ah)
    if vx == 0:
        tx_in, tx_out = (-inf, inf) if (ax < bx + bw and ax + aw > bx) else (inf, -inf)
    else:
        tx_in, tx_out = x_in / vx, x_out / vx
    if vy == 0:
        ty_in, ty_out = (-inf, inf) if (ay < by + bh and ay + ah > by) else (inf, -inf)
    else:
        ty_in, ty_out = y_in / vy, y_out / vy
    t_in, t_out = max(tx_in, ty_in), min(tx_out, ty_out)
    if t_in > t_out or t_in > 1.0 or t_out < 0.0 or (tx_in < 0 and ty_in < 0):
        return None
    if tx_in > ty_in:
        return (max(t_in, 0.0), -1.0 if vx > 0 else 1.0, 0.0)
    return (max(t_in, 0.0), 0.0, -1.0 if vy > 0 else 1.0)


def _self_check() -> None:
    a = (0.0, 0.0, 1.0, 1.0)
    b = (3.0, 0.0, 1.0, 1.0)
    t, nx, ny = sweep(a, b, (4.0, 0.0))
    assert abs(t - 0.5) < 1e-9 and (nx, ny) == (-1.0, 0.0)
    assert sweep(a, b, (1.0, 0.0)) is None
    assert sweep(a, b, (-4.0, 0.0)) is None
    t, nx, ny = sweep((0.0, 5.0, 1.0, 1.0), (0.0, 0.0, 1.0, 1.0), (0.0, -8.0))
    assert abs(t - 0.5) < 1e-9 and (nx, ny) == (0.0, 1.0)
    assert sweep(a, (3.0, 5.0, 1.0, 1.0), (4.0, 0.0)) is None


if __name__ == "__main__":
    _self_check()
    print("swept_aabb_2d self-check OK")
