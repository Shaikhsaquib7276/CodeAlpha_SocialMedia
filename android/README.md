# ConnectLoop Android — first installable test version

This is a browser-backed Android app (Trusted Web Activity), not the final native messaging client. It keeps the website and its existing backend, Google OAuth, session cookies, database and media URLs unchanged. A supporting browser is required. No embedded WebView authentication, new server, paid service or Play Store publishing is configured.

## Build

Use JDK 17, Gradle 8.11.1 and Android SDK 36. Import this folder in Android Studio, or from the repository root run:

```powershell
$env:CONNECTLOOP_ANDROID_ORIGIN = "https://YOUR-ACTUAL-RENDER-HOST.onrender.com"
cd android
gradle :app:assembleDebug :app:lintDebug
```

Replace the example with the exact deployed HTTPS origin, without a trailing slash. The build will reject missing, insecure, or malformed origins. Output: `app/build/outputs/apk/debug/app-debug.apk`.

## GitHub Actions

Set repository Actions variable `CONNECTLOOP_ANDROID_ORIGIN` to the real deployed origin, then rerun the Android APK workflow on this branch (or use manual dispatch after the workflow is available on the default branch). Download the artifact named **ConnectLoop-Android-debug** from the completed run. With no real origin configured, CI uses example.invalid only for compilation, and does not publish an unusable APK. Android CI is separate from the website's production CI.

The debug APK uses an ephemeral debug signing certificate on CI; successive builds may require uninstalling the previous debug build. Never use the debug signing identity for a public production release. The workflow generates an assetlinks.json candidate matching the signing certificate; use it only for a test origin you control. A production fullscreen TWA requires a stable release signing key and verification via the production website's /.well-known/assetlinks.json. Without domain verification a browser Custom Tab with browser controls is expected. The website is not changed by this branch.

## Device verification

After installing the configured APK, verify email and Google login, recovery, feeds, chat, uploads, audio/video calls, permission prompts, notifications and deep links on actual Android devices. Browser-managed web push and calls are not native Android background services and may be limited by browser/OS behavior.

Native Android push registration, foreground/background calling services, native call UI, app launcher notification counts, offline messaging and a release-signed app bundle are separate development phases. Do not publish or enable paid services without authorization.
