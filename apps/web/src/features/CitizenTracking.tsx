import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  FileText,
  RefreshCw,
} from 'lucide-react'
import { type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { formatCivicDate, formatCivicDateTime } from '../lib/format'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

type Detail = RouteResponse<'grievance'>['data']
type TimelineEvent = RouteResponse<'timeline'>['data'][number]
type Category = RouteResponse<'categories'>['data'][number]

const LINEAR_STAGES = [
  'SUBMITTED',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
] as const

function stageLabelKey(stage: (typeof LINEAR_STAGES)[number]): LocaleKey {
  switch (stage) {
    case 'SUBMITTED': return 'stageSubmitted'
    case 'ASSIGNED': return 'stageAssigned'
    case 'IN_PROGRESS': return 'stageInProgress'
    case 'RESOLVED': return 'stageResolutionProposed'
    case 'CLOSED': return 'stageClosed'
  }
}

function nextStepKey(status: Detail['status']): LocaleKey {
  switch (status) {
    case 'SUBMITTED': return 'nextStepSubmitted'
    case 'ASSESSING': return 'nextStepAssessing'
    case 'HUMAN_REVIEW': return 'nextStepHumanReview'
    case 'ASSIGNED': return 'nextStepAssigned'
    case 'IN_PROGRESS': return 'nextStepInProgress'
    case 'RESOLVED': return 'nextStepResolved'
    case 'CLOSED': return 'nextStepClosed'
    case 'REOPENED': return 'nextStepReopened'
  }
}

function computeCompletedStages(detail: Detail, events: TimelineEvent[]): Set<string> {
  const seen = new Set<string>([detail.status])
  for (const ev of events) {
    seen.add(ev.status)
    if (ev.previous) seen.add(ev.previous)
  }
  const done = new Set<string>()
  if (seen.has('SUBMITTED') || detail.submittedAt) done.add('SUBMITTED')
  if (detail.status === 'ASSIGNED' || seen.has('ASSIGNED') || detail.status === 'IN_PROGRESS' || detail.status === 'RESOLVED' || detail.status === 'CLOSED') {
    if (detail.departmentId || seen.has('ASSIGNED')) done.add('ASSIGNED')
  }
  if (detail.status === 'IN_PROGRESS' || seen.has('IN_PROGRESS') || detail.status === 'RESOLVED' || detail.status === 'CLOSED') {
    if (seen.has('IN_PROGRESS') || detail.status === 'RESOLVED' || detail.status === 'CLOSED') done.add('IN_PROGRESS')
  }
  if (detail.status === 'RESOLVED' || seen.has('RESOLVED') || detail.status === 'CLOSED') {
    if (detail.resolutionVersion || seen.has('RESOLVED')) done.add('RESOLVED')
  }
  if (detail.status === 'CLOSED') done.add('CLOSED')
  return done
}

export function CitizenTrackingView({
  grievanceId,
  navigate,
}: {
  grievanceId: string
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()

  const [detail, setDetail] = useState<Detail | null>(null)
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, Category>>(() => new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; code: string; requestId?: string | undefined } | null>(null)
  const [timelineError, setTimelineError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [copied, setCopied] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const backHref = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get('from')
    if (!raw || !raw.startsWith('/citizen/grievances')) return '/citizen/grievances'
    try {
      const parsed = new URL(raw, window.location.origin)
      if (parsed.origin !== window.location.origin) return '/citizen/grievances'
      return `${parsed.pathname}${parsed.search}`
    } catch {
      return '/citizen/grievances'
    }
  }, [])

  const loadTracking = useCallback(async () => {
    if (!accessToken) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    setTimelineError(null)

    const [detailRes, eventsRes, deptsRes, catsRes] = await Promise.all([
      callApi({ route: 'grievance', params: { id: grievanceId }, token: accessToken, signal: controller.signal }),
      callApi({ route: 'timeline', params: { id: grievanceId }, input: { limit: 50 }, token: accessToken, signal: controller.signal }),
      callApi({ route: 'departments', input: { limit: 100 }, token: accessToken, signal: controller.signal }),
      callApi({ route: 'categories', input: { limit: 100 }, token: accessToken, signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    setLoading(false)

    if (!detailRes.ok) {
      if (detailRes.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setError({ key: errorKeyForCode(detailRes.code), code: detailRes.code, requestId: detailRes.requestId })
      return
    }
    setDetail(detailRes.data.data)

    if (deptsRes.ok) {
      const map = new Map<string, string>()
      for (const d of deptsRes.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    }
    if (catsRes.ok) {
      const map = new Map<string, Category>()
      for (const c of catsRes.data.data) map.set(c.categoryId, c)
      setCategories(map)
    }
    if (eventsRes.ok) {
      const sorted = [...eventsRes.data.data].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      setEvents(sorted)
    } else if (eventsRes.code === 'UNAUTHENTICATED') {
      clearAuth(true)
      navigate('/sign-in', true)
    } else {
      setTimelineError({ key: errorKeyForCode(eventsRes.code), requestId: eventsRes.requestId })
    }
  }, [accessToken, grievanceId, clearAuth, navigate])

  const retryTimeline = useCallback(async () => {
    if (!accessToken) return
    setTimelineError(null)
    const res = await callApi({ route: 'timeline', params: { id: grievanceId }, input: { limit: 50 }, token: accessToken })
    if (res.ok) {
      setEvents([...res.data.data].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)))
    } else {
      setTimelineError({ key: errorKeyForCode(res.code), requestId: res.requestId })
    }
  }, [accessToken, grievanceId])

  useEffect(() => {
    void loadTracking()
    return () => abortRef.current?.abort()
  }, [loadTracking])

  async function copyRef(ref: string) {
    try {
      await navigator.clipboard.writeText(ref)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* Clipboard may be blocked in restricted contexts. */
    }
  }

  if (loading) {
    return (
      <div className="tracking-page">
        <LoadingState label={t('loadingCases')} rows={3} />
      </div>
    )
  }

  if (error || !detail) {
    return (
      <div className="tracking-page">
        <AppLink to={backHref} navigate={navigate} className="back-inline-link">
          <ArrowLeft size={16} aria-hidden />
          <span>{t('backToGrievances')}</span>
        </AppLink>
        <StatePanel
          tone="error"
          message={t(error?.key ?? 'errNotFound')}
          requestId={error?.requestId}
          referenceLabel={t('reference')}
          action={
            error?.code === 'NOT_FOUND' || error?.code === 'FORBIDDEN' ? (
              <AppLink to="/citizen/grievances" navigate={navigate} className="btn-link secondary">
                {t('viewAllCases')}
              </AppLink>
            ) : (
              <ActionButton onClick={() => void loadTracking()}>{t('retry')}</ActionButton>
            )
          }
        />
      </div>
    )
  }

  const departmentName = detail.departmentId ? departments.get(detail.departmentId) : undefined
  const category = detail.categoryId ? categories.get(detail.categoryId) : undefined
  const completedStages = computeCompletedStages(detail, events)
  const isNonLinear = detail.status === 'HUMAN_REVIEW' || detail.status === 'REOPENED' || detail.status === 'ASSESSING'

  return (
    <div className="tracking-page">
      <AppLink to={backHref} navigate={navigate} className="back-inline-link">
        <ArrowLeft size={16} aria-hidden />
        <span>{t('backToGrievances')}</span>
      </AppLink>

      <header className="tracking-header">
        <div className="tracking-title-row">
          <h1>{detail.summary ?? t('noSummaryYet')}</h1>
          <StatusLabel tone={toneForGrievanceStatus(detail.status)} label={t(`status_${detail.status}`)} />
        </div>
        <div className="tracking-ref-row">
          <span className="tracking-ref-text">
            {t('receiptReference')}: <strong className="tabular">{detail.reference}</strong>
          </span>
          <button type="button" className="copy-ref-btn" onClick={() => void copyRef(detail.reference)}>
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            <span>{copied ? t('referenceCopied') : t('copyReference')}</span>
          </button>
        </div>
      </header>

      <div className="tracking-grid">
        <div className="tracking-main">
          <section className="tracking-card" aria-labelledby="current-status-heading">
            <span className="tracking-eyebrow">{t('currentStatusLabel')}</span>
            <h2 id="current-status-heading">{t(`status_${detail.status}`)}</h2>

            <dl className="tracking-meta-grid">
              <div>
                <dt>{t('departmentLabel')}</dt>
                <dd>{departmentName ?? t('pendingAssignment')}</dd>
              </div>
              {detail.location && (
                <div>
                  <dt>{t('fieldLocation')}</dt>
                  <dd>{detail.location}</dd>
                </div>
              )}
              <div>
                <dt>{t('submittedOn')}</dt>
                <dd>{formatCivicDateTime(detail.submittedAt, i18n.language)}</dd>
              </div>
              {detail.dueAt && detail.status !== 'CLOSED' && (
                <div>
                  <dt>{t('dueOn')}</dt>
                  <dd>{formatCivicDate(detail.dueAt, i18n.language)}</dd>
                </div>
              )}
            </dl>

            <div className="tracking-next-box">
              <strong>{t('whatHappensNext')}</strong>
              <p>{t(nextStepKey(detail.status))}</p>
            </div>
          </section>

          <section className="tracking-card" aria-labelledby="progress-heading">
            <h2 id="progress-heading">{t('progressOverview')}</h2>
            {isNonLinear && (
              <div className="tracking-branch-note" role="status">
                {detail.status === 'REOPENED' ? <RefreshCw size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
                <span>{t(nextStepKey(detail.status))}</span>
              </div>
            )}
            <ol className="progress-stages">
              {LINEAR_STAGES.map((stage, idx) => {
                const isCurrent = detail.status === stage
                const isDone = !isCurrent && completedStages.has(stage)
                const cls = isCurrent ? 'progress-stage current' : isDone ? 'progress-stage done' : 'progress-stage'
                return (
                  <li key={stage} className={cls} aria-current={isCurrent ? 'step' : undefined}>
                    <span className="progress-dot tabular">
                      {isDone ? <Check size={14} aria-hidden /> : idx + 1}
                    </span>
                    <span className="progress-label">{t(stageLabelKey(stage))}</span>
                    <span className="progress-sub">
                      {isCurrent ? t('stageCurrent') : isDone ? t('stageDone') : t('stageUpcoming')}
                    </span>
                  </li>
                )
              })}
            </ol>
          </section>

          <details className="tracking-card original-report-details">
            <summary className="original-report-summary">
              <FileText size={16} aria-hidden />
              <div>
                <strong>{t('originalReportTitle')}</strong>
                <span>{detail.reference}</span>
              </div>
            </summary>
            <dl className="original-report-body">
              <div>
                <dt>{t('fieldDescription')}</dt>
                <dd>{detail.description}</dd>
              </div>
              {category && (
                <div>
                  <dt>{t('fieldCategory')}</dt>
                  <dd>{category.category} — {category.subcategory}</dd>
                </div>
              )}
              {detail.location && (
                <div>
                  <dt>{t('fieldLocation')}</dt>
                  <dd>{detail.location}</dd>
                </div>
              )}
              <div>
                <dt>{t('fieldUrgency')}</dt>
                <dd>{t(`priority_${detail.priority}`)}</dd>
              </div>
              {detail.resolution && (
                <div>
                  <dt>{t('resolutionSummaryLabel')}</dt>
                  <dd>{detail.resolution}</dd>
                </div>
              )}
            </dl>
          </details>
        </div>

        <aside className="tracking-card tracking-timeline-card" aria-labelledby="timeline-heading">
          <div className="timeline-head">
            <h2 id="timeline-heading">{t('activityTimeline')}</h2>
            <span>{t('latestFirst')}</span>
          </div>

          {timelineError ? (
            <StatePanel
              tone="error"
              message={t(timelineError.key)}
              requestId={timelineError.requestId}
              referenceLabel={t('reference')}
              action={<ActionButton variant="secondary" onClick={() => void retryTimeline()}>{t('retry')}</ActionButton>}
            />
          ) : events.length === 0 ? (
            <p className="timeline-empty">{t('timelineEmpty')}</p>
          ) : (
            <ol className="timeline-list">
              {events.map((ev, index) => (
                <li key={ev.eventId} className={index === 0 ? 'timeline-item latest' : 'timeline-item'}>
                  <span className="timeline-dot" aria-hidden />
                  <div className="timeline-content">
                    <time dateTime={ev.at}>{formatCivicDateTime(ev.at, i18n.language)}</time>
                    <strong>{t(`status_${ev.status}`)}</strong>
                    {ev.previous && (
                      <p>{t('statusChangedFrom', { prev: t(`status_${ev.previous}`) })}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </div>
  )
}
