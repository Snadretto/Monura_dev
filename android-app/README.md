# Monura Android

This is a small, stateless Android shell for the public Monura web application. It renders Monura
inside an Android `WebView`, so Pantry, Planning (including recipes and weekly meals),
Budget, Vehicles and Keycloak behavior come from the selected server. Recipe planning
requires no native database or app-specific migration. Desktop/mobile Chromium checks
do not establish physical Android/WebView acceptance; see
[the release handover](../docs/planning-acceptance.md).

## Privacy behavior

- No native database, preferences, analytics, or saved server URL.
- The server URL exists only in activity memory and must be selected on each fresh app launch.
- WebView cache, cookies, form data, and web storage are cleared on launch, server change, and normal
  activity destruction.
- Android backup is disabled and screenshots/recents snapshots are blocked.
- A session cookie exists transiently while the authenticated WebView is active; this is required for
  Monura authentication.
- Receipt text files are opened through Android's document picker.
- A user-requested JSON/CSV export is streamed directly to the external document selected by the user.

Android can kill a process without running lifecycle cleanup. The next launch therefore clears all
WebView state before any server is loaded.

## Network policy

Custom Monura instances must use HTTPS. Cleartext HTTP is allowed only for the two existing hosts
documented in `CODEX_CONTEXT.md`:

- `https://monura.snadro.ddns.net`
- `https://keycloak.snadro.ddns.net`

Move both deployments to HTTPS before handling real credentials over a public network. Once that is
done, update the default URL and remove the compatibility entries from
`app/src/main/res/xml/network_security_config.xml`.

## Build

Prerequisites:

- JDK 17
- Android SDK Platform 35 and Build Tools 35

From this directory:

```powershell
.\gradlew.bat assembleDebug
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

For a release build, configure an Android signing key through a local Gradle configuration. Do not
commit keystores or passwords.
