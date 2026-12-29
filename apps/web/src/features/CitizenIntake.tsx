import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Mic,
  PenLine,
  Send,
  Square,
  X,
} from 'lucide-react'
import { language, priority, routes, type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'
import {
  getSpeechRecognitionCtor,
  mapSpeechError,
  speechLocaleMap,
  type BrowserSpeechRecognition,
  type SpeechErrorKind,
} from '../lib/speech'

type DraftReply = RouteResponse<'messages'>['data']
type Draft = DraftReply['draft']
type Category = RouteResponse<'categories'>['data'][number]
type Submission = RouteResponse<'confirm'>['data']

type ChatTurn = {
  id: string
  sender: 'citizen' | 'assistant'
  source?: 'text' | 'transcript'
  text: string
}

const EMPTY_DRAFT: Draft = {
  description: null,
  categoryId: null,
  location: null,
  urgency: null,
}

function normalizeDraft(input: Draft): Draft {
  return {
    description: input.description?.trim() ? input.description.trim() : null,
    categoryId: input.categoryId || null,
    location: input.location?.trim() ? input.location.trim() : null,
    urgency: input.urgency || null,
  }
}

function draftsEqual(a: Draft, b: Draft): boolean {
  const na = normalizeDraft(a)
  const nb = normalizeDraft(b)
  return (
    na.description === nb.description &&
    na.categoryId === nb.categoryId &&
    na.location === nb.location &&
    na.urgency === nb.urgency
  )
}

function hasUsefulDraft(draft: Draft): boolean {
  return Boolean(
    draft.description?.trim() ||
    draft.location?.trim() ||
    draft.categoryId ||
    draft.urgency,
  )
}

export function CitizenIntakeView({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()

  const [conversationId, setConversationId] = useState<string | null>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('conversation')
    return fromUrl || null
  })
  const preferredInputRef = useRef<'voice' | 'text' | null>((() => {
    const param = new URLSearchParams(window.location.search).get('input')
    return param === 'voice' || param === 'text' ? param : null
  })())
  const shouldRestoreFromUrlRef = useRef(Boolean(conversationId))

  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [messageText, setMessageText] = useState('')
  const [messageSource, setMessageSource] = useState<'text' | 'transcript'>('text')
  const [sending, setSending] = useState(false)

  const [speechState, setSpeechState] = useState<'idle' | 'recording' | 'ready' | 'error'>('idle')
  const [speechError, setSpeechError] = useState<SpeechErrorKind | null>(null)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const cancelledRef = useRef(false)
  const speechSupported = getSpeechRecognitionCtor() !== null

  const voiceBtnRef = useRef<HTMLButtonElement | null>(null)
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null)
  const summaryRef = useRef<HTMLElement | null>(null)
  const threadEndRef = useRef<HTMLDivElement | null>(null)

  const [draftVersion, setDraftVersion] = useState<number>(1)
  const [draft, setDraft] = useState<Draft>({ ...EMPTY_DRAFT })
  const [savedDraft, setSavedDraft] = useState<Draft>({ ...EMPTY_DRAFT })
  const [missingFields, setMissingFields] = useState<Array<keyof Draft>>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [categoriesError, setCategoriesError] = useState(false)

  const [reviewRequested, setReviewRequested] = useState(false)
  const [editingDetails, setEditingDetails] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmKey, setConfirmKey] = useState<string>(() => crypto.randomUUID())
  const [submission, setSubmission] = useState<Submission | null>(null)
  const [copiedRef, setCopiedRef] = useState(false)

  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)
  const [infoNotice, setInfoNotice] = useState<string | null>(null)
  const [reloadRetry, setReloadRetry] = useState<{ preserveLocalDraft: boolean; reason: 'conflict' | 'restore' } | null>(null)
  const reloadAbortRef = useRef<AbortController | null>(null)

  const isDraftDirty = !draftsEqual(draft, savedDraft)
  const showSummaryPanel = Boolean(
    hasUsefulDraft(savedDraft) || reviewRequested || editingDetails || isDraftDirty,
  )
  const hasConversation = turns.length > 0 || Boolean(conversationId)

  useEffect(() => {
    const pref = preferredInputRef.current
    if (!pref || submission) return
    preferredInputRef.current = null
    window.setTimeout(() => {
      if (pref === 'voice' && voiceBtnRef.current) voiceBtnRef.current.focus()
      else messageInputRef.current?.focus()
    }, 0)
  }, [submission])

  useEffect(() => {
    if (turns.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [turns.length])

  const loadCategories = useCallback(async (signal?: AbortSignal) => {
    if (!accessToken) return
    setCategoriesError(false)
    const res = await callApi({
      route: 'categories',
      token: accessToken,
      input: { limit: 100 },
      ...(signal ? { signal } : {}),
    })
    if (signal?.aborted) return
    if (res.ok) setCategories(res.data.data)
    else setCategoriesError(true)
  }, [accessToken])

  useEffect(() => {
    const controller = new AbortController()
    void loadCategories(controller.signal)
    return () => controller.abort()
  }, [loadCategories])

  useEffect(() => {
    return () => {
      cancelledRef.current = true
      recognitionRef.current?.abort()
      recognitionRef.current = null
      reloadAbortRef.current?.abort()
      reloadAbortRef.current = null
    }
  }, [])

  function stopVoice(cancel: boolean) {
    cancelledRef.current = cancel
    const active = recognitionRef.current
    recognitionRef.current = null
    if (active) {
      if (cancel) active.abort()
      else active.stop()
    }
    if (cancel) {
      setSpeechState('idle')
      setSpeechError(null)
    }
  }

  function startVoice() {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setSpeechState('error')
      setSpeechError('unsupported')
      return
    }
    stopVoice(true)
    cancelledRef.current = false
    setSpeechError(null)
    const recognition = new Ctor()
    const lng = language.safeParse(i18n.language).data ?? 'en'
    recognition.lang = speechLocaleMap[lng]
    recognition.continuous = false
    recognition.interimResults = false
    let capturedFinal = false

    recognition.onresult = event => {
      if (cancelledRef.current) return
      const chunks: string[] = []
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result?.isFinal && result[0]?.transcript) {
          chunks.push(result[0].transcript.trim())
        }
      }
      const transcript = chunks.filter(Boolean).join(' ').trim()
      if (transcript) {
        capturedFinal = true
        setMessageText(prev => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript))
        setMessageSource('transcript')
        setSpeechState('ready')
      }
    }

    recognition.onerror = event => {
      if (cancelledRef.current) return
      setSpeechError(mapSpeechError(event.error))
      setSpeechState('error')
      recognitionRef.current = null
    }

    recognition.onend = () => {
      recognitionRef.current = null
      if (cancelledRef.current) return
      setSpeechState(prev => {
        if (prev === 'error') return 'error'
        return capturedFinal ? 'ready' : 'idle'
      })
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
      setSpeechState('recording')
    } catch {
      recognitionRef.current = null
      setSpeechError('failed')
      setSpeechState('error')
    }
  }

  const handleAuthFailure = useCallback((code: string) => {
    if (code === 'UNAUTHENTICATED') {
      clearAuth(true)
      navigate('/sign-in', true)
      return true
    }
    return false
  }, [clearAuth, navigate])

  const reloadConversation = useCallback(async (id: string, preserveLocalDraft = false): Promise<boolean> => {
    if (!accessToken) return false
    reloadAbortRef.current?.abort()
    const controller = new AbortController()
    reloadAbortRef.current = controller
    const res = await callApi({
      route: 'conversation',
      params: { id },
      token: accessToken,
      signal: controller.signal,
    })
    if (controller.signal.aborted) return false
    if (!res.ok) {
      handleAuthFailure(res.code)
      return false
    }
    const state = res.data.data
    setTurns(
      state.messages.map(m => ({
        id: m.messageId,
        sender: m.role,
        ...(m.role === 'citizen' ? { source: m.source === 'transcript' ? 'transcript' : 'text' } : {}),
        text: m.content,
      })),
    )
    setDraftVersion(state.draftVersion)
    setSavedDraft(state.draft)
    if (!preserveLocalDraft) setDraft(state.draft)
    setMissingFields(state.missingFields)
    setConfirmKey(crypto.randomUUID())
    setReloadRetry(null)
    if (state.status === 'CONFIRMED' && state.submission) {
      setSubmission(state.submission)
    }
    return true
  }, [accessToken, handleAuthFailure])

  useEffect(() => {
    if (!shouldRestoreFromUrlRef.current || !conversationId || !accessToken || submission) return
    shouldRestoreFromUrlRef.current = false
    void reloadConversation(conversationId).then(ok => {
      if (!ok && !reloadAbortRef.current?.signal.aborted) {
        setReloadRetry({ preserveLocalDraft: false, reason: 'restore' })
        setError({ message: t('errGeneric') })
      }
    })
  }, [conversationId, accessToken, submission, reloadConversation, t])

  const ensureConversation = useCallback(async (): Promise<string | null> => {
    if (conversationId) return conversationId
    if (!accessToken) return null
    const lng = language.safeParse(i18n.language).data ?? 'en'
    const res = await callApi({
      route: 'conversations',
      token: accessToken,
      input: { language: lng, idempotencyKey: crypto.randomUUID() },
    })
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return null
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return null
    }
    const newId = res.data.data.conversationId
    shouldRestoreFromUrlRef.current = false
    setConversationId(newId)
    window.history.replaceState(null, '', `/citizen/new?conversation=${encodeURIComponent(newId)}`)
    return newId
  }, [conversationId, accessToken, i18n.language, handleAuthFailure, t])

  async function handleConflict(convId: string, requestId: string | undefined, preserveLocalDraft: boolean) {
    const reloaded = await reloadConversation(convId, preserveLocalDraft)
    if (reloaded) {
      const msg = preserveLocalDraft ? t('errConflict') : t('errConflictReloaded')
      setReloadRetry(null)
      setInfoNotice(msg)
      setError({ message: msg, requestId })
    } else {
      setReloadRetry({ preserveLocalDraft, reason: 'conflict' })
      setError({ message: t('errConflictReloadFailed'), requestId })
    }
  }

  async function sendMessage(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || sending) return
    const trimmed = messageText.trim()
    const parsed = routes.messages.input.safeParse({
      text: trimmed,
      source: messageSource,
      expectedVersion: draftVersion,
      idempotencyKey: crypto.randomUUID(),
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      messageInputRef.current?.focus()
      return
    }
    setSending(true)
    setError(null)
    setInfoNotice(null)

    const activeId = await ensureConversation()
    if (!activeId) {
      setSending(false)
      return
    }

    const res = await callApi({
      route: 'messages',
      params: { id: activeId },
      token: accessToken,
      input: parsed.data,
    })
    setSending(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'CONFLICT') {
        await handleConflict(activeId, res.requestId, isDraftDirty)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setTurns(prev => [
      ...prev,
      { id: crypto.randomUUID(), sender: 'citizen', source: messageSource, text: trimmed },
      { id: crypto.randomUUID(), sender: 'assistant', text: reply.reply },
    ])
    setMessageText('')
    setMessageSource('text')
    setSpeechState('idle')
    setSpeechError(null)
    setDraft(reply.draft)
    setSavedDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
  }

  async function openManualReview() {
    setError(null)
    setInfoNotice(null)
    const activeId = await ensureConversation()
    if (!activeId) return
    setReviewRequested(true)
    setEditingDetails(true)
    window.setTimeout(() => summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40)
  }

  async function saveDraftChanges(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || !conversationId || savingDraft) return
    const normalized = normalizeDraft(draft)
    const parsed = routes.editDraft.input.safeParse({
      draft: normalized,
      expectedVersion: draftVersion,
      idempotencyKey: crypto.randomUUID(),
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setSavingDraft(true)
    setError(null)
    setInfoNotice(null)
    const res = await callApi({
      route: 'editDraft',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setSavingDraft(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'CONFLICT') {
        await handleConflict(conversationId, res.requestId, true)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setDraft(reply.draft)
    setSavedDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
    setEditingDetails(false)
  }

  async function confirmSubmission() {
    if (!accessToken || !conversationId || confirming || savingDraft) return
    if (isDraftDirty) {
      setError({ message: t('saveDraftFirst') })
      return
    }
    const parsed = routes.confirm.input.safeParse({
      draftVersion,
      idempotencyKey: confirmKey,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setConfirming(true)
    setError(null)
    setInfoNotice(null)
    const res = await callApi({
      route: 'confirm',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setConfirming(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'CONFLICT') {
        await handleConflict(conversationId, res.requestId, false)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setSubmission(res.data.data)
  }

  async function copyReceiptReference(ref: string) {
    try {
      await navigator.clipboard.writeText(ref)
      setCopiedRef(true)
      window.setTimeout(() => setCopiedRef(false), 2000)
    } catch {
      /* Clipboard may be restricted. */
    }
  }

  const categoryName = savedDraft.categoryId
    ? (() => {
        const match = categories.find(c => c.categoryId === savedDraft.categoryId)
        return match ? `${match.category} — ${match.subcategory}` : savedDraft.categoryId
      })()
    : null

  if (submission) {
    return (
      <div className="intake-shell intake-receipt-wrap">
        <section className="intake-receipt" aria-labelledby="receipt-title">
          <div className="receipt-status">
            <CheckCircle2 size={20} aria-hidden />
            <span>{t('status_SUBMITTED')}</span>
          </div>
          <h1 id="receipt-title">{t('receiptTitle')}</h1>
          <p>{t('receiptBody')}</p>
          <div className="receipt-ref-card">
            <div>
              <span className="receipt-ref-label">{t('receiptReference')}</span>
              <strong className="tabular">{submission.reference}</strong>
            </div>
            <button
              type="button"
              className="copy-ref-btn"
              onClick={() => void copyReceiptReference(submission.reference)}
            >
              {copiedRef ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              <span>{copiedRef ? t('referenceCopied') : t('copyReference')}</span>
            </button>
          </div>
          <div className="receipt-actions">
            <AppLink
              to={`/citizen/grievances/${encodeURIComponent(submission.grievanceId)}`}
              navigate={navigate}
              className="btn-link"
            >
              <span>{t('trackGrievanceCta')}</span>
              <ArrowRight size={15} aria-hidden />
            </AppLink>
            <AppLink to="/citizen" navigate={navigate} className="btn-link secondary">
              {t('returnHomeCta')}
            </AppLink>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className={showSummaryPanel ? 'intake-shell with-summary' : hasConversation ? 'intake-shell conversational' : 'intake-shell starter'}>
      {infoNotice && !error && <StatePanel tone="info" message={infoNotice} />}
      {error && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={
            reloadRetry && conversationId ? (
              <ActionButton
                variant="secondary"
                onClick={() => {
                  const { preserveLocalDraft: preserve, reason } = reloadRetry
                  void reloadConversation(conversationId, preserve).then(ok => {
                    if (ok) {
                      setError(null)
                      if (reason === 'conflict') {
                        setInfoNotice(preserve ? t('errConflict') : t('errConflictReloaded'))
                      }
                    }
                  })
                }}
              >
                {t('retry')}
              </ActionButton>
            ) : undefined
          }
        />
      )}
      {categoriesError && (
        <StatePanel
          tone="error"
          message={t('categoriesLoadError')}
          action={
            <ActionButton variant="secondary" onClick={() => void loadCategories()}>
              {t('retry')}
            </ActionButton>
          }
        />
      )}

      <div className={showSummaryPanel ? 'intake-split' : 'intake-center'}>
        <section className="intake-conversation" aria-labelledby="intake-heading">
          {!hasConversation ? (
            <div className="intake-hero">
              <img src="/nivaran.webp" alt="" width="40" height="40" className="intake-hero-mark" />
              <h1 id="intake-heading">{t('intakeStartHeading')}</h1>
              <p className="intake-hero-hint">{t('intakeStartHint')}</p>
            </div>
          ) : (
            <div className="intake-thread-head">
              <h1 id="intake-heading">{t('navNewGrievance')}</h1>
            </div>
          )}

          {turns.length > 0 && (
            <>
            <ol className="chat-thread" aria-live="polite">
              {turns.map(turn => (
                <li key={turn.id} className={`chat-turn ${turn.sender}`}>
                  {turn.sender === 'assistant' && (
                    <img src="/nivaran.webp" alt="" width="26" height="26" className="chat-avatar" />
                  )}
                  <div className="chat-bubble">
                    <p>{turn.text}</p>
                    {turn.sender === 'citizen' && turn.source === 'transcript' && (
                      <span className="chat-source-note">{t('voiceSourceBadge')}</span>
                    )}
                  </div>
                </li>
              ))}
              {sending && (
                <li className="chat-turn assistant">
                  <img src="/nivaran.webp" alt="" width="26" height="26" className="chat-avatar" />
                  <div className="chat-bubble pending-bubble">
                    <p role="status">{t('sendingMessage')}</p>
                  </div>
                </li>
              )}
            </ol>
            <div ref={threadEndRef} />
          </>
          )}

          <form className="composer-card" onSubmit={sendMessage} noValidate>
            {speechState === 'recording' && (
              <div className="composer-recording-bar" role="status">
                <span className="recording-dot" aria-hidden />
                <span>{t('voiceRecording')}</span>
                <div className="waveform compact" aria-hidden="true">
                  <i /><i /><i /><i /><i />
                </div>
                <div className="recording-actions">
                  <button type="button" className="mini-action primary" onClick={() => stopVoice(false)}>
                    <Square size={12} aria-hidden />
                    <span>{t('voiceStop')}</span>
                  </button>
                  <button type="button" className="mini-action" onClick={() => stopVoice(true)}>
                    <X size={13} aria-hidden />
                    <span>{t('voiceCancel')}</span>
                  </button>
                </div>
              </div>
            )}

            <label htmlFor="intake-message" className="sr-only">{t('messageLabel')}</label>
            <textarea
              ref={messageInputRef}
              id="intake-message"
              rows={hasConversation ? 2 : 3}
              placeholder={t('messagePlaceholder')}
              value={messageText}
              onChange={e => {
                const next = e.target.value
                setMessageText(next)
                if (!next.trim()) setMessageSource('text')
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  e.currentTarget.form?.requestSubmit()
                }
              }}
            />

            <div className="composer-toolbar">
              <div className="composer-toolbar-left">
                {speechSupported ? (
                  speechState !== 'recording' && (
                    <button
                      ref={voiceBtnRef}
                      type="button"
                      className="composer-mic-btn"
                      onClick={startVoice}
                      disabled={sending}
                    >
                      <Mic size={16} aria-hidden />
                      <span>{speechState === 'error' ? t('voiceRetry') : t('voiceStart')}</span>
                    </button>
                  )
                ) : (
                  <span className="composer-inline-note">{t('voiceUnsupported')}</span>
                )}
                {messageSource === 'transcript' && (
                  <span className="source-pill">{t('voiceSourceBadge')}</span>
                )}
              </div>
              <ActionButton type="submit" disabled={sending || speechState === 'recording'}>
                <Send size={15} aria-hidden />
                <span>{sending ? t('sendingMessage') : t('sendMessage')}</span>
              </ActionButton>
            </div>

            {speechState === 'ready' && (
              <p role="status" className="composer-status">{t('voiceReadyEdit')}</p>
            )}
            {speechState === 'error' && speechError && (
              <p role="alert" className="composer-status error">
                {t(
                  speechError === 'denied'
                    ? 'voiceDenied'
                    : speechError === 'noSpeech'
                      ? 'voiceNoSpeech'
                      : speechError === 'unsupported'
                        ? 'voiceUnsupported'
                        : 'voiceFailed',
                )}
              </p>
            )}
            {!hasConversation && speechSupported && speechState === 'idle' && (
              <p className="composer-privacy-note">{t('voiceConsentNote')}</p>
            )}
          </form>

          {!showSummaryPanel && (
            <div className="intake-manual-row">
              <button
                type="button"
                className="text-link-btn"
                onClick={() => void openManualReview()}
              >
                <PenLine size={14} aria-hidden />
                <span>{t('manualDetailsLink')}</span>
              </button>
            </div>
          )}
        </section>

        {showSummaryPanel && (
          <section ref={summaryRef} className="intake-summary-card" aria-labelledby="summary-heading">
            <div className="summary-head">
              <h2 id="summary-heading">{t('reviewGrievanceHeading')}</h2>
              {!editingDetails && (
                <button
                  type="button"
                  className="text-link-btn"
                  onClick={() => setEditingDetails(true)}
                >
                  <PenLine size={14} aria-hidden />
                  <span>{t('editDetails')}</span>
                </button>
              )}
            </div>

            {missingFields.length > 0 && !editingDetails && (
              <div className="summary-missing-note" role="status">
                <strong>{t('missingDetailsHeading')}:</strong>{' '}
                {missingFields
                  .map(field => t(`field${field.charAt(0).toUpperCase()}${field.slice(1)}` as 'fieldDescription'))
                  .join(', ')}
              </div>
            )}

            {editingDetails ? (
              <form onSubmit={saveDraftChanges} noValidate>
                <Field htmlFor="draft-description" label={t('fieldDescription')}>
                  <textarea
                    id="draft-description"
                    rows={3}
                    value={draft.description ?? ''}
                    onChange={e => setDraft(prev => ({ ...prev, description: e.target.value || null }))}
                  />
                </Field>
                <Field htmlFor="draft-location" label={t('fieldLocation')}>
                  <input
                    id="draft-location"
                    type="text"
                    value={draft.location ?? ''}
                    onChange={e => setDraft(prev => ({ ...prev, location: e.target.value || null }))}
                  />
                </Field>
                <Field htmlFor="draft-category" label={t('fieldCategory')}>
                  <select
                    id="draft-category"
                    value={draft.categoryId ?? ''}
                    onChange={e => setDraft(prev => ({ ...prev, categoryId: e.target.value || null }))}
                  >
                    <option value="">{t('selectCategory')}</option>
                    {categories.map(c => (
                      <option key={c.categoryId} value={c.categoryId}>
                        {c.category} — {c.subcategory}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field htmlFor="draft-urgency" label={t('fieldUrgency')}>
                  <select
                    id="draft-urgency"
                    value={draft.urgency ?? ''}
                    onChange={e =>
                      setDraft(prev => ({
                        ...prev,
                        urgency: e.target.value ? priority.parse(e.target.value) : null,
                      }))
                    }
                  >
                    <option value="">{t('selectUrgency')}</option>
                    {priority.options.map(p => (
                      <option key={p} value={p}>{t(`priority_${p}`)}</option>
                    ))}
                  </select>
                </Field>
                <div className="summary-edit-actions">
                  <ActionButton type="submit" disabled={savingDraft || confirming}>
                    {savingDraft ? t('savingDraft') : t('saveDraft')}
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    onClick={() => {
                      setDraft(savedDraft)
                      setEditingDetails(false)
                    }}
                    disabled={savingDraft}
                  >
                    {t('cancelEdit')}
                  </ActionButton>
                </div>
              </form>
            ) : (
              <dl className="summary-dl">
                <div>
                  <dt>{t('fieldDescription')}</dt>
                  <dd>{savedDraft.description ?? t('notProvidedYet')}</dd>
                </div>
                <div>
                  <dt>{t('fieldLocation')}</dt>
                  <dd>{savedDraft.location ?? t('notProvidedYet')}</dd>
                </div>
                <div>
                  <dt>{t('fieldCategory')}</dt>
                  <dd>{categoryName ?? t('notProvidedYet')}</dd>
                </div>
                <div>
                  <dt>{t('fieldUrgency')}</dt>
                  <dd>{savedDraft.urgency ? t(`priority_${savedDraft.urgency}`) : t('notProvidedYet')}</dd>
                </div>
              </dl>
            )}

            <div className="summary-confirm-area">
              <p className="confirm-notice">
                {isDraftDirty ? t('saveDraftFirst') : t('confirmWarning')}
              </p>
              <div className="summary-confirm-actions">
                {!editingDetails && (
                  <ActionButton variant="secondary" onClick={() => setEditingDetails(true)}>
                    {t('editDetails')}
                  </ActionButton>
                )}
                <ActionButton
                  fullWidth={editingDetails}
                  onClick={() => void confirmSubmission()}
                  disabled={confirming || savingDraft || isDraftDirty || !savedDraft.description}
                >
                  {confirming ? t('confirmingSubmit') : t('confirmSubmit')}
                </ActionButton>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
