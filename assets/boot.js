// Synchronous cold-start pre-seeding loaded BEFORE all stylesheets.
// Sets data-theme and initial layout classes from URL hints passed by the Go launcher
// so the first painted frame already matches the saved theme (zero white flash / FOUC),
// and mounts a theme-tinted boot splash that dissolves via WAAPI once content is ready.
(function () {
  "use strict";

  const BOOT_THEMES = ["light", "sepia", "forest", "dark", "nord", "system"];

  function parseBootHints(search) {
    const params = new URLSearchParams(search || "");
    const rawTheme = params.get("theme") || "light";
    const theme = BOOT_THEMES.includes(rawTheme) ? rawTheme : "light";
    return {
      theme,
      sidebarHidden: params.get("sb") === "1"
    };
  }

  function isValidBootTheme(value) {
    return BOOT_THEMES.includes(value);
  }

  const api = { parseBootHints, isValidBootTheme };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    window.__gmrBootUtils = api;
  }

  if (typeof document === "undefined" || typeof location === "undefined") return;

  const rootEl = document.documentElement;
  const hints = parseBootHints(location.search);
  rootEl.setAttribute("data-theme", hints.theme);
  rootEl.classList.add("booting");
  if (hints.sidebarHidden) rootEl.classList.add("boot-sb-hidden");

  window.__gmrBootHints = hints;
  let splashDone = false;

  window.finishBootSplash = function finishBootSplash() {
    if (splashDone) return;
    splashDone = true;
    rootEl.classList.remove("booting", "boot-sb-hidden");
    const splash = document.getElementById("boot-splash");
    if (!splash) return;
    splash.style.pointerEvents = "none";
    splash.setAttribute("aria-hidden", "true");
    if (typeof splash.animate === "function") {
      const anim = splash.animate(
        [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.985)" }],
        { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" }
      );
      anim.finished.then(() => splash.remove()).catch(() => splash.remove());
    } else {
      splash.remove();
    }
  };

  // Safety net: if any startup RPC hangs, dissolve the splash via a pure WAAPI-delayed
  // promise (no setTimeout polling) after 4s so the user never gets stuck on a splash.
  try {
    const guard = rootEl.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1, delay: 4000 });
    guard.finished.then(() => window.finishBootSplash()).catch(() => window.finishBootSplash());
  } catch (e) {}
})();
