import { describe, expect, it } from 'vitest'
import { isValidChromeMatchPattern, validateChromeManifest } from './package.ts'

function fakePng(width: number, height: number): Uint8Array {
  const b = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  return b
}

describe('isValidChromeMatchPattern', () => {
  it.each([
    ['https://*/*', true],
    ['http://*/*', true],
    ['http://localhost/*', true],
    ['https://*.readwell.app/*', true],
    ['<all_urls>', true],
    ['http://localhost:3000/*', false],
    ['https://example.com:8443/*', false],
    ['ftp://example.com/*', false],
    ['http://localhost', false],
  ])('%s -> %s', (pattern, expected) => {
    expect(isValidChromeMatchPattern(pattern)).toBe(expected)
  })
})

describe('validateChromeManifest', () => {
  it('rejects host_permissions with port numbers', () => {
    const manifest = {
      manifest_version: 3,
      name: 'ReadWell',
      version: '1.1.0',
      description: 'Short description.',
      icons: { '16': 'icons/icon-16.png' },
      action: { default_popup: 'index.html' },
      background: { service_worker: 'sw.js' },
      host_permissions: ['http://localhost:3000/*'],
    }
    expect(() =>
      validateChromeManifest([
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
        { name: 'icons/icon-16.png', data: fakePng(16, 16) },
        { name: 'index.html', data: Buffer.from('<html></html>') },
        { name: 'sw.js', data: Buffer.from('') },
      ]),
    ).toThrow(/Invalid Chrome match pattern/)
  })

  it('rejects icons whose PNG dimensions do not match the manifest key', () => {
    const manifest = {
      manifest_version: 3,
      name: 'ReadWell',
      version: '1.1.0',
      icons: { '48': 'icons/icon-48.png' },
      action: { default_popup: 'index.html' },
      background: { service_worker: 'sw.js' },
      host_permissions: ['https://*/*'],
    }
    expect(() =>
      validateChromeManifest([
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
        { name: 'icons/icon-48.png', data: fakePng(16, 16) },
        { name: 'index.html', data: Buffer.from('<html></html>') },
        { name: 'sw.js', data: Buffer.from('') },
      ]),
    ).toThrow(/expected 48x48/)
  })
})
