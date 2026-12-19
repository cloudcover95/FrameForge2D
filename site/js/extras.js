/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 JuniorCloud LLC and FrameForge contributors.
 * Optional rules. Loaded before adapter. Legal kernel stays default.
 * Not a Nintendo product.
 */
(() => {
  const search = (typeof location !== "undefined" && location.search) ? location.search : "";
  const q = new URLSearchParams(search);
  const on = (k, def) => {
    const v = q.get(k);
    if (v === "0") return false;
    if (v === "1") return true;
    return !!def;
  };
  const F = {
    plats: on("plats", true),
    parry: on("parry", true),
    dodge: on("dodge", true),
    rage: on("rage", true),
    dashatk: on("dashatk", false),
    ult: on("ult", false),
    elev: on("elev", false),
    trit: on("trit", false),
  };
  const edge = Object.create(null);
  function rise(name, held) {
    const p = edge[name];
    edge[name] = held;
    return held && !p;
  }
  window.FFPaused = false;
  window.FFX = {
    flags: F,
    extraPlats() {
      if (F.elev) {
        const shaft = [];
        const floors = [8, 28, 50, 74, 100, 128, 156];
        floors.forEach((y, i) => {
          const side = (i & 1) === 0 ? -24 : 24;
          shaft.push({ x: side, y, w: 26, h: 3, solid: false, id: "e" + i });
        });
        shaft.push({
          id: "car",
          x: 0,
          y: 4,
          w: 32,
          h: 3,
          solid: true,
          lift: true,
          y0: -8,
          y1: 140,
          spd: 0.22,
          tritSpd: 0.25,
        });
        return shaft;
      }
      if (!F.plats) return [];
      return [
        { id: "plat_ml", x: -28, y: 48, w: 30, h: 3, solid: false },
        { id: "plat_mr", x: 28, y: 48, w: 30, h: 3, solid: false },
      ];
    },
    hitMul(atk) {
      if (F.trit || (atk && atk.trit)) return 1;
      if (F.rage && atk && atk.percent >= 100) return 1.22;
      return 1;
    },
    act(f, input, P, api) {
      if (!f || f.dead) return;
      if (input.down || input.y < -0.6) f.dropThru = 10;
      f.dodgeCd = Math.max(0, (f.dodgeCd || 0) - 1);
      const slot = P.indexOf(f);
      if (F.dodge && !f.grounded && rise("dodge" + slot, input.shield) && f.dodgeCd === 0) {
        f.star = Math.max(f.star || 0, 14);
        const faceRight = (f.facing || 1) >= 0;
        const boost = F.trit ? 2.5 : 2.4;
        f.vx += faceRight ? boost : -boost;
        f.vy = Math.max(f.vy, F.trit ? 0.625 : 0.6);
        f.dodgeCd = 50;
      }
      if (F.parry && f.grounded && rise("parry" + slot, input.shield)) {
        for (const o of P) {
          if (o === f || o.dead || o.action !== "attack") continue;
          const adx = o.x >= f.x ? (o.x - f.x) : (f.x - o.x);
          const ady = o.y >= f.y ? (o.y - f.y) : (f.y - o.y);
          if (adx < 18 && ady < 14 && o.af <= 10) {
            o.hitstun = Math.max(o.hitstun, 20);
            o.action = "wait";
            o.af = 0;
            f.star = Math.max(f.star || 0, 10);
          }
        }
      }
      const ax = input.x < 0 ? -input.x : input.x;
      const dashThresh = F.trit ? 0.5 : 0.7;
      if (F.dashatk && input.attack && f.grounded && ax > dashThresh && f.action === "attack" && f.af === 0) {
        f.move = { dmg: 11, ang: 361, bkb: 40, kbg: 86, start: 4, end: 8 };
        if (api && api.note) api.note("dashatk");
      }
    },
  };

  function bindChrome() {
    if (typeof document === "undefined") return;
    const btn = document.getElementById("btnPause");
    const toggle = () => {
      window.FFPaused = !window.FFPaused;
      if (btn) btn.textContent = window.FFPaused ? "Play" : "Pause";
      const hint = document.getElementById("focusHint");
      if (hint && window.FFPaused) hint.textContent = "Paused — Play or press P";
    };
    if (btn) btn.addEventListener("click", (e) => { e.preventDefault(); toggle(); });
    const rst = document.getElementById("btnReset");
    if (rst) rst.addEventListener("click", (e) => {
      e.preventDefault();
      location.replace(location.pathname + location.search);
    });
    if (typeof addEventListener === "function") {
      addEventListener("keydown", (e) => {
        if (e.key !== "p" && e.key !== "P" && e.key !== "Escape") return;
        if (e.target && /input|textarea/i.test(e.target.tagName)) return;
        e.preventDefault();
        toggle();
      });
    }
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindChrome);
    else bindChrome();
  }
})();
