const elements = {
  themeToggle: document.getElementById("auth-theme-toggle"),
  themeToggleLabel: document.getElementById("auth-theme-toggle-label"),
  realmBadge: document.getElementById("auth-realm-badge"),
  clientBadge: document.getElementById("auth-client-badge"),
  primaryAction: document.getElementById("login-primary-action"),
  secondaryAction: document.getElementById("login-secondary-action"),
  statusCard: document.getElementById("auth-status-card"),
  statusKicker: document.getElementById("auth-status-kicker"),
  statusTitle: document.getElementById("auth-status-title"),
  statusDetail: document.getElementById("auth-status-detail"),
};

function readNextPath() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get("next") || "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/auth/")) {
    return "/";
  }
  return next;
}

function readStoredTheme() {
  try {
    return window.localStorage.getItem("monura-theme");
  } catch {
    return null;
  }
}

function storeTheme(theme) {
  try {
    window.localStorage.setItem("monura-theme", theme);
  } catch {
    return;
  }
}

function getPreferredTheme() {
  const storedTheme = readStoredTheme();
  if (storedTheme === "light" || storedTheme === "dark") {
    return storedTheme;
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme, persist = false) {
  document.documentElement.dataset.theme = theme;

  const currentLabel = `${theme.charAt(0).toUpperCase()}${theme.slice(1)} mode`;
  const nextTheme = theme === "dark" ? "light" : "dark";
  elements.themeToggleLabel.textContent = currentLabel;
  elements.themeToggle.setAttribute("title", `Switch to ${nextTheme} mode`);
  elements.themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
  elements.themeToggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");

  if (persist) {
    storeTheme(theme);
  }
}

function setStatus({ tone, kicker, title, detail }) {
  elements.statusCard.dataset.tone = tone;
  elements.statusKicker.textContent = kicker;
  elements.statusTitle.textContent = title;
  elements.statusDetail.textContent = detail;
}

function applyAuthConfig(config) {
  const realm = config.realm || "monura";
  const clientId = config.clientId || "monura-web";
  const nextPath = readNextPath();
  const loginUrl = new URL(config.loginUrl || "/auth/login", window.location.origin);
  loginUrl.searchParams.set("next", nextPath);

  elements.realmBadge.textContent = `Realm: ${realm}`;
  elements.clientBadge.textContent = `Client: ${clientId}`;

  if (config.authenticated && config.user) {
    elements.primaryAction.textContent = "Open protected app";
    elements.primaryAction.href = nextPath;
    elements.secondaryAction.textContent = "Sign out";
    elements.secondaryAction.href = config.logoutUrl || "/auth/logout";
    setStatus({
      tone: "success",
      kicker: "Session",
      title: `Signed in as ${config.user.displayName || config.user.username}.`,
      detail: "The Monura app shell and pantry API are now protected by the current login session.",
    });
    return;
  }

  elements.primaryAction.textContent = "Open Keycloak login";
  elements.primaryAction.href = loginUrl.toString();
  elements.secondaryAction.textContent = "Retry secure login";
  elements.secondaryAction.href = loginUrl.toString();
}

async function loadAuthConfig() {
  const response = await fetch("/api/auth-config");
  if (!response.ok) {
    throw new Error("Could not load the Keycloak login configuration.");
  }

  return response.json();
}

function describeRedirectState() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  const logout = params.get("logout");

  if (error) {
    return {
      tone: "warning",
      kicker: "Authentication",
      title: "Keycloak returned an authentication error.",
      detail: `The login flow redirected back with "${error}". Check the realm client and redirect URI configuration.`,
    };
  }

  if (logout) {
    return {
      tone: "calm",
      kicker: "Session",
      title: "Signed out of the Monura application session.",
      detail: "Use the login action to start a new Keycloak sign-in flow.",
    };
  }

  return {
    tone: "progress",
    kicker: "Redirect",
    title: "Forwarding to the live Keycloak login form.",
    detail: "You will enter your username and password on the next screen. If the redirect does not happen, use the secure login action.",
  };
}

function shouldAutoRedirect() {
  const params = new URLSearchParams(window.location.search);
  return !params.get("error") && !params.get("logout");
}

async function initialize() {
  applyTheme(getPreferredTheme());
  elements.themeToggle.addEventListener("click", () => {
    const currentTheme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(currentTheme === "dark" ? "light" : "dark", true);
  });

  setStatus(describeRedirectState());

  try {
    const config = await loadAuthConfig();
    applyAuthConfig(config);
    if (!config.authenticated && shouldAutoRedirect()) {
      window.location.replace(elements.primaryAction.href);
      return;
    }
  } catch (error) {
    setStatus({
      tone: "warning",
      kicker: "Configuration",
      title: "The login preview could not load its Keycloak settings.",
      detail: error.message,
    });
  }
}

initialize();
