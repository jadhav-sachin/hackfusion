import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, FolderKanban, Home, Plus, User } from 'lucide-react'
import { AccountPanel } from './components/AccountPanel'
import { BrandMark } from './components/BrandMark'
import { LocaleMenu } from './components/LocaleMenu'
import { ProfileMenu } from './components/ProfileMenu'
import { AuthProvider, defaultRouteForRole, useAuth } from './lib/auth'
import { AppLink, usePathname } from './lib/router'
import { PublicLanding } from './features/PublicLanding'
import {
  ForgotPasswordPage,
  ResetPasswordPage,
  UnifiedAuthPage,
} from './features/AuthPages'
import { CitizenCasesView } from './features/CitizenHome'
import { CitizenIntakeView } from './features/CitizenIntake'
import { CitizenTrackingView } from './features/CitizenTracking'

function FallbackView({
  kind,
  navigate,
}: {
  kind: 'forbidden' | 'notFound' | 'staff'
  navigate: (to: string) => void
}) {
  const { t } = useTranslation()
  const { session } = useAuth()
  const titleKey = kind === 'forbidden' ? 'forbiddenTitle' : kind === 'staff' ? 'staffShellTitle' : 'notFoundTitle'
  const bodyKey = kind === 'forbidden' ? 'forbiddenBody' : kind === 'staff' ? 'staffShellBody' : 'notFoundBody'

  return (
    <section className="fallback-card" aria-labelledby="fallback-title">
      <h1 id="fallback-title">{t(titleKey)}</h1>
      <p>{t(bodyKey)}</p>
      {session ? (
        <AppLink to={defaultRouteForRole(session.profile.role)} navigate={navigate} className="btn-link">
          {t('returnWorkspace')}
        </AppLink>
      ) : (
        <AppLink to="/" navigate={navigate} className="btn-link">
          {t('backHome')}
        </AppLink>
      )}
    </section>
  )
}

