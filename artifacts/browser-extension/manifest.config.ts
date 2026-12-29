import { defineManifest } from '@crxjs/vite-plugin'
import { loadEnv } from 'vite'
import pkg from './package.json' with { type: 'json' }

/**
 * Converts a URL (e.g. http://localhost:3000) into a valid Chrome MV3 match
 * pattern (`<scheme>://<host>/*`). Chrome rejects port numbers in match patterns,
 * so we intentionally use `hostname` rather than `host`/`origin`.
 */
export function toChromeHostPattern(raw: string): string {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported protocol: ${parsed.protocol}`)
    }
    return `${parsed.protocol}//${parsed.hostname}/*`
  } catch {
    throw new Error(`VITE_READWELL_API_URL is not a valid HTTP(S) URL: ${raw}`)
  }
}

/**
 * Build-time configuration (see .env.example). Production builds should set:
 *   VITE_READWELL_API_URL  e.g. https://api.readwell.app
 *   VITE_READWELL_APP_URL  e.g. https://readwell.app
 * Defaults target the local dev servers (api-server :3000, Expo web :8081).
 */
export default defineManifest(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiUrl = (env.VITE_READWELL_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
  // Validate the configured API URL at build time even though http/https wildcards cover it.
  toChromeHostPattern(apiUrl)

  return {
    manifest_version: 3,
    name: 'ReadWell: Read Web Articles & PDFs',
    short_name: 'ReadWell',
    version: pkg.version,
    description:
      'Read web articles, PDFs, and highlights through ReadWell — or take an inline comprehension quiz on any page.',
    minimum_chrome_version: '110',
    icons: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    },
    action: {
      default_title: 'ReadWell — Read & Quiz',
      default_popup: 'index.html',
      default_icon: {
        '16': 'icons/icon-16.png',
        '32': 'icons/icon-32.png',
        '48': 'icons/icon-48.png',
      },
    },
    background: {
      service_worker: 'src/background.ts',
      type: 'module',
    },
    permissions: ['storage', 'activeTab', 'contextMenus', 'scripting'],
    // Standard Chrome MV3 match patterns (never include :port numbers).
    // Needed so the service worker can fetch login-gated/intranet PDFs with the
    // reader's cookies (even when Chrome's built-in PDF viewer is active) and reach
    // user-configured ReadWell API endpoints.
    host_permissions: ['http://*/*', 'https://*/*'],
    content_scripts: [
      {
        matches: ['http://*/*', 'https://*/*'],
        js: ['src/content.ts'],
        run_at: 'document_idle',
      },
    ],
    commands: {
      'read-in-app': {
        suggested_key: { default: 'Alt+Shift+R', mac: 'Alt+Shift+R' },
        description: 'Open this page or PDF directly in ReadWell',
      },
      'save-page': {
        suggested_key: { default: 'Alt+Shift+S', mac: 'Alt+Shift+S' },
        description: 'Save this page or PDF to ReadWell',
      },
      'quiz-selection': {
        suggested_key: { default: 'Alt+Shift+Q', mac: 'Alt+Shift+Q' },
        description: 'Quiz me on selected text or this article',
      },
    },
  }
})
