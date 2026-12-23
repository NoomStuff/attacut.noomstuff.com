// The page opens at the top, also after a reload. Links to a section still work.
history.scrollRestoration = "manual";
if (location.hash && performance.getEntriesByType("navigation")[0]?.type === "reload") {
  history.replaceState(null, "", location.pathname + location.search);
  window.scrollTo({ top: 0, behavior: "instant" });
}

document.addEventListener("DOMContentLoaded", () => {
  if (typeof Lenis === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.documentElement.style.scrollBehavior = "auto";
  new Lenis({ autoRaf: true, anchors: { offset: -64 } });
});
