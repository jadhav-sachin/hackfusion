import type { SupabaseClient } from '@supabase/supabase-js'
import type { Authenticator, Language, Session } from '@nivaran/contracts'
import { isApprovedRecoveryEmail, sanitizeRedirectUrl } from './authorization.js'
import { toSession, type TrustedPrincipal } from './identity.js'
import { createJwtVerifier, type JwtVerifier } from './jwt.js'
import type { ProfileRepository } from './repository.js'

export class AuthServiceError extends Error {
  constructor(
    public readonly code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'VALIDATION' | 'RATE_LIMITED' | 'DEPENDENCY_UNAVAILABLE',
    message: string,
  ) {
    super(message)
  }
}

function isRateLimitedError(error: { status?: number | undefined; code?: string | undefined } | null | undefined): boolean {
  return error?.status === 429 ||
    error?.code === 'over_request_rate_limit' ||
    error?.code === 'over_email_send_rate_limit'
}

function isUnavailableError(error: { status?: number | undefined } | null | undefined): boolean {
  return Boolean(error?.status && error.status >= 500)
}

function asProviderUnavailable(error: unknown): AuthServiceError {
  if (error instanceof AuthServiceError) return error
  return new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
}

export type SupabaseAuthGateway = {
  signUp(input: { email: string; password: string; emailRedirectTo?: string }): Promise<{
    userId: string | null
    accessToken: string | null
    refreshToken: string | null
    confirmationRequired: boolean
  }>
  signInWithPassword(input: { email: string; password: string }): Promise<{
    userId: string
    accessToken: string
    refreshToken: string
  }>
  signOutLocal(accessToken: string): Promise<void>
  completeRecovery(email: string, tokenHash: string, password: string): Promise<void>
  resetPasswordForEmail(email: string, redirectTo: string): Promise<void>
}

