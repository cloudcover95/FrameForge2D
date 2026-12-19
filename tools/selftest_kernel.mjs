#!/usr/bin/env node
/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 JuniorCloud LLC and FrameForge contributors.
 * Deterministic headless verification of FrameForge2D:
 *   1. Static zero-multiply AST/token check across the trit=true simulation hot path.
 *   2. 600-frame headless execution across all 4 seasons (normal + elev=1&trit=1).
 *   3. Verification of unconditional canvas clear, vertical elevator camera tracking,
 *      scale_knockback=false, ternary stick quantization, and dark diagnostic fallback.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");

const adapterSrc = fs.readFileSync(path.join(SITE, "js", "adapter.js"), "utf8");
const extrasSrc = fs.readFileSync(path.join(SITE, "js", "extras.js"), "utf8");
const bitnetSrc = fs.readFileSync(path.join(SITE, "sidecars", "bitnetCloud.js"), "utf8");
const kernelJson = JSON.parse(fs.readFileSync(path.join(SITE, "js", "kernel.json"), "utf8"));
const seasonsJson = JSON.parse(fs.readFileSync(path.join(SITE, "data", "seasons.json"), "utf8"));

function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, "``");
}

// 1. Static check: zero '*' operators inside BEGIN_TRIT_ZERO_MUL_HOT_PATH .. END_TRIT_ZERO_MUL_HOT_PATH
const beginMarker = "/* === BEGIN_TRIT_ZERO_MUL_HOT_PATH === */";
const endMarker = "/* === END_TRIT_ZERO_MUL_HOT_PATH === */";
const bIdx = adapterSrc.indexOf(beginMarker);
const eIdx = adapterSrc.indexOf(endMarker);
assert(bIdx !== -1 && eIdx > bIdx, "Missing trit hot-path markers in adapter.js");
const tritHotRegion = stripCommentsAndStrings(adapterSrc.slice(bIdx + beginMarker.length, eIdx));
const mulMatches = tritHotRegion.match(/\*/g) || [];
assert.equal(
  mulMatches.length,
  0,
  `Expected 0 '*' operators in adapter.js trit hot path, found ${mulMatches.length}`
);

// Also verify bitnetCloud.js and extras.js have 0 '*' operators anywhere in executable code
const bitnetClean = stripCommentsAndStrings(bitnetSrc).replace(/\bexport\s+/g, "");
assert.equal((bitnetClean.match(/\*/g) || []).length, 0, "Expected 0 '*' operators in bitnetCloud.js");
const extrasClean = stripCommentsAndStrings(extrasSrc);
assert.equal((extrasClean.match(/\*/g) || []).length, 0, "Expected 0 '*' operators in extras.js");

// Import bitnetCloud.js module directly to unit-test exports
const BitNet = await import(path.join(SITE, "sidecars", "bitnetCloud.js"));
assert.equal(BitNet.trit(-0.8), -1);
assert.equal(BitNet.trit(0.05), 0);
assert.equal(BitNet.trit(0.45), 1);
const merged = BitNet.mergeIntent({ x: 0.7 }, { lx: 0.65, ly: -0.9, scale_knockback: true });
assert.equal(merged.trit, true);
assert.equal(merged.scale_knockback, false);
assert.equal(merged.cpu_intent.scale_knockback, false);
assert.equal(merged.x, 1);
assert.equal(merged.y, -1);

