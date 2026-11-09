"""Ground dash velocity curve for 2D platform fighters.

Pure-Python, dependency-free. Models a dash as an initial burst that decays
exponentially toward a run speed, and reports distance travelled per frame.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class DashCurve:
    burst_speed: float  # px/frame on frame 0
    run_speed: float    # px/frame asymptote
    decay: float        # 0 < decay < 1, per-frame retention of the excess

    def __post_init__(self) -> None:
        if not 0.0 < self.decay < 1.0:
            raise ValueError("decay must be in (0, 1)")
        if self.burst_speed < self.run_speed or self.run_speed < 0:
            raise ValueError("need burst_speed >= run_speed >= 0")

    def speed_at(self, frame: int) -> float:
        if frame < 0:
            raise ValueError("frame must be >= 0")
        excess = self.burst_speed - self.run_speed
        return self.run_speed + excess * (self.decay ** frame)

    def distance(self, frames: int) -> float:
        """Total distance over the first `frames` frames (closed form)."""
        if frames < 0:
            raise ValueError("frames must be >= 0")
        excess = self.burst_speed - self.run_speed
        geo = excess * (1.0 - self.decay ** frames) / (1.0 - self.decay)
        return self.run_speed * frames + geo

    def frames_to_settle(self, tolerance: float = 0.01) -> int:
        """First frame where speed is within `tolerance` of run_speed."""
        excess = self.burst_speed - self.run_speed
        if excess <= tolerance:
            return 0
        return math.ceil(math.log(tolerance / excess) / math.log(self.decay))

    def speeds(self, frames: int) -> List[float]:
        return [self.speed_at(i) for i in range(frames)]


def _self_check() -> None:
    c = DashCurve(burst_speed=10.0, run_speed=4.0, decay=0.8)
    assert c.speed_at(0) == 10.0
    assert abs(sum(c.speeds(30)) - c.distance(30)) < 1e-9
    n = c.frames_to_settle(0.01)
    assert abs(c.speed_at(n) - 4.0) <= 0.01 < abs(c.speed_at(n - 1) - 4.0)
    assert c.distance(0) == 0.0
    try:
        DashCurve(3.0, 4.0, 0.5)
    except ValueError:
        pass
    else:
        raise AssertionError("expected ValueError")


if __name__ == "__main__":
    _self_check()
    print("dash_curve_2d self-check ok")
