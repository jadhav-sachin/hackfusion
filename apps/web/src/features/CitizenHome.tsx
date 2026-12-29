import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle,
  ArrowRight,
  Clock,
  Inbox,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react'
import { status as statusEnum, type Grievance } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { CategoryIcon } from '../components/CategoryIcon'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { SectionHeader } from '../components/SectionHeader'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { formatCivicDate } from '../lib/format'
import type { LocaleKey } from '../lib/locale'
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'

const QUICK_STATUS_TABS = [
  '',
  'SUBMITTED',
  'IN_PROGRESS',
  'HUMAN_REVIEW',
  'RESOLVED',
  'CLOSED',
  'REOPENED',
] as const

function parseStatusParam(locationSearch: string): string {
  const param = new URLSearchParams(locationSearch).get('status')
  return param && statusEnum.safeParse(param).success ? param : ''
}

function trackingLink(grievanceId: string, returnSearch: string): string {
  const base = `/citizen/grievances/${encodeURIComponent(grievanceId)}`
  if (!returnSearch) return base
  return `${base}?from=${encodeURIComponent(`/citizen/grievances${returnSearch}`)}`
}

export function CitizenCasesView({
  mode,
  navigate,
}: {
  mode: 'home' | 'list'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()
  const [cases, setCases] = useState<Grievance[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => (mode === 'list' ? parseStatusParam(locationSearch) : ''))

  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    if (mode !== 'list') {
      setSearch('')
      setDebouncedSearch('')
      setStatusFilter('')
    } else {
      setStatusFilter(parseStatusParam(locationSearch))
    }
  }, [mode, locationSearch])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setDepartments(new Map())
    setCategories(new Map())
    if (!accessToken) return
    const controller = new AbortController()
    void callApi({
      route: 'departments',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const map = new Map<string, string>()
      for (const d of res.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    })
    void callApi({
      route: 'categories',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const map = new Map<string, string>()
      for (const c of res.data.data) map.set(c.categoryId, `${c.category} — ${c.subcategory}`)
      setCategories(map)
    })
    return () => controller.abort()
  }, [accessToken])

  const loadPage = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      activeRequest.current?.abort()
      setLoadingMore(false)
      setCases([])
      setNextCursor(null)
    }
    const controller = new AbortController()
    activeRequest.current = controller
    if (isAppend) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'grievances',
      token: accessToken,
      signal: controller.signal,
      input: {
        limit: mode === 'home' ? 3 : 20,
        ...(cursor ? { cursor } : {}),
        ...(mode === 'list' && statusFilter ? { status: statusEnum.parse(statusFilter) } : {}),
        ...(mode === 'list' && debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setCases(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(item => item.grievanceId))
      const uniqueNew = res.data.data.filter(item => !seen.has(item.grievanceId))
      return [...prev, ...uniqueNew]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, mode, statusFilter, debouncedSearch, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => activeRequest.current?.abort()
  }, [loadPage])

  function updateStatusFilter(nextStatus: string) {
    setStatusFilter(nextStatus)
    if (mode !== 'list') return
    replaceQueryParam('status', nextStatus)
  }

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    updateStatusFilter('')
  }

  const hasFilters = mode === 'list' && Boolean(search.trim() || statusFilter)

  const attentionCase = useMemo(() => {
    if (mode !== 'home') return null
    return (
      cases.find(item => item.status === 'RESOLVED') ??
      cases.find(item => item.status === 'REOPENED') ??
      cases.find(item => item.status === 'HUMAN_REVIEW') ??
      null
    )
  }, [mode, cases])

  function formatCategoryLabel(item: Grievance): string | undefined {
    return item.categoryId ? categories.get(item.categoryId) : undefined
  }

  function formatDepartmentName(item: Grievance): string | undefined {
    return item.departmentId ? departments.get(item.departmentId) : undefined
  }

  return (
    <div className={mode === 'home' ? 'citizen-dashboard' : 'citizen-list-view'}>
      <div className="view-header">
        <div>
          <h1>{mode === 'home' ? t('citizenHomeTitle') : t('trackTitle')}</h1>
          {mode === 'home' && !loading && !error && cases.length > 0 && (
            <p className="view-subtitle">{t('citizenHomeSubtitle')}</p>
          )}
        </div>
      </div>

      {mode === 'home' && !loading && !error && attentionCase && (
        <section className="attention-card" aria-labelledby="attention-heading">
          <div className="attention-content">
            <span className="attention-icon" aria-hidden="true">
              {attentionCase.status === 'RESOLVED' ? (
                <Clock size={18} />
              ) : attentionCase.status === 'REOPENED' ? (
                <RefreshCw size={18} />
              ) : (
                <AlertCircle size={18} />
              )}
            </span>
            <div className="attention-copy">
              <div className="attention-title-row">
                <h2 id="attention-heading">
                  {attentionCase.status === 'RESOLVED'
                    ? t('pendingActionHeading')
                    : attentionCase.status === 'REOPENED'
                      ? t('reopenedAttentionHeading')
                      : t('reviewAttentionHeading')}
                </h2>
                <StatusLabel
                  tone={toneForGrievanceStatus(attentionCase.status)}
                  label={t(`status_${attentionCase.status}`)}
                />
              </div>
              <p>
                <span className="tabular ref-inline">{attentionCase.reference}</span>
                {' · '}
                {attentionCase.summary ?? t('noSummaryYet')}
              </p>
            </div>
          </div>
          <AppLink
            to={trackingLink(attentionCase.grievanceId, '')}
            navigate={navigate}
            className="btn-link secondary attention-cta"
          >
            <span>{t('trackGrievanceCta')}</span>
            <ArrowRight size={15} aria-hidden />
          </AppLink>
        </section>
      )}

      {mode === 'list' && (
        <div className="grievance-filters">
          <div className="filter-top-row">
            <div className="search-field-wrap">
              <label htmlFor="case-search" className="sr-only">{t('searchLabel')}</label>
              <div className="input-with-icon">
                <Search size={16} aria-hidden />
                <input
                  id="case-search"
                  type="search"
                  placeholder={t('searchPlaceholder')}
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
            </div>
            <ActionButton
              variant="secondary"
              disabled={!hasFilters}
              onClick={clearFilters}
            >
              {t('clearFilters')}
            </ActionButton>
          </div>

          <div className="status-tabs-strip" role="tablist" aria-label={t('statusFilterLabel')}>
            {QUICK_STATUS_TABS.map(code => {
              const selected = statusFilter === code
              return (
                <button
                  key={code || 'ALL'}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={selected ? 'status-chip active' : 'status-chip'}
                  onClick={() => updateStatusFilter(code)}
                >
                  {code ? t(`status_${code}`) : t('allStatuses')}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {mode === 'home' && !loading && !error && cases.length > 0 && (
        <SectionHeader
          title={t('recentCases')}
          action={
            <AppLink to="/citizen/grievances" navigate={navigate} className="section-link">
              <span>{t('viewAllCases')}</span>
              <ArrowRight size={15} aria-hidden />
            </AppLink>
          }
        />
      )}

      {loading && <LoadingState label={t('loadingCases')} rows={mode === 'home' ? 2 : 3} />}

      {!loading && error && cases.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && cases.length === 0 && (
        <EmptyState
          icon={hasFilters ? <Search size={24} /> : <Inbox size={24} />}
          title={hasFilters ? t('emptyFilteredTitle') : t('emptyCasesTitle')}
          description={hasFilters ? t('emptyFiltered') : t('emptyCases')}
          headingLevel="h2"
          action={
            hasFilters ? (
              <ActionButton variant="secondary" onClick={clearFilters}>
                {t('clearFilters')}
              </ActionButton>
            ) : (
              <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
                <Plus size={16} aria-hidden />
                <span>{t('firstReportCta')}</span>
              </AppLink>
            )
          }
        />
      )}

      {!loading && cases.length > 0 && mode === 'home' && (
        <div className="recent-rows-card">
          {cases.map(item => {
            const dept = formatDepartmentName(item)
            const catLabel = formatCategoryLabel(item)
            return (
              <article key={item.grievanceId} className="recent-row">
                <div className="recent-row-left">
                  <CategoryIcon label={catLabel ?? item.summary} size={17} />
                  <div className="recent-row-copy">
                    <div className="recent-row-title-line">
                      <span className="case-ref tabular">{item.reference}</span>
                      <h3>{item.summary ?? t('noSummaryYet')}</h3>
                    </div>
                    <p className="recent-row-meta">
                      {dept ? `${dept} · ` : ''}
                      {formatCivicDate(item.submittedAt, i18n.language)}
                    </p>
                  </div>
                </div>
                <div className="recent-row-right">
                  <StatusLabel tone={toneForGrievanceStatus(item.status)} label={t(`status_${item.status}`)} />
                  <AppLink
                    to={trackingLink(item.grievanceId, '')}
                    navigate={navigate}
                    className="row-track-link"
                  >
                    <span>{t('trackGrievanceCta')}</span>
                    <ArrowRight size={14} aria-hidden />
                  </AppLink>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {!loading && cases.length > 0 && mode === 'list' && (
        <>
          <div className="grievance-cards-grid">
            {cases.map(item => {
              const dept = formatDepartmentName(item)
              const catLabel = formatCategoryLabel(item)
              return (
                <article
                  key={item.grievanceId}
                  className={item.status === 'RESOLVED' ? 'grievance-card highlight' : 'grievance-card'}
                >
                  <div className="grievance-card-top">
                    <CategoryIcon label={catLabel ?? item.summary} size={18} />
                    <div className="grievance-card-heading">
                      <div className="grievance-card-ref-row">
                        <span className="case-ref tabular">{item.reference}</span>
                        <StatusLabel tone={toneForGrievanceStatus(item.status)} label={t(`status_${item.status}`)} />
                      </div>
                      <h2>{item.summary ?? t('noSummaryYet')}</h2>
                    </div>
                  </div>

                  <dl className="grievance-card-meta">
                    <div>
                      <dt>{t('departmentLabel')}</dt>
                      <dd>{dept ?? t('pendingAssignment')}</dd>
                    </div>
                    <div>
                      <dt>{t('submittedOn')}</dt>
                      <dd>{formatCivicDate(item.submittedAt, i18n.language)}</dd>
                    </div>
                    {item.dueAt && item.status !== 'CLOSED' && (
                      <div>
                        <dt>{t('dueOn')}</dt>
                        <dd>{formatCivicDate(item.dueAt, i18n.language)}</dd>
                      </div>
                    )}
                  </dl>

                  <div className="grievance-card-footer">
                    <AppLink
                      to={trackingLink(item.grievanceId, locationSearch)}
                      navigate={navigate}
                      className="btn-link secondary card-track-btn"
                    >
                      <span>{t('trackGrievanceCta')}</span>
                      <ArrowRight size={14} aria-hidden />
                    </AppLink>
                  </div>
                </article>
              )
            })}
          </div>

          {error && (
            <div className="load-more-error">
              <StatePanel
                tone="error"
                message={t(error.key)}
                requestId={error.requestId}
                referenceLabel={t('reference')}
                action={
                  <ActionButton onClick={() => void loadPage(error.isAppend ? (nextCursor ?? undefined) : undefined)}>
                    {t('retry')}
                  </ActionButton>
                }
              />
            </div>
          )}

          {nextCursor && (
            <div className="load-more-wrap">
              <ActionButton
                variant="secondary"
                disabled={loadingMore}
                onClick={() => void loadPage(nextCursor)}
              >
                {loadingMore ? t('loadingMoreCases') : t('loadMoreCases')}
              </ActionButton>
            </div>
          )}
        </>
      )}
    </div>
  )
}
