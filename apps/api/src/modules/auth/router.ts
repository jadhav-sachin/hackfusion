import { Router, type Response } from 'express'
import { errorEnvelope, errorStatus, routes, type ErrorCode } from '@nivaran/contracts'
import { toSession } from './identity.js'
import { extractBearerToken, getPrincipal, requireAuth } from './middleware.js'
import { AuthServiceError, type AuthService } from './supabase-auth.js'

function sendError(res: Response, code: ErrorCode, message: string) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  res.status(errorStatus[code]).json(errorEnvelope.parse({ error: { code, message, requestId } }))
}

const INFRA_ERROR_CODES = new Set([
  '42P01', // undefined_table (e.g. missing database migrations)
  '42501', // insufficient_privilege
  '3F000', // invalid_schema_name
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNRESET',
  'EPIPE',
])

function safeErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return 'UNKNOWN'
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code)) return code
  const name = (error as { name?: unknown }).name
  if (typeof name === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(name)) return name
  return 'UNKNOWN'
}

function isDependencyFailure(code: string): boolean {
  return INFRA_ERROR_CODES.has(code) || code.startsWith('08') || code.startsWith('ERR_TLS_')
}

function handleServiceError(res: Response, error: unknown, op: string) {
  const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : ''
  if (error instanceof AuthServiceError) {
    if (error.code === 'DEPENDENCY_UNAVAILABLE') {
      console.warn('Auth dependency unavailable', { requestId, op, code: error.code })
    }
    return sendError(res, error.code, error.message)
  }
  const code = safeErrorCode(error)
  // Log only sanitized metadata keyed by requestId; never log credentials, emails, tokens, or SQL payloads.
  console.error('Auth operation failed', { requestId, op, code })
  if (isDependencyFailure(code)) {
    return sendError(res, 'DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
  }
  return sendError(res, 'INTERNAL', 'Authentication request failed')
}

export function createAuthRouter(auth: AuthService) {
  const router = Router()

  router.get(routes.authSession.path, requireAuth(auth), (_req, res) => {
    const principal = getPrincipal(res)!
    res.json(routes.authSession.response.parse({ data: toSession(principal) }))
  })

  // Strict schema rejects any client-supplied role, departmentId, or privilege flags.
  router.post(routes.signUp.path, async (req, res) => {
    const parsed = routes.signUp.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-up request')
    try {
      const result = await auth.signUpCitizen({
        email: parsed.data.email,
        password: parsed.data.password,
        preferredLanguage: parsed.data.preferredLanguage,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.status(result.confirmationRequired ? routes.signUp.confirmationStatus : routes.signUp.status).json(routes.signUp.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error, 'signUp')
    }
  })

  router.post(routes.signIn.path, async (req, res) => {
    const parsed = routes.signIn.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid sign-in request')
    try {
      const result = await auth.signIn(parsed.data)
      res.json(routes.signIn.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error, 'signIn')
    }
  })

  router.post(routes.signOut.path, async (req, res) => {
    const token = extractBearerToken(req.headers.authorization)
    if (!token) return sendError(res, 'UNAUTHENTICATED', 'Authentication required')
    try {
      await auth.signOut(token)
      res.status(204).end()
    } catch (error) {
      handleServiceError(res, error, 'signOut')
    }
  })

  router.post(routes.recover.path, async (req, res) => {
    const parsed = routes.recover.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery request')
    try {
      const result = await auth.requestPasswordRecovery({
        email: parsed.data.email,
        ...(parsed.data.redirectTo !== undefined ? { redirectTo: parsed.data.redirectTo } : {}),
      })
      res.json(routes.recover.response.parse({ data: result }))
    } catch (error) {
      handleServiceError(res, error, 'recover')
    }
  })

  router.post(routes.resetPassword.path, async (req, res) => {
    const parsed = routes.resetPassword.input.safeParse(req.body)
    if (!parsed.success) return sendError(res, 'VALIDATION', 'Invalid recovery request')
    try {
      await auth.completeRecovery(parsed.data)
      res.status(routes.resetPassword.status).end()
    } catch (error) { handleServiceError(res, error, 'resetPassword') }
  })

  return router
}
