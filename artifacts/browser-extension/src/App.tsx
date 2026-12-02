import { type MouseEvent, useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import {
  ApiRequestError,
  fetchEntitlements,
  getBillingUpgradeUrl,
  getImportAppUrl,
  getUpgradeCopy,
  saveArticle,
} from './lib/apiClient.ts'
import {
  DEFAULT_API_URL,
  DEFAULT_APP_URL,
  clearAuthSession,
  loadCachedEntitlements,
  loadSavedClips,
  loadSettings,
  prependSavedClip,
  removeSavedClip,
  saveCachedEntitlements,
  saveSettings,
} from './lib/storage.ts'
import type {
  EntitlementSnapshot,
  ExtensionSettings,
  PageCaptureData,
  RuntimeMessage,
  RuntimeResult,
  SaveArticleResult,
  SavedClip,
  UpgradeRequiredPayload,
} from './lib/types.ts'

interface ActiveTabInfo {
  id?: number
  title: string
  url: string
}

function hasChromeExtensionRuntime(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id)
  } catch {
    return false
  }
}

async function queryActiveTabSafe(): Promise<ActiveTabInfo> {
  try {
    if (typeof chrome !== 'undefined' && chrome?.tabs?.query) {
      const tabs = await new Promise<chrome.tabs.Tab[]>((resolve) => {
        let settled = false
        const finish = (list: chrome.tabs.Tab[] | undefined) => {
          if (settled) return
          settled = true
          resolve(Array.isArray(list) ? list : [])
        }
        try {
          const maybe = chrome.tabs.query(
            { active: true, currentWindow: true },
            (list) => finish(list),
          ) as unknown as Promise<chrome.tabs.Tab[]> | undefined
          if (maybe && typeof maybe.then === 'function') {
            maybe.then((list) => finish(list), () => finish([]))
          }
        } catch {
          finish([])
        }
      })
      if (tabs[0]) {
        return {
          id: tabs[0].id,
          title: tabs[0].title || 'Current Tab',
          url: tabs[0].url || '',
        }
      }
    }
  } catch {
    // Fall back to window info below
  }

  return {
    title: typeof document !== 'undefined' ? document.title || 'ReadWell Preview' : 'ReadWell',
    url: typeof window !== 'undefined' ? window.location.href : '',
  }
}

async function sendRuntimeMessageSafe<T>(
  message: RuntimeMessage,
): Promise<RuntimeResult<T> | null> {
  if (!hasChromeExtensionRuntime()) return null
  return new Promise((resolve) => {
    let settled = false
    const finish = (val: RuntimeResult<T> | null | undefined) => {
      if (settled) return
      settled = true
      resolve(val ?? null)
    }
    try {
      const maybe = chrome.runtime.sendMessage(message, (res: RuntimeResult<T>) => {
        if (chrome.runtime.lastError) {
          finish({
            ok: false,
            error: chrome.runtime.lastError.message || 'Background unavailable',
          })
          return
        }
        finish(res)
      }) as unknown as Promise<RuntimeResult<T>> | undefined
      if (maybe && typeof maybe.then === 'function') {
        maybe.then((res) => finish(res), () => finish({ ok: false, error: 'Background error' }))
      }
    } catch {
      finish({ ok: false, error: 'Background unavailable' })
    }
  })
}

function formatHost(url: string): string {
  if (!url) return 'Clip'
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'Clip'
  }
}

function formatQuotaLabel(used: number, limit: number | null): string {
  if (limit === null) return `${used} / Unlimited`
  return `${used} / ${limit}`
}

function quotaPercent(used: number, limit: number | null): number {
  if (limit === null) return 24
  if (limit <= 0) return 100
  return Math.min(100, Math.round((used / limit) * 100))
}

