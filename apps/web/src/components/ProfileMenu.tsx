import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Globe2, HelpCircle, KeyRound, LogOut, User } from 'lucide-react'
import { language } from '@nivaran/contracts'
import { avatarInitial, maskEmail } from '../lib/format'
import { labels } from '../lib/locale'

export function ProfileMenu({
  email,
  onOpenAccount,
  onNavigate,
  onSignOut,
}: {
  email: string | null
  onOpenAccount: (section: 'profile' | 'help') => void
  onNavigate: (to: string) => void
  onSignOut: () => void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const initial = avatarInitial(email)
  const masked = maskEmail(email)

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function focusItem(delta: number) {
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')
    if (!items || items.length === 0) return
    const active = document.activeElement
    const idx = Array.from(items).indexOf(active as HTMLElement)
    const next = (idx + delta + items.length) % items.length
    items[next]?.focus()
  }

  return (
    <div ref={containerRef} className="profile-menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="profile-avatar-btn"
        aria-label={t('profileMenuLabel')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            window.setTimeout(() => focusItem(1), 0)
          }
        }}
      >
        {initial ? (
          <span className="profile-avatar-initial" aria-hidden>{initial}</span>
        ) : (
          <User size={18} aria-hidden />
        )}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          className="profile-dropdown"
          aria-label={t('profileMenuLabel')}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              focusItem(1)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              focusItem(-1)
            }
          }}
        >
          <div className="profile-dropdown-head">
            <span className="profile-dropdown-role">{t('citizenAccountLabel')}</span>
            {masked && <span className="profile-dropdown-email">{masked}</span>}
          </div>

          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              setOpen(false)
              onOpenAccount('profile')
            }}
          >
            <User size={16} aria-hidden />
            <span>{t('menuProfile')}</span>
          </button>

          <div className="profile-menu-lang" role="none">
            <div className="profile-menu-lang-label">
              <Globe2 size={15} aria-hidden />
              <span>{t('language')}</span>
            </div>
            <div className="profile-menu-lang-opts">
              {language.options.map(code => (
                <button
                  key={code}
                  type="button"
                  role="menuitem"
                  className={i18n.language === code ? 'lang-chip active' : 'lang-chip'}
                  lang={code}
                  onClick={() => {
                    void i18n.changeLanguage(code)
                    setOpen(false)
                    triggerRef.current?.focus()
                  }}
                >
                  {labels[code]}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              setOpen(false)
              onNavigate('/forgot-password')
            }}
          >
            <KeyRound size={16} aria-hidden />
            <span>{t('menuPasswordRecovery')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              setOpen(false)
              onOpenAccount('help')
            }}
          >
            <HelpCircle size={16} aria-hidden />
            <span>{t('menuHelpInfo')}</span>
          </button>

          <div className="profile-menu-sep" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="profile-menu-item danger"
            onClick={() => {
              setOpen(false)
              onSignOut()
            }}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('signOut')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