export function createSupabaseAuthGateway(
  client: () => SupabaseClient,
  supabaseUrl: string,
  supabaseAnonKey: string,
): SupabaseAuthGateway {
  const baseUrl = supabaseUrl.replace(/\/$/, '')
  return {
    async signUp({ email, password, emailRedirectTo }) {
      let result
      try {
        result = await client().auth.signUp({
          email,
          password,
          ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
        })
      } catch (error) {
        throw asProviderUnavailable(error)
      }
      const { data, error } = result
      if (error) {
        if (isRateLimitedError(error)) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests')
        }
        if (isUnavailableError(error)) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
        }
        if (error.code === 'weak_password') {
          throw new AuthServiceError('VALIDATION', 'Password does not meet requirements')
        }
        if (error.code === 'email_address_invalid') {
          throw new AuthServiceError('VALIDATION', 'Invalid email address')
        }
        // Keep duplicate-account and other provider errors generic to avoid enumeration.
        throw new AuthServiceError('VALIDATION', 'Unable to complete sign-up')
      }
      return {
        userId: data.user?.id ?? null,
        accessToken: data.session?.access_token ?? null,
        refreshToken: data.session?.refresh_token ?? null,
        confirmationRequired: !data.session,
      }
    },
    async signInWithPassword({ email, password }) {
      let result
      try {
        result = await client().auth.signInWithPassword({ email, password })
      } catch (error) {
        throw asProviderUnavailable(error)
      }
      const { data, error } = result
      if (error || !data.session || !data.user) {
        if (isRateLimitedError(error)) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests')
        }
        if (isUnavailableError(error)) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication service unavailable')
        }
        if (error?.code === 'email_not_confirmed') {
          throw new AuthServiceError('FORBIDDEN', 'Email confirmation required')
        }
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid email or password')
      }
      return {
        userId: data.user.id,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      }
    },
    async signOutLocal(accessToken: string) {
      let response: Response
      try {
        response = await fetch(`${baseUrl}/auth/v1/logout?scope=local`, {
          method: 'POST',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${accessToken}`,
          },
          signal: AbortSignal.timeout(5000),
        })
      } catch (error) {
        throw asProviderUnavailable(error)
      }
      if (!response.ok && response.status !== 204 && response.status !== 401) {
        if (response.status === 429) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests')
        }
        throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Unable to complete sign-out')
      }
    },
    async completeRecovery(email, tokenHash, password) {
      const isolated = client()
      let otpResult
      try {
        otpResult = await isolated.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
      } catch (error) {
        throw asProviderUnavailable(error)
      }
      const { data, error } = otpResult
      if (error || !data.session || data.user?.email?.toLowerCase() !== email) {
        if (isRateLimitedError(error)) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests')
        }
        if (isUnavailableError(error)) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Recovery service unavailable')
        }
        throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired recovery link')
      }
      try {
        const changed = await isolated.auth.updateUser({ password })
        if (changed.error) {
          if (changed.error.code === 'weak_password') {
            throw new AuthServiceError('VALIDATION', 'Password does not meet requirements')
          }
          if (isUnavailableError(changed.error)) {
            throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Recovery service unavailable')
          }
          throw new AuthServiceError('VALIDATION', 'Password update failed')
        }
      } finally {
        await isolated.auth.signOut({ scope: 'local' }).catch(() => {})
      }
    },
    async resetPasswordForEmail(email: string, redirectTo: string) {
      let result
      try {
        result = await client().auth.resetPasswordForEmail(email, { redirectTo })
      } catch (error) {
        throw asProviderUnavailable(error)
      }
      const { error } = result
      if (error) {
        if (isRateLimitedError(error)) {
          throw new AuthServiceError('RATE_LIMITED', 'Too many requests')
        }
        if (isUnavailableError(error)) {
          throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Recovery service unavailable')
        }
        throw new AuthServiceError('VALIDATION', 'Unable to process recovery request')
      }
    },
  }
}

export type SupabaseAuthServiceOptions = {
  supabaseUrl: string
  webOrigin: string
  profiles: ProfileRepository
  gateway?: SupabaseAuthGateway
  jwtVerifier?: JwtVerifier
  allowedRecoveryEmails?: ReadonlySet<string>
}

export type AuthService = Authenticator & {
  authenticatePrincipal(bearerToken: string): Promise<TrustedPrincipal | null>
  signUpCitizen(input: {
    email: string
    password: string
    preferredLanguage?: Language
    redirectTo?: string
  }): Promise<{
    confirmationRequired: boolean
    session: Session | null
    accessToken: string | null
    refreshToken: string | null
  }>
  signIn(input: { email: string; password: string }): Promise<{
    session: Session
    accessToken: string
    refreshToken: string
  }>
  signOut(accessToken: string): Promise<void>
  completeRecovery(input: { email: string; tokenHash: string; password: string }): Promise<void>
  requestPasswordRecovery(input: { email: string; redirectTo?: string }): Promise<{ accepted: true }>
}

export function createAuthService(options: SupabaseAuthServiceOptions): AuthService {
  const verifier = options.jwtVerifier ?? createJwtVerifier({ supabaseUrl: options.supabaseUrl })
  const recoveryAllowlist = new Set(
    [...(options.allowedRecoveryEmails ?? [])].map(e => e.trim().toLowerCase()),
  )

  function requireGateway(): SupabaseAuthGateway {
    if (!options.gateway) {
      throw new AuthServiceError('DEPENDENCY_UNAVAILABLE', 'Authentication provider unavailable')
    }
    return options.gateway
  }

  async function authenticatePrincipal(bearerToken: string): Promise<TrustedPrincipal | null> {
    if (!bearerToken) return null
    const claims = await verifier.verify(bearerToken)
    if (!claims) return null
    const profile = await options.profiles.findByUserId(claims.userId)
    if (!profile || !profile.active) return null
    return { profile, expiresAt: claims.expiresAt }
  }

  return {
    authenticatePrincipal,
    async authenticate(bearerToken: string): Promise<Session | null> {
      const principal = await authenticatePrincipal(bearerToken)
      return principal ? toSession(principal) : null
    },
    async signUpCitizen(input) {
      const safeRedirect = sanitizeRedirectUrl(input.redirectTo, options.webOrigin)
      if (!safeRedirect) {
        throw new AuthServiceError('VALIDATION', 'Invalid redirect destination')
      }
      const gateway = requireGateway()
      const result = await gateway.signUp({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        emailRedirectTo: safeRedirect,
      })
      if (!result.userId) {
        return {
          confirmationRequired: true,
          session: null,
          accessToken: null,
          refreshToken: null,
        }
      }
      // Server-side citizen provisioning ONLY; client cannot specify role or department.
      const profile = await options.profiles.provisionCitizen(result.userId, input.preferredLanguage ?? 'en')
      if (!result.accessToken) {
        return {
          confirmationRequired: true,
          session: null,
          accessToken: null,
          refreshToken: null,
        }
      }
      const principal = await authenticatePrincipal(result.accessToken)
      if (!principal || principal.profile.userId !== profile.userId) {
        throw new AuthServiceError('UNAUTHENTICATED', 'Issued session failed verification')
      }
      return {
        confirmationRequired: false,
        session: toSession(principal),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    },
    async signIn(input) {
      const gateway = requireGateway()
      const result = await gateway.signInWithPassword({
        email: input.email.trim().toLowerCase(),
        password: input.password,
      })
      const principal = await authenticatePrincipal(result.accessToken)
      if (!principal) {
        throw new AuthServiceError('FORBIDDEN', 'Account is not provisioned for access')
      }
      return {
        session: toSession(principal),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    },
    async signOut(accessToken: string) {
      if (!accessToken) throw new AuthServiceError('UNAUTHENTICATED', 'Missing session token')
      await requireGateway().signOutLocal(accessToken)
    },
    async completeRecovery(input) {
      const email = input.email.trim().toLowerCase()
      if (!isApprovedRecoveryEmail(email, recoveryAllowlist)) throw new AuthServiceError('UNAUTHENTICATED', 'Invalid or expired recovery link')
      await requireGateway().completeRecovery(email, input.tokenHash, input.password)
    },
    async requestPasswordRecovery(input) {
      const safeRedirect = sanitizeRedirectUrl(input.redirectTo, options.webOrigin)
      if (!safeRedirect) {
        throw new AuthServiceError('VALIDATION', 'Invalid redirect destination')
      }
      const normalizedEmail = input.email.trim().toLowerCase()
      // Only dispatch recovery email to explicitly approved synthetic test addresses.
      // Never contact placeholder directory emails or reveal account existence.
      if (!isApprovedRecoveryEmail(normalizedEmail, recoveryAllowlist)) {
        return { accepted: true }
      }
      await requireGateway().resetPasswordForEmail(normalizedEmail, safeRedirect)
      return { accepted: true }
    },
  }
}