// 2. Headless Canvas2D + DOM harness across all 4 seasons and aliases
function makeHarness(queryString, failKernelFetch = false) {
  const ops = {
    fullClears: 0,
    fillRects: [],
    texts: [],
  };
  const gradStub = { addColorStop() {} };
  const ctxStub = {
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineJoin: "round",
    lineCap: "round",
    globalAlpha: 1,
    font: "12px monospace",
    save() {},
    restore() {},
    setTransform() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    createLinearGradient() { return gradStub; },
    createRadialGradient() { return gradStub; },
    fillRect(x, y, w, h) {
      if (x === 0 && y === 0 && w >= 960 && h >= 540) ops.fullClears += 1;
      ops.fillRects.push([x, y, w, h, this.fillStyle]);
    },
    strokeRect() {},
    fillText(txt) { ops.texts.push(String(txt)); },
  };

  const els = new Map();
  function getEl(id) {
    if (!els.has(id)) {
      els.set(id, {
        id,
        width: 960,
        height: 540,
        value: "default",
        checked: false,
        textContent: "",
        classList: {
          _set: new Set(),
          add(c) { this._set.add(c); },
          remove(c) { this._set.delete(c); },
          toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
          contains(c) { return this._set.has(c); },
        },
        addEventListener() {},
        setPointerCapture() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 120 }; },
        querySelector() { return { textContent: "" }; },
        focus() {},
        getContext(kind) { return kind === "2d" ? ctxStub : null; },
      });
    }
    return els.get(id);
  }

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Uint8Array,
    Float32Array,
    Promise,
    URLSearchParams,
    FFBitNet: BitNet,
    performance: { now: () => 16.67 },
    localStorage: { getItem: () => null, setItem: () => {} },
    navigator: { getGamepads: () => [] },
    location: { search: queryString, pathname: "/play.html", href: "http://127.0.0.1:8000/play.html" + queryString, replace() {} },
    matchMedia: () => ({ matches: false }),
    Audio: class { play() { return Promise.resolve(); } },
    addEventListener() {},
    requestAnimationFrame() {},
    fetch: async (url) => {
      if (url.includes("kernel.json")) {
        if (failKernelFetch) return { ok: false, status: 500, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => structuredClone(kernelJson) };
      }
      if (url.includes("seasons.json")) {
        return { ok: true, status: 200, json: async () => structuredClone(seasonsJson) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
    document: {
      readyState: "complete",
      hidden: false,
      body: getEl("body"),
      getElementById: (id) => getEl(id),
      querySelectorAll: () => [],
      addEventListener() {},
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return { sandbox, ops, getEl };
}

async function flushMicrotasks() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

const SEASONS = ["bloomreach", "alpine_glass", "sunarch", "neon_hearth", "emberfall", "hearth", "alpine"];

for (const stage of SEASONS) {
  // Test Elevator + Trit + Items + Ultimates mode across every season and alias
  const query = `?stage=${stage}&elev=1&trit=1&mode=cpu&n=4&locals=1&fill=1&items=1&ult=1&diff=normal`;
  const { sandbox, ops, getEl } = makeHarness(query);
  vm.createContext(sandbox);
  vm.runInContext(extrasSrc, sandbox);
  await vm.runInContext(adapterSrc, sandbox);

  assert(sandbox.FFKernel, `FFKernel failed to initialize for stage=${stage}: lastError=${sandbox.FF_TRIT_PROBE && sandbox.FF_TRIT_PROBE.lastError}`);
  const KRN = sandbox.FFKernel;
  assert.equal(KRN.PROBE.lastError, null, `Unexpected boot error on ${stage}: ${KRN.PROBE.lastError}`);
  assert.equal(KRN.PROBE.tritMode, true);
  assert.equal(KRN.PROBE.elevMode, true);
  assert.equal(KRN.PROBE.scale_knockback, false);
  assert(ops.fullClears >= 2, `Expected unconditional canvas clear on boot for ${stage}`);

  // Start match: Phase A (260 frames) verifies boarding elevator car from main floor y=0 -> y>65 without CPU knockoff,
  // Phase B (340 frames) unleashes 4-fighter CPU+items+ultimates combat in the elevated shaft!
  KRN.startFight();
  const car = KRN.plats.find((p) => p.lift);
  assert(car, "Elevator car platform missing when elev=1");
  car.y = -2;
  car._dir = 1;
  KRN.P[0].x = 0;
  KRN.P[0].y = 0;
  KRN.P[0].grounded = true;
  // Temporarily hold CPUs far apart on main floor during Phase A boarding check
  for (let ci = 1; ci < KRN.P.length; ci++) {
    KRN.P[ci].star = 0;
    KRN.P[ci].hitlag = 260;
  }

  let maxCamY = 0;
  let maxCarY = car.y;
  let maxP1RideY = 0;
  for (let f = 0; f < 600; f++) {
    KRN.simTick();
    if ((f & 15) === 0) KRN.draw();
    const cy = KRN.getCamY();
    if (cy > maxCamY) maxCamY = cy;
    if (car.y > maxCarY) maxCarY = car.y;
    if (f < 260 && KRN.P[0].y > maxP1RideY) maxP1RideY = KRN.P[0].y;
    for (const pair of KRN.PROBE.last_inputs) {
      assert([-1, 0, 1].includes(pair[0]), `Non-trit lx=${pair[0]}`);
      assert([-1, 0, 1].includes(pair[1]), `Non-trit ly=${pair[1]}`);
    }
  }

  assert.equal(KRN.PROBE.hot_path_multiplies, 0, `Hot-path multiplies must be 0 on ${stage}`);
  assert.equal(KRN.PROBE.scale_knockback, false, `scale_knockback must remain false on ${stage}`);
  assert(KRN.PROBE.skipped_zeros > 1000, `Expected skip-zero counter > 1000, got ${KRN.PROBE.skipped_zeros}`);
  assert(maxCarY > 100, `Expected elevator car to climb above y=100, got ${maxCarY}`);
  assert(maxP1RideY > 60, `Expected P1 boarding from main floor y=0 to ride car above y=60, got ${maxP1RideY}`);
  assert(maxCamY > 35, `Expected elevated camera to follow climb > 35, got ${maxCamY}`);
  assert.equal(KRN.PROBE.lastError, null, `Render/tick error during 600f run on ${stage}: ${KRN.PROBE.lastError}`);
  assert(getEl("hud2").textContent.includes("trit(0-mul)"), "HUD missing trit(0-mul) indicator");
}

// 3. Verify fail-visible dark diagnostic fallback when kernel.json fails
{
  const { sandbox, ops } = makeHarness("?stage=bloomreach&elev=1", true);
  vm.createContext(sandbox);
  vm.runInContext(extrasSrc, sandbox);
  await vm.runInContext(adapterSrc, sandbox);
  assert(sandbox.FF_TRIT_PROBE.lastError && sandbox.FF_TRIT_PROBE.lastError.includes("500"));
  assert(
    ops.texts.some((t) => t.includes("STAGE DIAGNOSTIC FALLBACK")),
    "Diagnostic fallback banner was not drawn to canvas on initialization failure"
  );
  assert(
    ops.fillRects.some((r) => r[4] === "#120e14"),
    "Diagnostic fallback did not paint dark #120e14 canvas background"
  );
}

console.log(
  JSON.stringify({
    selftest: "PASS",
    seasons_tested: SEASONS.length,
    frames_per_season: 600,
    static_trit_hotpath_multiplies: 0,
    runtime_hotpath_multiplies: 0,
    scale_knockback: false,
    diagnostic_fallback: "VERIFIED",
  })
);
