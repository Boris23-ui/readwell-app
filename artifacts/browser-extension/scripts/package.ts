/**
 * Packages the built extension (dist/) into a distributable Chrome MV3 zip.
 *
 *   node scripts/package.ts [--out <dir>]
 *
 * Writes into <out> (default: ./release):
 *   readwell-extension-v<version>.zip   versioned archive
 *   readwell-extension.zip              stable "latest" filename for download links
 *   latest.json                         { version, manifestVersion, file, versionedFile, sha256, bytes, files }
 *
 * Run `pnpm run build` first (the `package` npm script does both).
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createZip, type ZipEntry } from './zip.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Validates Chrome Extension match patterns (https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns).
 * Rejects port numbers (e.g. `http://localhost:3000/*`) which Chrome refuses to load.
 */
export function isValidChromeMatchPattern(pattern: string): boolean {
  if (pattern === '<all_urls>') return true
  const m = /^(https?|\*|file):\/\/([^/]*)\/(.*)$/.exec(pattern)
  if (!m) return false
  const [, scheme, host] = m
  if (scheme === 'file') return host === ''
  if (!host) return false
  // Chrome match patterns forbid port numbers in the host component.
  if (host.includes(':')) return false
  if (host === '*') return true
  if (host.startsWith('*.')) {
    const rest = host.slice(2)
    return rest.length > 0 && !rest.includes('*')
  }
  return !host.includes('*')
}

function readPngDimensions(data: Uint8Array): { width: number; height: number } | null {
  if (data.byteLength < 24) return null
  const buf = Buffer.from(data.subarray(0, 24))
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) return null
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  }
}

export function validateChromeManifest(entries: ZipEntry[]): {
  version: string
  manifestVersion: number
} {
  const byName = new Map(entries.map((e) => [e.name, e.data]))
  const manifestData = byName.get('manifest.json')
  if (!manifestData) throw new Error('dist/manifest.json missing. Did the build succeed?')

  const manifest = JSON.parse(Buffer.from(manifestData).toString('utf8')) as {
    manifest_version?: number
    name?: string
    short_name?: string
    version?: string
    description?: string
    icons?: Record<string, string>
    action?: { default_popup?: string; default_icon?: string | Record<string, string> }
    background?: { service_worker?: string }
    host_permissions?: string[]
    content_scripts?: Array<{ matches?: string[]; js?: string[]; css?: string[] }>
    web_accessible_resources?: Array<{ matches?: string[]; resources?: string[] }>
  }

  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`)
  }
  if (!manifest.name || manifest.name.length > 45) {
    throw new Error(`manifest.name must be 1–45 characters for Chrome (got ${manifest.name?.length ?? 0})`)
  }
  if (manifest.short_name && manifest.short_name.length > 12) {
    throw new Error(`manifest.short_name must be <= 12 characters (got ${manifest.short_name.length})`)
  }
  if (!manifest.version || !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
    throw new Error(`Invalid Chrome extension version: ${manifest.version}`)
  }
  if (manifest.description && manifest.description.length > 132) {
    throw new Error(
      `manifest.description exceeds Chrome's 132-character limit (${manifest.description.length} chars)`,
    )
  }

  const allPatterns = [
    ...(manifest.host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap((c) => c.matches ?? []),
    ...(manifest.web_accessible_resources ?? []).flatMap((w) => w.matches ?? []),
  ]
  for (const pattern of allPatterns) {
    if (!isValidChromeMatchPattern(pattern)) {
      throw new Error(`Invalid Chrome match pattern in manifest: "${pattern}"`)
    }
  }

  const iconEntries: Array<[string, string]> = [
    ...Object.entries(manifest.icons ?? {}),
    ...(typeof manifest.action?.default_icon === 'string'
      ? [['action', manifest.action.default_icon] as [string, string]]
      : Object.entries(manifest.action?.default_icon ?? {})),
  ]

  const referenced: string[] = [
    ...iconEntries.map(([, file]) => file),
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
    ...(manifest.web_accessible_resources ?? []).flatMap((r) => r.resources ?? []),
  ].filter((v): v is string => typeof v === 'string')

  const missing = referenced.filter((f) => !byName.has(f))
  if (missing.length) {
    throw new Error(`Manifest references missing files: ${missing.join(', ')}`)
  }

  for (const [sizeKey, file] of iconEntries) {
    if (!file.endsWith('.png')) {
      throw new Error(`Chrome extension icons must be PNG: ${file}`)
    }
    const png = byName.get(file)!
    const dims = readPngDimensions(png)
    if (!dims) throw new Error(`Icon is not a valid PNG file: ${file}`)
    const expected = Number(sizeKey)
    if (Number.isInteger(expected) && (dims.width !== expected || dims.height !== expected)) {
      throw new Error(
        `Icon ${file} is ${dims.width}x${dims.height}, expected ${expected}x${expected}`,
      )
    }
  }

  return { version: manifest.version, manifestVersion: manifest.manifest_version }
}

function parseOut(argv: string[]): string {
  const i = argv.indexOf('--out')
  if (i !== -1) {
    const value = argv[i + 1]
    if (!value) throw new Error('--out requires a directory')
    return path.resolve(process.cwd(), value)
  }
  return path.join(root, 'release')
}

function collect(dir: string, base = ''): ZipEntry[] {
  const entries: ZipEntry[] = []
  for (const item of readdirSync(dir)) {
    // `.vite/` holds bundler metadata, and source maps are not needed at runtime.
    if (item === '.vite' || item.endsWith('.map') || item === '.DS_Store') continue
    const abs = path.join(dir, item)
    const rel = base ? `${base}/${item}` : item
    if (statSync(abs).isDirectory()) entries.push(...collect(abs, rel))
    else entries.push({ name: rel, data: readFileSync(abs) })
  }
  return entries
}

function runCli(): void {
  if (!existsSync(distDir)) {
    console.error('dist/ not found. Run `pnpm run build` first.')
    process.exit(1)
  }

  const outDir = parseOut(process.argv.slice(2))
  const entries = collect(distDir)
  const { version, manifestVersion } = validateChromeManifest(entries)
  const zip = createZip(entries)

  mkdirSync(outDir, { recursive: true })
  const versionedName = `readwell-extension-v${version}.zip`
  const versionedPath = path.join(outDir, versionedName)
  writeFileSync(versionedPath, zip)
  copyFileSync(versionedPath, path.join(outDir, 'readwell-extension.zip'))

  const sha256 = createHash('sha256').update(zip).digest('hex')
  writeFileSync(
    path.join(outDir, 'latest.json'),
    `${JSON.stringify(
      {
        version,
        manifestVersion,
        file: 'readwell-extension.zip',
        versionedFile: versionedName,
        sha256,
        bytes: zip.length,
        files: entries.length,
      },
      null,
      2,
    )}\n`,
  )

  console.log(`Packaged ${entries.length} files -> ${versionedPath}`)
  console.log(`  version ${version} | ${(zip.length / 1024).toFixed(1)} KiB | sha256 ${sha256}`)
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  runCli()
}
