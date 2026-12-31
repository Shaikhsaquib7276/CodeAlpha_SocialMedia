# ConnectLoop — Uptodown submission
Status: draft; do not submit until release gates pass.
Package: com.connectloop.nativeapp; version 0.12.1 (21); Android 7.0+; free.
Website: https://connectloop.onrender.com
Proposed category: Social / Communication.

## Short description
Connect with friends through messaging, social posts and audio and video calls.

## Long description
ConnectLoop brings social networking and everyday communication into one Android app. Create a profile, follow people, discover posts, share photos and videos, exchange direct messages and participate in group conversations. Make audio and video calls with compatible contacts. Network access is required; media and notification permissions are optional where supported. Features depend on the deployed service and device. Do not advertise offline messaging, end-to-end encryption or guaranteed call delivery.

## Release signing (local Windows PowerShell)
Use an existing production key if one exists. Otherwise create a dedicated key once, outside the repository:
```powershell
keytool -genkeypair -v -keystore "$HOME/connectloop-release.jks" -alias connectloop -keyalg RSA -keysize 2048 -validity 10000
$env:CONNECTLOOP_KEYSTORE = "$HOME/connectloop-release.jks"
$env:CONNECTLOOP_KEY_ALIAS = "connectloop"
$env:CONNECTLOOP_STORE_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Keystore password" -AsSecureString)).Password
$env:CONNECTLOOP_KEY_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Key password" -AsSecureString)).Password
cd android-native
.\gradlew.bat clean assembleRelease
Remove-Item Env:CONNECTLOOP_STORE_PASSWORD, Env:CONNECTLOOP_KEY_PASSWORD
```
If wrapper unavailable use installed Gradle compatible with project. Verify APK using Android SDK apksigner verify --verbose --print-certs. Keep key and passwords backed up privately. Never commit key or passwords. Verify Firebase config and register signing fingerprints where needed. Release APK expected under app/build/outputs/apk/release/. Debug-key installs may need uninstall before installing production-key build (local data may be lost).

## Release gates
- Build and verify signed APK; install on physical Android devices and test upgrade using same key.
- Test login, messaging, uploads, reports/blocking, notifications, calls on separate networks, logout and account deletion.
- Resolve backend timeout/cold-start issues; verify production OAuth, email, FCM, TURN and storage if advertised.
- Publish accurate privacy policy and support contact; verify actual data retention, deletion and sharing practices. No unverified encryption claims.
- Capture real portrait screenshots (feed, chats, profile, call screen using consenting test accounts), no private data. Use actual embedded app icon.
- Verify publisher identity and rights. Register at https://developers.uptodown.com/ and submit signed APK, listing, screenshots and requested fields; review approval required.
- Future releases: retain same package and signing key; increase versionCode and versionName. Upload and submit each update.
Official guide: https://support.uptodown.com/hc/en-us/articles/360053260491-How-to-publish-an-app-on-Uptodown
