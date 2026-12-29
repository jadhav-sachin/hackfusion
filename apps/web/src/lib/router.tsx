import { useCallback, useEffect, useState, type ReactNode } from 'react'

const NAV_EVENT = 'nivaran:navigate'

export function usePathname(): [string, (to: string, replace?: boolean) => void] {
  const [path, setPath] = useState(() => window.location.pathname)

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    window.addEventListener(NAV_EVENT, onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener(NAV_EVENT, onPop)
    }
  }, [])

  const navigate = useCallback((to: string, replace = false) => {
    const url = new URL(to, window.location.origin)
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search &&
      url.hash === window.location.hash
    ) return
    if (replace) {
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    } else {
      window.history.pushState(null, '', url.pathname + url.search + url.hash)
    }
    setPath(url.pathname)
    window.dispatchEvent(new Event(NAV_EVENT))
    window.scrollTo(0, 0)
  }, [])

  return [path, navigate]
}

export function useLocationSearch(): string {
  const [search, setSearch] = useState(() => window.location.search)

  useEffect(() => {
    const sync = () => setSearch(window.location.search)
    window.addEventListener('popstate', sync)
    window.addEventListener(NAV_EVENT, sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener(NAV_EVENT, sync)
    }
  }, [])

  return search
}

export function replaceQueryParam(name: string, value: string): void {
  const params = new URLSearchParams(window.location.search)
  if (value) params.set(name, value)
  else params.delete(name)
  const qs = params.toString()
  window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname)
  window.dispatchEvent(new Event(NAV_EVENT))
}

export function AppLink({
  to,
  navigate,
  className,
  current,
  ariaLabel,
  children,
}: {
  to: string
  navigate: (to: string) => void
  className?: string
  current?: boolean
  ariaLabel?: string
  children: ReactNode
}) {
  return (
    <a
      href={to}
      className={className}
      aria-label={ariaLabel}
      aria-current={current ? 'page' : undefined}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
