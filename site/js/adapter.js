/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 JuniorCloud LLC and FrameForge contributors.
 * FrameForge 2D adapter: toon fighters + 4 unified seasonal arenas + elevator overlay + Trit-Pack zero-multiply tick.
 * Rules payload: js/kernel.json + data/seasons.json. Not a Nintendo product.
 */
(async () => {
  const canvas = typeof document !== "undefined" ? document.getElementById("stage") : null;
  const hint = typeof document !== "undefined" ? document.getElementById("focusHint") : null;
  const ctx = canvas ? canvas.getContext("2d") : null;

  function drawDiagnosticFallback(err, meta) {
    if (!ctx || !canvas) return;
    try {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#120e14";
      ctx.fillRect(0, 0, canvas.width || 960, canvas.height || 540);
      ctx.strokeStyle = "#d86048";
      ctx.lineWidth = 3;
      ctx.strokeRect(16, 16, (canvas.width || 960) - 32, (canvas.height || 540) - 32);
      ctx.fillStyle = "#f0c868";
      ctx.font = "bold 18px monospace";
      ctx.fillText("FRAMEFORGE 2D — STAGE DIAGNOSTIC FALLBACK", 36, 56);
      ctx.fillStyle = "#e4d6a4";
      ctx.font = "13px monospace";
      const msg = String((err && (err.message || err)) || "Unknown initialization error").slice(0, 110);
      ctx.fillText("Error: " + msg, 36, 90);
      if (meta) ctx.fillText("Context: " + String(meta).slice(0, 110), 36, 116);
      ctx.fillStyle = "#9ab0a0";
      ctx.fillText("Press New or return to Menu to reload the arena.", 36, 152);
      ctx.restore();
    } catch (_) {}
  }

  // Paint an opaque dark frame immediately so canvas never flashes white during async boot.
  if (ctx && canvas) {
    ctx.fillStyle = "#14100a";
    ctx.fillRect(0, 0, canvas.width || 960, canvas.height || 540);
  }

  const PROBE = {
    tritMode: false,
    elevMode: false,
    stageId: "",
    scale_knockback: false,
    ticks: 0,
    hot_path_multiplies: 0,
    skipped_zeros: 0,
    camY: 0,
    last_inputs: [],
    lastError: null,
    contract: "BitNet scores CPU intent only; stick in {-1,0,+1}; scale_knockback=false; 0 multiplies in simTick when trit=true",
  };
  if (typeof window !== "undefined") window.FF_TRIT_PROBE = PROBE;

  try {
    if (!canvas || !ctx) {
      throw new Error("Missing #stage canvas or 2D rendering context");
    }

    // Ensure BitNet sidecar helpers exist even if loaded outside module context.
    if (typeof window !== "undefined" && !window.FFBitNet) {
      try {
        const mod = await import("../sidecars/bitnetCloud.js");
        if (mod && !window.FFBitNet) window.FFBitNet = mod;
      } catch (_) {}
    }
    const BitNet = (typeof window !== "undefined" && window.FFBitNet) || {
      trit(v, lo = -0.2, hi = 0.2) { return v < lo ? -1 : (v > hi ? 1 : 0); },
      quantizeStick(inp) {
        const s = inp || {};
        return {
          x: s.x < -0.2 ? -1 : (s.x > 0.2 ? 1 : 0),
          y: s.y < -0.2 ? -1 : (s.y > 0.2 ? 1 : 0),
          jump: !!s.jump, attack: !!s.attack, shield: !!s.shield,
          grab: !!s.grab, down: !!s.down, ult: !!s.ult,
          trit: true, scale_knockback: false,
        };
      },
      mergeIntent(base, guest) {
        const out = Object.assign({}, base || {});
        if (!guest) return out;
        guest = Object.assign({}, guest, { scale_knockback: false });
        out.cpu_intent = guest;
        const pad = guest.pad || guest;
        const rx = pad.lx != null ? pad.lx : (pad.x || 0);
        const ry = pad.ly != null ? pad.ly : (pad.y || 0);
        out.lx = rx < -0.2 ? -1 : (rx > 0.2 ? 1 : 0);
        out.ly = ry < -0.2 ? -1 : (ry > 0.2 ? 1 : 0);
        out.x = out.lx; out.y = out.ly;
        out.scale_knockback = false; out.trit = true;
        return out;
      },
      DEFAULT_POLICY_8X16: new Uint8Array(32),
      tritMatvec8x16(_p, feat16, out8) {
        const l = out8 || [0, 0, 0, 0, 0, 0, 0, 0];
        l[0] = (feat16[0] > 0 || feat16[1] > 0 || feat16[2] > 0 || feat16[9] > 0) ? 1 : 0;
        l[1] = (feat16[0] < 0 || feat16[1] < 0 || feat16[2] < 0 || feat16[9] < 0) ? 1 : 0;
        l[2] = (feat16[3] > 0 || feat16[4] > 0) ? 1 : 0;
        l[3] = feat16[3] < 0 ? 1 : 0;
        l[4] = (feat16[4] > 0 || feat16[5] > 0) ? 1 : 0;
        l[5] = (feat16[6] > 0 && feat16[4] <= 0) ? 1 : 0;
        l[6] = feat16[7] > 0 ? 1 : 0;
        l[7] = feat16[8] > 0 ? 1 : 0;
        return { logits: l, skipped: 0 };
      },
    };

    const kResp = await fetch("js/kernel.json");
    if (!kResp.ok) throw new Error("Failed to load js/kernel.json (" + kResp.status + ")");
    const K = await kResp.json();

    let seasonsCfg = null;
    try {
      const sResp = await fetch("data/seasons.json");
      if (sResp.ok) seasonsCfg = await sResp.json();
    } catch (_) {}

    const STAGE_ALIASES = Object.assign(
      {
        alpine: "alpine_glass",
        alpine_glass: "alpine_glass",
        hearth: "neon_hearth",
        neon_hearth: "neon_hearth",
        emberfall: "sunarch",
        sunarch: "sunarch",
        bloomreach: "bloomreach",
      },
      (seasonsCfg && seasonsCfg.aliases) || {}
    );

    const q = new URLSearchParams(location.search);
    const p1id = q.get("p1") || "vesper";
    const p2id = q.get("p2") || "quill";
    const p3id = q.get("p3") || "relay";
    const p4id = q.get("p4") || "forge";
    const ROSTER_IDS = [p1id, p2id, p3id, p4id];
    const rawStageId = (q.get("stage") || "alpine_glass").toLowerCase();
    const stageId = STAGE_ALIASES[rawStageId] || (K.stages[rawStageId] ? rawStageId : "alpine_glass");
    const roomQ = (q.get("room") || "").toUpperCase();
    const wantHost = q.get("host") === "1";
    const mode = q.get("mode") || (roomQ ? "party" : "cpu");
    const arenaN = Math.max(2, Math.min(4, parseInt(q.get("n") || "2", 10) || 2));
    const startStocks = Math.max(1, Math.min(7, parseInt(q.get("stocks") || "4", 10) || 4));
    const localsN = Math.max(1, Math.min(4, parseInt(q.get("locals") || (mode === "local" ? "2" : "1"), 10) || 1));
    const fillCpu = q.get("fill") !== "0";
    const diff = (q.get("diff") || "easy").toLowerCase();
    const latch = { x: 0, y: 0, t: 0 };
    const useItems = q.get("items") === "1";
    const elev = q.get("elev") === "1" || !!(window.FFX && FFX.flags && FFX.flags.elev);
    let tritMode = q.get("trit") === "1" || !!(window.FFX && FFX.flags && FFX.flags.trit);
    if (window.FFX && FFX.flags) {
      FFX.flags.elev = elev;
      FFX.flags.trit = tritMode;
    }

    PROBE.tritMode = tritMode;
    PROBE.elevMode = elev;
    PROBE.stageId = stageId;
    PROBE.scale_knockback = false;

    const ITEMS = [];
    const SHOTS = [];
    const STARS = [];
    const SNARES = [];
    const KIT = ["bloom", "dusk", "slag", "ashbat", "prism", "core", "snare"];
    const ITEM_COL = { bloom: "#e44", dusk: "#fd6", slag: "#9ab", ashbat: "#c80", prism: "#c7f", core: "#f63", snare: "#3a8" };
    let lastMoveName = "";
    let lastCoach = tritMode
      ? "Trit-Pack active: stick in {-1,0,+1}, scale_knockback=false, 0 hot-path multiplies."
      : "ATK + stick up/down/side changes the move. Grab twice to throw.";
    let running = false;
    const coarse = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);

    const BGM = {
      bloomreach: "audio/the_seasonal_forge.mp3",
      alpine_glass: "audio/gold_on_the_stone.mp3",
      neon_hearth: "audio/forge_your_frame.mp3",
      sunarch: "audio/temper_the_year.mp3",
    };
    let bgm = null;
    function playBgm() {
      const src = BGM[stageId] || BGM.alpine_glass;
      try {
        if (!bgm && typeof Audio !== "undefined") {
          bgm = new Audio(src);
          bgm.loop = true;
          bgm.volume = 0.42;
        }
        if (bgm && bgm.play) bgm.play().catch(() => {});
      } catch (_) {}
    }

    const TIPS = {
      jab: "Jab — tap ATK with the stick idle",
      ftilt: "Forward tilt — stick sideways + ATK",
      utilt: "Up tilt — stick up + ATK on the ground",
      dtilt: "Down tilt — stick down + ATK on the ground",
      fair: "Forward air — sideways + ATK in the air",
      uair: "Up air — stick up + ATK in the air",
      dair: "Down air — stick down + ATK in the air",
      fthrow: "Forward throw — grab connects, then stick forward or ATK",
      bthrow: "Back throw — grab, then stick behind you",
      uthrow: "Up throw — grab, then stick up",
      dthrow: "Down throw — grab, then stick down",
      dashatk: "Dash attack — run + ATK (extras)",
    };
    function noteMove(id, extra) {
      lastMoveName = id;
      lastCoach = (TIPS[id] || id) + (extra ? " · " + extra : "");
    }

    const keys = Object.create(null);
    const touch = { x: 0, y: 0, jump: false, attack: false, shield: false, grab: false, down: false, ult: false, stickId: null };
    const held = Object.create(null);
    const edge = Object.create(null);

    let armed = false;
    function arm() {
      armed = true;
      try { canvas.focus(); } catch (_) {}
      if (hint) {
        hint.textContent = "P1 WASD JKL · P2 arrows ,./ · pads · gamepads"
          + (elev ? " · Elevator" : "")
          + (tritMode ? " · Trit" : "");
      }
    }
    function startFight() {
      arm();
      if (running) return;
      running = true;
      const gate = document.getElementById("gate");
      if (gate) gate.classList.add("hidden");
      playBgm();
    }
    canvas.addEventListener("pointerdown", () => {
      if (coarse && !running) return;
      startFight();
    });

    const CB = {
      default: { vesper: "#d8c070", quill: "#6a8c5a", relay: "#c070c8", forge: "#70d0e0" },
      deutan: { vesper: "#e8c84a", quill: "#3a6ad8", relay: "#e07020", forge: "#f2f2f2" },
      protan: { vesper: "#e8d060", quill: "#2a70d0", relay: "#d06018", forge: "#eeeeee" },
      high: { vesper: "#ffe14a", quill: "#4ad2ff", relay: "#ff4ad2", forge: "#ffffff" },
    };
    let cbMode = "default";
    function skin(id) { return (CB[cbMode] || CB.default)[id] || "#c4b48a"; }
    function applyAccess() {
      const lefty = document.getElementById("optLefty");
      const cb = document.getElementById("optCb");
      if (document.body && document.body.classList) {
        document.body.classList.toggle("lefty", !!(lefty && lefty.checked));
      }
      cbMode = (cb && cb.value) || "default";
      try {
        localStorage.setItem("ff_lefty", lefty && lefty.checked ? "1" : "0");
        localStorage.setItem("ff_cb", cbMode);
      } catch (_) {}
    }
    try {
      if (localStorage.getItem("ff_lefty") === "1") {
        const el = document.getElementById("optLefty");
        if (el) el.checked = true;
      }
      const saved = localStorage.getItem("ff_cb");
      if (saved && document.getElementById("optCb")) document.getElementById("optCb").value = saved;
    } catch (_) {}
    applyAccess();

    const btnGo = document.getElementById("btnGo");
    if (btnGo) btnGo.addEventListener("click", (e) => { e.preventDefault(); applyAccess(); startFight(); });
    const optLefty = document.getElementById("optLefty");
    const optCb = document.getElementById("optCb");
    if (optLefty) optLefty.addEventListener("change", applyAccess);
    if (optCb) optCb.addEventListener("change", applyAccess);
    if (!coarse) {
      const g = document.getElementById("gate");
      const sp = g && g.querySelector ? g.querySelector("span") : null;
      if (sp) sp.textContent = "Click the arena or Start";
    }
    addEventListener("gamepadconnected", arm);

    addEventListener("keydown", (e) => {
      if (!armed) arm();
      const k = (e.key || "").toLowerCase();
      keys[k] = true;
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
    });
    addEventListener("keyup", (e) => { keys[(e.key || "").toLowerCase()] = false; });

    function paintPad(id, on) {
      const el = document.getElementById(id);
      if (el && el.classList) el.classList.toggle("lit", on);
    }
    function resetTouch() {
      touch.x = touch.y = 0;
      touch.jump = touch.attack = touch.shield = touch.grab = touch.down = touch.ult = false;
      touch.stickId = null;
      for (const k of Object.keys(held)) delete held[k];
      if (document.querySelectorAll) {
        document.querySelectorAll("#btns button, #bumpers button, #stick").forEach((n) => n.classList.remove("lit"));
      }
    }
    document.addEventListener("visibilitychange", () => { if (document.hidden) resetTouch(); });

    function bindPad(id, field) {
      const el = document.getElementById(id);
      if (!el) return;
      const down = (ev) => {
        if (ev.pointerType === "mouse" && ev.button !== 0) return;
        ev.preventDefault(); ev.stopPropagation();
        if (!coarse) startFight();
        else if (!running) return;
        held[ev.pointerId] = field;
        touch[field] = true;
        paintPad(id, true);
        try { el.setPointerCapture(ev.pointerId); } catch (_) {}
      };
      const up = (ev) => {
        if (held[ev.pointerId] !== field) return;
        ev.preventDefault();
        delete held[ev.pointerId];
        touch[field] = false;
        paintPad(id, false);
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    }
    bindPad("btnJump", "jump");
    bindPad("btnAtk", "attack");
    bindPad("btnSh", "shield");
    bindPad("btnGrab", "grab");
    bindPad("btnDown", "down");
    bindPad("btnLB", "shield");
    bindPad("btnRB", "grab");
    bindPad("btnUlt", "ult");
    bindPad("btnAtk2", "attack");

    const stick = document.getElementById("stick");
    if (stick) {
      const readStick = (ev) => {
        const r = stick.getBoundingClientRect();
        let nx = ((ev.clientX - r.left) / (r.width || 1)) * 2 - 1;
        let ny = ((ev.clientY - r.top) / (r.height || 1)) * 2 - 1;
        nx = Math.max(-1, Math.min(1, nx));
        ny = Math.max(-1, Math.min(1, -ny));
        if (Math.hypot(nx, ny) < 0.2) { nx = 0; ny = 0; }
        touch.x = nx; touch.y = ny;
      };
      stick.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType === "mouse" && ev.button !== 0) return;
        ev.preventDefault(); ev.stopPropagation();
        if (!coarse) startFight();
        else if (!running) return;
        touch.stickId = ev.pointerId;
        held[ev.pointerId] = "stick";
        readStick(ev);
        paintPad("stick", true);
        try { stick.setPointerCapture(ev.pointerId); } catch (_) {}
      });
      stick.addEventListener("pointermove", (ev) => {
        if (touch.stickId !== ev.pointerId) return;
        ev.preventDefault();
        readStick(ev);
      });
      const endStick = (ev) => {
        if (touch.stickId !== ev.pointerId) return;
        ev.preventDefault();
        touch.stickId = null; touch.x = 0; touch.y = 0;
        delete held[ev.pointerId];
        paintPad("stick", false);
      };
      stick.addEventListener("pointerup", endStick);
      stick.addEventListener("pointercancel", endStick);
      stick.addEventListener("lostpointercapture", endStick);
      addEventListener("pointerup", (ev) => {
        if (touch.stickId === ev.pointerId) endStick(ev);
      });
    }

    // Precompute zero-multiply fighter & launch tables at startup (outside frame tick).
    const FIGHTER_TRIT = Object.create(null);
    for (const fid of Object.keys(K.fighters)) {
      const f0 = K.fighters[fid];
      FIGHTER_TRIT[fid] = {
        id: f0.id,
        name: f0.name,
        color: f0.color,
        weight: f0.weight,
        weightShift: Math.max(0, (f0.weight - 75) >> 2),
        grav: f0.grav,
        gravVesperUlt: f0.grav * 0.12,
        fall: f0.fall,
        walk: f0.walk,
        dash: f0.dash,
        air: f0.air,
        airRecover: f0.air * 1.35,
        jump: f0.jump,
        dj: f0.dj,
        jumps: f0.jumps,
      };
    }

    const LAUNCH_ANGLES = [0, 40, 44, 45, 50, 70, 80, 90, 135, 270];
    const LAUNCH_LUT = Object.create(null);
    for (const ang of LAUNCH_ANGLES) {
      const rad = (ang * Math.PI) / 180;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      const rowVx = new Float32Array(256);
      const rowVy = new Float32Array(256);
      for (let k = 0; k < 256; k++) {
        const spd = k * 0.03;
        rowVx[k] = spd * ca;
        rowVy[k] = spd * sa;
      }
      LAUNCH_LUT[ang] = { vx: rowVx, vy: rowVy };
    }

    const mk = (id, x, f) => {
      const a = K.fighters[id] || K.fighters.vesper;
      return {
        id: a.id, x, y: 0, facing: f, vx: 0, vy: 0, percent: 0, stocks: startStocks, grounded: true,
        jumps: 0, hitstun: 0, hitlag: 0, dead: false, action: "wait", af: 0, stale: [],
        shielding: false, grab: -1, grabbed: -1, grabTimer: 0, name: a.name, color: a.color,
        held: null, star: 0, heavy: 0, swings: 0,
        koPts: 0, deathStreak: 0, lastHitBy: -1, ultReady: false, ultT: 0, atkTap: 0,
        ledge: null, ledgeLock: 0, jsquat: 0, dropThru: 0, dodgeCd: 0, bumpCd: 0,
        trit: tritMode,
      };
    };

    const SPAWN = [[-50, 1], [50, -1], [-18, 1], [18, -1]];
    const P = [];
    let netOn = false;
    let mySlot = 0;

    function roleOf(i) {
      if (i < localsN) return "local";
      if (netOn && window.FFNet && FFNet.host && FFNet.remote[i] && FFNet.n > i) return "net";
      if (fillCpu || mode === "cpu") return "cpu";
      return "idle";
    }
    function rebuild(ids, n) {
      P.length = 0;
      const list = ids || [p1id, p2id, "relay", "forge"];
      for (let i = 0; i < n; i++) {
        const id = list[i] || "vesper";
        P.push(mk(id, SPAWN[i][0], SPAWN[i][1]));
      }
    }
    rebuild(ROSTER_IDS, arenaN);

    function packF(f) {
      return [f.id, f.x, f.y, f.facing, f.percent, f.stocks, f.action, f.dead ? 1 : 0, f.shielding ? 1 : 0];
    }
    function applyPack(rows) {
      if (!rows) return;
      if (P.length !== rows.length) rebuild(rows.map((r) => r[0]), rows.length);
      rows.forEach((r, i) => {
        const f = P[i]; if (!f) return;
        f.id = r[0]; f.x = r[1]; f.y = r[2]; f.facing = r[3];
        f.percent = r[4]; f.stocks = r[5]; f.action = r[6];
        f.dead = !!r[7]; f.shielding = !!r[8];
        const a = K.fighters[f.id]; if (a) { f.name = a.name; f.color = a.color; }
      });
    }

    // Unify shared legal floor + alternate platform overlay (normal side platforms vs elevator shaft + car).
    const basePlats = (K.platforms || []).filter((p) => (elev ? p.id === "main" : true)).map((p) => Object.assign({}, p));
    const extraList = (window.FFX && FFX.extraPlats) ? FFX.extraPlats().map((p) => Object.assign({}, p)) : [];
    const plats = basePlats.concat(extraList);
    for (const p of plats) {
      p.halfW = p.w * 0.5;
      p.left = p.x - p.halfW;
      p.right = p.x + p.halfW;
    }
    const mainPlat = plats.find((p) => p.id === "main") || plats[0];
    const liftCar = plats.find((p) => p.lift) || null;

    // Unified canonical blast zones from seasons.json / kernel.json, with vertical ceiling headroom for elevator top floor (y=156).
    const lockBlast = (seasonsCfg && seasonsCfg.lock && seasonsCfg.lock.blast) || K.bz || { left: -232, right: 232, top: 212, bottom: -128 };
    const BZ = {
      left: lockBlast.left,
      right: lockBlast.right,
      top: elev ? Math.max(lockBlast.top, 236) : lockBlast.top,
      bottom: lockBlast.bottom,
    };

    let camY = 0;
    const UNIT = K.unit, OX = K.w / 2, OY = 360;
    const STALE = [1, 0.91, 0.86, 0.81, 0.76, 0.71, 0.66, 0.61, 0.56, 0.51];
    const attr = (f) => K.fighters[f.id];
    const st = K.stages[stageId] || K.stages.alpine_glass || Object.values(K.stages)[0];
    let frame = 0;

    const MAPS = [
      { l: "a", r: "d", u: "w", d: "s", atk: "j", sh: "k", gr: "l", touch: true },
      { l: "arrowleft", r: "arrowright", u: "arrowup", d: "arrowdown", atk: ",", sh: ".", gr: "/" },
      { l: "f", r: "h", u: "t", d: "g", atk: "y", sh: "u", gr: "i" },
      { l: "4", r: "6", u: "8", d: "5", atk: "7", sh: "9", gr: "1" },
    ];

    /* === BEGIN_TRIT_ZERO_MUL_HOT_PATH === */
    const CPU_OFF47 = [0, 47, 94, 141];
    const CPU_OFF13 = [0, 13, 26, 39];
    const CPU_OFF19 = [0, 19, 38, 57];
    const cpuFeat16 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const cpuLogits8 = [0, 0, 0, 0, 0, 0, 0, 0];
    let itemSpawnCountdown = 90;
    let itemSpawnXCursor = 30;
    let itemKindCursor = 0;

    function absVal(v) {
      return v < 0 ? -v : v;
    }

    function riseBtn(name, isHeld) {
      const prev = edge[name];
      edge[name] = isHeld;
      return isHeld && !prev;
    }

    function readMap(m, slot) {
      const kx = (keys[m.r] ? 1 : 0) + (keys[m.l] ? -1 : 0);
      const ky = (keys[m.u] ? 1 : 0) + (keys[m.d] ? -1 : 0);
      let x = kx, y = ky;
      let jump = riseBtn("jump" + slot, !!keys[m.u]);
      let attack = !!keys[m.atk], shield = !!keys[m.sh], grab = riseBtn("grab" + slot, !!keys[m.gr]);
      let down = !!keys[m.d];
      if (m.touch) {
        const keyMove = kx !== 0 || ky !== 0;
        x = keyMove ? kx : touch.x;
        y = keys[m.d] ? -1 : (touch.down ? -1 : (keyMove ? ky : touch.y));
        down = down || touch.down;
        const tMag = absVal(touch.x) + absVal(touch.y);
        if (tMag > 0.4) {
          latch.x = touch.x; latch.y = touch.y; latch.t = 20;
        } else if (latch.t > 0) {
          latch.t -= 1;
        }
        const stickUp = touch.y > 0.42;
        jump = riseBtn("jump" + slot, !!keys[m.u] || touch.jump || (stickUp && !touch.attack && !touch.down));
        attack = attack || touch.attack;
        shield = shield || touch.shield;
        grab = riseBtn("grab" + slot, !!keys[m.gr] || touch.grab);
        if (attack && (absVal(x) + absVal(y)) < 0.3 && latch.t > 0) {
          x = latch.x; y = latch.y;
        }
        if (attack) {
          if (touch.jump || y > 0.22) y = y > 0.85 ? y : 0.85;
          if (touch.down || y < -0.22) y = y < -0.85 ? y : -0.85;
        }
      }
      const ult = riseBtn("ult" + slot, !!(keys["o"] && m.touch) || touch.ult);
      return { x, y, jump, attack, shield, grab, down, ult };
    }

    function readPad(slot) {
      const list = (typeof navigator !== "undefined" && navigator.getGamepads) ? navigator.getGamepads() : [];
      const g = list && list[slot];
      if (!g) return null;
      const ax = g.axes[0] || 0, ay = -(g.axes[1] || 0);
      const dx = (g.buttons[15] && g.buttons[15].pressed ? 1 : 0) - (g.buttons[14] && g.buttons[14].pressed ? 1 : 0);
      const dy = (g.buttons[12] && g.buttons[12].pressed ? 1 : 0) - (g.buttons[13] && g.buttons[13].pressed ? 1 : 0);
      const x = absVal(ax) > 0.22 ? ax : dx;
      const y = absVal(ay) > 0.22 ? ay : dy;
      const a = !!(g.buttons[0] && g.buttons[0].pressed);
      const b = !!(g.buttons[1] && g.buttons[1].pressed);
      const xbtn = !!(g.buttons[2] && g.buttons[2].pressed);
      const ybtn = !!(g.buttons[3] && g.buttons[3].pressed);
      const lb = !!(g.buttons[4] && g.buttons[4].pressed);
      const rb = !!(g.buttons[5] && g.buttons[5].pressed);
      const lt = !!(g.buttons[6] && g.buttons[6].pressed);
      const rt = !!(g.buttons[7] && g.buttons[7].pressed);
      return {
        x, y,
        jump: riseBtn("padJump" + slot, a || ybtn || ay > 0.48),
        attack: xbtn || b,
        shield: rb || rt,
        grab: riseBtn("padGrab" + slot, lb || lt),
        down: ay < -0.55 || (g.buttons[13] && g.buttons[13].pressed),
        ult: riseBtn("padUlt" + slot, !!(g.buttons[9] && g.buttons[9].pressed)),
      };
    }

    function mergeInp(a, b) {
      if (!b) return a;
      return {
        x: absVal(b.x) > absVal(a.x) ? b.x : a.x,
        y: absVal(b.y) > absVal(a.y) ? b.y : a.y,
        jump: a.jump || b.jump,
        attack: a.attack || b.attack,
        shield: a.shield || b.shield,
        grab: a.grab || b.grab,
        down: !!(a.down || b.down),
        ult: a.ult || b.ult,
      };
    }

    function pickMove(f, input) {
      if (f.held === "ashbat") {
        lastMoveName = "ashbat";
        return { dmg: 18, ang: 361, bkb: 82, kbg: 78, start: 6, end: 10 };
      }
      const M = K.moves;
      const up = input.y > 0.22, dn = input.y < -0.22, sd = absVal(input.x) > 0.28;
      if (f.grounded) {
        if (up) { noteMove("utilt"); return M.utilt || M.jab; }
        if (dn) { noteMove("dtilt"); return M.dtilt || M.jab; }
        if (sd) { noteMove("ftilt"); return M.ftilt || M.jab; }
        noteMove("jab"); return M.jab;
      }
      if (up) { noteMove("uair"); return M.uair || M.fair; }
      if (dn) { noteMove("dair"); return M.dair || M.fair; }
      noteMove("fair"); return M.fair;
    }

    function bumpJump(f) {
      if (f.dead || f.grounded) return;
      f.bumpCd = (f.bumpCd || 0) > 0 ? f.bumpCd - 1 : 0;
      if (f.bumpCd) return;
      for (const o of P) {
        if (o === f || o.dead) continue;
        if (absVal(o.x - f.x) < 10 && absVal(o.y - f.y) < 14) {
          f.jumps = 0;
          f.bumpCd = 18;
          if (f.vy < 0) f.vy = f.vy > 0.4 ? f.vy : 0.4;
          break;
        }
      }
    }

    function collideTrit(f, prevY) {
      if (f.dropThru > 0) f.dropThru -= 1;
      if (f.vy > 0.2) { f.grounded = false; return; }
      const topSweep = prevY != null && prevY > f.y ? (prevY + 1) : (f.y + 3);
      let bestP = null;
      for (const p of plats) {
        if (f.dropThru > 0 && p.solid === false) continue;
        const hiY = (p.y + 3) > topSweep ? (p.y + 3) : topSweep;
        if (f.x >= p.left && f.x <= p.right && f.y <= hiY && f.y >= (p.y - 6) && (prevY == null || prevY >= p.y - 5)) {
          if (bestP === null || p.y > bestP.y) bestP = p;
        }
      }
      if (bestP !== null) {
        f.y = bestP.y;
        f.vy = 0;
        f.grounded = true;
        f.jumps = 0;
        return;
      }
      f.grounded = false;
    }

    function rideLiftsTrit() {
      for (const p of plats) {
        if (!p.lift) continue;
        const dir = BitNet.trit(p._dir == null ? 1 : p._dir);
        if (dir === 0) {
          PROBE.skipped_zeros += 1;
          continue;
        }
        const prevY = p.y;
        const delta = p.tritSpd || 0.25;
        p.y = dir > 0 ? (p.y + delta) : (p.y - delta);
        if (p.y > p.y1) { p.y = p.y1; p._dir = -1; }
        else if (p.y < p.y0) { p.y = p.y0; p._dir = 1; }
        else { p._dir = dir; }
        const moved = p.y - prevY;
        if (moved !== 0) {
          for (const f of P) {
            if (f.dead) continue;
            if (f.x < p.left || f.x > p.right) continue;
            if (moved > 0 && prevY <= (f.y + 1.5) && p.y >= (f.y - 1.5) && f.vy <= 0.2) {
              f.y = p.y;
              if (f.vy < 0) f.vy = 0;
              f.grounded = true;
              f.jumps = 0;
            } else if (moved < 0 && f.grounded && absVal(f.y - prevY) <= 1.5) {
              f.y += moved;
            }
          }
        }
      }
    }

    function followCamTrit() {
      if (!elev) { camY = 0; PROBE.camY = 0; return; }
      let focusY = null;
      let highestY = -999;
      for (let i = 0; i < P.length; i++) {
        const f = P[i];
        if (f.dead) continue;
        if (f.y > highestY) highestY = f.y;
        if (i < localsN && focusY === null) focusY = f.y;
      }
      if (focusY === null) {
        if (highestY === -999) return;
        focusY = highestY;
      } else if (highestY > focusY + 36 && highestY - focusY < 110) {
        focusY = (focusY + highestY) >> 1;
      }
      let targetInt = (focusY | 0) - 22;
      if (targetInt < -48) targetInt = -48;
      if (targetInt > 176) targetInt = 176;
      const curInt = camY | 0;
      const diffY = targetInt - curInt;
      if (diffY === 0) {
        PROBE.skipped_zeros += 1;
        PROBE.camY = camY;
        return;
      }
      const stepCam = diffY > 0
        ? ((diffY >> 3) > 0 ? (diffY >> 3) : 1)
        : ((diffY >> 3) < 0 ? (diffY >> 3) : -1);
      camY = curInt + stepCam;
      PROBE.camY = camY;
    }

    function cpuBrainTrit(i) {
      const me = P[i];
      let foe = null;
      let foe2 = null;
      let bestD = 999999;
      let secondD = 999999;
      for (let j = 0; j < P.length; j++) {
        if (j === i || P[j].dead) continue;
        const cand = P[j];
        const dist = absVal(cand.x - me.x) + absVal(cand.y - me.y);
        if (dist < bestD) {
          secondD = bestD; foe2 = foe;
          bestD = dist; foe = cand;
        } else if (dist < secondD) {
          secondD = dist; foe2 = cand;
        }
      }
      if (!foe) return BitNet.quantizeStick({ x: 0, y: 0 });
      const off47 = CPU_OFF47[i & 3];
      if (((frame + off47) % 180) < 50 && foe2) foe = foe2;

      const dx = foe.x - me.x;
      const dy = foe.y - me.y;
      const adx = absVal(dx);
      const ady = absVal(dy);
      const recover = absVal(me.x) > 78 || me.y < -10;
      const range = diff === "easy" ? 20 : (diff === "hard" ? 18 : 19);
      const close = adx < range && ady < 16;
      const period = diff === "easy" ? 42 : (diff === "hard" ? 22 : 30);
      const burstW = diff === "easy" ? 10 : (diff === "hard" ? 12 : 11);
      const burst = ((frame + CPU_OFF13[i & 3]) % period) < burstW;
      const grabPulse = ((frame + CPU_OFF19[i & 3]) % 90) < 4;

      for (let k = 0; k < 16; k++) cpuFeat16[k] = 0;
      cpuFeat16[0] = recover ? (me.x > 0 ? -1 : 1) : 0;
      cpuFeat16[1] = (!recover && adx > 10) ? (dx > 0 ? 1 : -1) : 0;
      cpuFeat16[2] = (!recover && adx <= 10) ? ((dx > 0 || (dx === 0 && me.facing >= 0)) ? 1 : -1) : 0;
      cpuFeat16[3] = dy > 12 ? 1 : (dy < -10 ? -1 : 0);
      cpuFeat16[4] = (me.y < -8 || (!me.grounded && me.vy < -0.4 && me.y < 4)) ? 1 : 0;
      cpuFeat16[5] = ((dy > 8 || (elev && dy > 18)) && me.jumps < 2) ? 1 : 0;
      cpuFeat16[6] = (!recover && close && burst) ? 1 : 0;
      cpuFeat16[7] = (diff !== "easy" && close && foe.action === "attack") ? 1 : 0;
      cpuFeat16[8] = (!recover && close && me.grounded && grabPulse) ? 1 : 0;
      if (elev && !recover && dy > 22 && liftCar) {
        const cdx = liftCar.x - me.x;
        cpuFeat16[9] = cdx > 8 ? 1 : (cdx < -8 ? -1 : 0);
      }

      const res = BitNet.tritMatvec8x16(BitNet.DEFAULT_POLICY_8X16, cpuFeat16, cpuLogits8);
      PROBE.skipped_zeros += res.skipped;
      const L = res.logits;
      const lx = L[0] > L[1] ? 1 : (L[1] > L[0] ? -1 : 0);
      const ly = L[2] > L[3] ? 1 : (L[3] > L[2] ? -1 : 0);

      // Pass scale_knockback:true in raw guest payload to exercise mergeIntent locking it to false.
      const merged = BitNet.mergeIntent({}, {
        lx,
        ly,
        jump: L[4] > 0,
        attack: L[5] > 0,
        shield: L[6] > 0,
        grab: L[7] > 0,
        scale_knockback: true,
        quant: "ternary_packed_2bit",
      });
      return merged;
    }

    function inpTrit(i) {
      const role = roleOf(i);
      if (role === "local") return BitNet.quantizeStick(mergeInp(readMap(MAPS[i] || MAPS[0], i), readPad(i)));
      if (role === "net") return BitNet.quantizeStick((window.FFNet && FFNet.remote[i]) || {});
      if (role === "cpu") return cpuBrainTrit(i);
      return BitNet.quantizeStick({});
    }

    function hitTrit(atk, vic, mv) {
      if (vic.star > 0) return;
      if (vic.shielding) {
        vic.x += vic.x >= atk.x ? 2 : -2;
        return;
      }
      let dmg = (mv.dmg | 0) - (atk.stale.length >> 1);
      if (dmg < 1) dmg = 1;
      if (vic.ultT > 0 && vic.id === "forge") {
        dmg = dmg > 1 ? (dmg >> 1) : 1;
      }
      vic.percent += dmg;
      vic.lastHitBy = P.indexOf(atk);

      // BitNet / Trit contract: scale_knockback is strictly false (no rage/CPU float scaling).
      const fv = FIGHTER_TRIT[vic.id] || FIGHTER_TRIT.vesper;
      const pctInt = vic.percent > 300 ? 300 : (vic.percent < 0 ? 0 : (vic.percent | 0));
      let kInt = (mv.bkb | 0) + (pctInt >> 1) + ((mv.kbg | 0) >> 2) + (dmg >> 1) - fv.weightShift;
      if (vic.heavy > 0) kInt = (kInt >> 1) + (kInt >> 3);
      if (kInt < 4) kInt = 4;
      if (kInt > 255) kInt = 255;

      const ang = mv.ang === 361 ? (vic.grounded && kInt < 32 ? 0 : 44) : mv.ang;
      const lut = LAUNCH_LUT[ang] || LAUNCH_LUT[44];
      const vxMag = lut.vx[kInt];
      const vyVal = lut.vy[kInt];

      if (vic.grounded && ang === 0) {
        vic.vx = atk.facing >= 0 ? vxMag : -vxMag;
        vic.vy = 0;
      } else {
        vic.vx = atk.facing >= 0 ? vxMag : -vxMag;
        vic.vy = vyVal;
        vic.grounded = false;
      }
      vic.hitstun = (kInt >> 1) - (kInt >> 3);
      const freeze = ((dmg >> 2) + 3) > 20 ? 20 : ((dmg >> 2) + 3);
      vic.hitlag = freeze;
      atk.hitlag = freeze;
      vic.action = "damage_fly";
      atk.stale.unshift(mv.dmg);
      if (atk.stale.length > 9) atk.stale.pop();
    }

    function stepFighterTrit(f, input, slotIdx) {
      if (f.dead) return;
      f.trit = true;
      const FT = FIGHTER_TRIT[f.id] || FIGHTER_TRIT.vesper;
      const tx = BitNet.trit(input.x || 0);
      const ty = BitNet.trit(input.y || 0);

      const useUlt = !!(window.FFX && FFX.flags && FFX.flags.ult);
      if (useUlt && input.ult && f.ultReady && f.ultT <= 0) {
        f.ultT = 200;
        f.ultReady = false;
        f.koPts = 0;
        f.artifact = f.id === "vesper" ? "pinion" : (f.id === "quill" ? "star-cache" : (f.id === "relay" ? "live-wire" : "core-legs"));
        noteMove("ult", f.name + " · " + f.artifact);
      }
      if (f.ultT > 0) {
        f.ultT -= 1;
        if (f.id === "relay") {
          for (const o of P) {
            if (o === f || o.dead) continue;
            const adx = absVal(o.x - f.x), ady = absVal(o.y - f.y);
            if (adx < 22 && ady < 22 && (adx + ady) < 31) {
              o.percent += 0.08;
              o.lastHitBy = slotIdx;
            }
          }
        }
        if (f.id === "quill" && input.attack) {
          f.atkTap = (f.atkTap || 0) + 1;
          if (f.atkTap === 2) {
            STARS.push({
              x: f.x + (f.facing >= 0 ? 8 : -8),
              y: f.y + 8,
              vx: f.facing >= 0 ? 3.25 : -3.25,
              vy: 0,
              life: 40,
              owner: slotIdx,
            });
            f.atkTap = 0;
            noteMove("stars", "Quill double-tap ATK — stars fly");
          }
        } else if (!input.attack) {
          f.atkTap = 0;
        }
      }
      if (f.star > 0) f.star -= 1;
      if (f.heavy > 0) f.heavy -= 1;
      if (f.hitlag > 0) { f.hitlag -= 1; return; }

      if (f.grabbed >= 0) {
        const h = P[f.grabbed];
        if (!h || h.grab < 0) { f.grabbed = -1; return; }
        f.x = h.x + (h.facing >= 0 ? 6 : -6);
        f.y = h.y + 2;
        f.vx = 0; f.vy = 0;
        return;
      }
      if (f.grab >= 0) {
        f.vx = 0; f.grabTimer -= 1;
        const vic = P[f.grab];
        const throwNow = input.grab || input.attack || tx !== 0 || ty !== 0;
        if (throwNow || f.grabTimer <= 0) {
          if (throwNow && vic && !vic.dead) {
            const backHeld = f.facing >= 0 ? (tx < 0) : (tx > 0);
            const id = ty > 0 ? "uthrow" : (ty < 0 ? "dthrow" : (backHeld ? "bthrow" : "fthrow"));
            noteMove(id, f.name + " throw");
            const ang = id === "uthrow" ? 90 : (id === "dthrow" ? 50 : (id === "bthrow" ? 135 : 45));
            hitTrit(f, vic, { dmg: 7, ang, bkb: 50, kbg: 40 });
          }
          if (vic) vic.grabbed = -1;
          f.grab = -1; f.grabTimer = 0; f.action = "wait";
        }
        return;
      }
      if (f.hitstun > 0) {
        f.hitstun -= 1;
        if (f.vx === 0) PROBE.skipped_zeros += 1;
        else if (f.vx > 0.0625) f.vx -= 0.0625;
        else if (f.vx < -0.0625) f.vx += 0.0625;
        else f.vx = 0;
        f.vy -= FT.grav;
        if (f.vy < -FT.fall) f.vy = -FT.fall;
        const prevY = f.y;
        f.x += f.vx; f.y += f.vy;
        collideTrit(f, prevY);
        return;
      }
      if (f.ledge && mainPlat) {
        f.vx = 0; f.vy = 0; f.grounded = false; f.jumps = 0;
        if (f.ledge === "L") { f.x = mainPlat.left - 3; f.y = mainPlat.y + 2; f.facing = 1; }
        else { f.x = mainPlat.right + 3; f.y = mainPlat.y + 2; f.facing = -1; }
        if (input.jump) {
          f.ledge = null; f.ledgeLock = 18;
          f.x += f.facing >= 0 ? 10 : -10;
          f.y = mainPlat.y; f.grounded = true;
        } else if (input.attack) {
          f.ledge = null; f.ledgeLock = 18;
          f.x += f.facing >= 0 ? 8 : -8;
          f.y = mainPlat.y + 2;
          f.action = "attack"; f.af = 0; f.move = K.moves.ftilt || K.moves.jab;
        } else if (input.down || ty < 0 || (tx !== 0 && ((tx > 0 ? 1 : -1) !== f.facing))) {
          f.ledge = null; f.ledgeLock = 22; f.vy = -0.4;
        }
        return;
      }
      if (f.ledgeLock > 0) f.ledgeLock -= 1;

      if (f.grounded) {
        f.vy = 0;
        f.shielding = !!(input.shield && !input.attack);
        if (tx === 0) {
          f.vx = 0;
          PROBE.skipped_zeros += 1;
        } else {
          f.vx = tx > 0 ? FT.dash : -FT.dash;
          f.facing = tx;
        }
        if (f.jsquat > 0) {
          f.jsquat -= 1;
          if (input.grab || input.attack) {
            f.jsquat = 0;
            noteMove(input.grab ? "jc-grab" : "jc-atk", "Jump cancel");
          } else if (f.jsquat === 0) {
            f.grounded = false; f.vy = FT.jump; f.jumps = 1;
          }
          if (f.jsquat > 0) {
            const py = f.y;
            if (f.vx !== 0) f.x += f.vx;
            collideTrit(f, py);
            return;
          }
        } else if (input.jump && !input.attack && !input.grab) {
          f.jsquat = 3;
        }
      } else {
        const grav = (f.ultT > 0 && f.id === "vesper") ? FT.gravVesperUlt : FT.grav;
        f.vy -= grav;
        if (f.vy < -FT.fall) f.vy = -FT.fall;
        if (f.ultT > 0 && f.id === "vesper") {
          f.jumps = 0;
          if (input.jump || ty > 0) f.vy = f.vy > 1.4 ? f.vy : 1.4;
        }
        const airCap = absVal(f.x) > 84 ? FT.airRecover : FT.air;
        if (tx === 0) {
          PROBE.skipped_zeros += 1;
        } else {
          f.vx += tx > 0 ? 0.125 : -0.125;
          if (f.vx > airCap) f.vx = airCap;
          else if (f.vx < -airCap) f.vx = -airCap;
        }
        const flickUp = !input.attack && riseBtn("airUp" + slotIdx, ty > 0);
        if (!input.attack && (input.jump || flickUp) && f.jumps < FT.jumps) {
          f.vy = FT.dj;
          f.jumps += 1;
        }
      }

      const prevY = f.y;
      if (f.vx !== 0) f.x += f.vx; else PROBE.skipped_zeros += 1;
      if (f.vy !== 0) f.y += f.vy; else PROBE.skipped_zeros += 1;
      collideTrit(f, prevY);

      if (!f.grounded && !f.dead && f.ledgeLock <= 0 && f.grab < 0 && f.grabbed < 0 && mainPlat) {
        const nearY = f.y > (mainPlat.y - 6) && f.y < (mainPlat.y + 16);
        const tap = input.grab || input.jump || ty > 0;
        if (nearY && tap && f.vy < 1.1) {
          if (f.x < mainPlat.left && f.x > (mainPlat.left - 12)) { f.ledge = "L"; f.vx = 0; f.vy = 0; }
          if (f.x > mainPlat.right && f.x < (mainPlat.right + 12)) { f.ledge = "R"; f.vx = 0; f.vy = 0; }
        }
      }

      bumpJump(f);
      if (window.FFX && FFX.act) FFX.act(f, { x: tx, y: ty, jump: input.jump, attack: input.attack, shield: input.shield, grab: input.grab, down: input.down }, P, { note: (n) => { lastMoveName = n; } });

      if (input.attack && f.action !== "attack") {
        f.action = "attack"; f.af = 0; f.move = pickMove(f, { x: tx, y: ty }); f.clip = [];
        if (f.held === "prism") {
          SHOTS.push({
            x: f.x + (f.facing >= 0 ? 10 : -10),
            y: f.y + 10,
            vx: f.facing >= 0 ? 4.25 : -4.25,
            vy: 0,
            life: 36,
            kind: "prism",
            owner: slotIdx,
          });
          f.held = null;
          lastMoveName = "prism";
        }
      }
      if (f.action === "attack") {
        f.af += 1;
        const mv = f.move || (f.grounded ? K.moves.jab : K.moves.fair);
        if (f.af >= mv.start && f.af <= mv.end) {
          for (const vic of P) {
            if (vic === f || vic.dead) continue;
            const relX = f.facing >= 0 ? (vic.x - f.x) : (f.x - vic.x);
            if (relX > 0 && relX < 16 && absVal(vic.y - f.y) < 12) {
              if (!f.clip) f.clip = [];
              if (f.clip.indexOf(vic) >= 0) continue;
              f.clip.push(vic);
              hitTrit(f, vic, mv);
            }
          }
        }
        if (f.af > (mv.fa || 20)) {
          f.action = "wait";
          if (f.held === "ashbat") {
            f.swings = (f.swings || 2) - 1;
            if (f.swings <= 0) f.held = null;
          }
        }
      }
      if (input.grab && f.grounded && f.grab < 0 && f.action !== "attack") {
        let got = false;
        for (let vi = 0; vi < P.length; vi++) {
          const vic = P[vi];
          if (vic === f || vic.dead || vic.grabbed >= 0) continue;
          const relX = f.facing >= 0 ? (vic.x - f.x) : (f.x - vic.x);
          if (relX > 0 && relX < 12 && absVal(vic.y - f.y) < 10) {
            f.grab = vi; f.grabTimer = 60; vic.grabbed = slotIdx; vic.shielding = false; got = true;
            break;
          }
        }
        if (!got && f.held) {
          SHOTS.push({
            x: f.x + (f.facing >= 0 ? 8 : -8),
            y: f.y + 8,
            vx: f.facing >= 0 ? 3.5 : -3.5,
            vy: 1.5,
            life: f.held === "core" ? 70 : 40,
            kind: f.held,
            owner: slotIdx,
          });
          f.held = null; f.swings = 0;
        }
      }
    }

    function giveItem(f, kind) {
      if (kind === "bloom") f.percent = (f.percent - 28) > 0 ? (f.percent - 28) : 0;
      else if (kind === "dusk") { f.star = 90; f.hitstun = 0; }
      else if (kind === "slag") f.heavy = 180;
      else if (kind === "snare") SNARES.push({ x: f.x, y: f.y, life: 240 });
      else if (kind === "ashbat") { f.held = "ashbat"; f.swings = 2; }
      else if (kind === "prism" || kind === "core") f.held = kind;
    }

    function boomTrit(x, y, owner) {
      const mv = { dmg: 22, ang: 70, bkb: 70, kbg: 90, start: 0, end: 1 };
      for (const vic of P) {
        if (vic.dead) continue;
        const adx = absVal(vic.x - x), ady = absVal(vic.y - y);
        if (adx < 28 && ady < 28 && (adx + ady) < 39) hitTrit(P[owner] || vic, vic, mv);
      }
    }

    function stepItemsTrit() {
      itemSpawnCountdown -= 1;
      if (itemSpawnCountdown <= 0) {
        itemSpawnCountdown = 200;
        itemSpawnXCursor += 17;
        if (itemSpawnXCursor >= 121) itemSpawnXCursor -= 121;
        itemKindCursor += 1;
        if (itemKindCursor >= KIT.length) itemKindCursor = 0;
        if (ITEMS.length < 3) {
          ITEMS.push({ x: itemSpawnXCursor - 60, y: 22, vy: 0, kind: KIT[itemKindCursor], life: 480 });
        }
      }
      for (let i = ITEMS.length - 1; i >= 0; i--) {
        const it = ITEMS[i];
        it.vy -= 0.25; it.y += it.vy;
        if (it.y < 0) { it.y = 0; it.vy = 0; }
        it.life = (it.life || 480) - 1;
        if (it.life <= 0) { ITEMS.splice(i, 1); continue; }
        for (const f of P) {
          if (f.dead || absVal(f.x - it.x) > 10 || absVal(f.y - it.y) > 12) continue;
          giveItem(f, it.kind);
          ITEMS.splice(i, 1);
          break;
        }
      }
      for (let i = SHOTS.length - 1; i >= 0; i--) {
        const s = SHOTS[i];
        s.x += s.vx; s.y += s.vy; s.vy -= 0.0625; s.life -= 1;
        if (s.kind === "core" && (s.life <= 0 || s.y < 0)) { boomTrit(s.x, s.y, s.owner); SHOTS.splice(i, 1); continue; }
        if (s.life <= 0 || s.y < -20 || absVal(s.x) > 210) { SHOTS.splice(i, 1); continue; }
        for (let vi = 0; vi < P.length; vi++) {
          const vic = P[vi];
          if (vic.dead || vi === s.owner) continue;
          if (absVal(vic.x - s.x) < 10 && absVal(vic.y - s.y) < 12) {
            if (s.kind === "core") boomTrit(s.x, s.y, s.owner);
            else hitTrit(P[s.owner] || vic, vic, { dmg: 11, ang: 361, bkb: 40, kbg: 80, start: 0, end: 1 });
            SHOTS.splice(i, 1);
            break;
          }
        }
      }
      for (let i = SNARES.length - 1; i >= 0; i--) {
        const n = SNARES[i];
        n.life -= 1;
        if (n.life <= 0) { SNARES.splice(i, 1); continue; }
        for (const vic of P) {
          if (vic.dead || vic.star > 0) continue;
          if (absVal(vic.x - n.x) < 9 && absVal(vic.y - n.y) < 8 && vic.grounded) {
            vic.vx = 0;
            if (vic.hitstun < 36) vic.hitstun = 36;
            vic.action = "wait";
            SNARES.splice(i, 1);
            break;
          }
        }
      }
    }

    function stepStarsTrit() {
      for (let i = STARS.length - 1; i >= 0; i--) {
        const s = STARS[i];
        s.x += s.vx; s.y += s.vy; s.life -= 1;
        if (s.life <= 0) { STARS.splice(i, 1); continue; }
        for (let vi = 0; vi < P.length; vi++) {
          const vic = P[vi];
          if (vi === s.owner || vic.dead) continue;
          if (absVal(vic.x - s.x) < 8 && absVal(vic.y - s.y) < 10) {
            hitTrit(P[s.owner] || vic, vic, { dmg: 4, ang: 40, bkb: 20, kbg: 30 });
            STARS.splice(i, 1);
            break;
          }
        }
      }
    }

    function blastTrit() {
      for (let fi = 0; fi < P.length; fi++) {
        const f = P[fi];
        if (f.dead) continue;
        if (f.x < BZ.left || f.x > BZ.right || f.y > BZ.top || f.y < BZ.bottom) {
          const killer = (f.lastHitBy >= 0 && f.lastHitBy < P.length && P[f.lastHitBy] !== f) ? P[f.lastHitBy] : null;
          if (killer && !killer.dead) {
            killer.koPts = (killer.koPts || 0) + 1;
            killer.deathStreak = 0;
            if (killer.koPts >= 2) killer.ultReady = true;
          }
          f.deathStreak = (f.deathStreak || 0) + 1;
          if (f.deathStreak >= 3) f.ultReady = true;
          f.stocks -= 1;
          if (f.stocks <= 0) { f.dead = true; continue; }
          f.x = fi === 0 ? -40 : 40;
          f.y = 0; f.vx = 0; f.vy = 0; f.percent = 0; f.grounded = true; f.hitstun = 0;
          f.grab = -1; f.grabbed = -1; f.grabTimer = 0; f.lastHitBy = -1; f.ultT = 0; f.ledge = null;
        }
      }
    }

    function simTickTrit() {
      PROBE.ticks += 1;
      PROBE.tritMode = true;
      PROBE.scale_knockback = false;
      rideLiftsTrit();
      followCamTrit();
      if (netOn && window.FFNet && !FFNet.host) {
        FFNet.sendInput(inpTrit(0));
        if (FFNet.lastState && FFNet.lastState.p) applyPack(FFNet.lastState.p);
        return;
      }
      PROBE.last_inputs.length = 0;
      for (let i = 0; i < P.length; i++) {
        const qi = inpTrit(i);
        PROBE.last_inputs.push([qi.x, qi.y]);
        stepFighterTrit(P[i], qi, i);
      }
      if (useItems) stepItemsTrit();
      stepStarsTrit();
      blastTrit();
      if (netOn && window.FFNet && FFNet.host && (frame & 1) === 0) {
        FFNet.broadcastState({ f: frame, p: P.map(packF) });
      }
    }
    /* === END_TRIT_ZERO_MUL_HOT_PATH === */

    // Continuous float simulation path (default when trit=false, unless a BitNet sidecar sets guest.trit=true).
    function kb(p, d, w, kbg, bkb) {
      return (((p / 10 + p * d / 20) * (200 / (w + 100)) * 1.4 + 18) * (kbg / 100) + bkb);
    }
    function localInp() { return mergeInp(readMap(MAPS[0], 0), readPad(0)); }

    function rideLiftsContinuous() {
      for (const p of plats) {
        if (!p.lift) continue;
        p._dir = p._dir || 1;
        const prevY = p.y;
        p.y += p.spd * p._dir;
        if (p.y > p.y1) { p.y = p.y1; p._dir = -1; }
        if (p.y < p.y0) { p.y = p.y0; p._dir = 1; }
        const moved = p.y - prevY;
        if (moved !== 0) {
          for (const f of P) {
            if (f.dead || f.x < p.left || f.x > p.right) continue;
            if (moved > 0 && prevY <= f.y + 1.5 && p.y >= f.y - 1.5 && f.vy <= 0.2) {
              f.y = p.y;
              if (f.vy < 0) f.vy = 0;
              f.grounded = true;
              f.jumps = 0;
            } else if (moved < 0 && f.grounded && Math.abs(f.y - prevY) <= 1.5) {
              f.y += moved;
            }
          }
        }
      }
    }

    function followCamContinuous() {
      if (!elev) { camY = 0; PROBE.camY = 0; return; }
      const live = P.filter((f) => !f.dead);
      if (!live.length) return;
      let focusY = null;
      let highestY = -999;
      for (let i = 0; i < P.length; i++) {
        if (P[i].dead) continue;
        if (P[i].y > highestY) highestY = P[i].y;
        if (i < localsN && focusY === null) focusY = P[i].y;
      }
      const avg = live.reduce((s, f) => s + f.y, 0) / live.length;
      const anchor = focusY !== null ? (highestY > focusY + 36 ? (focusY * 0.65 + highestY * 0.35) : focusY) : avg;
      const target = Math.max(-48, Math.min(176, anchor - 22));
      camY += (target - camY) * 0.12;
      PROBE.camY = camY;
    }

    function cpuBrainContinuous(i) {
      if (window.FFBitNetGuest) {
        const merged = BitNet.mergeIntent({}, window.FFBitNetGuest);
        if (merged.trit) {
          tritMode = true;
          if (window.FFX && FFX.flags) FFX.flags.trit = true;
          return merged;
        }
      }
      const me = P[i];
      const live = [];
      for (let j = 0; j < P.length; j++) {
        if (j !== i && !P[j].dead) live.push(P[j]);
      }
      if (!live.length) return { x: 0, y: 0, jump: false, attack: false, shield: false, grab: false };
      live.sort((a, b) => (Math.abs(a.x - me.x) + Math.abs(a.y - me.y)) - (Math.abs(b.x - me.x) + Math.abs(b.y - me.y)));
      const foe = (frame + i * 47) % 180 < 50 && live.length > 1 ? live[1] : live[0];
      const dx = foe.x - me.x;
      const dy = foe.y - me.y;
      const adx = Math.abs(dx);
      const recover = Math.abs(me.x) > 78 || me.y < -10;
      const range = diff === "easy" ? 20 : diff === "hard" ? 18 : 19;
      const close = adx < range && Math.abs(dy) < 16;
      const period = diff === "easy" ? 42 : diff === "hard" ? 22 : 30;
      const burstW = diff === "easy" ? 10 : diff === "hard" ? 12 : 11;
      const burst = ((frame + i * 13) % period) < burstW;
      let x = 0;
      if (recover) x = -Math.sign(me.x || 1);
      else if (elev && dy > 22 && liftCar && Math.abs(liftCar.x - me.x) > 8) x = Math.sign(liftCar.x - me.x);
      else if (adx > 10) x = Math.sign(dx);
      else x = Math.sign(dx || me.facing || 1) * 0.35;
      const y = dy > 12 ? 0.8 : dy < -10 ? -0.8 : 0;
      const jump = recover || ((dy > 8 || (elev && dy > 18)) && me.jumps < 2) || (!me.grounded && me.vy < -0.4 && me.y < 4);
      return {
        x, y, jump,
        attack: !recover && close && burst,
        shield: diff !== "easy" && close && foe.action === "attack",
        grab: !recover && close && me.grounded && ((frame + i * 19) % 90) < 4,
      };
    }

    function inpContinuous(i) {
      const role = roleOf(i);
      if (role === "local") return mergeInp(readMap(MAPS[i] || MAPS[0], i), readPad(i));
      if (role === "net") return Object.assign({ x: 0, y: 0, jump: false, attack: false, shield: false, grab: false }, (window.FFNet && FFNet.remote[i]) || {});
      if (role === "cpu") return cpuBrainContinuous(i);
      return { x: 0, y: 0, jump: false, attack: false, shield: false, grab: false };
    }

    function hitContinuous(atk, vic, mv) {
      if (vic.star > 0) return;
      if (vic.shielding) { vic.x += 2 * Math.sign(vic.x - atk.x || 1); return; }
      let dmg = mv.dmg * STALE[Math.min(atk.stale.length, 8)];
      if (vic.ultT > 0 && vic.id === "forge") dmg *= 0.55;
      vic.percent += dmg;
      vic.lastHitBy = P.indexOf(atk);
      let k = kb(vic.percent, mv.dmg, attr(vic).weight * (vic.heavy > 0 ? 1.8 : 1), mv.kbg, mv.bkb);
      if (window.FFX && FFX.hitMul) k *= FFX.hitMul(atk);
      if (vic.heavy > 0) k *= 0.62;
      if (diff === "easy" && roleOf(P.indexOf(atk)) === "cpu") k *= 0.62;
      if (diff === "hard" && roleOf(P.indexOf(atk)) === "cpu") k *= 1.12;
      const ang = mv.ang === 361 ? (vic.grounded && k < 32 ? 0 : 44) : mv.ang;
      const spd = k * 0.03, rad = ang * Math.PI / 180;
      if (vic.grounded && ang === 0) { vic.vx = spd * atk.facing; vic.vy = 0; }
      else { vic.vx = spd * Math.cos(rad) * atk.facing; vic.vy = spd * Math.sin(rad); vic.grounded = false; }
      vic.hitstun = Math.floor(k * 0.4); vic.hitlag = atk.hitlag = Math.min(30, Math.floor(dmg / 3) + 3);
      vic.action = "damage_fly"; atk.stale.unshift(mv.dmg);
    }

    function stepContinuous(f, input) {
      const a = attr(f); if (f.dead) return;
      const useUlt = window.FFX && FFX.flags && FFX.flags.ult;
      if (useUlt && input.ult && f.ultReady && f.ultT <= 0) {
        f.ultT = 200; f.ultReady = false; f.koPts = 0;
        f.artifact = f.id === "vesper" ? "pinion" : f.id === "quill" ? "star-cache" : f.id === "relay" ? "live-wire" : "core-legs";
        noteMove("ult", f.name + " · " + f.artifact);
      }
      if (f.ultT > 0) {
        f.ultT--;
        if (f.id === "relay") {
          for (const o of P) {
            if (o === f || o.dead) continue;
            const dx = o.x - f.x, dy = o.y - f.y;
            if (dx * dx + dy * dy < 22 * 22) { o.percent += 0.08; o.lastHitBy = P.indexOf(f); }
          }
        }
        if (f.id === "quill" && input.attack) {
          f.atkTap = (f.atkTap || 0) + 1;
          if (f.atkTap === 2) {
            STARS.push({ x: f.x + f.facing * 8, y: f.y + 8, vx: f.facing * 3.2, vy: 0, life: 40, owner: P.indexOf(f) });
            f.atkTap = 0; noteMove("stars", "Quill double-tap ATK — stars fly, blade still works");
          }
        } else if (!input.attack) f.atkTap = 0;
      }
      if (f.star > 0) f.star--;
      if (f.heavy > 0) f.heavy--;
      if (f.hitlag > 0) { f.hitlag--; return; }
      if (f.grabbed >= 0) {
        const h = P[f.grabbed];
        if (!h || h.grab < 0) { f.grabbed = -1; return; }
        f.x = h.x + h.facing * 6; f.y = h.y + 2; f.vx = f.vy = 0; return;
      }
      if (f.grab >= 0) {
        f.vx = 0; f.grabTimer--;
        const vic = P[f.grab];
        const throwNow = input.grab || input.attack || Math.abs(input.x) > 0.55 || Math.abs(input.y) > 0.55;
        if (throwNow || f.grabTimer <= 0) {
          if (throwNow && vic && !vic.dead) {
            const id = input.y > 0.55 ? "uthrow" : input.y < -0.55 ? "dthrow" : (input.x * f.facing < -0.55 ? "bthrow" : "fthrow");
            noteMove(id, f.name + " sent them " + (id === "uthrow" ? "up" : id === "dthrow" ? "down" : id === "bthrow" ? "back" : "forward"));
            const ang = id === "uthrow" ? 90 : id === "dthrow" ? 50 : id === "bthrow" ? 135 : 45;
            hitContinuous(f, vic, { dmg: 7, ang, bkb: 50, kbg: 40 });
          }
          if (vic) vic.grabbed = -1;
          f.grab = -1; f.grabTimer = 0; f.action = "wait";
        }
        return;
      }
      if (f.hitstun > 0) {
        f.hitstun--; f.vy -= a.grav; if (f.vy < -a.fall) f.vy = -a.fall;
        const py = f.y; f.x += f.vx; f.y += f.vy; collideTrit(f, py); return;
      }
      if (f.ledge && mainPlat) {
        f.vx = 0; f.vy = 0; f.grounded = false; f.jumps = 0;
        if (f.ledge === "L") { f.x = mainPlat.left - 3; f.y = mainPlat.y + 2; f.facing = 1; }
        else { f.x = mainPlat.right + 3; f.y = mainPlat.y + 2; f.facing = -1; }
        if (input.jump) { f.ledge = null; f.ledgeLock = 18; f.x += f.facing * 10; f.y = mainPlat.y; f.grounded = true; }
        else if (input.attack) { f.ledge = null; f.ledgeLock = 18; f.x += f.facing * 8; f.y = mainPlat.y + 2; f.action = "attack"; f.af = 0; f.move = K.moves.ftilt || K.moves.jab; }
        else if (input.down || (input.x && Math.sign(input.x) !== f.facing)) { f.ledge = null; f.ledgeLock = 22; f.vy = -0.4; }
        return;
      }
      if (f.ledgeLock > 0) f.ledgeLock--;
      if (f.grounded) {
        f.vy = 0; f.shielding = input.shield && !input.attack;
        f.vx = input.x * (Math.abs(input.x) > 0.7 ? a.dash : a.walk);
        if (input.x) f.facing = Math.sign(input.x);
        if (f.jsquat > 0) {
          f.jsquat--;
          if (input.grab || input.attack) { f.jsquat = 0; noteMove(input.grab ? "jc-grab" : "jc-atk", "Jump cancel — grounded option"); }
          else if (f.jsquat === 0) { f.grounded = false; f.vy = a.jump; f.jumps = 1; }
          if (f.jsquat > 0) { const py = f.y; f.x += f.vx; collideTrit(f, py); return; }
        } else if (input.jump && !input.attack && !input.grab) {
          f.jsquat = 3;
        }
      } else {
        const grav = (f.ultT > 0 && f.id === "vesper") ? a.grav * 0.12 : a.grav;
        f.vy -= grav; if (f.vy < -a.fall) f.vy = -a.fall;
        if (f.ultT > 0 && f.id === "vesper") { f.jumps = 0; if (input.jump || input.y > 0.4) f.vy = Math.max(f.vy, 1.4); }
        const air = Math.abs(f.x) > 84 ? a.air * 1.35 : a.air;
        f.vx += input.x * 0.08; f.vx = Math.max(-air, Math.min(air, f.vx));
        const flickUp = !input.attack && riseBtn("airUp" + P.indexOf(f), input.y > 0.65);
        if (!input.attack && (input.jump || flickUp) && f.jumps < a.jumps) { f.vy = a.dj; f.jumps++; }
      }
      const prevY = f.y;
      f.x += f.vx; f.y += f.vy; collideTrit(f, prevY);
      if (!f.grounded && !f.dead && f.ledgeLock <= 0 && f.grab < 0 && f.grabbed < 0 && mainPlat) {
        const nearY = f.y > mainPlat.y - 6 && f.y < mainPlat.y + 16;
        const tap = input.grab || input.jump || input.y > 0.45;
        if (nearY && tap && f.vy < 1.1) {
          if (f.x < mainPlat.left && f.x > mainPlat.left - 12) { f.ledge = "L"; f.vx = f.vy = 0; }
          if (f.x > mainPlat.right && f.x < mainPlat.right + 12) { f.ledge = "R"; f.vx = f.vy = 0; }
        }
      }
      bumpJump(f);
      if (window.FFX && FFX.act) FFX.act(f, input, P, { note: (n) => { lastMoveName = n; } });
      if (input.attack && f.action !== "attack") {
        f.action = "attack"; f.af = 0; f.move = pickMove(f, input); f.clip = [];
        if (f.held === "prism") {
          SHOTS.push({ x: f.x + f.facing * 10, y: f.y + 10, vx: f.facing * 4.2, vy: 0, life: 36, kind: "prism", owner: P.indexOf(f) });
          f.held = null; lastMoveName = "prism";
        }
      }
      if (f.action === "attack") {
        f.af++; const mv = f.move || (f.grounded ? K.moves.jab : K.moves.fair);
        if (f.af >= mv.start && f.af <= mv.end) {
          for (const vic of P) {
            if (vic === f || vic.dead) continue;
            const dx = (vic.x - f.x) * f.facing;
            if (dx > 0 && dx < 16 && Math.abs(vic.y - f.y) < 12) {
              if (!f.clip) f.clip = [];
              if (f.clip.indexOf(vic) >= 0) continue;
              f.clip.push(vic);
              hitContinuous(f, vic, mv);
            }
          }
        }
        if (f.af > (mv.fa || 20)) {
          f.action = "wait";
          if (f.held === "ashbat") { f.swings = (f.swings || 2) - 1; if (f.swings <= 0) f.held = null; }
        }
      }
      if (input.grab && f.grounded && f.grab < 0 && f.action !== "attack") {
        let got = false;
        P.forEach((vic, i) => {
          if (vic === f || vic.dead || vic.grabbed >= 0) return;
          const dx = (vic.x - f.x) * f.facing;
          if (dx > 0 && dx < 12 && Math.abs(vic.y - f.y) < 10) {
            f.grab = i; f.grabTimer = 60; vic.grabbed = P.indexOf(f); vic.shielding = false; got = true;
          }
        });
        if (!got && f.held) {
          SHOTS.push({ x: f.x + f.facing * 8, y: f.y + 8, vx: f.facing * 3.4, vy: 1.6, life: f.held === "core" ? 70 : 40, kind: f.held, owner: P.indexOf(f) });
          f.held = null; f.swings = 0;
        }
      }
    }

    function simTickContinuous() {
      PROBE.ticks += 1;
      PROBE.tritMode = false;
      rideLiftsContinuous();
      followCamContinuous();
      if (netOn && window.FFNet && !FFNet.host) {
        FFNet.sendInput(localInp());
        if (FFNet.lastState && FFNet.lastState.p) applyPack(FFNet.lastState.p);
        return;
      }
      for (let i = 0; i < P.length; i++) {
        const raw = inpContinuous(i);
        if (tritMode) { stepFighterTrit(P[i], BitNet.quantizeStick(raw), i); }
        else { stepContinuous(P[i], raw); }
      }
      if (useItems) stepItemsTrit();
      stepStarsTrit();
      blastTrit();
      if (netOn && window.FFNet && FFNet.host && frame % 2 === 0) {
        FFNet.broadcastState({ f: frame, p: P.map(packF) });
      }
    }

    const wx = (x) => OX + x * UNIT;
    const wy = (y) => OY - (y - camY) * UNIT;

    function ink() { ctx.strokeStyle = "#140a06"; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.lineCap = "round"; }
    function fillStroke() { ctx.fill(); ink(); ctx.stroke(); }

    function drawArena() {
      const sid = (st && st.id) || stageId;
      // Guarantee unconditional full-canvas reset + opaque sky/backdrop paint across all 4 seasons and elevated camY.
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = (st && st.bg) || "#1a2430";
      ctx.fillRect(0, 0, K.w, K.h);

      const parY = elev ? Math.max(-60, Math.min(240, camY * 0.95)) : 0;
      const farY = elev ? Math.max(-24, Math.min(96, camY * 0.35)) : 0;

      if (sid === "bloomreach") {
        const sky = ctx.createLinearGradient(0, 0, 0, K.h);
        sky.addColorStop(0, "#5eb4ea");
        sky.addColorStop(0.62, "#8cd2f8");
        sky.addColorStop(1, "#1c3a2a");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, K.w, K.h);

        ctx.save();
        ctx.translate(0, farY * 0.4);
        const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, 120);
        glow.addColorStop(0, "#fff4b0"); glow.addColorStop(0.5, "#f4c050"); glow.addColorStop(1, "rgba(244,192,80,0)");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, 120, 0, 1.65); ctx.fill();
        ctx.fillStyle = "#ffe56a";
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 58, 0, Math.PI * 0.5); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(255,210,80,0.55)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, 78, 0.06, 1.48); ctx.stroke();
        const rb = ["#e05050", "#f09030", "#f0d040", "#50b050", "#4090d0", "#7040c0"];
        for (let i = 0; i < rb.length; i++) {
          ctx.strokeStyle = rb[i]; ctx.lineWidth = 7;
          ctx.beginPath(); ctx.arc(420, 420, 310 - i * 8, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
        }
        ctx.restore();

        ctx.save();
        ctx.translate(0, parY);
        ctx.fillStyle = "#1c3a2a";
        ctx.fillRect(0, 268, K.w, 560);
        ctx.fillStyle = "#3d8a4a";
        ctx.beginPath(); ctx.moveTo(0, 270); ctx.quadraticCurveTo(160, 150, 360, 268); ctx.lineTo(360, 780); ctx.lineTo(0, 780); ctx.fill();
        ctx.fillStyle = "#2f6e3c";
        ctx.beginPath(); ctx.moveTo(480, 275); ctx.quadraticCurveTo(700, 130, 960, 270); ctx.lineTo(960, 780); ctx.lineTo(480, 780); ctx.fill();
        const fallX = 715, fallTop = 201, fallBot = 398;
        ctx.fillStyle = "#245a32";
        ctx.beginPath(); ctx.ellipse(fallX, fallTop + 4, 40, 9, 0, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#5a5a62";
        ctx.beginPath(); ctx.ellipse(fallX - 22, fallTop + 2, 16, 11, -0.2, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.ellipse(fallX + 24, fallTop + 3, 15, 10, 0.2, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#8a8a92";
        ctx.beginPath(); ctx.ellipse(fallX - 20, fallTop, 9, 6, -0.2, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.ellipse(fallX + 22, fallTop + 1, 8, 5, 0.2, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#3aa0c8";
        ctx.beginPath();
        ctx.moveTo(fallX - 8, fallTop + 8); ctx.lineTo(fallX + 8, fallTop + 8);
        ctx.lineTo(fallX + 14, fallBot); ctx.lineTo(fallX - 14, fallBot);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "rgba(200,240,255,0.35)";
        ctx.beginPath();
        ctx.moveTo(fallX - 3, fallTop + 10); ctx.lineTo(fallX + 2, fallTop + 10);
        ctx.lineTo(fallX + 5, fallBot - 4); ctx.lineTo(fallX - 6, fallBot - 4);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#2a7aa0";
        ctx.beginPath(); ctx.ellipse(fallX, fallBot + 8, 48, 12, 0, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#4ab0d0";
        ctx.beginPath(); ctx.ellipse(fallX, fallBot + 6, 34, 8, 0, 0, 6.3); ctx.fill();
        const p0x = 670, p0y = 408, p1x = 300, p1y = 452, p2x = -40, p2y = 565;
        const qbez = (t, a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
        ctx.strokeStyle = "#245a38"; ctx.lineWidth = 52; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(p0x, p0y); ctx.quadraticCurveTo(p1x, p1y, p2x, p2y); ctx.stroke();
        ctx.strokeStyle = "#1e6a9a"; ctx.lineWidth = 38;
        ctx.beginPath(); ctx.moveTo(p0x, p0y); ctx.quadraticCurveTo(p1x, p1y, p2x, p2y); ctx.stroke();
        ctx.strokeStyle = "#3aa0c8"; ctx.lineWidth = 22;
        ctx.beginPath(); ctx.moveTo(p0x, p0y); ctx.quadraticCurveTo(p1x, p1y, p2x, p2y); ctx.stroke();
        ctx.fillStyle = "#8fe8ff";
        for (let i = 0; i < 6; i++) {
          const t = ((i / 6) + frame * 0.0004) % 1;
          const px = qbez(t, p0x, p1x, p2x), py = qbez(t, p0y, p1y, p2y);
          ctx.beginPath(); ctx.moveTo(px - 4, py - 2); ctx.lineTo(px + 2, py + 3); ctx.lineTo(px + 6, py - 1); ctx.fill();
        }
        for (let i = 0; i < 12; i++) {
          ctx.fillStyle = ["#e85", "#fc6", "#f6c", "#fff"][i % 4];
          const fx = 70 + (i % 6) * 42, fy = 210 + (i % 3) * 16;
          ctx.beginPath(); ctx.arc(fx, fy, 4, 0, 6.3); ctx.fill();
        }
        ctx.restore();
      } else if (sid === "sunarch") {
        const g = ctx.createLinearGradient(0, 0, 0, K.h);
        g.addColorStop(0, "#f6c060"); g.addColorStop(0.75, "#c06020"); g.addColorStop(1, "#7a3812");
        ctx.fillStyle = g; ctx.fillRect(0, 0, K.w, K.h);

        ctx.fillStyle = "#e8c878";
        ctx.beginPath(); ctx.arc(780, 90 + farY * 0.35, 48, 0, 6.3); ctx.fill();

        ctx.save();
        ctx.translate(0, parY);
        ctx.fillStyle = "#8a5220";
        ctx.beginPath(); ctx.moveTo(20, 392); ctx.lineTo(70, 292); ctx.lineTo(370, 292); ctx.lineTo(430, 392); ctx.fill();
        ctx.fillStyle = "#6a3a14";
        ctx.fillRect(90, 278, 200, 18);
        ctx.strokeStyle = "#4a2810"; ctx.lineWidth = 28;
        ctx.beginPath(); ctx.arc(220, 292, 138, Math.PI, 0, false); ctx.stroke();
        ctx.strokeStyle = "#7a4a18"; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.arc(220, 292, 126, Math.PI, 0, false); ctx.stroke();
        ctx.strokeStyle = "#5a3010"; ctx.lineWidth = 14;
        ctx.beginPath(); ctx.arc(620, 376, 70, Math.PI, 0); ctx.stroke();
        ctx.fillStyle = "#a06a28"; ctx.fillRect(0, 376, K.w, 420);
        ctx.fillStyle = "#5a3010";
        ctx.beginPath(); ctx.ellipse(86, 400, 34, 22, 0, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.ellipse(148, 408, 28, 18, 0.2, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.ellipse(348, 404, 32, 20, -0.15, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#6a3a14";
        ctx.beginPath(); ctx.ellipse(80, 394, 18, 12, 0, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.ellipse(340, 396, 16, 11, 0, 0, 6.3); ctx.fill();
        ctx.restore();

        ctx.strokeStyle = "#2a1810"; ctx.lineWidth = 2;
        for (let i = 0; i < 5; i++) {
          const bx = ((frame * (0.7 + i * 0.15) + i * 180) % 1100) - 80;
          const by = 60 + (i * 29) % 120;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 7, by + 5); ctx.lineTo(bx + 14, by); ctx.stroke();
        }
      } else if (sid === "alpine_glass") {
        const sky = ctx.createLinearGradient(0, 0, 0, K.h);
        sky.addColorStop(0, "#5c7d94");
        sky.addColorStop(0.58, "#88a4b6");
        sky.addColorStop(1, "#1a2430");
        ctx.fillStyle = sky; ctx.fillRect(0, 0, K.w, K.h);

        ctx.save();
        ctx.translate(0, farY);
        ctx.fillStyle = "#8aa0a8";
        ctx.beginPath(); ctx.moveTo(640, 320); ctx.lineTo(780, 70); ctx.lineTo(920, 320); ctx.fill();
        ctx.fillStyle = "#6a7c78";
        ctx.beginPath(); ctx.moveTo(700, 320); ctx.lineTo(820, 110); ctx.lineTo(940, 320); ctx.fill();
        ctx.fillStyle = "#4a5c50";
        ctx.beginPath(); ctx.moveTo(760, 330); ctx.lineTo(900, 40); ctx.lineTo(1040, 330); ctx.fill();
        ctx.fillStyle = "#c8b894";
        ctx.beginPath(); ctx.moveTo(40, 300); ctx.lineTo(160, 80); ctx.lineTo(280, 300); ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(0, parY);
        ctx.fillStyle = "#1a2430";
        ctx.fillRect(0, 280, K.w, 520);
        ctx.strokeStyle = "#2a6a88"; ctx.lineWidth = 10; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(18, 248); ctx.quadraticCurveTo(70, 300, 96, 318); ctx.quadraticCurveTo(150, 336, 210, 328); ctx.quadraticCurveTo(300, 332, 360, 330); ctx.stroke();
        ctx.strokeStyle = "#3a88aa"; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(18, 248); ctx.quadraticCurveTo(70, 300, 96, 318); ctx.quadraticCurveTo(150, 336, 210, 328); ctx.quadraticCurveTo(300, 332, 360, 330); ctx.stroke();
        ctx.fillStyle = "#2a6a88";
        ctx.beginPath(); ctx.ellipse(480, 330, 220, 36, 0, 0, 6.3); ctx.fill();
        const trees = [[48, 318], [118, 322], [200, 328], [780, 418], [850, 428], [922, 414]];
        for (let i = 0; i < trees.length; i++) {
          const tx = trees[i][0], ty = trees[i][1];
          ctx.fillStyle = "#6a3a18";
          ctx.fillRect(tx, ty, 8, 36);
          ctx.fillStyle = i % 2 ? "#c45a20" : "#2d6a38";
          ctx.beginPath(); ctx.moveTo(tx - 16, ty + 4); ctx.lineTo(tx + 4, ty - 48); ctx.lineTo(tx + 24, ty + 4); ctx.fill();
        }
        ctx.restore();

        ctx.fillStyle = "rgba(255,255,255,0.58)";
        for (let i = 0; i < 10; i++) {
          const sx = (i * 107 + frame * 0.25) % 960;
          const sy = (30 + i * 47 + frame * 0.35) % 500;
          ctx.fillRect(sx, sy, 2, 4);
        }
      } else {
        const sky = ctx.createLinearGradient(0, 0, 0, K.h);
        sky.addColorStop(0, "#070510");
        sky.addColorStop(0.7, "#120e22");
        sky.addColorStop(1, "#1a1428");
        ctx.fillStyle = sky; ctx.fillRect(0, 0, K.w, K.h);

        ctx.save();
        ctx.translate(0, parY);
        for (let i = 0; i < 9; i++) {
          const h = 90 + (i * 41) % 170;
          const bx = 16 + i * 108;
          ctx.fillStyle = i % 2 ? "#12101c" : "#0e0c18";
          ctx.fillRect(bx, 300 - h, 86, h + 260);
          for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 3; c++) {
              if ((i + r + c) % 5 === 0) continue;
              ctx.fillStyle = (r + c + i) % 3 === 0 ? "#c9a24a" : ((r + i) % 2 ? "#8a5a18" : "#6a3a88");
              ctx.fillRect(bx + 10 + c * 24, 310 - h + r * 18, 8, 7);
            }
          }
        }
        ctx.fillStyle = "#1a1428"; ctx.fillRect(0, 392, K.w, 420);
        ctx.restore();

        ctx.fillStyle = "rgba(210,220,230,0.72)";
        for (let i = 0; i < 16; i++) {
          const sx = (i * 79 + frame * 0.45) % 960;
          const sy = (20 + i * 33 + frame * 0.7) % 520;
          ctx.fillRect(sx, sy, 2, 7);
        }
      }

      // Unified blast-zone envelope visualization
      ctx.strokeStyle = "rgba(255,80,80,0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(wx(BZ.left), wy(BZ.top), (BZ.right - BZ.left) * UNIT, (BZ.top - BZ.bottom) * UNIT);
      ctx.setLineDash([]);

      // Elevator shaft guide rails in world space (pure overlay over any season)
      if (elev) {
        ctx.strokeStyle = "rgba(220,190,120,0.28)";
        ctx.lineWidth = 2;
        const railTop = wy(164), railBot = wy(-8);
        for (const rx of [-16, 16]) {
          ctx.beginPath();
          ctx.moveTo(wx(rx), railTop);
          ctx.lineTo(wx(rx), railBot);
          ctx.stroke();
        }
      }

      ink();
      for (const p of plats) {
        ctx.fillStyle = p.lift ? "#d8a848" : ((st && st.plat) || "#8eb4c8");
        const x = wx(p.left), y = wy(p.y), w = p.w * UNIT, h = Math.max(10, p.h * UNIT);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = "#140a06";
        ctx.fillRect(x, y, w, 3);
      }
      ctx.restore();
    }

    function drawFighter(f) {
      if (f.dead) return;
      const x = wx(f.x), y = wy(f.y);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(f.facing || 1, 1);
      ink();
      if (f.id === "vesper") {
        ctx.fillStyle = skin("vesper");
        ctx.beginPath(); ctx.ellipse(0, -18, 16, 20, 0, 0, 6.3); fillStroke();
        ctx.fillStyle = "#6a3a18";
        ctx.beginPath(); ctx.moveTo(-10, -36); ctx.lineTo(-4, -48); ctx.lineTo(0, -36); ctx.fill();
        ctx.beginPath(); ctx.moveTo(10, -36); ctx.lineTo(4, -48); ctx.lineTo(0, -36); ctx.fill();
        ctx.fillStyle = "#f4e8d0";
        ctx.beginPath(); ctx.arc(-5, -30, 4, 0, 6.3); ctx.fill();
        ctx.beginPath(); ctx.arc(5, -30, 4, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#d8c070";
        ctx.beginPath(); ctx.moveTo(-16, -8); ctx.quadraticCurveTo(-28, -16, -22, 4); ctx.lineTo(-8, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#8a5a20";
        ctx.fillRect(-6, -2, 12, 8); ctx.strokeRect(-6, -2, 12, 8);
      } else if (f.id === "quill") {
        ctx.fillStyle = skin("quill");
        ctx.fillRect(-8, -32, 16, 28); ctx.strokeRect(-8, -32, 16, 28);
        ctx.fillStyle = "#f4e0c0";
        ctx.beginPath(); ctx.arc(0, -38, 7, 0, 6.3); fillStroke();
        ctx.fillStyle = "#2a4018";
        ctx.beginPath(); ctx.moveTo(-10, -42); ctx.lineTo(0, -58); ctx.lineTo(10, -42); fillStroke();
        ctx.fillStyle = "#c45a20";
        ctx.beginPath(); ctx.moveTo(2, -56); ctx.lineTo(16, -62); ctx.lineTo(6, -50); ctx.fill();
        ctx.fillStyle = "#c8d0c0";
        ctx.fillRect(8, -24, 22, 3); ctx.strokeRect(8, -24, 22, 3);
        ctx.beginPath(); ctx.moveTo(30, -28); ctx.lineTo(38, -22); ctx.lineTo(30, -16); ctx.fill();
      } else if (f.id === "relay") {
        ctx.fillStyle = skin("relay");
        ctx.beginPath(); ctx.moveTo(-12, -6); ctx.lineTo(-8, -34); ctx.lineTo(8, -34); ctx.lineTo(12, -6); fillStroke();
        ctx.fillStyle = "#e8c8e8";
        ctx.beginPath(); ctx.arc(0, -40, 7, 0, 6.3); fillStroke();
        ctx.fillStyle = "#4a1060";
        ctx.beginPath(); ctx.moveTo(-10, -44); ctx.lineTo(0, -60); ctx.lineTo(10, -44); fillStroke();
        ctx.strokeStyle = "#e0a040"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(10, -28); ctx.lineTo(28, -48); ctx.stroke();
        ctx.fillStyle = "#c070c8"; ctx.beginPath(); ctx.arc(28, -50, 4, 0, 6.3); ctx.fill();
        ctx.fillStyle = "#3a1848";
        ctx.fillRect(-22, -22, 10, 14); ctx.strokeRect(-22, -22, 10, 14);
      } else {
        ctx.fillStyle = skin("forge");
        ctx.beginPath(); ctx.moveTo(-10, -6); ctx.lineTo(-12, -30); ctx.lineTo(0, -46); ctx.lineTo(12, -30); ctx.lineTo(10, -6); fillStroke();
        ctx.fillStyle = "#e8ffff";
        ctx.beginPath(); ctx.arc(0, -26, 6, 0, 6.3); fillStroke();
        ctx.fillStyle = "#40a0c0";
        ctx.fillRect(-16, -22, 8, 18); ctx.fillRect(8, -22, 8, 18);
        if (f.ultT > 0) {
          ctx.fillStyle = "#2a6a78";
          ctx.fillRect(-10, 0, 6, 16); ctx.fillRect(4, 0, 6, 16);
        }
      }
      if (f.star > 0) {
        ctx.strokeStyle = "#ffe56a"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -20, 26, 0, 6.3); ctx.stroke();
      }
      if (f.ultT > 0) {
        ctx.strokeStyle = f.id === "relay" ? "rgba(180,220,255,0.7)" : "#e8c050";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, -20, f.id === "relay" ? 48 : 30, 0, 6.3); ctx.stroke();
      }
      if (f.shielding) {
        ctx.strokeStyle = "#80d0ff"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -20, 24, 0, 6.3); ctx.stroke();
      }
      if (f.action === "attack") {
        const up = lastMoveName === "utilt" || lastMoveName === "uair";
        const dn = lastMoveName === "dtilt" || lastMoveName === "dair";
        ctx.fillStyle = "rgba(255,240,180,0.55)";
        ctx.beginPath();
        if (up) ctx.ellipse(4, -48, 10, 16, 0, 0, 6.3);
        else if (dn) ctx.ellipse(8, 4, 12, 10, 0, 0, 6.3);
        else ctx.ellipse(22, -20, 16, 8, 0, 0, 6.3);
        ctx.fill();
      }
      ctx.restore();
      ctx.fillStyle = "#e4d6a4"; ctx.font = "12px monospace";
      ctx.fillText(f.name + (f.held ? " [" + f.held + "]" : "") + (f.star ? " *" : "") + (f.heavy ? " M" : ""), x - 16, y - 62);
    }

    function draw() {
      try {
        drawArena();
        for (const f of P) drawFighter(f);
        for (const s of STARS) {
          ctx.fillStyle = "#e8e0c0";
          ctx.beginPath(); ctx.arc(wx(s.x), wy(s.y), 4, 0, 6.3); ctx.fill();
        }
        const h1 = document.getElementById("hud1");
        const h2 = document.getElementById("hud2");
        if (h1) h1.textContent = P.map((f, i) => `P${i + 1} ${f.name} ${f.percent | 0}% ×${f.stocks}` + (f.ultT > 0 ? " ULT" : f.ultReady ? " ●" : "")).join("   ");
        if (h2) {
          h2.textContent = `${P.length} fighters · ${diff}`
            + (fillCpu || mode === "cpu" ? " CPU" : "")
            + (elev ? ` · elev y=${camY | 0}` : "")
            + (tritMode ? " · trit(0-mul)" : "")
            + (useItems ? " · items" : "")
            + (lastMoveName ? ` · ${lastMoveName}` : "")
            + (netOn ? " · party" : "");
        }
        const coach = document.getElementById("coach");
        if (coach) coach.textContent = lastCoach;
        if (useItems) {
          for (const it of ITEMS) {
            ctx.fillStyle = ITEM_COL[it.kind] || "#888";
            ctx.beginPath(); ctx.arc(wx(it.x), wy(it.y) - 10, 8, 0, 6.3); ctx.fill();
            ink(); ctx.stroke();
            ctx.fillStyle = "#fff8e8"; ctx.font = "9px monospace";
            ctx.fillText((it.kind || "?").slice(0, 4), wx(it.x) - 10, wy(it.y) - 22);
          }
          ctx.fillStyle = "#f6e080";
          for (const s of SHOTS) { ctx.beginPath(); ctx.arc(wx(s.x), wy(s.y), s.kind === "core" ? 7 : 5, 0, 6.3); ctx.fill(); }
          ctx.strokeStyle = "#3a8"; ctx.lineWidth = 2;
          for (const n of SNARES) { ctx.strokeRect(wx(n.x) - 8, wy(n.y) - 2, 16, 6); }
        }
      } catch (err) {
        PROBE.lastError = String(err && (err.message || err));
        drawDiagnosticFallback(err, `stage=${stageId} elev=${elev ? 1 : 0} trit=${tritMode ? 1 : 0} frame=${frame}`);
      }
    }

    function simTick() {
      frame += 1;
      if (tritMode) simTickTrit();
      else simTickContinuous();
    }

    function tick() {
      try {
        if (!running || window.FFPaused) {
          frame += 1;
          draw();
          return;
        }
        simTick();
        draw();
      } catch (err) {
        PROBE.lastError = String(err && (err.message || err));
        drawDiagnosticFallback(err, `tick frame=${frame}`);
      }
    }

    if (typeof window !== "undefined") {
      window.FFKernel = {
        K,
        P,
        plats,
        BZ,
        PROBE,
        startFight,
        simTick,
        simTickTrit,
        draw,
        drawDiagnosticFallback,
        getCamY: () => camY,
        setTritMode: (on) => {
          tritMode = !!on;
          PROBE.tritMode = tritMode;
          if (window.FFX && FFX.flags) FFX.flags.trit = tritMode;
        },
      };
    }

    // Paint initial playable arena immediately before first animation frame.
    draw();

    let acc = 0, last = performance.now();
    const stepMs = 1000 / K.hz;
    function loop(now) {
      acc += Math.min(100, Math.max(0, now - last));
      last = now;
      while (acc >= stepMs) { tick(); acc -= stepMs; }
      requestAnimationFrame(loop);
    }

    const partyStat = document.getElementById("partyStat");
    const btnCreate = document.getElementById("btnCreate");
    const btnJoin = document.getElementById("btnJoin");
    const btnStart = document.getElementById("btnStart");
    const joinCode = document.getElementById("joinCode");
    if (btnCreate) btnCreate.onclick = () => {
      const c = (window.FFNet && FFNet.makeCode) ? FFNet.makeCode() : "ABCD";
      location.href = `play.html?room=${c}&host=1&mode=party&n=${arenaN}&stocks=${startStocks}&locals=${localsN}&fill=${fillCpu ? 1 : 0}&diff=${diff}&elev=${elev ? 1 : 0}&trit=${tritMode ? 1 : 0}&p1=${p1id}&p2=${p2id}&p3=${p3id}&p4=${p4id}&stage=${stageId}`;
    };
    if (btnJoin) btnJoin.onclick = () => {
      const c = ((joinCode && joinCode.value) || "").trim().toUpperCase();
      if (c.length >= 4) location.href = `play.html?room=${c}&p1=${p1id}&stage=${stageId}&elev=${elev ? 1 : 0}&trit=${tritMode ? 1 : 0}&cpu=0`;
    };
    if (btnStart) btnStart.onclick = () => {
      if (window.FFNet && FFNet.host && FFNet.startMatch) {
        rebuild(FFNet.ids, FFNet.n);
        FFNet.startMatch();
      }
    };

    async function bootNet() {
      if (!roomQ || !window.FFNet || typeof Peer === "undefined") {
        requestAnimationFrame(loop);
        return;
      }
      if (hint) hint.textContent = "Party " + roomQ + " connecting…";
      const ok = await FFNet.boot({ room: roomQ, host: wantHost, ids: ROSTER_IDS, locals: localsN });
      netOn = !!(ok && FFNet.enabled);
      mySlot = FFNet.slot || 0;
      if (partyStat) partyStat.textContent = roomQ + " " + FFNet.status;
      FFNet.onpeers = (n) => {
        if (partyStat) partyStat.textContent = roomQ + " " + n + "/4";
        if (hint) hint.textContent = "Party " + roomQ + " · " + n + "/4" + (wantHost ? " · Start when ready" : "");
        if (wantHost && n >= 2) rebuild(FFNet.ids, n);
      };
      FFNet.onready = () => {
        mySlot = FFNet.slot || 0;
        rebuild(FFNet.ids, FFNet.n);
        if (hint) hint.textContent = "You are P" + (mySlot + 1);
      };
      if (wantHost && btnStart) btnStart.classList.remove("hidden");
      requestAnimationFrame(loop);
    }
    bootNet();
  } catch (err) {
    PROBE.lastError = String(err && (err.message || err));
    drawDiagnosticFallback(err, "boot");
  }
})();
