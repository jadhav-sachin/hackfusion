import {
  errorEnvelope,
  routes,
  type ErrorCode,
  type HealthResponse,
  type RouteInput,
  type RouteName,
  type RouteResponse,
} from '@nivaran/contracts'
import type { LocaleKey } from './locale'

export type ApiFailureReason =
  | 'email_not_confirmed'
  | 'weak_password'
  | 'invalid_email'
  | 'invalid_credentials'

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false
      code: ErrorCode | 'NETWORK'
      reason?: ApiFailureReason | undefined
      requestId?: string | undefined
      status?: number
    }

type HealthResult =
  | { ok: true; data: HealthResponse['data'] }
  | { ok: false; requestId?: string | undefined }

function reasonFromError(code: ErrorCode, message: string): ApiFailureReason | undefined {
  if (code === 'FORBIDDEN' && message === 'Email confirmation required') return 'email_not_confirmed'
  if (code === 'VALIDATION' && message === 'Password does not meet requirements') return 'weak_password'
  if (code === 'VALIDATION' && message === 'Invalid email address') return 'invalid_email'
  if (code === 'UNAUTHENTICATED' && message === 'Invalid email or password') return 'invalid_credentials'
  return undefined
}

export function errorKeyForCode(code: ErrorCode | 'NETWORK'): LocaleKey {
  switch (code) {
    case 'VALIDATION': return 'errValidation'
    case 'UNAUTHENTICATED': return 'errUnauthenticated'
    case 'FORBIDDEN': return 'errForbidden'
    case 'NOT_FOUND': return 'errNotFound'
    case 'CONFLICT': return 'errConflict'
    case 'RATE_LIMITED': return 'errRateLimited'
    case 'DEPENDENCY_UNAVAILABLE': return 'unavailable'
    case 'NETWORK': return 'errNetwork'
    default: return 'errGeneric'
  }
}

export function authErrorKey(
  code: ErrorCode | 'NETWORK',
  reason?: ApiFailureReason,
): LocaleKey {
  if (reason === 'email_not_confirmed') return 'errEmailNotConfirmed'
  if (reason === 'weak_password') return 'errWeakPassword'
  if (reason === 'invalid_email') return 'errInvalidEmail'
  if (reason === 'invalid_credentials') return 'errInvalidCredentials'
  if (code === 'DEPENDENCY_UNAVAILABLE') return 'errAuthUnavailable'
  return errorKeyForCode(code)
}

export async function checkHealth(signal: AbortSignal): Promise<HealthResult> {
  const route = routes.health
  try {
    const response = await fetch(route.path, {
      method: route.method,
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    const body: unknown = await response.json()
    if (response.status === route.status) {
      const parsed = route.response.safeParse(body)
      if (parsed.success) return { ok: true, data: parsed.data.data }
    }
    const failure = errorEnvelope.safeParse(body)
    return { ok: false, requestId: failure.data?.error.requestId }
  } catch {
    return { ok: false }
  }
}

type CallOptions<N extends RouteName> = {
  route: N
  params?: Record<string, string>
  input?: RouteInput<N>
  token?: string | null
  signal?: AbortSignal
}

function resolvePath(template: string, params?: Record<string, string>): string {
  if (!params) return template
  let path = template
  for (const [k, v] of Object.entries(params)) {
    path = path.replace(`:${k}`, encodeURIComponent(v))
  }
  return path
}

export async function callApi<N extends RouteName>(options: CallOptions<N>): Promise<ApiResult<RouteResponse<N>>> {
  const spec = routes[options.route]
  let url = resolvePath(spec.path, options.params)
  const headers: Record<string, string> = {}
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`
  }

  let body: string | undefined
  if (spec.method === 'GET' && options.input && typeof options.input === 'object') {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(options.input as Record<string, unknown>)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    }
    const query = qs.toString()
    if (query) url += `?${query}`
  } else if (spec.method !== 'GET' && options.input !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.input)
  }

  const timeout = AbortSignal.timeout(30000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  try {
    const response = await fetch(url, {
      method: spec.method,
      headers,
      cache: 'no-store',
      credentials: 'omit',
      signal,
      ...(body !== undefined ? { body } : {}),
    })

    if (response.status === 204) {
      return { ok: true, data: undefined as RouteResponse<N> }
    }

    const raw: unknown = await response.json().catch(() => null)
    const expectedStatuses: number[] = [spec.status]
    if ('confirmationStatus' in spec) expectedStatuses.push(spec.confirmationStatus)

    if (expectedStatuses.includes(response.status)) {
      const parsed = spec.response.safeParse(raw)
      if (parsed.success) {
        return { ok: true, data: parsed.data as RouteResponse<N> }
      }
    }

    const failure = errorEnvelope.safeParse(raw)
    if (failure.success) {
      const reason = reasonFromError(failure.data.error.code, failure.data.error.message)
      return {
        ok: false,
        code: failure.data.error.code,
        ...(reason ? { reason } : {}),
        requestId: failure.data.error.requestId,
        status: response.status,
      }
    }

    return { ok: false, code: 'INTERNAL', status: response.status }
  } catch {
    return { ok: false, code: 'NETWORK' }
  }
}
