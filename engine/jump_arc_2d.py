"""Jump arc helpers for 2D platformers (FrameForge2D).

Derive gravity and initial jump velocity from designer-facing values
(apex height in px, time-to-apex in frames), plus a variable-height
jump-cut and a per-frame arc sampler. Pure Python, no I/O.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List, Tuple


@dataclass(frozen=True)
class JumpArc:
    gravity: float      # px / frame^2, positive = downward
    velocity: float     # initial vertical speed, px / frame (upward positive)
    apex_height: float
    apex_frames: float


def solve_arc(apex_height: float, apex_frames: float) -> JumpArc:
    """Solve g and v0 so the jump peaks at apex_height after apex_frames."""
    if apex_height <= 0 or apex_frames <= 0:
        raise ValueError("apex_height and apex_frames must be positive")
    g = 2.0 * apex_height / (apex_frames ** 2)
    v0 = 2.0 * apex_height / apex_frames
    return JumpArc(g, v0, apex_height, apex_frames)


def jump_cut_height(arc: JumpArc, release_frame: float, cut_factor: float = 0.5) -> float:
    """Peak height if the button is released at release_frame and upward
    velocity is multiplied by cut_factor (0..1). Releasing after apex has no effect."""
    if not 0.0 <= cut_factor <= 1.0:
        raise ValueError("cut_factor must be in [0, 1]")
    t = max(0.0, release_frame)
    if t >= arc.apex_frames:
        return arc.apex_height
    h = arc.velocity * t - 0.5 * arc.gravity * t * t
    v = (arc.velocity - arc.gravity * t) * cut_factor
    return h + v * v / (2.0 * arc.gravity)


def sample_arc(arc: JumpArc, frames: int) -> List[Tuple[int, float]]:
    """Per-frame (frame, height) samples using exact kinematics, clamped at 0."""
    out = []
    for f in range(max(0, frames) + 1):
        h = arc.velocity * f - 0.5 * arc.gravity * f * f
        out.append((f, max(0.0, h)))
    return out


def airtime_frames(arc: JumpArc) -> float:
    """Total frames from takeoff back to ground level (full-hold jump)."""
    return 2.0 * arc.apex_frames


def _self_check() -> None:
    arc = solve_arc(96.0, 24.0)
    peak = max(h for _, h in sample_arc(arc, 48))
    assert abs(peak - 96.0) < 1e-9, peak
    assert abs(sample_arc(arc, 48)[-1][1]) < 1e-9
    assert airtime_frames(arc) == 48.0
    assert jump_cut_height(arc, 30) == 96.0
    assert jump_cut_height(arc, 0, 0.5) == 24.0  # v halved -> quarter height
    mid = jump_cut_height(arc, 6, 0.5)
    assert 24.0 < mid < 96.0, mid
    for bad in ((0, 10), (10, 0)):
        try:
            solve_arc(*bad)
        except ValueError:
            pass
        else:
            raise AssertionError("expected ValueError")
    print("jump_arc_2d self-check OK")


if __name__ == "__main__":
    _self_check()
