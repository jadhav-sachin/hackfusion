export function formatCivicDate(iso: string, locale: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso
  const tag = locale === 'hi' ? 'hi-IN' : locale === 'mr' ? 'mr-IN' : 'en-GB'
  return new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

export function formatCivicDateTime(iso: string, locale: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return iso
  const tag = locale === 'hi' ? 'hi-IN' : locale === 'mr' ? 'mr-IN' : 'en-GB'
  return new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const trimmed = email.trim()
  const at = trimmed.indexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return null
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1)
  if (local.length <= 2) return `${local[0]}***@${domain}`
  return `${local.slice(0, 2)}***@${domain}`
}

export function avatarInitial(email: string | null | undefined): string | null {
  if (!email) return null
  const first = email.trim().charAt(0)
  if (!first || !/[A-Za-z0-9]/.test(first)) return null
  return first.toUpperCase()
}

export type CategoryIconKind = 'water' | 'power' | 'road' | 'waste' | 'safety' | 'default'

export function categoryIconKind(label: string | null | undefined): CategoryIconKind {
  if (!label) return 'default'
  const lower = label.toLowerCase()
  if (/water|drain|sew|pipe|flood/.test(lower)) return 'water'
  if (/electric|light|power|lamp|pole/.test(lower)) return 'power'
  if (/road|pothole|footpath|bridge|traffic|street/.test(lower)) return 'road'
  if (/waste|garbage|sanit|trash|clean/.test(lower)) return 'waste'
  if (/safe|harass|urgent|danger|tree|hazard|health/.test(lower)) return 'safety'
  return 'default'
}
