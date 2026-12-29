import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff } from 'lucide-react'
import { language, routes, type Language } from '@nivaran/contracts'
import { StatePanel } from '../components/StatePanel'
import { authErrorKey, callApi } from '../lib/api'
import { defaultRouteForRole, sanitizeReturnTo, useAuth } from '../lib/auth'
import { labels } from '../lib/locale'
import { AppLink } from '../lib/router'

function AuthCardShell({
  titleId,
  title,
  children,
}: {
  titleId: string
  title: string
  children: ReactNode
}) {
  return (
    <div className="auth-page">
      <section className="auth-card" aria-labelledby={titleId}>
        <h1 id={titleId}>{title}</h1>
        {children}
      </section>
    </div>
  )
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  maxLength,
  hint,
  errorText,
  labelAction,
  invalid,
  inputRef,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  minLength?: number
  maxLength?: number
  hint?: string
  errorText?: string | undefined
  labelAction?: ReactNode
  invalid?: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = errorText ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  return (
    <div className="field">
      <div className="field-label-row">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className="password-wrap">
        <input
          ref={inputRef}
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          minLength={minLength}
          maxLength={maxLength}
          aria-describedby={describedBy}
          aria-invalid={invalid || errorText ? true : undefined}
          required
          value={value}
          onChange={e => onChange(e.target.value)}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={visible ? t('hidePassword') : t('showPassword')}
          aria-pressed={visible}
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {errorText ? (
        <span id={errorId} className="field-error">{errorText}</span>
      ) : (
        hint && <span id={hintId} className="field-hint">{hint}</span>
      )}
    </div>
  )
}

function fieldMessage(t: (key: 'errInvalidEmail' | 'errWeakPassword' | 'errValidation') => string, field: 'email' | 'password' | 'tokenHash'): string {
  if (field === 'email') return t('errInvalidEmail')
  if (field === 'password') return t('errWeakPassword')
  return t('errValidation')
}

