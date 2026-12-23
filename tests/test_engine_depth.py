"""Pure-Python depth unit tests for FrameForge2D engine modules (no JS).

Protocol: goldend-osai-omega/1
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine import hitstop_2d, knockback_decay_2d, trit_tick_2d  # noqa: E402


class FrameForge2DEngineDepthTests(unittest.TestCase):
    def test_trit_tick_selftest_and_determinism(self):
        r1 = trit_tick_2d.selftest()
        r2 = trit_tick_2d.selftest()
        self.assertIsInstance(r1, dict)
        self.assertEqual(r1, r2)

    def test_policy_pack_and_matvec_8x16(self):
        rows = [[((r + c) % 3) - 1 for c in range(16)] for r in range(8)]
        packed = trit_tick_2d.pack_policy_8x16(rows)
        self.assertEqual(len(packed), 32)
        feat = [1 if i % 2 == 0 else -1 for i in range(16)]
        out1, _ = trit_tick_2d.trit_matvec_8x16(packed, feat)
        out2, _ = trit_tick_2d.trit_matvec_8x16(packed, feat)
        self.assertEqual(len(out1), 8)
        self.assertEqual(out1, out2)

    def test_knockback_decay_and_wall_bounce(self):
        vx, vy = knockback_decay_2d.launch_vector(10.0, 45.0)
        pts = knockback_decay_2d.simulate(vx, vy, decay=0.51, wall_x=50.0, max_frames=200)
        self.assertGreater(len(pts), 2)
        for x, _y in pts:
            self.assertLessEqual(abs(x), 50.0 + 1e-6)
        with self.assertRaises(ValueError):
            knockback_decay_2d.simulate(5.0, 0.0, decay=1.5)

    def test_hitstop_bounds_and_countdown(self):
        self.assertEqual(hitstop_2d.hitstop_frames(0.0, base=2), 2)
        self.assertEqual(hitstop_2d.hitstop_frames(999.0, max_frames=20), 20)
        with self.assertRaises(ValueError):
            hitstop_2d.hitstop_frames(-1.0)
        hs = hitstop_2d.HitStop()
        hs.trigger(3)
        self.assertEqual(hs.remaining, 3)


if __name__ == "__main__":
    unittest.main()
