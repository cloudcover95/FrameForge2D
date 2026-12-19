/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 JuniorCloud LLC and FrameForge contributors.
 * BitNet scores CPU intent only. Local trit. No fetch in the frame tick.
 * Contract: stick axes in {-1, 0, +1}, scale_knockback = false, 0 multiplies in trit tick.
 * Not a Nintendo product.
 */

export const BITNET_CONTRACT = Object.freeze({
  format: "ternary_packed_2bit",
  dims: [8, 16],
  role: "cpu_policy_logits_only",
  scale_knockback: false,
  hot_path_multiplies: 0,
  rate: 0.05,
});

export function trit(v, lo = -0.2, hi = 0.2) {
  if (v < lo) return -1;
  if (v > hi) return 1;
  return 0;
}

export function quantizeStick(inp) {
  const src = inp || {};
  return {
    x: trit(src.x || 0),
    y: trit(src.y || 0),
    jump: !!src.jump,
    attack: !!src.attack,
    shield: !!src.shield,
    grab: !!src.grab,
    down: !!src.down,
    ult: !!src.ult,
    trit: true,
    scale_knockback: false,
  };
}

export function mergeIntent(base, guest) {
  const out = Object.assign({}, base || {});
  if (!guest) return out;
  if (guest.scale_knockback) {
    guest = Object.assign({}, guest, { scale_knockback: false });
  } else if (guest.scale_knockback !== false) {
    guest = Object.assign({}, guest, { scale_knockback: false });
  }
  out.cpu_intent = guest;
  if (guest.quant) out.quant = guest.quant;
  const pad = guest.pad || guest;
  const lx = trit(pad.lx != null ? pad.lx : (pad.x || 0));
  const ly = trit(pad.ly != null ? pad.ly : (pad.y || 0));
  out.lx = lx;
  out.ly = ly;
  out.x = lx;
  out.y = ly;
  if (pad.jump != null) out.jump = !!pad.jump;
  if (pad.attack != null) out.attack = !!pad.attack;
  if (pad.shield != null) out.shield = !!pad.shield;
  if (pad.grab != null) out.grab = !!pad.grab;
  if (pad.ult != null) out.ult = !!pad.ult;
  out.scale_knockback = false;
  out.trit = true;
  return out;
}

/* Pack an 8x16 matrix of ternary weights {-1, 0, +1} into 32 bytes (2 bits/trit).
 * Encoding: 0 -> 0b00, +1 -> 0b01, -1 -> 0b10. Runs once at module load.
 */
export function packPolicy8x16(rows) {
  const out = new Uint8Array(32);
  let byteIdx = 0;
  for (let r = 0; r < 8; r++) {
    const row = rows[r] || [];
    for (let b = 0; b < 4; b++) {
      let acc = 0;
      const baseCol = b << 2;
      for (let k = 0; k < 4; k++) {
        const w = row[baseCol + k] || 0;
        const code = w > 0 ? 1 : (w < 0 ? 2 : 0);
        acc |= (code << (k << 1));
      }
      out[byteIdx] = acc;
      byteIdx += 1;
    }
  }
  return out;
}

/* 8 policy rows over 16 ternary game-state features:
 * f0: recoverDirX, f1: chaseDirX, f2: microFaceX, f3: foeVertical,
 * f4: belowStage,  f5: canJumpClimb, f6: inCloseBurst, f7: foeThreatClose,
 * f8: grabWindow,  f9: elevCarDirX, f10..f15: reserved ternary channels.
 * Rows: [0]=moveRight, [1]=moveLeft, [2]=aimUp, [3]=aimDown, [4]=jump, [5]=attack, [6]=shield, [7]=grab
 */
export const DEFAULT_POLICY_8X16 = packPolicy8x16([
  [ 1,  1,  1,  0,  0,  0,  0,  0,  0,  1, 0, 0, 0, 0, 0, 0], // moveRight
  [-1, -1, -1,  0,  0,  0,  0,  0,  0, -1, 0, 0, 0, 0, 0, 0], // moveLeft
  [ 0,  0,  0,  1,  1,  0,  0,  0,  0,  0, 0, 0, 0, 0, 0, 0], // aimUp
  [ 0,  0,  0, -1,  0,  0,  0,  0,  0,  0, 0, 0, 0, 0, 0, 0], // aimDown
  [ 0,  0,  0,  0,  1,  1,  0,  0,  0,  0, 0, 0, 0, 0, 0, 0], // jump
  [ 0,  0,  0,  0, -1,  0,  1,  0,  0,  0, 0, 0, 0, 0, 0, 0], // attack
  [ 0,  0,  0,  0,  0,  0,  0,  1,  0,  0, 0, 0, 0, 0, 0, 0], // shield
  [ 0,  0,  0,  0,  0,  0,  0,  0,  1,  0, 0, 0, 0, 0, 0, 0], // grab
]);

/* Zero-multiply skip-zero 2-bit ternary matvec [8, 16]. */
export function tritMatvec8x16(packed32, feat16, out8) {
  const logits = out8 || [0, 0, 0, 0, 0, 0, 0, 0];
  let skipped = 0;
  let byteIdx = 0;
  for (let r = 0; r < 8; r++) {
    let acc = 0;
    let col = 0;
    for (let b = 0; b < 4; b++) {
      const packedByte = packed32[byteIdx];
      byteIdx += 1;
      for (let s = 0; s < 8; s += 2) {
        const x = feat16[col];
        col += 1;
        if (x === 0) {
          skipped += 1;
          continue;
        }
        const code = (packedByte >> s) & 3;
        if (code === 0) {
          skipped += 1;
          continue;
        }
        const w = code === 1 ? 1 : -1;
        acc += (w === x) ? 1 : -1;
      }
    }
    logits[r] = acc;
  }
  return { logits, skipped };
}

const api = {
  BITNET_CONTRACT,
  trit,
  quantizeStick,
  mergeIntent,
  packPolicy8x16,
  DEFAULT_POLICY_8X16,
  tritMatvec8x16,
};

if (typeof globalThis !== "undefined") {
  globalThis.FFBitNet = api;
}
