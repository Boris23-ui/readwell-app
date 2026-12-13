# ReadWell Browser Extension (Manifest V3)

Turn any web article, PDF (public, arXiv, embedded, or behind a login), right-clicked link, or highlighted passage into a ReadWell reading session — or open the inline comprehension Quiz Me drawer without leaving the page.

## Features

- **Read in ReadWell (1-click handoff)**: Extracts clean article prose or PDF text, stages it via `POST /api/clips`, and opens the ReadWell app directly with zero double-extraction and zero URL truncation.
- **Smart Article & Paywall Capture**: Readability-style DOM scoring strips navigation, ads, cookie banners, and hidden nodes; preserves richer logged-in browser prose when server fetches hit paywalls or SPAs.
- **Full PDF Support**: Handles direct `.pdf` URLs, arXiv `/pdf/ID` URLs, embedded `<embed>`/`<iframe>` PDFs, and login-gated/intranet PDFs (via browser cookie download + `/api/extract-text` upload fallback).
- **Inline Quiz Me Drawer**: Highlight 50+ characters (or click **Quiz This Page** / press `Alt+Shift+Q`) for a 5-question evidence-quoted comprehension quiz rendered inside a Shadow DOM Warm Felt drawer.
- **Context Menus & Shortcuts**:
  - `Alt+Shift+R` — Open current page or PDF in ReadWell
  - `Alt+Shift+S` — Save current page or PDF to your shelf
  - `Alt+Shift+Q` — Quiz selected text or current article
  - Right-click any link → Read or Save linked page/PDF
- **Origin-Locked Account Auto-Sync**: Signing in on the configured ReadWell web app origin automatically syncs your account & Pro entitlements to the extension.

## Development & Packaging

```bash
# Run unit & integration tests
pnpm --filter browser-extension test

# Typecheck & lint
pnpm --filter browser-extension run typecheck
pnpm --filter browser-extension run lint

# Build unpacked extension to dist/
pnpm --filter browser-extension run build

# Build & package zip + latest.json into the website downloads directory
pnpm run extension:package
```

For production builds targeting hosted ReadWell URLs, copy `.env.example` to `.env.production` before running `pnpm run extension:package`.

## Loading Unpacked in Chrome / Edge / Brave / Arc

1. Download and unzip `readwell-extension.zip` (or build locally into `dist/`).
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the unzipped folder (containing `manifest.json`).
