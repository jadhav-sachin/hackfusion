import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, KeyRound, LogOut, ShieldCheck, User, X } from 'lucide-react'
import { language } from '@nivaran/contracts'
import { avatarInitial, maskEmail } from '../lib/format'
import { labels } from '../lib/locale'

export function AccountPanel({
  open,
  section,
  email,
  onClose,
  onNavigate,
  onSignOut,
}: {
  open: boolean
  section: 'profile' | 'help'
  email: string | null
  onClose: () => void
  onNavigate: (to: string) => void
  onSignOut: () => void
}) {
  const { t, i18n } = useTranslation()
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const helpSectionRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()
    if (section === 'help') {
      window.setTimeout(() => helpSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      prev?.focus()
    }
  }, [open, section, onClose])

  if (!open) return null

  const initial = avatarInitial(email)
  const masked = maskEmail(email)

  return (
    <div
      className="account-backdrop"
      role="presentation"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-dialog-title"
        className="account-dialog"
      >
        <div className="account-dialog-head">
          <h2 id="account-dialog-title">{t('accountTitle')}</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-close-btn"
            aria-label={t('closePanel')}
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <section className="account-section">
          <div className="account-identity">
            <div className="account-avatar-lg" aria-hidden>
              {initial ?? <User size={22} />}
            </div>
            <div>
              <p className="account-role-title">{t('citizenAccountLabel')}</p>
              <p className="account-meta-line">{masked ?? t('accountEmailUnavailable')}</p>
            </div>
          </div>
          <p className="account-note">{t('profileReadOnlyNote')}</p>
        </section>

        <section className="account-section" aria-labelledby="account-lang-title">
          <h3 id="account-lang-title">{t('preferredLangLabel')}</h3>
          <div className="account-lang-grid">
            {language.options.map(code => {
              const selected = i18n.language === code
              return (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  aria-pressed={selected}
                  className={selected ? 'account-lang-btn active' : 'account-lang-btn'}
                  onClick={() => void i18n.changeLanguage(code)}
                >
                  <span>{labels[code]}</span>
                  {selected && <Check size={15} aria-hidden />}
                </button>
              )
            })}
          </div>
        </section>

        <section className="account-section" aria-labelledby="account-security-title">
          <h3 id="account-security-title">{t('accountSecurityTitle')}</h3>
          <div className="account-action-row">
            <button
              type="button"
              className="secondary-btn"
              onClick={() => {
                onClose()
                onNavigate('/forgot-password')
              }}
            >
              <KeyRound size={15} aria-hidden />
              <span>{t('menuPasswordRecovery')}</span>
            </button>
            <button
              type="button"
              className="secondary-btn danger-outline"
              onClick={() => {
                onClose()
                onSignOut()
              }}
            >
              <LogOut size={15} aria-hidden />
              <span>{t('signOut')}</span>
            </button>
          </div>
        </section>

        <section ref={helpSectionRef} className="account-section" aria-labelledby="account-help-title">
          <h3 id="account-help-title">{t('menuHelpInfo')}</h3>
          <div className="account-help-list">
            <details>
              <summary>{t('faqGovQ')}</summary>
              <p>{t('faqGovA')}</p>
            </details>
            <details>
              <summary>{t('faqPrivacyQ')}</summary>
              <p>{t('faqPrivacyA')}</p>
            </details>
            <div className="account-service-note">
              <ShieldCheck size={16} aria-hidden />
              <span>{t('footerCopy')}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