export function UnifiedAuthPage({
  mode,
  navigate,
}: {
  mode: 'signIn' | 'signUp'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { setAuth, expiredNotice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(
    () => language.safeParse(i18n.language).data ?? 'en',
  )
  const [pending, setPending] = useState(false)
  const [confirmationMsg, setConfirmationMsg] = useState<string | null>(null)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'password'
    fieldError?: string | undefined
  } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const previousModeRef = useRef(mode)

  useEffect(() => {
    if (previousModeRef.current !== mode) {
      previousModeRef.current = mode
      setPassword('')
      setError(null)
      setConfirmationMsg(null)
    }
  }, [mode])

  const search = window.location.search
  const isSignIn = mode === 'signIn'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setConfirmationMsg(null)

    if (isSignIn) {
      const parsed = routes.signIn.input.safeParse({ email: email.trim(), password })
      if (!parsed.success) {
        const firstPath = parsed.error.issues[0]?.path[0]
        const field = firstPath === 'password' ? 'password' : 'email'
        setError({
          message: t('errValidation'),
          field,
          fieldError: field === 'email' ? t('errInvalidEmail') : t('errValidation'),
        })
        if (field === 'password') passwordRef.current?.focus()
        else emailRef.current?.focus()
        return
      }
      setPending(true)
      setError(null)
      const res = await callApi({ route: 'signIn', input: parsed.data })
      setPending(false)
      if (!res.ok) {
        setError({ message: t(authErrorKey(res.code, res.reason)), requestId: res.requestId })
        return
      }
      setAuth(res.data.data.session, res.data.data.accessToken, parsed.data.email)
      const returnTo = new URLSearchParams(window.location.search).get('returnTo')
      navigate(sanitizeReturnTo(returnTo, res.data.data.session.profile.role), true)
      return
    }

    const parsed = routes.signUp.input.safeParse({
      email: email.trim(),
      password,
      preferredLanguage,
      redirectTo: `${window.location.origin}/sign-in`,
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : 'email'
      setError({
        message: t('errValidation'),
        field,
        fieldError: fieldMessage(t, field),
      })
      if (field === 'password') passwordRef.current?.focus()
      else emailRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'signUp', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(authErrorKey(res.code, res.reason)), requestId: res.requestId })
      return
    }
    const payload = res.data.data
    if (payload.confirmationRequired) {
      setConfirmationMsg(t('signUpConfirmRequired'))
      setPassword('')
      return
    }
    setAuth(payload.session, payload.accessToken, parsed.data.email)
    navigate(defaultRouteForRole(payload.session.profile.role), true)
  }

  return (
    <AuthCardShell titleId="auth-title" title={t('authTitle')}>
      <nav className="auth-tabs" aria-label={t('authModeLabel')}>
        <AppLink
          to={`/sign-in${search}`}
          navigate={navigate}
          className="auth-tab"
          current={isSignIn}
        >
          {t('signIn')}
        </AppLink>
        <AppLink
          to={`/sign-up${search}`}
          navigate={navigate}
          className="auth-tab"
          current={!isSignIn}
        >
          {t('signUp')}
        </AppLink>
      </nav>

      {isSignIn && expiredNotice && <StatePanel tone="info" message={t('sessionExpired')} />}
      {!isSignIn && confirmationMsg && <StatePanel tone="info" message={confirmationMsg} />}
      {error && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {isSignIn ? (
        <form key="signIn" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="signin-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="signin-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              aria-describedby={error?.field === 'email' && error.fieldError ? 'signin-email-error' : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
            {error?.field === 'email' && error.fieldError && (
              <span id="signin-email-error" className="field-error">{error.fieldError}</span>
            )}
          </div>
          <PasswordField
            id="signin-password"
            label={t('passwordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            maxLength={128}
            invalid={error?.field === 'password'}
            errorText={error?.field === 'password' ? error.fieldError : undefined}
            inputRef={passwordRef}
            labelAction={
              <AppLink to="/forgot-password" navigate={navigate} className="field-inline-link">
                {t('forgotLink')}
              </AppLink>
            }
          />
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('submitting') : t('signIn')}
          </button>
          <p className="auth-note">{t('staffProvisionNote')}</p>
        </form>
      ) : (
        <form key="signUp" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="signup-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="signup-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              aria-describedby={error?.field === 'email' && error.fieldError ? 'signup-email-error' : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
            {error?.field === 'email' && error.fieldError && (
              <span id="signup-email-error" className="field-error">{error.fieldError}</span>
            )}
          </div>
          <PasswordField
            id="signup-password"
            label={t('passwordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            hint={t('passwordHint')}
            invalid={error?.field === 'password'}
            errorText={error?.field === 'password' ? error.fieldError : undefined}
            inputRef={passwordRef}
          />
          <div className="field">
            <label htmlFor="signup-lang">{t('preferredLangLabel')}</label>
            <select
              id="signup-lang"
              value={preferredLanguage}
              onChange={e => setPreferredLanguage(language.parse(e.target.value))}
            >
              {language.options.map(code => (
                <option key={code} value={code} lang={code}>{labels[code]}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('submitting') : t('signUp')}
          </button>
          <p className="auth-note">{t('citizenProvisionNote')}</p>
        </form>
      )}
    </AuthCardShell>
  )
}

export function ForgotPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined; invalidEmail?: boolean } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.recover.input.safeParse({
      email: email.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (!parsed.success) {
      setError({ message: t('errInvalidEmail'), invalidEmail: true })
      emailRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'recover', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(authErrorKey(res.code, res.reason)), requestId: res.requestId })
      return
    }
    setSent(true)
  }

  return (
    <AuthCardShell titleId="forgot-title" title={t('forgotTitle')}>
      <div className="auth-card-title-gap" />
      {sent && <StatePanel tone="info" message={t('recoverSent')} />}
      {error && <StatePanel tone="error" message={error.message} requestId={error.requestId} referenceLabel={t('reference')} />}
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="forgot-email">{t('emailLabel')}</label>
          <input
            ref={emailRef}
            id="forgot-email"
            type="email"
            autoComplete="email"
            aria-invalid={error?.invalidEmail ? true : undefined}
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <button type="submit" className="btn-full" disabled={pending}>
          {pending ? t('submitting') : t('forgotTitle')}
        </button>
      </form>
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('signIn')}</AppLink>
      </div>
    </AuthCardShell>
  )
}

export function ResetPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const params = new URLSearchParams(window.location.search)
  const [email, setEmail] = useState(() => params.get('email') ?? '')
  const [tokenHash, setTokenHash] = useState(() => params.get('token_hash') ?? params.get('tokenHash') ?? '')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'tokenHash' | 'password'
    fieldError?: string | undefined
  } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const tokenRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    if (urlParams.has('token_hash') || urlParams.has('tokenHash')) {
      urlParams.delete('token_hash')
      urlParams.delete('tokenHash')
      const qs = urlParams.toString()
      window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname)
    }
  }, [])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.resetPassword.input.safeParse({
      email: email.trim(),
      tokenHash: tokenHash.trim(),
      password,
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : firstPath === 'tokenHash' ? 'tokenHash' : 'email'
      setError({ message: t('errValidation'), field, fieldError: fieldMessage(t, field) })
      if (field === 'password') passwordRef.current?.focus()
      else if (field === 'tokenHash') tokenRef.current?.focus()
      else emailRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'resetPassword', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(authErrorKey(res.code, res.reason)), requestId: res.requestId })
      return
    }
    setDone(true)
  }

  return (
    <AuthCardShell titleId="reset-title" title={t('resetTitle')}>
      <div className="auth-card-title-gap" />
      {done && <StatePanel tone="info" message={t('resetSuccess')} />}
      {error && <StatePanel tone="error" message={error.message} requestId={error.requestId} referenceLabel={t('reference')} />}
      {!done && (
        <form onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="reset-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="reset-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
            {error?.field === 'email' && error.fieldError && (
              <span className="field-error">{error.fieldError}</span>
            )}
          </div>
          <div className="field">
            <label htmlFor="reset-token">{t('tokenHashLabel')}</label>
            <input
              ref={tokenRef}
              id="reset-token"
              type="text"
              aria-invalid={error?.field === 'tokenHash' ? true : undefined}
              required
              value={tokenHash}
              onChange={e => setTokenHash(e.target.value)}
            />
            {error?.field === 'tokenHash' && error.fieldError && (
              <span className="field-error">{error.fieldError}</span>
            )}
          </div>
          <PasswordField
            id="reset-password"
            label={t('newPasswordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            hint={t('passwordHint')}
            invalid={error?.field === 'password'}
            errorText={error?.field === 'password' ? error.fieldError : undefined}
            inputRef={passwordRef}
          />
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('submitting') : t('resetTitle')}
          </button>
        </form>
      )}
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('signIn')}</AppLink>
        <AppLink to="/forgot-password" navigate={navigate}>{t('forgotLink')}</AppLink>
      </div>
    </AuthCardShell>
  )
}