function App() {
  const [settings, setSettings] = useState<ExtensionSettings>({
    apiUrl: DEFAULT_API_URL,
    appUrl: DEFAULT_APP_URL,
    guestId: '',
    authToken: '',
    userLabel: '',
  })
  const [entitlements, setEntitlements] = useState<EntitlementSnapshot | null>(null)
  const [savedClips, setSavedClips] = useState<SavedClip[]>([])
  const [activeTab, setActiveTab] = useState<ActiveTabInfo>({
    title: 'Current Article',
    url: '',
  })

  // Controlled form state for settings & manual save fallback
  const [apiUrlInput, setApiUrlInput] = useState(DEFAULT_API_URL)
  const [appUrlInput, setAppUrlInput] = useState(DEFAULT_APP_URL)
  const [authTokenInput, setAuthTokenInput] = useState('')
  const [userLabelInput, setUserLabelInput] = useState('')
  const [manualUrlInput, setManualUrlInput] = useState('')
  const [manualTextInput, setManualTextInput] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [statusNotice, setStatusNotice] = useState<{
    kind: 'info' | 'success' | 'error'
    text: string
  } | null>(null)
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradeRequiredPayload | null>(null)
  const [busyAction, setBusyAction] = useState<'entitlements' | 'save' | 'settings' | null>(null)

  const refreshEntitlements = useCallback(
    async (activeSettings: ExtensionSettings, explicitUserAction = false) => {
      setBusyAction('entitlements')
      try {
        if (hasChromeExtensionRuntime()) {
          const res = await sendRuntimeMessageSafe<EntitlementSnapshot>({
            type: 'READWELL_GET_ENTITLEMENTS',
          })
          // If real background returned snapshot data, store and show it.
          if (res?.ok && res.data && typeof res.data.tier === 'string') {
            setEntitlements(res.data)
            await saveCachedEntitlements(res.data)
            if (explicitUserAction) {
              setStatusNotice({ kind: 'success', text: 'Account status synced.' })
            }
            return
          }
          // If mocked E2E sendMessage returned `{ error: "..." }` or `{ ok: false }`, surface cleanly without firing direct fetch.
          if (res && (res.error || res.ok === false)) {
            if (explicitUserAction) {
              setStatusNotice({
                kind: 'info',
                text: res.error || 'Offline mode — showing cached local limits.',
              })
            }
            return
          }
          // Stubbed `{ ok: true }` without `.data` (E2E preview): do NOT fire unrequested direct fetch!
          return
        }

        // Standalone browser / unit-test preview (chrome.runtime absent)
        const snapshot = await fetchEntitlements(activeSettings)
        setEntitlements(snapshot)
        await saveCachedEntitlements(snapshot)
        if (explicitUserAction) {
          setStatusNotice({ kind: 'success', text: 'Account status synced.' })
        }
      } catch (err) {
        if (explicitUserAction) {
          setStatusNotice({
            kind: 'info',
            text:
              err instanceof Error
                ? err.message
                : 'ReadWell API unreachable — using local Free tier defaults.',
          })
        }
      } finally {
        setBusyAction(null)
      }
    },
    [],
  )

  useEffect(() => {
    let active = true
    void (async () => {
      const [loadedSettings, clips, cached, tab] = await Promise.all([
        loadSettings(),
        loadSavedClips(),
        loadCachedEntitlements(),
        queryActiveTabSafe(),
      ])
      if (!active) return

      setSettings(loadedSettings)
      setApiUrlInput(loadedSettings.apiUrl)
      setAppUrlInput(loadedSettings.appUrl)
      setAuthTokenInput(loadedSettings.authToken)
      setUserLabelInput(loadedSettings.userLabel)
      setSavedClips(clips)
      if (cached) setEntitlements(cached)
      setActiveTab(tab)
      if (tab.url && !tab.url.startsWith('chrome-extension://')) {
        setManualUrlInput(tab.url)
      }

      await refreshEntitlements(loadedSettings, false)
    })()
    return () => {
      active = false
    }
  }, [refreshEntitlements])

  const upgradeUrl = useMemo(() => getBillingUpgradeUrl(settings.appUrl), [settings.appUrl])
  const importUrl = useMemo(() => getImportAppUrl(settings.appUrl), [settings.appUrl])

  const effectiveTier = entitlements?.tier || 'free'
  const quizUsed = entitlements?.usage.quizzesGenerated ?? 0
  const quizLimit = entitlements ? entitlements.limits.dailyQuizzes : 5
  const savesUsed = entitlements?.usage.extensionSavesMonth ?? 0
  const savesLimit = entitlements ? entitlements.limits.extensionMonthlySaves : 5

  const handleOpenAppLink = (event: MouseEvent<HTMLAnchorElement>, url: string) => {
    if (hasChromeExtensionRuntime()) {
      event.preventDefault()
      void sendRuntimeMessageSafe({ type: 'READWELL_OPEN_APP_URL', url })
    }
  }

  const handleSaveCurrentTab = async () => {
    setBusyAction('save')
    setStatusNotice(null)
    setUpgradePrompt(null)

    try {
      const targetUrl = manualUrlInput.trim() || activeTab.url
      const manualText = manualTextInput.trim()

      if (hasChromeExtensionRuntime()) {
        let captured: PageCaptureData | undefined
        if (typeof activeTab.id === 'number') {
          const pageRes = await sendRuntimeMessageSafe<PageCaptureData>({
            type: 'READWELL_GET_PAGE_CONTENT',
            tabId: activeTab.id,
          })
          if (pageRes?.ok && pageRes.data) {
            captured = pageRes.data
          }
        }

        const saveRes = await sendRuntimeMessageSafe<SaveArticleResult>({
          type: 'READWELL_SAVE_ARTICLE',
          payload: {
            mode: manualText.length >= 30 && !targetUrl ? 'selection' : 'page',
            url: targetUrl || captured?.url,
            title: captured?.title || activeTab.title || targetUrl,
            author: captured?.author,
            text: manualText || captured?.articleText || captured?.selectedText || '',
          },
        })

        if (saveRes?.ok && saveRes.data?.clip) {
          const updated = await loadSavedClips()
          setSavedClips(updated.length > 0 ? updated : [saveRes.data.clip])
          setStatusNotice({
            kind: 'success',
            text: `Saved "${saveRes.data.clip.title}" to ReadWell.`,
          })
          setManualTextInput('')
          await refreshEntitlements(settings, false)
          return
        }

        if (saveRes?.status === 402 && saveRes.upgrade) {
          setUpgradePrompt(saveRes.upgrade)
          return
        }

        if (saveRes && saveRes.error) {
          setStatusNotice({ kind: 'error', text: saveRes.error })
          return
        }

        // Stubbed E2E `{ ok: true }` without payload
        setStatusNotice({
          kind: 'info',
          text: 'Connect the ReadWell extension background worker to save live articles.',
        })
        return
      }

      // Standalone browser / unit-test mode
      const result = await saveArticle(settings, {
        mode: manualText.length >= 30 && !targetUrl ? 'selection' : 'page',
        url: targetUrl,
        title: activeTab.title || targetUrl || 'Saved Web Article',
        text: manualText,
      })
      const updated = await prependSavedClip(result.clip)
      setSavedClips(updated)
      setManualTextInput('')
      setStatusNotice({
        kind: 'success',
        text: `Saved "${result.clip.title}" to ReadWell.`,
      })
      await refreshEntitlements(settings, false)
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 402 && err.upgrade) {
        setUpgradePrompt(err.upgrade)
      } else {
        setStatusNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to save article.',
        })
      }
    } finally {
      setBusyAction(null)
    }
  }

  const handleDeleteClip = async (clipId: string) => {
    const next = await removeSavedClip(clipId)
    setSavedClips(next)
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusyAction('settings')
    setStatusNotice(null)
    try {
      const updated = await saveSettings({
        apiUrl: apiUrlInput,
        appUrl: appUrlInput,
        authToken: authTokenInput,
        userLabel: userLabelInput,
      })
      setSettings(updated)
      setApiUrlInput(updated.apiUrl)
      setAppUrlInput(updated.appUrl)
      setAuthTokenInput(updated.authToken)
      setUserLabelInput(updated.userLabel)
      setStatusNotice({ kind: 'success', text: 'Connection settings saved.' })
      await refreshEntitlements(updated, false)
    } finally {
      setBusyAction(null)
    }
  }

  const handleResetDefaults = async () => {
    setBusyAction('settings')
    try {
      const updated = await saveSettings({
        apiUrl: DEFAULT_API_URL,
        appUrl: DEFAULT_APP_URL,
      })
      setSettings(updated)
      setApiUrlInput(updated.apiUrl)
      setAppUrlInput(updated.appUrl)
      setStatusNotice({ kind: 'info', text: 'Reset API and App URLs to local defaults.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleClearToken = async () => {
    setBusyAction('settings')
    try {
      const updated = await clearAuthSession()
      setSettings(updated)
      setAuthTokenInput('')
      setUserLabelInput('')
      setStatusNotice({ kind: 'info', text: 'Cleared bearer token. Using Guest ID.' })
      await refreshEntitlements(updated, false)
    } finally {
      setBusyAction(null)
    }
  }

  const identityLabel = settings.authToken
    ? settings.userLabel || 'Signed-in Reader'
    : `Guest (${settings.guestId || 'initializing'})`

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <div className="brand-row">
          <span className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 6.5C4 5.67 4.67 5 5.5 5H11C11.55 5 12 5.45 12 6V19C12 18.45 11.55 18 11 18H5.5C4.67 18 4 17.33 4 16.5V6.5Z"
                fill="#F8F5EE"
                stroke="#1F1C18"
                strokeWidth="1.6"
              />
              <path
                d="M20 6.5C20 5.67 19.33 5 18.5 5H13C12.45 5 12 5.45 12 6V19C12 18.45 12.45 18 13 18H18.5C19.33 18 20 17.33 20 16.5V6.5Z"
                fill="#F6ECD2"
                stroke="#1F1C18"
                strokeWidth="1.6"
              />
              <circle cx="18" cy="17.5" r="3.5" fill="#CF6D4D" />
            </svg>
          </span>
          <div>
            <h1 className="brand-title">ReadWell</h1>
            <p className="brand-subtitle">AI Reading Companion</p>
          </div>
        </div>
        <span
          className={`tier-pill ${effectiveTier === 'pro' ? 'tier-pill-pro' : 'tier-pill-free'}`}
          data-testid="tier-badge"
        >
          {effectiveTier === 'pro' ? 'Pro' : 'Free'}
        </span>
      </header>

      <main className="popup-main">
        {upgradePrompt && (
          <section className="banner banner-upgrade" role="alert" data-testid="upgrade-banner">
            <strong>{getUpgradeCopy(upgradePrompt).heading}</strong>
            <span>{upgradePrompt.message}</span>
            <a
              className="btn btn-honey btn-sm"
              href={upgradeUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => handleOpenAppLink(e, upgradeUrl)}
            >
              Upgrade to Pro
            </a>
          </section>
        )}

        {statusNotice && (
          <div
            className={`banner banner-${statusNotice.kind}`}
            role="status"
            data-testid="status-notice"
          >
            {statusNotice.text}
          </div>
        )}

        <section className="felt-card felt-card-warm" aria-label="Reading Plan and Quotas">
          <div className="section-head">
            <h2 className="section-title">Reading Quota</h2>
            <button
              type="button"
              className="btn btn-felt btn-sm"
              onClick={() => void refreshEntitlements(settings, true)}
              disabled={busyAction === 'entitlements'}
            >
              {busyAction === 'entitlements' ? 'Syncing…' : 'Sync'}
            </button>
          </div>

          <div className="quota-grid">
            <div className="quota-item">
              <div className="quota-label-row">
                <span className="muted-text">Daily Quizzes</span>
                <span className="quota-value" data-testid="quiz-quota">
                  {formatQuotaLabel(quizUsed, quizLimit)}
                </span>
              </div>
              <div className="quota-track">
                <div
                  className={`quota-fill ${quizLimit !== null && quizUsed >= quizLimit ? 'quota-fill-warn' : ''}`}
                  style={{ width: `${quotaPercent(quizUsed, quizLimit)}%` }}
                />
              </div>
            </div>

            <div className="quota-item">
              <div className="quota-label-row">
                <span className="muted-text">Extension Saves (Month)</span>
                <span className="quota-value" data-testid="saves-quota">
                  {formatQuotaLabel(savesUsed, savesLimit)}
                </span>
              </div>
              <div className="quota-track">
                <div
                  className={`quota-fill ${savesLimit !== null && savesUsed >= savesLimit ? 'quota-fill-warn' : ''}`}
                  style={{ width: `${quotaPercent(savesUsed, savesLimit)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="section-head">
            <span className="muted-text">{identityLabel}</span>
            {effectiveTier !== 'pro' && (
              <a
                className="btn btn-honey btn-sm"
                href={upgradeUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="upgrade-cta"
                onClick={(e) => handleOpenAppLink(e, upgradeUrl)}
              >
                Upgrade to Pro
              </a>
            )}
          </div>
        </section>

        <section className="felt-card" aria-label="Save Article to ReadWell">
          <div className="section-head">
            <h2 className="section-title">Save to ReadWell</h2>
            <a
              className="btn btn-felt btn-sm"
              href={importUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => handleOpenAppLink(e, importUrl)}
            >
              Open App
            </a>
          </div>

          <div className="tab-preview">
            <span className="tab-title">{activeTab.title || 'Active Page'}</span>
            <span className="tab-url">{activeTab.url || 'Highlight text on any page to quiz or clip'}</span>
          </div>

          {!hasChromeExtensionRuntime() && (
            <div className="quota-grid">
              <label className="field-group">
                <span className="field-label">Article URL (preview / manual)</span>
                <input
                  className="field-input"
                  type="url"
                  placeholder="https://example.com/article"
                  value={manualUrlInput}
                  onChange={(e) => setManualUrlInput(e.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Or paste passage text (optional)</span>
                <textarea
                  className="field-textarea"
                  placeholder="Paste >= 30 characters to save a passage clip directly..."
                  value={manualTextInput}
                  onChange={(e) => setManualTextInput(e.target.value)}
                />
              </label>
            </div>
          )}

          <div className="btn-row">
            <button
              type="button"
              className="btn btn-terracotta"
              style={{ flex: 1 }}
              onClick={() => void handleSaveCurrentTab()}
              disabled={busyAction === 'save'}
              data-testid="save-tab-btn"
            >
              {busyAction === 'save' ? 'Saving…' : 'Save Current Tab'}
            </button>
          </div>
        </section>

        <section className="felt-card" aria-label="Recent Saved Clips">
          <div className="section-head">
            <h2 className="section-title">Recent Saved Clips</h2>
            <span className="muted-text">{savedClips.length} saved</span>
          </div>

          {savedClips.length === 0 ? (
            <p className="muted-text">
              Highlight 50+ characters on any article for an instant comprehension quiz, or save this page to your ReadWell shelf.
            </p>
          ) : (
            <div className="clips-list" data-testid="saved-clips-list">
              {savedClips.map((clip) => (
                <article key={clip.id} className="clip-item">
                  <div className="clip-header">
                    <span className="clip-title">{clip.title}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${clip.title}`}
                      onClick={() => void handleDeleteClip(clip.id)}
                    >
                      ×
                    </button>
                  </div>
                  <span className="clip-meta">
                    {formatHost(clip.url)} · {clip.wordCount} words
                  </span>
                  {clip.textPreview && <p className="clip-preview">{clip.textPreview}</p>}
                  <div className="btn-row">
                    <a
                      className="btn btn-felt btn-sm"
                      href={importUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => handleOpenAppLink(e, importUrl)}
                    >
                      Open in ReadWell
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="felt-card" aria-label="Connection and Account Settings">
          <div className="section-head">
            <h2 className="section-title">Connection &amp; Account</h2>
            <button
              type="button"
              className="btn btn-felt btn-sm"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-expanded={settingsOpen}
              data-testid="toggle-settings-btn"
            >
              {settingsOpen ? 'Hide' : 'Configure'}
            </button>
          </div>

          {settingsOpen && (
            <form className="quota-grid" onSubmit={(e) => void handleSaveSettings(e)}>
              <div className="field-group">
                <span className="field-label">Guest ID</span>
                <span className="guest-badge" data-testid="guest-id-display">
                  {settings.guestId || 'generating...'}
                </span>
              </div>

              <label className="field-group">
                <span className="field-label">ReadWell API URL</span>
                <input
                  className="field-input"
                  type="url"
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                  data-testid="api-url-input"
                />
              </label>

              <label className="field-group">
                <span className="field-label">ReadWell Web App URL</span>
                <input
                  className="field-input"
                  type="url"
                  value={appUrlInput}
                  onChange={(e) => setAppUrlInput(e.target.value)}
                  data-testid="app-url-input"
                />
              </label>

              <label className="field-group">
                <span className="field-label">Bearer Token (optional)</span>
                <input
                  className="field-input"
                  type="password"
                  placeholder="Paste Supabase session token if signed in"
                  value={authTokenInput}
                  onChange={(e) => setAuthTokenInput(e.target.value)}
                  data-testid="auth-token-input"
                />
              </label>

              <label className="field-group">
                <span className="field-label">Display Label (optional)</span>
                <input
                  className="field-input"
                  type="text"
                  placeholder="Reader name or email"
                  value={userLabelInput}
                  onChange={(e) => setUserLabelInput(e.target.value)}
                  data-testid="user-label-input"
                />
              </label>

              <div className="btn-row">
                <button
                  type="submit"
                  className="btn btn-terracotta btn-sm"
                  disabled={busyAction === 'settings'}
                  data-testid="save-settings-btn"
                >
                  Save Settings
                </button>
                <button
                  type="button"
                  className="btn btn-felt btn-sm"
                  onClick={() => void handleResetDefaults()}
                  disabled={busyAction === 'settings'}
                >
                  Reset URLs
                </button>
                {settings.authToken && (
                  <button
                    type="button"
                    className="btn btn-felt btn-sm"
                    onClick={() => void handleClearToken()}
                    disabled={busyAction === 'settings'}
                  >
                    Clear Token
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      </main>

      <footer className="popup-footer">
        <span className="footer-note">Highlight 50+ chars on any page → Quiz Me</span>
        <a
          className="footer-note"
          href={upgradeUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: '#A14023', fontWeight: 600, textDecoration: 'none' }}
          onClick={(e) => handleOpenAppLink(e, upgradeUrl)}
        >
          Pro Plans
        </a>
      </footer>
    </div>
  )
}

export default App
