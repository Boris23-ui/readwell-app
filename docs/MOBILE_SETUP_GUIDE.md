# ReadWell (Lire) — Mobile Native Setup Guide

This guide is tailored to your upgrade roadmap: **testing while waiting for your +16 GB RAM upgrade** (bringing your AMD Ryzen 5 2500U Windows PC from 16 GB to 32 GB), enabling hardware virtualization, and installing **Android Studio** and **macOS + Xcode**.

---

## 1. Right Now (While Waiting 10 Days)

Even before installing Android Studio or Xcode locally, you can test real compiled native binaries and verify both Swift & Kotlin modules in the cloud:

1. **Zero-secret GitHub Actions native build** (recommended):
   - Open your repository on GitHub → **Actions** → **Mobile Native Verification** → **Run workflow**.
   - Keep **`build_native_artifacts = true`**.
   - Downloads produced (retained 14 days):
     - `Lire-android-debug-apk` (`app-debug.apk` — install directly on any 64-bit Android phone!)
     - `Lire-ios-simulator-app` (`Lire.app` — compiles both `ReadWellLocalAI` and `ReadWellSpeech` Swift modules with Xcode on `macos-latest`)
2. **Expo Go (quick JS/UI preview on physical phone)**:
   ```bash
   pnpm --filter @workspace/readwell run mobile:go
   ```
   *(Note: custom local native modules `readwell-local-ai` and `readwell-speech` are skipped inside Expo Go and activate in dev-client / APK / IPA builds.)*
3. **EAS Cloud Build** (if you have an Expo account & `EXPO_TOKEN`):
   ```bash
   pnpm run mobile:eas:android -- --profile preview
   pnpm run mobile:eas:ios -- --profile development-simulator
   ```

---

## 2. Day 10 — Windows PC (32 GB RAM + AMD Ryzen 5 2500U + Android Studio)

### Step 2.1: Hardware & BIOS
1. Install the +16 GB RAM stick (target: **32 GB RAM**).
2. Boot into BIOS/UEFI → **Advanced** / **CPU Configuration** → enable **SVM Mode** (AMD hardware virtualization).
   *(Currently detected as `VirtualizationFirmwareEnabled: False`.)*
3. Boot back into Windows.

### Step 2.2: Install Android Studio
Install [Android Studio](https://developer.android.com/studio). During the Setup Wizard (or **Settings → Languages & Frameworks → Android SDK**), install:
- **SDK Platforms**: `Android 15.0 (API 35)`
- **SDK Tools**:
  - `Android SDK Build-Tools 35`
  - `NDK (Side by side)` *(required for React Native 0.81 / Reanimated 4 C++)*
  - `CMake`
  - `Android SDK Command-line Tools (latest)`
  - `Android Emulator`
  - `Android SDK Platform-Tools`

### Step 2.3: Run the Automated Windows Setup Script
Open **PowerShell as Administrator** inside `g:\readwell-app`:

```powershell
# Safe dry-run check first (changes nothing):
pnpm run mobile:setup:windows

# Apply all Windows optimizations & env vars (+ optional firewall rules for Wi-Fi phone testing):
powershell -NoProfile -ExecutionPolicy Bypass -File ./scripts/mobile/setup-windows-host.ps1 -Apply -ConfigureFirewall
```

What `-Apply` automates for you:
- Enables **Windows Long Paths** (`LongPathsEnabled=1`) — prevents RN 0.81 CMake/Ninja 260-char path failures.
- Enables **Windows Hypervisor Platform (`HypervisorPlatform`)** and **Virtual Machine Platform** (`WHPX` acceleration for AMD Android Emulator).
- Installs standalone **Node.js LTS (22+)** via `winget` and activates **pnpm** via Corepack.
- Sets User `JAVA_HOME` (Android Studio's bundled `jbr`), `ANDROID_HOME`, `ANDROID_SDK_ROOT`, and updates `PATH` with `platform-tools` and `emulator`.
- Writes `artifacts/readwell/android/local.properties` with the escaped SDK path.
- With `-ConfigureFirewall`, allows Private-network inbound traffic on TCP `3000` (API) and TCP `8081` (Metro).

**Reboot Windows once** so Hypervisor Platform and `LongPathsEnabled` take effect, then open a fresh terminal and run:

```powershell
pnpm install
pnpm run mobile:doctor
pnpm run mobile:prebuild
```

### Step 2.4: Create Your Android Emulator & Launch
1. In Android Studio → **Device Manager** → **Create Device** → pick `Pixel 8` → download **API 35 (`x86_64`)** system image.
   - Tip: allocate **4096 MB RAM** and **4 CPU cores** inside the AVD settings (plenty of headroom with 32 GB host RAM).
2. Run ReadWell natively on Android:
   ```powershell
   pnpm run mobile:android
   ```
   *(Builds target `arm64-v8a,x86_64` via `plugins/withMobileMonorepo.js`, cutting C++ compile times in half while supporting all 64-bit phones and your x86_64 emulator.)*

---

## 3. Day 10 — macOS + Xcode (iOS Simulator & iPhone)

1. Install **Xcode** from the Mac App Store, launch it once to accept the license and install the **iOS Simulator** runtime.
2. Ensure **Node.js 22+**, **git**, and **Homebrew** (recommended) are installed.
3. From the repository root on your Mac, run:
   ```bash
   bash scripts/mobile/setup-macos-host.sh
   ```
   This verifies Xcode/CLI tools, UTF-8 locale, Node 22+, pnpm, installs CocoaPods (via Homebrew if missing), runs `pnpm install` (hoisted layout), prebuilds `ios/` + `android/`, runs `pod install`, and executes `verify-native.mjs`.
4. Launch in Xcode or directly from the CLI:
   ```bash
   # Open in Xcode (required for signing onto a physical iPhone or App Store uploads)
   open artifacts/readwell/ios/Lire.xcworkspace

   # Or build & launch on the iOS Simulator
   pnpm run mobile:ios
   ```

---

## 4. Quick Reference Commands

| Command | Purpose |
| --- | --- |
| `pnpm run mobile:doctor` | Check RAM, virtualization, LongPaths, Node/pnpm, Android Studio, Xcode & LAN IP |
| `pnpm run mobile:setup:windows` | Safe dry-run Windows audit (`-Apply -ConfigureFirewall` in Admin PS to configure) |
| `pnpm run mobile:setup:macos` | Full macOS + Xcode + CocoaPods + prebuild setup |
| `pnpm run mobile:prebuild` | Generate native `android/` (and `ios/` on macOS/Linux) |
| `pnpm run mobile:verify` | Validate lockfile sync, autolinking (`readwell-local-ai`, `readwell-speech`), manifest & ABIs |
| `pnpm run mobile:android` | Compile & run on Android emulator or USB device |
| `pnpm run mobile:ios` | Compile & run on iOS Simulator or iPhone (macOS) |
| `pnpm run mobile:dev` | Start Metro bundler for an installed dev client |

### Physical Phone Testing Over Wi-Fi
Run `pnpm run mobile:doctor` to see your PC's detected private LAN IPv4 address (e.g., `192.168.1.42`). Start the Express API server (`:3000`) and set `EXPO_PUBLIC_API_URL=http://<LAN_IP>:3000` in `artifacts/readwell/.env` so your phone reaches both the API and Metro over your local Wi-Fi.
