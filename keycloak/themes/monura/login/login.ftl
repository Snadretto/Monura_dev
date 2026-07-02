<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false displayInfo=false; section>
  <#if section == "header">
  <#elseif section == "form">
    <div class="monura-ambient monura-ambient-a"></div>
    <div class="monura-ambient monura-ambient-b"></div>

    <main class="monura-shell">
      <section class="monura-layout">
        <article class="monura-hero-panel">
          <div class="monura-topbar">
            <div class="monura-brand-lockup">
              <span class="monura-brand-mark">
                <img class="monura-brand-image monura-brand-image-dark" src="${url.resourcesPath}/img/monura_icon_dark.svg" alt="Monura logo" />
                <img class="monura-brand-image monura-brand-image-light" src="${url.resourcesPath}/img/monura_icon_light.svg" alt="Monura logo" />
              </span>
              <div class="monura-brand-copy">
                <p class="monura-eyebrow">Monura</p>
                <p class="monura-caption">Keycloak login theme</p>
              </div>
            </div>

            <button class="monura-theme-toggle" id="monura-theme-toggle" type="button" aria-label="Toggle theme">
              <span id="monura-theme-toggle-label">Theme</span>
            </button>
          </div>

          <div class="monura-hero-copy">
            <p class="monura-eyebrow">Identity</p>
            <h1>Sign in to Monura through Keycloak.</h1>
            <p class="monura-hero-text">
              This screen is mounted from the Monura repository so the live Keycloak login matches
              the website preview route, the protected app shell, and the local Docker stack.
            </p>

            <div class="monura-chip-row">
              <span class="monura-chip monura-chip-fresh">Realm: ${kcSanitize(realm.displayName!realm.name)?no_esc}</span>
              <span class="monura-chip monura-chip-calm">Mounted theme</span>
            </div>
          </div>

          <article class="monura-status-card">
            <p class="monura-kicker">Realm client</p>
            <h2>Redirects return to the Monura auth callback.</h2>
            <p>The imported `monura-web` client is wired to create the Monura session before the protected app opens.</p>
          </article>
        </article>

        <section class="monura-form-panel">
          <div class="monura-panel-heading">
            <div>
              <p class="monura-kicker">Authentication</p>
              <h2>Enter your credentials</h2>
            </div>
            <span class="monura-badge">Keycloak</span>
          </div>

          <#if message?has_content && (message.type != "warning" || !isAppInitiatedAction??)>
            <div class="monura-alert monura-alert-${message.type}">
              ${kcSanitize(message.summary)?no_esc}
            </div>
          </#if>

          <form id="kc-form-login" class="monura-form" data-form-type="login" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <div class="monura-field">
              <label for="username">${msg("usernameOrEmail")}</label>
              <#if usernameEditDisabled??>
                <input class="monura-input" id="username" type="text" data-form-type="username" value="${(login.username!'')}" disabled />
                <input type="hidden" name="username" value="${(login.username!'')}" />
              <#else>
                <input
                  class="monura-input"
                  tabindex="1"
                  id="username"
                  name="username"
                  type="text"
                  data-form-type="username"
                  value="${(login.username!'')}"
                  autocomplete="username"
                  autofocus
                  aria-invalid="<#if messagesPerField.existsError('username','password')>true<#else>false</#if>"
                />
              </#if>
              <#if messagesPerField.existsError("username","password")>
                <span class="monura-field-error" aria-live="polite">
                  ${kcSanitize(messagesPerField.getFirstError("username","password"))?no_esc}
                </span>
              </#if>
            </div>

            <div class="monura-field">
              <div class="monura-field-row">
                <label for="password">${msg("password")}</label>
                <#if realm.resetPasswordAllowed>
                  <a href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a>
                </#if>
              </div>
              <input
                class="monura-input"
                tabindex="2"
                id="password"
                name="password"
                type="password"
                data-form-type="password"
                autocomplete="current-password"
                aria-invalid="<#if messagesPerField.existsError('username','password')>true<#else>false</#if>"
              />
            </div>

            <#if realm.rememberMe && !usernameEditDisabled??>
              <label class="monura-check">
                <input tabindex="3" id="rememberMe" name="rememberMe" type="checkbox" <#if login.rememberMe??>checked</#if> />
                <span>${msg("rememberMe")}</span>
              </label>
            </#if>

            <input type="hidden" name="credentialId" <#if auth.selectedCredential??>value="${auth.selectedCredential}"</#if> />
            <input class="monura-submit" tabindex="4" name="login" id="kc-login" type="submit" value="${msg("doLogIn")}" />
          </form>

          <#if realm.password && realm.registrationAllowed && !registrationDisabled??>
            <p class="monura-panel-note">
              ${msg("noAccount")} <a href="${url.registrationUrl}">${msg("doRegister")}</a>
            </p>
          <#else>
            <p class="monura-panel-note">
              Credentials are handled by Keycloak; this theme only replaces the presentation layer
              with Monura branding.
            </p>
          </#if>
        </section>

        <aside class="monura-side-panel">
          <div class="monura-panel-heading">
            <div>
              <p class="monura-kicker">Context</p>
              <h2>What this mount provides</h2>
            </div>
          </div>

          <div class="monura-feature-list">
            <article class="monura-feature-card">
              <strong>Shared branding</strong>
              <p>The same Monura visual direction exists on the website preview page and the live Keycloak form.</p>
            </article>
            <article class="monura-feature-card">
              <strong>Local realm import</strong>
              <p>The Docker stack imports a `monura` realm and applies this theme automatically on startup.</p>
            </article>
            <article class="monura-feature-card">
              <strong>Website preview</strong>
              <p><a href="${properties.monuraAppUrl!"/"}">Return to the Monura `/login` route</a> to verify the site-side preview and redirect target.</p>
            </article>
          </div>
        </aside>
      </section>
    </main>

    <script src="${url.resourcesPath}/js/theme-toggle.js"></script>
  </#if>
</@layout.registrationLayout>
