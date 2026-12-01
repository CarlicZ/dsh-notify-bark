/**
 * dsh-notify-bark settings section component (React).
 *
 * Mirrored by the shipped module-loader bundle (lib/client.js). The section
 * renders: master switch, a write-only endpoint field with a masked status and
 * a test-push button, the nine event checkboxes, and the content options.
 * @module dsh-notify-bark/client/BarkSettings
 */

import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import {
  CONTENT_MAX_CHARS_LIMIT,
  MIN_CHAR_BUDGET,
  TITLE_MAX_CHARS_LIMIT,
} from '../settings-store.ts'
import { EVENT_KEYS, type BarkSectionController, type BarkSectionSnapshot } from './index.ts'
import * as styles from './BarkSettings.module.css'

const FULLWIDTH_DIGITS = /[\uFF10-\uFF19]/g

/**
 * Parse a user-entered character-budget draft.
 *
 * Returns `null` when the draft is empty or not a finite number (so the input
 * reverts to the currently saved value instead of overwriting it), and
 * otherwise returns an integer clamped to `[MIN_CHAR_BUDGET, max]`.
 * @param raw - the input's draft text.
 * @param max - inclusive upper bound for this budget.
 * @returns the accepted integer, or null when the draft should be discarded.
 */
export function parseCharBudgetDraft(raw: string, max: number): number | null {
  const normalized = raw.replace(FULLWIDTH_DIGITS, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).trim()
  if (normalized.length === 0) return null
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) return null
  return Math.min(max, Math.max(MIN_CHAR_BUDGET, Math.round(parsed)))
}

/** Props composed by the settings.section slot registration. */
export interface BarkSettingsSectionProps {
  /** Locale function bound to this section's namespace. */
  t(key: string, params?: Record<string, string>): string
  /** Host RPC controller for the bark namespace. */
  controller: BarkSectionController
  /** Selector hook over the controller's snapshot store. */
  useSnapshot: SnapshotSelectorHook<BarkSectionSnapshot>
}