function matchTrackingId(pathname: string): string | null {
  const match = /^\/citizen\/grievances\/([^/]+)$/.exec(pathname)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function Shell() {
  const { t } = useTranslation()
  const { session, userEmail, ready, signOut } = useAuth()
  const [path, navigate] = usePathname()
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountSection, setAccountSection] = useState<'profile' | 'help'>('profile')

  const trackingId = matchTrackingId(path)
  const isCitizenRoute =
    path === '/citizen' ||
    path === '/citizen/new' ||
    path === '/citizen/grievances' ||
    trackingId !== null
  const isOfficerRoute = path === '/officer' || path.startsWith('/officer/')
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/')
  const isProtected = isCitizenRoute || isOfficerRoute || isAdminRoute
  const isPublicLanding = path === '/'
  const isAuthRoute =
    path === '/sign-in' || path === '/sign-up' || path === '/forgot-password' || path === '/reset-password'

  useEffect(() => {
    if (!ready) return
    if (isProtected && !session) {
      const returnTo = encodeURIComponent(window.location.pathname + window.location.search)
      navigate(`/sign-in?returnTo=${returnTo}`, true)
    }
  }, [ready, isProtected, session, navigate])

  const handleSignOut = useCallback(async () => {
    setAccountOpen(false)
    await signOut()
    navigate('/sign-in', true)
  }, [signOut, navigate])

  const openAccount = useCallback((section: 'profile' | 'help') => {
    setAccountSection(section)
    setAccountOpen(true)
  }, [])

  function renderMain() {
    if (isPublicLanding) return <PublicLanding navigate={navigate} />
    if (path === '/sign-in') return <UnifiedAuthPage mode="signIn" navigate={navigate} />
    if (path === '/sign-up') return <UnifiedAuthPage mode="signUp" navigate={navigate} />
    if (path === '/forgot-password') return <ForgotPasswordPage navigate={navigate} />
    if (path === '/reset-password') return <ResetPasswordPage navigate={navigate} />

    if (isProtected) {
      if (!ready || !session) return <p role="status">{t('pending')}</p>
      const role = session.profile.role
      if (isCitizenRoute) {
        if (role !== 'citizen') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/citizen') return <CitizenCasesView mode="home" navigate={navigate} />
        if (path === '/citizen/grievances') return <CitizenCasesView mode="list" navigate={navigate} />
        if (path === '/citizen/new') return <CitizenIntakeView navigate={navigate} />
        if (trackingId) return <CitizenTrackingView grievanceId={trackingId} navigate={navigate} />
      }
      if (isOfficerRoute) {
        if (role !== 'officer') return <FallbackView kind="forbidden" navigate={navigate} />
        return <FallbackView kind="staff" navigate={navigate} />
      }
      if (isAdminRoute) {
        if (role !== 'admin') return <FallbackView kind="forbidden" navigate={navigate} />
        return <FallbackView kind="staff" navigate={navigate} />
      }
    }

    return <FallbackView kind="notFound" navigate={navigate} />
  }

  const showCitizenNav = Boolean(session?.profile.role === 'citizen' && isCitizenRoute)
  const isCasesActive = path === '/citizen/grievances' || trackingId !== null
  const showFooter = !isAuthRoute && !showCitizenNav
  const shellClass = isAuthRoute ? 'auth-shell' : showCitizenNav ? 'citizen-shell has-bottom-nav' : undefined

  return (
    <div className={shellClass}>
      <header className="site-header">
        <div className="wrap header-inner">
          <AppLink to={session ? defaultRouteForRole(session.profile.role) : '/'} navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>

          {showCitizenNav && (
            <nav className="desktop-nav" aria-label={t('navMain')}>
              <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>
                <Home size={16} aria-hidden />
                <span>{t('navHome')}</span>
              </AppLink>
              <AppLink to="/citizen/grievances" navigate={navigate} current={isCasesActive}>
                <FolderKanban size={16} aria-hidden />
                <span>{t('navMyGrievances')}</span>
              </AppLink>
            </nav>
          )}

          <div className="header-actions">
            {isPublicLanding && !session && (
              <div className="header-links">
                <a href="#guide">{t('navHowItWorks')}</a>
                <a href="#faq">{t('navFaq')}</a>
              </div>
            )}
            {isAuthRoute && (
              <AppLink to="/" navigate={navigate} className="auth-header-back" ariaLabel={t('backHome')}>
                <ArrowLeft size={16} aria-hidden />
                <span className="auth-header-back-label">{t('backHome')}</span>
              </AppLink>
            )}
            {showCitizenNav && (
              <AppLink to="/citizen/new" navigate={navigate} className="btn-link header-new-btn" current={path === '/citizen/new'}>
                <Plus size={16} aria-hidden />
                <span>{t('navNewGrievance')}</span>
              </AppLink>
            )}
            <LocaleMenu />
            {session ? (
              <ProfileMenu
                email={userEmail}
                onOpenAccount={openAccount}
                onNavigate={navigate}
                onSignOut={() => void handleSignOut()}
              />
            ) : (
              isPublicLanding && (
                <AppLink to="/sign-in" navigate={navigate} className="btn-link">
                  {t('signIn')}
                </AppLink>
              )
            )}
          </div>
        </div>
      </header>

      <main className="wrap">{renderMain()}</main>

      {showFooter && (
        <footer className="wrap site-footer">
          <span>{t('footerCopy')}</span>
        </footer>
      )}

      {showCitizenNav && (
        <nav className="bottom-nav" aria-label={t('navMain')}>
          <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>
            <Home size={18} aria-hidden />
            <span>{t('navHome')}</span>
          </AppLink>
          <AppLink to="/citizen/grievances" navigate={navigate} current={isCasesActive}>
            <FolderKanban size={18} aria-hidden />
            <span>{t('navMyCasesShort')}</span>
          </AppLink>
          <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'}>
            <Plus size={18} aria-hidden />
            <span>{t('navReportShort')}</span>
          </AppLink>
          <button
            type="button"
            className="bottom-nav-btn"
            aria-label={t('navProfile')}
            onClick={() => openAccount('profile')}
          >
            <User size={18} aria-hidden />
            <span>{t('navProfile')}</span>
          </button>
        </nav>
      )}

      {session && (
        <AccountPanel
          open={accountOpen}
          section={accountSection}
          email={userEmail}
          onClose={() => setAccountOpen(false)}
          onNavigate={navigate}
          onSignOut={() => void handleSignOut()}
        />
      )}
    </div>
  )
}

export function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  )
}
