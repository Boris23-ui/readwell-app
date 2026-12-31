# ReadWell

ReadWell is a Duolingo-style AI reading companion. Import a PDF or text
document, read it page by page, and use generated quizzes to check
understanding while building a consistent reading habit.

The project is split into an Expo mobile app and an Express API server in a
pnpm monorepo.

## Repository

Public GitHub repository: <https://github.com/Boris23-ui/readwell-app>

For coding-agent context, architecture decisions, workflows, and safe Gemini
API usage, see [`AGENTS.md`](AGENTS.md).

## Tech stack

- **Mobile app:** Expo 54, React Native 0.81.5 (New Architecture + Hermes), Expo Router, TypeScript
- **Local native modules:** `readwell-local-ai` (Apple Foundation Models / Android AICore Gemini Nano), `readwell-speech` (iOS `AVSpeechSynthesizer` / Android `TextToSpeech`), and `readwell-tinyasr` (on-device TinyASR speech recognition via Rust/C-API + WebAssembly)
- **API:** Express 5, TypeScript, OpenAPI-generated client and Zod schemas
- **AI:** Google Gemini API (server-side) + optional on-device/LAN local AI
- **Storage:** Replit Object Storage for uploaded PDFs and rendered page images
- **Workspace:** pnpm workspaces (`node-linker=hoisted`) and Node.js 22+

## Project structure

```text
artifacts/
├── api-server/         Express API (extraction, PDF rendering, storage, quizzes, coach, billing bridge)
├── browser-extension/  Web clipper companion extension
├── landing-page/       Marketing & role-entry site
├── mockup-sandbox/     Isolated component preview server
└── readwell/           React Native (Expo 54) Android, iOS & web app
    ├── modules/
    │   ├── readwell-local-ai/  On-device AI native module (Swift/Kotlin)
    │   ├── readwell-speech/    Zero-dependency native TTS module (Swift/Kotlin)
    │   └── readwell-tinyasr/   On-device TinyASR speech recognition (Rust/C/Swift/Kotlin)
    ├── public/tinyasr/         Prebuilt SIMD & Relaxed-SIMD WebAssembly binaries (Web only)
    └── plugins/                Expo config plugins (cleartext LAN, minSdk 26, Gradle JVM/AndroidX)
```

## Prerequisites

- Node.js 24
- pnpm
- Expo Go on a physical iOS or Android device, if testing the mobile app
- A configured environment with:
  - a Supabase project (Auth + Postgres)
  - Replit Object Storage
  - a Google Gemini API key, such as one created in Google AI Studio

Install dependencies from the repository root:

```bash
pnpm install
```

## Run the API server

The API server requires `PORT`. In Replit, the configured API workflow supplies
it automatically:

```bash
pnpm --filter @workspace/api-server run dev
```

The health endpoint is:

```text
GET /api/healthz
```

For a local shell outside the Replit workflow, provide a port explicitly:

```bash
PORT=5000 pnpm --filter @workspace/api-server run dev
```

PDF uploads also require the server's object-storage variables:

- `DATABASE_URL`
- `PRIVATE_OBJECT_DIR`
- `PUBLIC_OBJECT_SEARCH_PATHS`

Quiz generation calls Google's Gemini API directly. Keep the API key on the
server:

- `GEMINI_API_KEY` — required Google Gemini API key
- `GEMINI_MODEL` — optional model name; defaults to `gemini-3.6-flash`

Create or manage the key in Google AI Studio, then add it to the Replit
Secrets manager as `GEMINI_API_KEY`. A Google AI Pro subscription can be used
with the Google Gemini API, but API usage and quotas are still governed by the
Google AI API project associated with the key.

Do not commit these values or put them in the mobile app bundle.

## Run the React Native app (Android & iOS)

Generate the native projects (`android/` locally on Windows/macOS/Linux; `ios/` on macOS/Linux CI or EAS Build):

```bash
pnpm run mobile:prebuild
```

Run directly on an Android emulator/device or iOS Simulator/device:

```bash
# Android (Android Studio / emulator / USB device)
pnpm run mobile:android

# iOS (macOS + Xcode + CocoaPods)
pnpm run mobile:ios

# Start Metro for an installed dev client
pnpm run mobile:dev
```

Verify monorepo lockfile sync, native autolinking (`readwell-local-ai`, `readwell-speech`, `readwell-tinyasr`), generated Android/iOS config, and native Metro production bundles:

```bash
pnpm run mobile:verify
# Or include full Android + iOS Metro export bundles:
node scripts/mobile/verify-native.mjs --bundle
```

Build standalone APKs, Android App Bundles, or iOS IPAs with EAS Build:

```bash
pnpm run mobile:eas:android
pnpm run mobile:eas:ios
```

`artifacts/readwell/eas.json` defines `development`, `development-simulator`, `preview` (APK / internal IPA), and `production` (AAB / App Store IPA) profiles. Native PayPal checkout uses `/api/billing/mobile-return` as an allowlisted deep-link bridge (`readwell://`, `exp://`, `exps://`).

For the full Windows (AMD Ryzen / Hypervisor / Android Studio) and macOS + Xcode setup walkthrough, see [`docs/MOBILE_SETUP_GUIDE.md`](docs/MOBILE_SETUP_GUIDE.md). Check your host readiness anytime with:

```bash
pnpm run mobile:doctor
```

Start the Expo dev server (e.g. Expo Go) with:

```bash
pnpm --filter @workspace/readwell run dev
```

For web-only preview:

```bash
pnpm --filter @workspace/readwell exec expo start --web
```

When importing a document on a device, the app sends the selected local file
using React Native's `{ uri, name, type }` upload shape. Keep the Expo
development server and API server running while testing imports and PDF page
images.

## Checks

Run the full workspace typecheck:

```bash
pnpm run typecheck
```

Run the API tests:

```bash
pnpm --filter @workspace/api-server test
```

Run the ReadWell tests:

```bash
pnpm --filter @workspace/readwell test
```

Build all packages:

```bash
pnpm run build
```

## Development notes

- Use pnpm rather than npm or Yarn; the repository enforces this during
  installation.
- API routes are mounted under `/api`.
- PDF pages are rendered and stored on the server. The mobile app resolves
  stored object paths through the API rather than assuming the object URL is
  directly public.
- Keep uploaded files and generated page images in object storage; do not add
  them to Git.

## License

This project is currently distributed without a separate open-source license
file. Add a `LICENSE` file before accepting external contributions under
specific reuse terms.