/** Render the Bark notifications settings section. */
export function BarkSettingsSection(props: BarkSettingsSectionProps): ReactElement | null {
  const { t, controller, useSnapshot } = props
  const snap = useSnapshot((snapshot) => snapshot)
  const [urlDraft, setUrlDraft] = useState('')
  const [groupDraft, setGroupDraft] = useState<string | null>(null)
  const [titleCharsDraft, setTitleCharsDraft] = useState<string | null>(null)
  const [contentCharsDraft, setContentCharsDraft] = useState<string | null>(null)
  const [lastSaveArea, setLastSaveArea] = useState<'url' | 'content'>('url')
  const skipTitleBlurRef = useRef(false)
  const skipContentBlurRef = useRef(false)
  const skipGroupBlurRef = useRef(false)

  useEffect(() => {
    void controller.load()
  }, [controller])

  if (snap.status === 'loading') {
    return <p className={styles.hint}>{t('loading')}</p>
  }
  if (snap.status === 'error') {
    return (
      <p className={styles.statusError} role="alert">
        {t('loadError', { error: snap.saveError ?? '?' })}
      </p>
    )
  }

  const settings = snap.settings!
  const urlPlaceholder = snap.urlConfigured ? t('urlConfigured', { masked: snap.urlMasked }) : t('urlUnconfigured')

  const toggleEvent = (key: keyof typeof settings.events): void => {
    const next = { ...settings.events, [key]: !settings.events[key] }
    setLastSaveArea('url')
    void controller.save({ events: next })
  }

  const saveUrl = (): void => {
    const value = urlDraft.trim()
    if (value.length === 0) return
    setUrlDraft('')
    setLastSaveArea('url')
    void controller.save({ barkUrl: value })
  }

  const commitGroup = (draft: string | null): void => {
    if (draft === null) return
    const value = draft.trim()
    setGroupDraft(null)
    const current = controller.store.getSnapshot().settings?.group ?? settings.group
    if (value.length === 0 || value === current) return
    setLastSaveArea('content')
    void controller.save({ group: value })
  }

  const saveGroup = (): void => {
    if (skipGroupBlurRef.current) {
      skipGroupBlurRef.current = false
      return
    }
    commitGroup(groupDraft)
  }

  const commitTitleChars = (draft: string | null): void => {
    if (draft === null) return
    const parsed = parseCharBudgetDraft(draft, TITLE_MAX_CHARS_LIMIT)
    setTitleCharsDraft(null)
    const current = controller.store.getSnapshot().settings?.titleMaxChars ?? settings.titleMaxChars
    if (parsed === null || parsed === current) return
    setLastSaveArea('content')
    void controller.save({ titleMaxChars: parsed })
  }

  const saveTitleChars = (): void => {
    if (skipTitleBlurRef.current) {
      skipTitleBlurRef.current = false
      return
    }
    commitTitleChars(titleCharsDraft)
  }

  const commitContentChars = (draft: string | null): void => {
    if (draft === null) return
    const parsed = parseCharBudgetDraft(draft, CONTENT_MAX_CHARS_LIMIT)
    setContentCharsDraft(null)
    const current = controller.store.getSnapshot().settings?.contentMaxChars ?? settings.contentMaxChars
    if (parsed === null || parsed === current) return
    setLastSaveArea('content')
    void controller.save({ contentMaxChars: parsed })
  }

  const saveContentChars = (): void => {
    if (skipContentBlurRef.current) {
      skipContentBlurRef.current = false
      return
    }
    commitContentChars(contentCharsDraft)
  }

  const onTest = (): void => {
    const group = groupDraft !== null && groupDraft.trim().length > 0 ? groupDraft.trim() : settings.group
    void controller.test(group)
  }

  return (
    <div className={styles.section}>
      <p className={styles.intro}>{t('intro')}</p>

      <div className={styles.group}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) => {
              const next = event.target.checked
              setLastSaveArea('url')
              void controller.save({ enabled: next })
            }}
          />
          <span className={styles.checkLabel}>{t('master')}</span>
        </label>
        <p className={styles.hint}>{t('masterHint')}</p>
      </div>

      <div className={styles.group}>
        <p className={styles.groupTitle}>{t('urlLabel')}</p>
        <div className={styles.rowWide}>
          <input
            className={styles.input}
            type="text"
            placeholder={urlPlaceholder}
            value={urlDraft}
            onChange={(event) => setUrlDraft(event.target.value)}
            onBlur={saveUrl}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveUrl()
            }}
          />
          <button type="button" className={styles.button} disabled={urlDraft.trim().length === 0 || snap.saving} onClick={saveUrl}>
            {t('urlSave')}
          </button>
          <button type="button" className={styles.button} disabled={snap.testing || snap.saving} onClick={onTest}>
            {snap.testing ? t('testing') : t('test')}
          </button>
        </div>
        <p className={styles.hint}>{t('urlHint')}</p>
        {snap.testResult !== null ? (
          <p className={snap.testResult.ok ? styles.statusOk : styles.statusError} role="status">
            {snap.testResult.ok ? t('testSent') : snap.testResult.message}
          </p>
        ) : null}
        {snap.saveError !== null && lastSaveArea !== 'content' ? (
          <p className={styles.statusError} role="alert">
            {t('saveFailed', { error: snap.saveError })}
          </p>
        ) : null}
      </div>

      <div className={styles.group}>
        <p className={styles.groupTitle}>{t('eventsTitle')}</p>
        {EVENT_KEYS.map((key) => (
          <label key={key} className={styles.check}>
            <input type="checkbox" checked={settings.events[key as keyof typeof settings.events]} onChange={() => toggleEvent(key as keyof typeof settings.events)} />
            <span className={styles.checkLabel}>{t(`event.${key}`)}</span>
          </label>
        ))}
      </div>

      <div className={styles.group}>
        <p className={styles.groupTitle}>{t('contentTitle')}</p>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={settings.includeAssistantText}
            onChange={(event) => {
              const next = event.target.checked
              setLastSaveArea('content')
              void controller.save({ includeAssistantText: next })
            }}
          />
          <span className={styles.checkLabel}>{t('includeAssistant')}</span>
        </label>
        <p className={styles.hint}>{t('includeAssistantHint')}</p>
        <label className={styles.check}>
          <input
            type="checkbox"
            aria-label={t('generateTitle')}
            checked={settings.generateTitle}
            onChange={(event) => {
              const next = event.target.checked
              setLastSaveArea('content')
              void controller.save({ generateTitle: next })
            }}
          />
          <span className={styles.checkLabel}>{t('generateTitle')}</span>
        </label>
        <p className={styles.hint}>{t('generateTitleHint')}</p>
        <div className={styles.row}>
          <span className={styles.label}>{t('titleMaxChars')}</span>
          <input
            className={`${styles.input} ${styles.num}`}
            type="text"
            inputMode="numeric"
            aria-label={t('titleMaxChars')}
            placeholder={String(settings.titleMaxChars)}
            value={titleCharsDraft ?? String(settings.titleMaxChars)}
            onChange={(event) => {
              skipTitleBlurRef.current = false
              setTitleCharsDraft(event.target.value)
            }}
            onBlur={saveTitleChars}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitTitleChars(titleCharsDraft)
              } else if (event.key === 'Escape') {
                skipTitleBlurRef.current = true
                setTitleCharsDraft(null)
                event.currentTarget.blur()
              }
            }}
          />
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{t('contentMaxChars')}</span>
          <input
            className={`${styles.input} ${styles.num}`}
            type="text"
            inputMode="numeric"
            aria-label={t('contentMaxChars')}
            placeholder={String(settings.contentMaxChars)}
            value={contentCharsDraft ?? String(settings.contentMaxChars)}
            onChange={(event) => {
              skipContentBlurRef.current = false
              setContentCharsDraft(event.target.value)
            }}
            onBlur={saveContentChars}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitContentChars(contentCharsDraft)
              } else if (event.key === 'Escape') {
                skipContentBlurRef.current = true
                setContentCharsDraft(null)
                event.currentTarget.blur()
              }
            }}
          />
        </div>
        <p className={styles.hint}>{t('limitHint')}</p>
        <div className={styles.row}>
          <span className={styles.label}>{t('groupLabel')}</span>
          <input
            className={styles.input}
            type="text"
            aria-label={t('groupLabel')}
            placeholder={settings.group}
            value={groupDraft ?? settings.group}
            onChange={(event) => {
              skipGroupBlurRef.current = false
              setGroupDraft(event.target.value)
            }}
            onBlur={saveGroup}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitGroup(groupDraft)
              } else if (event.key === 'Escape') {
                skipGroupBlurRef.current = true
                setGroupDraft(null)
                event.currentTarget.blur()
              }
            }}
          />
        </div>
        <p className={styles.hint}>{t('groupHint')}</p>
        <p className={styles.hint}>{t('envHint')}</p>
        {snap.saveError !== null && lastSaveArea === 'content' ? (
          <p className={styles.statusError} role="alert">
            {t('saveFailed', { error: snap.saveError })}
          </p>
        ) : null}
      </div>

      <a className={styles.repositoryLink} href="https://github.com/Finb/Bark" target="_blank" rel="noopener noreferrer">
        {t('repository')}
      </a>
    </div>
  )
}
