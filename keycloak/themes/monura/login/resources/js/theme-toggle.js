(function () {
  var themeToggle = document.getElementById("monura-theme-toggle");
  var themeToggleLabel = document.getElementById("monura-theme-toggle-label");

  function readStoredTheme() {
    try {
      return window.localStorage.getItem("monura-theme");
    } catch (error) {
      return null;
    }
  }

  function storeTheme(theme) {
    try {
      window.localStorage.setItem("monura-theme", theme);
    } catch (error) {
      return;
    }
  }

  function getPreferredTheme() {
    var storedTheme = readStoredTheme();
    if (storedTheme === "light" || storedTheme === "dark") {
      return storedTheme;
    }

    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;

    if (themeToggle && themeToggleLabel) {
      var currentLabel = theme.charAt(0).toUpperCase() + theme.slice(1) + " mode";
      var nextTheme = theme === "dark" ? "light" : "dark";
      themeToggleLabel.textContent = currentLabel;
      themeToggle.setAttribute("title", "Switch to " + nextTheme + " mode");
      themeToggle.setAttribute("aria-label", "Switch to " + nextTheme + " mode");
      themeToggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
    }

    if (persist) {
      storeTheme(theme);
    }
  }

  applyTheme(getPreferredTheme(), false);

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var currentTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      applyTheme(currentTheme === "dark" ? "light" : "dark", true);
    });
  }
})();
