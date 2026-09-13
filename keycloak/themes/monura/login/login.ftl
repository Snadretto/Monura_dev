<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false displayInfo=false; section>
  <#if section == "header">
  <#elseif section == "form">
    <main class="monura-shell">
      <section class="monura-form-panel" aria-labelledby="monura-login-heading">
        <div class="monura-topbar">
            <div class="monura-brand-lockup">
              <span class="monura-brand-mark">
                <img class="monura-brand-image monura-brand-image-dark" src="${url.resourcesPath}/img/monura_icon_dark.svg" alt="Monura logo" />
                <img class="monura-brand-image monura-brand-image-light" src="${url.resourcesPath}/img/monura_icon_light.svg" alt="Monura logo" />
              </span>
              <div class="monura-brand-copy">
                <p class="monura-eyebrow">Monura</p>
                <p class="monura-caption">Your household, organised</p>
              </div>
            </div>

            <button class="monura-theme-toggle" id="monura-theme-toggle" type="button" aria-label="Toggle theme">
              <span id="monura-theme-toggle-label">Theme</span>
            </button>
          </div>


        <div class="monura-login-heading"><h1 id="monura-login-heading">Welcome to Monura</h1><p>Sign in to your household workspace.</p></div>
          <#if message?has_content && (message.type != "warning" || !isAppInitiatedAction??)>
            <div class="monura-alert monura-alert-${message.type}" role="alert">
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
                <input id="rememberMe" name="rememberMe" type="checkbox" <#if login.rememberMe??>checked</#if> />
                <span>${msg("rememberMe")}</span>
              </label>
            </#if>

            <input type="hidden" name="credentialId" <#if auth.selectedCredential??>value="${auth.selectedCredential}"</#if> />
            <input class="monura-submit" name="login" id="kc-login" type="submit" value="${msg("doLogIn")}" />
          </form>


        <#if realm.password && realm.registrationAllowed && !registrationDisabled??>
          <p class="monura-panel-note">${msg("noAccount")} <a href="${url.registrationUrl}">${msg("doRegister")} </a></p>
        </#if>
      </section>
    </main>

    <script src="${url.resourcesPath}/js/theme-toggle.js"></script>
  </#if>
</@layout.registrationLayout>
