/* Picks the colour scheme before the page first paints, and keeps it in step
   with a page that embeds this one (the pin preview on Posit Connect shows the
   dictionary in an iframe and writes `data-theme` on its own <html>).

   When the page is embedded in a same-origin page, the host's theme wins, and
   a local toggle lasts only until the host changes. With no host theme (not
   embedded, a cross-origin parent, or a host that sets neither `data-theme` nor
   the `dark` class) the reader's saved choice (`dd-theme`) applies, then the
   system scheme. */
(() => {
  const root = document.documentElement;

  /* "light" or "dark" from the embedding page, or null when there is none. */
  function hostTheme() {
    try {
      if (window.parent === window) return null;
      const host = window.parent.document.documentElement;
      const theme = host.dataset.theme || (host.classList.contains("dark") ? "dark" : null);
      return theme === "light" || theme === "dark" ? theme : null;
    } catch {
      return null;
    }
  }

  /* The scheme with no host override: the saved choice, else the system's. */
  function ownTheme() {
    try {
      const chosen = localStorage.getItem("dd-theme");
      if (chosen) return chosen;
    } catch {
      // file:// can refuse storage; following the system is a fine fallback
    }
    return null;
  }

  function apply() {
    const theme = hostTheme() ?? ownTheme();
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
  }

  apply();

  if (window.parent !== window) {
    try {
      new MutationObserver(apply).observe(window.parent.document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme"],
      });
    } catch {
      // a cross-origin parent can't be watched; the saved choice stands
    }
  }
})();
