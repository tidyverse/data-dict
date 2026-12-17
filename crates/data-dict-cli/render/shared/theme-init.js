/* Picks the colour scheme before the page first paints, and keeps it in step
   with a page that embeds this one (the pin preview on Posit Connect shows the
   dictionary in an iframe and writes `data-theme` on its own <html>).

   Order of precedence: the embedding page, then the reader's saved choice
   (`dd-theme`), then the system. A cross-origin parent can't be read, which
   falls through to the saved choice. */
(() => {
  const root = document.documentElement;

  function hostTheme() {
    try {
      if (window.parent === window) return null;
      const host = window.parent.document.documentElement;
      return host.dataset.theme || (host.classList.contains("dark") ? "dark" : null);
    } catch {
      return null;
    }
  }

  const host = hostTheme();
  if (host) {
    root.dataset.theme = host;
    try {
      new MutationObserver(() => {
        const next = hostTheme();
        if (next) root.dataset.theme = next;
      }).observe(window.parent.document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme"],
      });
    } catch {
      // the parent went away or turned cross-origin; keep the last theme
    }
    return;
  }

  try {
    const chosen = localStorage.getItem("dd-theme");
    if (chosen) root.dataset.theme = chosen;
  } catch {
    // file:// can refuse storage; following the system is a fine fallback
  }
})();
