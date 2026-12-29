#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_DIR="$REPO_ROOT/artifacts/readwell"

echo "=== ReadWell (Lire) macOS + Xcode Setup ==="

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: This script is intended for macOS. On Windows use scripts/mobile/setup-windows-host.ps1."
  exit 1
fi

export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

echo "[1/6] Checking Xcode & Command Line Tools..."
if ! xcode-select -p >/dev/null 2>&1; then
  echo "Command Line Tools missing. Run: xcode-select --install"
  exit 1
fi
echo "  xcode-select: $(xcode-select -p)"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "ERROR: Xcode is not installed. Install Xcode from the Mac App Store first."
  exit 1
fi
xcodebuild -version

echo "[2/6] Checking Node.js 22+ and pnpm..."
if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js not found. Install Node 22 LTS via Homebrew (brew install node@22) or nvm."
  exit 1
fi
echo "  node: $(node -v)"

if ! command -v pnpm >/dev/null 2>&1; then
  if command -v corepack >/dev/null 2>&1; then
    echo "Enabling pnpm via corepack..."
    corepack enable
    corepack prepare pnpm@latest --activate
  else
    echo "ERROR: pnpm not found. Install with: npm install -g pnpm"
    exit 1
  fi
fi
echo "  pnpm: $(pnpm -v)"

echo "[3/6] Checking CocoaPods..."
if ! command -v pod >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Installing CocoaPods via Homebrew..."
    brew install cocoapods
  else
    echo "ERROR: CocoaPods ('pod') not found. Install Homebrew or run: sudo gem install cocoapods"
    exit 1
  fi
fi
echo "  pod: $(pod --version)"

echo "[4/6] Installing monorepo dependencies (hoisted for Gradle/CocoaPods)..."
cd "$REPO_ROOT"
pnpm install

echo "[5/6] Generating native iOS & Android projects via Expo prebuild..."
node "$REPO_ROOT/scripts/mobile/prebuild-mobile.mjs" --clean

echo "[6/6] Installing iOS CocoaPods & verifying native configuration..."
cd "$APP_DIR/ios"
pod install
cd "$REPO_ROOT"
node "$REPO_ROOT/scripts/mobile/verify-native.mjs"

echo ""
echo "=== macOS setup complete! ==="
echo "Next steps:"
echo "  • Open Xcode:        open artifacts/readwell/ios/Lire.xcworkspace"
echo "  • Run iOS Simulator: pnpm run mobile:ios"
echo "  • Run Doctor:        pnpm run mobile:doctor"
