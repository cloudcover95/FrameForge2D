"""Knockback trajectory with per-frame decay and wall-bounce (pure stdlib, 2D)."""
from __future__ import annotations
import math


def launch_vector(speed: float, angle_deg: float) -> tuple[float, float]:
    a = math.radians(angle_deg)
    return speed * math.cos(a), speed * math.sin(a)


def simulate(vx: float, vy: float, decay: float = 0.51, gravity: float = 0.0,
             floor_x: float = 0.0, wall_x: float | None = None,
             bounce: float = 0.8, min_speed: float = 0.05,
             max_frames: int = 600) -> list[tuple[float, float]]:
    """Return per-frame positions starting at origin until speed < min_speed."""
    if not 0.0 <= decay <= 1.0:
        raise ValueError("decay must be in [0,1]")
    x = y = 0.0
    pts = [(x, y)]
    for _ in range(max_frames):
        x += vx
        y += vy
        if wall_x is not None and ((vx > 0 and x >= wall_x) or (vx < 0 and x <= -wall_x)):
            x = max(min(x, wall_x), -wall_x)
            vx = -vx * bounce
        pts.append((x, y))
        sp = math.hypot(vx, vy)
        if sp < min_speed:
            break
        vx *= decay ** 0.05
        vy = vy * decay ** 0.05 - gravity
    return pts


def total_distance(pts: list[tuple[float, float]]) -> float:
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def _selftest() -> None:
    vx, vy = launch_vector(10, 0)
    assert abs(vx - 10) < 1e-9 and abs(vy) < 1e-9
    pts = simulate(vx, vy)
    assert len(pts) > 2 and pts[-1][0] > 10
    xs = [p[0] for p in pts]
    assert all(b >= a for a, b in zip(xs, xs[1:]))
    w = simulate(10, 0, wall_x=30)
    assert max(p[0] for p in w) <= 30 + 1e-9
    try:
        simulate(1, 1, decay=2)
    except ValueError:
        pass
    else:
        raise AssertionError
    assert total_distance(pts) > 0


if __name__ == "__main__":
    _selftest()
    print("ok")
