import type { EntitlementSnapshot, ExtensionSettings, SavedClip } from './types.ts'

// Build-time defaults. Release builds set these in .env.production (see .env.example).
export const DEFAULT_API_URL: string =
  (import.meta.env?.VITE_READWELL_API_URL as string | undefined)?.replace(/\/+$/, '') ||
  'http://localhost:3000'
export const DEFAULT_APP_URL: string =
  (import.meta.env?.VITE_READWELL_APP_URL as string | undefined)?.replace(/\/+$/, '') ||
  'http://localhost:8081'
export const MAX_SAVED_CLIPS = 25

export const STORAGE_KEYS = {
  API_URL: 'readwell_api_url',
  APP_URL: 'readwell_app_url',
  GUEST_ID: 'readwell_guest_id',
  AUTH_TOKEN: 'readwell_auth_token',
  USER_LABEL: 'readwell_user_label',
  SAVED_CLIPS: 'readwell_saved_clips',
  ENTITLEMENTS_CACHE: 'readwell_entitlements_cache',
} as const

const memoryFallback = new Map<string, unknown>()

export function normalizeHttpUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback
    }
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return fallback
  }
}

export function generateGuestId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return `ext_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    }
  } catch {
    // Fallback below
  }
  const rand = Math.random().toString(36).slice(2, 10)
  const ts = Date.now().toString(36).slice(-6)
  return `ext_${ts}${rand}`
}

function getChromeStorageLocal(): chrome.storage.LocalStorageArea | null {
  try {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      return chrome.storage.local
    }
  } catch {
    // Ignore environments where accessing chrome throws
  }
  return null
}

function getWebLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // Ignore blocked storage access
  }
  return null
}

export async function storageGet(keys: string[]): Promise<Record<string, unknown>> {
  const chromeLocal = getChromeStorageLocal()
  if (chromeLocal) {
    return new Promise((resolve) => {
      let settled = false
      const finish = (value: Record<string, unknown> | undefined) => {
        if (settled) return
        settled = true
        resolve(value && typeof value === 'object' ? value : {})
      }
      try {
        const maybePromise = chromeLocal.get(keys, (items) => {
          finish(items as Record<string, unknown>)
        }) as unknown as Promise<Record<string, unknown>> | undefined
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            (items) => finish(items),
            () => finish({}),
          )
        }
      } catch {
        finish({})
      }
    })
  }

  const webStorage = getWebLocalStorage()
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (webStorage) {
      try {
        const raw = webStorage.getItem(key)
        if (raw !== null) {
          try {
            out[key] = JSON.parse(raw)
          } catch {
            out[key] = raw
          }
        }
      } catch {
        if (memoryFallback.has(key)) {
          out[key] = memoryFallback.get(key)
        }
      }
    } else if (memoryFallback.has(key)) {
      out[key] = memoryFallback.get(key)
    }
  }
  return out
}

export async function storageSet(values: Record<string, unknown>): Promise<void> {
  const chromeLocal = getChromeStorageLocal()
  if (chromeLocal) {
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve()
      }
      try {
        const maybePromise = chromeLocal.set(values, () => {
          finish()
        }) as unknown as Promise<void> | undefined
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(finish, finish)
        }
      } catch {
        finish()
      }
    })
    return
  }

  const webStorage = getWebLocalStorage()
  for (const [key, value] of Object.entries(values)) {
    memoryFallback.set(key, value)
    if (webStorage) {
      try {
        webStorage.setItem(key, JSON.stringify(value))
      } catch {
        // Ignore quota errors in restricted preview
      }
    }
  }
}

export async function storageRemove(keys: string[]): Promise<void> {
  const chromeLocal = getChromeStorageLocal()
  if (chromeLocal) {
    if (typeof chromeLocal.remove === 'function') {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          resolve()
        }
        try {
          const maybePromise = chromeLocal.remove(keys, () => {
            finish()
          }) as unknown as Promise<void> | undefined
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(finish, finish)
          }
        } catch {
          finish()
        }
      })
      return
    }
    const cleared: Record<string, unknown> = {}
    for (const key of keys) cleared[key] = ''
    await storageSet(cleared)
    return
  }

  const webStorage = getWebLocalStorage()
  for (const key of keys) {
    memoryFallback.delete(key)
    if (webStorage) {
      try {
        webStorage.removeItem(key)
      } catch {
        // Ignore
      }
    }
  }
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const raw = await storageGet([
    STORAGE_KEYS.API_URL,
    STORAGE_KEYS.APP_URL,
    STORAGE_KEYS.GUEST_ID,
    STORAGE_KEYS.AUTH_TOKEN,
    STORAGE_KEYS.USER_LABEL,
  ])

  const rawGuestId = raw[STORAGE_KEYS.GUEST_ID]
  const existingGuestId =
    typeof rawGuestId === 'string' && rawGuestId.trim() ? rawGuestId.trim() : ''

  const guestId = existingGuestId || generateGuestId()

  if (!existingGuestId) {
    await storageSet({ [STORAGE_KEYS.GUEST_ID]: guestId })
  }

  const rawAuthToken = raw[STORAGE_KEYS.AUTH_TOKEN]
  const rawUserLabel = raw[STORAGE_KEYS.USER_LABEL]

  return {
    apiUrl: normalizeHttpUrl(raw[STORAGE_KEYS.API_URL], DEFAULT_API_URL),
    appUrl: normalizeHttpUrl(raw[STORAGE_KEYS.APP_URL], DEFAULT_APP_URL),
    guestId,
    authToken: typeof rawAuthToken === 'string' ? rawAuthToken.trim() : '',
    userLabel: typeof rawUserLabel === 'string' ? rawUserLabel.trim() : '',
  }
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadSettings()
  const next: ExtensionSettings = {
    apiUrl:
      partial.apiUrl !== undefined
        ? normalizeHttpUrl(partial.apiUrl, current.apiUrl)
        : current.apiUrl,
    appUrl:
      partial.appUrl !== undefined
        ? normalizeHttpUrl(partial.appUrl, current.appUrl)
        : current.appUrl,
    guestId:
      partial.guestId !== undefined && partial.guestId.trim()
        ? partial.guestId.trim()
        : current.guestId,
    authToken:
      partial.authToken !== undefined ? partial.authToken.trim() : current.authToken,
    userLabel:
      partial.userLabel !== undefined ? partial.userLabel.trim() : current.userLabel,
  }

  await storageSet({
    [STORAGE_KEYS.API_URL]: next.apiUrl,
    [STORAGE_KEYS.APP_URL]: next.appUrl,
    [STORAGE_KEYS.GUEST_ID]: next.guestId,
    [STORAGE_KEYS.AUTH_TOKEN]: next.authToken,
    [STORAGE_KEYS.USER_LABEL]: next.userLabel,
  })

  return next
}

export async function clearAuthSession(): Promise<ExtensionSettings> {
  await storageRemove([STORAGE_KEYS.AUTH_TOKEN, STORAGE_KEYS.USER_LABEL])
  return saveSettings({ authToken: '', userLabel: '' })
}

export async function loadSavedClips(): Promise<SavedClip[]> {
  const raw = await storageGet([STORAGE_KEYS.SAVED_CLIPS])
  const list = raw[STORAGE_KEYS.SAVED_CLIPS]
  if (!Array.isArray(list)) return []
  return list
    .filter((item): item is SavedClip => {
      return Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as SavedClip).id === 'string' &&
          typeof (item as SavedClip).title === 'string',
      )
    })
    .slice(0, MAX_SAVED_CLIPS)
}

export async function prependSavedClip(clip: SavedClip): Promise<SavedClip[]> {
  const current = await loadSavedClips()
  const deduped = current.filter(
    (item) =>
      item.id !== clip.id &&
      !(item.url && clip.url && item.url === clip.url && item.source === clip.source && clip.source === 'url'),
  )
  const next = [clip, ...deduped].slice(0, MAX_SAVED_CLIPS)
  await storageSet({ [STORAGE_KEYS.SAVED_CLIPS]: next })
  return next
}

export async function removeSavedClip(clipId: string): Promise<SavedClip[]> {
  const current = await loadSavedClips()
  const next = current.filter((item) => item.id !== clipId)
  await storageSet({ [STORAGE_KEYS.SAVED_CLIPS]: next })
  return next
}

export async function loadCachedEntitlements(): Promise<EntitlementSnapshot | null> {
  const raw = await storageGet([STORAGE_KEYS.ENTITLEMENTS_CACHE])
  const cached = raw[STORAGE_KEYS.ENTITLEMENTS_CACHE]
  if (
    cached &&
    typeof cached === 'object' &&
    typeof (cached as EntitlementSnapshot).tier === 'string'
  ) {
    return cached as EntitlementSnapshot
  }
  return null
}

export async function saveCachedEntitlements(snapshot: EntitlementSnapshot): Promise<void> {
  await storageSet({ [STORAGE_KEYS.ENTITLEMENTS_CACHE]: snapshot })
}

export function clearMemoryStorageForTests(): void {
  memoryFallback.clear()
}
