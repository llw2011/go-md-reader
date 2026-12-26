// Visual motion engine: dynamic island, particle dissolve, liquid tab fusion, mirror theme
// transitions, card tilt and jelly entrance. All loops are rAF-only and stop when idle.
(function () {
  "use strict";

  const motionQuery = (typeof window.matchMedia === "function")
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  let reducedMotion = !!(motionQuery && motionQuery.matches);
  if (motionQuery && typeof motionQuery.addEventListener === "function") {
    motionQuery.addEventListener("change", e => {
      reducedMotion = !!e.matches;
      if (reducedMotion) {
        document.querySelectorAll(".mirror-sweep").forEach(el => el.remove());
        resetLiquidToTarget(true);
      }
    });
  }

  // --- Dynamic Island notification surface ---

  let islandVisible = false;
  let islandHideAnim = null;
  let islandBumpAnim = null;
  let lastIslandMsg = "";

  function notifyIsland(message) {
    const msg = String(message || "").trim();
    if (!msg) return;
    const statusEl = document.getElementById("a11y-status");
    if (statusEl) statusEl.textContent = msg;

    const island = document.getElementById("dynamic-island");
    const textEl = document.getElementById("di-text");
    if (!island || !textEl) return;

    const tone = typeof classifyToastTone === "function" ? classifyToastTone(msg) : "info";
    const glyphMap = { success: "✓", error: "✕", warn: "!", progress: "↻", info: "•" };
    const orb = document.getElementById("di-orb");
    if (orb) orb.textContent = glyphMap[tone] || "•";
    island.dataset.tone = tone;

    // Measure and smoothly morph width to fit the new message.
    const prevW = islandVisible ? island.offsetWidth : 0;
    island.classList.add("visible");
    island.setAttribute("aria-hidden", "false");
    island.style.width = "auto";
    textEl.textContent = msg;
    const nextW = island.offsetWidth;
    island.style.width = (prevW || nextW) + "px";
    void island.offsetWidth;
    island.style.width = nextW + "px";

    if (islandHideAnim) {
      islandHideAnim.cancel();
      islandHideAnim = null;
    }

    if (!reducedMotion) {
      if (!islandVisible || lastIslandMsg === msg) {
        const grow = island.animate([
          { opacity: 0, transform: "translate(-50%, -14px) scale(0.62)" },
          { opacity: 1, transform: "translate(-50%, 1px) scale(1.06)", offset: 0.62 },
          { opacity: 1, transform: "translate(-50%, 0) scale(1)" }
        ], { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        grow.finished.catch(() => {});
      } else {
        if (islandBumpAnim) islandBumpAnim.cancel();
        islandBumpAnim = island.animate([
          { transform: "translate(-50%, 0) scale(1)" },
          { transform: "translate(-50%, 0) scale(0.95)" },
          { transform: "translate(-50%, 0) scale(1.035)" },
          { transform: "translate(-50%, 0) scale(1)" }
        ], { duration: 360, easing: "ease-out" });
        islandBumpAnim.finished.catch(() => {});
        textEl.animate([
          { opacity: 0, transform: "translateY(5px)" },
          { opacity: 0, transform: "translateY(5px)", offset: 0.25 },
          { opacity: 1, transform: "translateY(0)" }
        ], { duration: 260, easing: "ease-out" }).finished.catch(() => {});
      }
    }

    islandVisible = true;
    lastIslandMsg = msg;

    const dwell = tone === "error" ? 3400 : tone === "warn" ? 2800 : tone === "progress" ? 2600 : 2000;
    if (!reducedMotion) {
      // WAAPI delay + fill handles dismissal with zero JS timers.
      const h = island.animate([
        { opacity: 1, transform: "translate(-50%, 0) scale(1)", offset: 0 },
        { opacity: 0, transform: "translate(-50%, -10px) scale(0.8)", offset: 1 }
      ], { duration: 300, delay: dwell, easing: "cubic-bezier(0.4, 0, 1, 1)" });
      islandHideAnim = h;
      h.finished.then(() => {
        if (islandHideAnim !== h) return;
        island.classList.remove("visible");
        island.setAttribute("aria-hidden", "true");
        islandVisible = false;
        islandHideAnim = null;
      }).catch(() => {});
    } else {
      // Even in reduced motion, auto-hide via a finished fade animation (no setTimeout).
      const h = island.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, delay: dwell });
      islandHideAnim = h;
      h.finished.then(() => {
        if (islandHideAnim !== h) return;
        island.classList.remove("visible");
        island.setAttribute("aria-hidden", "true");
        islandVisible = false;
        islandHideAnim = null;
      }).catch(() => {});
    }
  }

  // --- Particle canvas engine (rAF runs only while live particles exist) ---

  let fxCanvas = null;
  let fxCtx = null;
  let particles = [];
  let fxRaf = 0;
  let fxLastTime = 0;
  let particleSeedCounter = 1001;

  function ensureFxCanvas() {
    if (!fxCanvas) {
      fxCanvas = document.getElementById("gmr-fx-canvas");
      if (!fxCanvas) {
        fxCanvas = document.createElement("canvas");
        fxCanvas.id = "gmr-fx-canvas";
        fxCanvas.setAttribute("aria-hidden", "true");
        document.body.appendChild(fxCanvas);
      }
      fxCtx = fxCanvas.getContext("2d");
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (fxCanvas.width !== Math.round(w * dpr) || fxCanvas.height !== Math.round(h * dpr)) {
      fxCanvas.width = Math.round(w * dpr);
      fxCanvas.height = Math.round(h * dpr);
      fxCanvas.style.width = w + "px";
      fxCanvas.style.height = h + "px";
    }
  }

  function startFxLoop() {
    if (fxRaf || reducedMotion) return;
    fxLastTime = performance.now();
    fxRaf = requestAnimationFrame(tickFx);
  }

  function tickFx(now) {
    fxRaf = 0;
    if (!fxCtx || reducedMotion) {
      particles = [];
      if (fxCtx) fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
      return;
    }
    const dt = Math.max(0.001, (now - fxLastTime) / 1000);
    fxLastTime = now;
    particles = stepParticles(particles, dt);

    const dpr = fxCanvas.width / Math.max(1, window.innerWidth);
    fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const p of particles) {
      fxCtx.save();
      fxCtx.globalAlpha = p.alpha;
      fxCtx.translate(p.x, p.y);
      fxCtx.rotate(p.rot);
      fxCtx.fillStyle = p.color;
      const s = p.size * (0.5 + 0.5 * p.alpha);
      fxCtx.fillRect(-s / 2, -s / 2, s, s);
      fxCtx.restore();
    }

    if (particles.length > 0) {
      fxRaf = requestAnimationFrame(tickFx);
    } else {
      fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  function themeColors(fallbackText) {
    const cs = getComputedStyle(document.documentElement);
    const accent = (cs.getPropertyValue("--accent") || "#2563eb").trim();
    const muted = (cs.getPropertyValue("--text-muted") || "#64748b").trim();
    return [fallbackText || accent, accent, muted];
  }

  function dissolveElement(el) {
    if (reducedMotion || !el || typeof buildDissolveParticles !== "function") return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    ensureFxCanvas();
    const cs = getComputedStyle(el);
    const p = buildDissolveParticles(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      { seed: particleSeedCounter += 37, gap: 6.5, colors: themeColors(cs.color) }
    );
    particles = particles.concat(p).slice(-1200);
    startFxLoop();
  }

  function sparkleAtElement(target) {
    if (reducedMotion || typeof buildSparkleParticles !== "function") return;
    const el = typeof target === "string" ? document.querySelector(target) : target;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    ensureFxCanvas();
    particles = particles.concat(buildSparkleParticles(rect.left + rect.width / 2, rect.top + rect.height / 2, {
      seed: particleSeedCounter += 53,
      count: 26,
      colors: themeColors("#22c55e")
    })).slice(-1200);
    startFxLoop();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && fxRaf) {
      cancelAnimationFrame(fxRaf);
      fxRaf = 0;
      particles = [];
      if (fxCtx && fxCanvas) {
        fxCtx.setTransform(1, 0, 0, 1, 0, 0);
        fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
      }
    }
  });

  // --- Liquid fusion tab indicator (two gooey blobs chasing the active tab) ---

  const liquid = {
    raf: 0,
    ready: false,
    a: { x: 0, y: 0, w: 0, h: 0 },
    b: { x: 0, y: 0, w: 0, h: 0 },
    bReleaseAt: 0,
    last: 0
  };

  function getActiveTabTarget() {
    const bar = document.getElementById("tab-bar");
    if (!bar || bar.offsetParent === null || bar.style.display === "none") return null;
    const active = bar.querySelector(".tab-item.active");
    if (!active) return null;
    const barRect = bar.getBoundingClientRect();
    const r = active.getBoundingClientRect();
    // Slight 2.5px vertical bleed lets the metaball bridge peek out beyond tab borders.
    return {
      x: r.left - barRect.left,
      y: r.top - barRect.top - 2.5,
      w: r.width,
      h: r.height + 5
    };
  }

  // shrink=0 -> round droplet (w = h); shrink=1 -> full capsule width, anchored by center.
  function dropletGoal(centerX, target, shrink) {
    const s = Math.max(0, Math.min(1, shrink));
    const roundH = target.h - 4;
    const minW = Math.min(target.w, roundH);
    const w = minW + (target.w - minW) * s;
    const h = roundH + (target.h - roundH) * s;
    return { x: centerX - w / 2, y: target.y + (target.h - h) / 2, w, h };
  }

  function applyLiquidStyles() {
    const track = document.getElementById("liquid-track");
    if (!track) return;
    const blobs = track.querySelectorAll(".liquid-blob");
    const bA = blobs[0];
    const bB = blobs[1];
    if (!bA || !bB) return;
    track.classList.add("active");
    const bar = document.getElementById("tab-bar");
    if (bar) bar.classList.add("liquid-ready");
    bA.style.width = liquid.a.w.toFixed(1) + "px";
    bA.style.height = liquid.a.h.toFixed(1) + "px";
    bA.style.transform = `translate3d(${liquid.a.x.toFixed(1)}px, ${liquid.a.y.toFixed(1)}px, 0)`;
    bB.style.width = liquid.b.w.toFixed(1) + "px";
    bB.style.height = liquid.b.h.toFixed(1) + "px";
    bB.style.transform = `translate3d(${liquid.b.x.toFixed(1)}px, ${liquid.b.y.toFixed(1)}px, 0)`;
  }

  function resetLiquidToTarget(instant) {
    const target = getActiveTabTarget();
    if (!target) {
      const track = document.getElementById("liquid-track");
      if (track) track.classList.remove("active");
      if (liquid.raf) { cancelAnimationFrame(liquid.raf); liquid.raf = 0; }
      return;
    }
    if (instant || reducedMotion || !liquid.ready) {
      liquid.a = { ...target };
      liquid.b = { ...target };
      liquid.ready = true;
      applyLiquidStyles();
      if (liquid.raf) { cancelAnimationFrame(liquid.raf); liquid.raf = 0; }
      return;
    }
    // Leading droplet travels to the new tab; trailing source droplet holds briefly
    // so gooey blur bridges the gap into a real stretching liquid neck, then merges in.
    liquid.bReleaseAt = performance.now() + 170;
    scheduleLiquidFrame();
  }

  function scheduleLiquidFrame() {
    if (liquid.raf || reducedMotion) return;
    liquid.last = performance.now();
    liquid.raf = requestAnimationFrame(stepLiquid);
  }

  function stepLiquid(now) {
    liquid.raf = 0;
    const target = getActiveTabTarget();
    if (!target || reducedMotion) {
      resetLiquidToTarget(true);
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - liquid.last) / 1000));
    liquid.last = now;

    const targetCenter = target.x + target.w / 2;
    const acx = liquid.a.x + liquid.a.w / 2;
    const bcx = liquid.b.x + liquid.b.w / 2;
    const distA = Math.abs(targetCenter - acx);

    const aGoal = dropletGoal(targetCenter, target, 1 - Math.min(1, distA / 150));
    const released = now >= liquid.bReleaseAt;
    const bCenterGoal = released ? acx : bcx;
    const distB = Math.abs(acx - bcx);
    const bShrink = released ? (1 - Math.min(1, distB / 130)) : 0;
    const bGoal = dropletGoal(bCenterGoal, target, bShrink);

    for (const k of ["x", "y", "w", "h"]) {
      liquid.a[k] = expApproach(liquid.a[k], aGoal[k], 20, dt);
      liquid.b[k] = expApproach(liquid.b[k], bGoal[k], released ? 13 : 18, dt);
    }
    applyLiquidStyles();

    const settled = released
      && Math.abs(aGoal.x - liquid.a.x) < 0.4 && Math.abs(aGoal.w - liquid.a.w) < 0.4
      && Math.abs(bGoal.x - liquid.b.x) < 0.4 && Math.abs(bGoal.w - liquid.b.w) < 0.4
      && Math.abs(aGoal.y - liquid.a.y) < 0.4 && Math.abs(bGoal.y - liquid.b.y) < 0.4;
    if (settled) {
      liquid.a = { ...target };
      liquid.b = { ...target };
      applyLiquidStyles();
      return; // rAF stops once merged — zero idle loops
    }
    liquid.raf = requestAnimationFrame(stepLiquid);
  }

  // --- Mirror theme transition (View Transition circular reveal + mirror light sweep) ---

  function playMirrorSweep(x) {
    if (reducedMotion) return;
    const sweep = document.createElement("div");
    sweep.className = "mirror-sweep";
    sweep.setAttribute("aria-hidden", "true");
    document.body.appendChild(sweep);
    const startX = Math.max(-200, (x || window.innerWidth / 2) - window.innerWidth * 0.55);
    const endX = window.innerWidth + 240;
    const anim = sweep.animate([
      { transform: `translate3d(${startX}px, 0, 0) skewX(-16deg)`, opacity: 0 },
      { opacity: 1, offset: 0.14 },
      { opacity: 1, offset: 0.8 },
      { transform: `translate3d(${endX}px, 0, 0) skewX(-16deg)`, opacity: 0 }
    ], { duration: 720, easing: "cubic-bezier(0.3, 0, 0.2, 1)" });
    anim.finished.then(() => sweep.remove()).catch(() => sweep.remove());
  }

  function mirrorThemeTransition(applyFn, event) {
    if (typeof applyFn !== "function") return;
    if (reducedMotion) {
      applyFn();
      return;
    }
    const hasCoords = event && typeof event.clientX === "number" && (event.clientX || event.clientY);
    const x = hasCoords ? event.clientX : window.innerWidth * 0.5;
    const y = hasCoords ? event.clientY : Math.min(window.innerHeight * 0.2, 120);
    if (typeof document.startViewTransition !== "function") {
      playMirrorSweep(x);
      applyFn();
      return;
    }
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 60;
    let vt;
    try {
      vt = document.startViewTransition(() => { applyFn(); });
    } catch (e) {
      applyFn();
      return;
    }
    vt.ready.then(() => {
      document.documentElement.animate([
        { clipPath: `circle(0px at ${x}px ${y}px)` },
        { clipPath: `circle(${radius.toFixed(0)}px at ${x}px ${y}px)` }
      ], {
        pseudoElement: "::view-transition-new(root)",
        duration: 700,
        easing: "cubic-bezier(0.32, 0, 0.18, 1)"
      });
      // Aurora glow tracing the expanding circular reveal edge.
      // Drop-shadow on group reads the already-clipped child silhouette, so the glow
      // sits on the OUTER edge of the expanding circle instead of being clipped away.
      document.documentElement.animate([
        { filter: "drop-shadow(0 0 0px rgba(99, 102, 241, 0)) drop-shadow(0 0 0px rgba(14, 165, 233, 0)) drop-shadow(0 0 0px rgba(15, 23, 42, 0))" },
        { filter: "drop-shadow(0 0 30px rgba(129, 140, 248, 0.95)) drop-shadow(0 0 12px rgba(34, 211, 238, 0.85)) drop-shadow(0 0 3px rgba(15, 23, 42, 0.55))", offset: 0.55 },
        { filter: "drop-shadow(0 0 0px rgba(99, 102, 241, 0)) drop-shadow(0 0 0px rgba(14, 165, 233, 0)) drop-shadow(0 0 0px rgba(15, 23, 42, 0))" }
      ], {
        pseudoElement: "::view-transition-group(root)",
        duration: 700,
        easing: "ease-out"
      });
      document.documentElement.animate([
        { opacity: 1, filter: "blur(0px)", transform: "scale(1)" },
        { opacity: 0.35, filter: "blur(1.2px)", transform: "scale(1.01)" }
      ], {
        pseudoElement: "::view-transition-old(root)",
        duration: 520,
        easing: "ease-out",
        fill: "both"
      });
    }).catch(() => {});
  }

  // --- Layered card micro-tilt (rAF throttled) ---

  const TILT_SELECTOR = ".theme-swatch-btn, .cmd-item";
  let tiltEl = null;
  let tiltEvent = null;
  let tiltRaf = 0;

  function clearTilt(el) {
    if (!el) return;
    el.style.removeProperty("--rx");
    el.style.removeProperty("--ry");
    el.style.removeProperty("--ty");
    el.classList.remove("gmr-tilting");
  }

  function applyPendingTilt() {
    tiltRaf = 0;
    if (!tiltEl || !tiltEvent || reducedMotion) return;
    const rect = tiltEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = (tiltEvent.clientX - rect.left) / rect.width - 0.5;
    const py = (tiltEvent.clientY - rect.top) / rect.height - 0.5;
    tiltEl.style.setProperty("--rx", (-py * 4.5).toFixed(2) + "deg");
    tiltEl.style.setProperty("--ry", (px * 5.5).toFixed(2) + "deg");
    tiltEl.style.setProperty("--ty", "-2px");
    tiltEl.classList.add("gmr-tilting");
  }

  function initMotion() {
    document.addEventListener("pointerover", (e) => {
      const el = e.target.closest && e.target.closest(TILT_SELECTOR);
      if (el && el !== tiltEl) {
        clearTilt(tiltEl);
        tiltEl = el;
      }
    });
    document.addEventListener("pointermove", (e) => {
      const el = e.target.closest && e.target.closest(TILT_SELECTOR);
      if (!el) return;
      tiltEl = el;
      tiltEvent = e;
      if (!tiltRaf) tiltRaf = requestAnimationFrame(applyPendingTilt);
    }, { passive: true });
    document.addEventListener("pointerout", (e) => {
      if (!tiltEl) return;
      const related = e.relatedTarget;
      if (related && tiltEl.contains(related)) return;
      clearTilt(tiltEl);
      tiltEl = null;
      tiltEvent = null;
    });

    const bar = document.getElementById("tab-bar");
    if (bar) {
      bar.addEventListener("scroll", () => resetLiquidToTarget(true), { passive: true });
    }
    window.addEventListener("resize", () => resetLiquidToTarget(true), { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => resetLiquidToTarget(true)).catch(() => {});
    }
  }

  window.__gmrMotion = {
    notify: notifyIsland,
    dissolveElement,
    sparkleAtElement,
    afterTabRender: (opts = {}) => resetLiquidToTarget(!!opts.instant),
    themeTransition: mirrorThemeTransition,
    init: initMotion
  };
})();
