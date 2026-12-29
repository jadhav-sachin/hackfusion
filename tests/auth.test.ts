import { generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { errorEnvelope, session as sessionSchema } from '@nivaran/contracts'
import { createApp } from '../apps/api/src/app.js'
import {
  AI_SYSTEM_ACTOR,
  AuthAuthorizationError,
  canAccessGrievance,
  canAccessIdentity,
  canAccessUnassignedQueue,
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  isApprovedRecoveryEmail,
  isSystemActor,
  redactGrievanceForCaller,
  redactPublicRecord,
  sanitizeRedirectUrl,
  toHumanActor,
  type JwkWithMeta,
  type SupabaseAuthGateway,
  type TrustedPrincipal,
  type TrustedProfile,
} from '../apps/api/src/modules/auth/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const WEB_ORIGIN = 'http://localhost:5173'
const KID = 'test-es256-key-1'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const CITIZEN_B_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_A_ID = '33333333-3333-4333-8333-333333333333'
const CENTRAL_OFFICER_ID = '44444444-4444-4444-8444-444444444444'
const ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const PROTECTED_REVIEWER_ID = '66666666-6666-4666-8666-666666666666'
const UNPROVISIONED_ID = '77777777-7777-4777-8777-777777777777'
const INACTIVE_ID = '88888888-8888-4888-8888-888888888888'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk: JwkWithMeta = {
  ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
  kid: KID,
  alg: 'ES256',
  use: 'sig',
}

function makeJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'ES256', kid: KID, typ: 'JWT' },
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url')
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url')
  if (header.alg === 'none') return `${h}.${p}.unsigned`
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `${h}.${p}.${sig}`
}

const citizenA: TrustedProfile = {
  userId: CITIZEN_A_ID,
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}
const officerA: TrustedProfile = {
  userId: OFFICER_A_ID,
  role: 'officer',
  departmentId: 'DEPT-01',
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'en',
}
const centralOfficer: TrustedProfile = {
  userId: CENTRAL_OFFICER_ID,
  role: 'officer',
  departmentId: 'DEPT-02',
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'hi',
}
const adminPlain: TrustedProfile = {
  userId: ADMIN_ID,
  role: 'admin',
  departmentId: null,
  canReviewUnassigned: true,
  canAccessProtectedIdentity: false,
  active: true,
  preferredLanguage: 'mr',
}
const protectedReviewer: TrustedProfile = {
  userId: PROTECTED_REVIEWER_ID,
  role: 'admin',
  departmentId: null,
  canReviewUnassigned: true,
  canAccessProtectedIdentity: true,
  active: true,
  preferredLanguage: 'en',
}
const inactiveUser: TrustedProfile = {
  userId: INACTIVE_ID,
  role: 'citizen',
  departmentId: null,
  canReviewUnassigned: false,
  canAccessProtectedIdentity: false,
  active: false,
  preferredLanguage: 'en',
}

const asPrincipal = (profile: TrustedProfile): TrustedPrincipal => ({
  profile,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
})

describe('T04 JWT verification and trusted profile roles', () => {
  const fixedNow = Date.parse('2026-12-27T10:00:00.000Z')
  const nowSec = Math.floor(fixedNow / 1000)
  const verifier = createJwtVerifier({
    supabaseUrl: SUPABASE_URL,
    fetchJwks: async () => [publicJwk],
    now: () => fixedNow,
  })

  it('accepts a valid ES256 token and ignores forged role/metadata claims', async () => {
    const token = makeJwt({
      iss: ISSUER,
      aud: 'authenticated',
      sub: CITIZEN_A_ID,
      iat: nowSec - 10,
      exp: nowSec + 300,
      role: 'admin',
      user_metadata: { role: 'admin', departmentId: 'DEPT-01' },
      app_metadata: { role: 'admin' },
    })
    const claims = await verifier.verify(token)
    expect(claims).not.toBeNull()
    expect(claims?.userId).toBe(CITIZEN_A_ID)
    expect(claims?.keyId).toBe(KID)
    expect('role' in (claims as object)).toBe(false)

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([citizenA]),
      jwtVerifier: verifier,
    })
    const session = await auth.authenticate(token)
    expect(session?.profile).toEqual({ userId: CITIZEN_A_ID, role: 'citizen', departmentId: null })
  })

  it('rejects expired, wrong-issuer, wrong-audience, forged, alg=none, and HS256 tokens', async () => {
    const base = { iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, iat: nowSec - 600, exp: nowSec + 300 }
    const expired = makeJwt({ ...base, exp: nowSec - 1 })
    const wrongIss = makeJwt({ ...base, iss: 'https://evil.example/auth/v1' })
    const wrongAud = makeJwt({ ...base, aud: 'anon' })
    const algNone = makeJwt(base, { alg: 'none', kid: KID })
    const hs256 = makeJwt(base, { alg: 'HS256', kid: KID })
    const tampered = makeJwt(base).slice(0, -4) + 'AAAA'

    for (const bad of [expired, wrongIss, wrongAud, algNone, hs256, tampered, 'not-a-jwt']) {
      expect(await verifier.verify(bad)).toBeNull()
    }
  })

  it('fails closed for unprovisioned or inactive profiles', async () => {
    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([inactiveUser]),
      jwtVerifier: verifier,
    })
    const unprovToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: UNPROVISIONED_ID, exp: nowSec + 300 })
    const inactiveToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: INACTIVE_ID, exp: nowSec + 300 })
    expect(await auth.authenticate(unprovToken)).toBeNull()
    expect(await auth.authenticate(inactiveToken)).toBeNull()
  })
})

describe('T04 ownership, department, unassigned review, identity-hiding and redaction', () => {
  const dept1Normal = {
    citizenId: CITIZEN_A_ID,
    departmentId: 'DEPT-01',
    identityHiding: false,
    contactName: 'Synthetic Citizen A',
    identity: { contactName: 'Synthetic Citizen A', contactChannel: 'demo', exactLocation: 'Lane 4' },
  }
  const dept1Hidden = {
    citizenId: CITIZEN_A_ID,
    departmentId: 'DEPT-01',
    identityHiding: true,
    identity: { contactName: 'Hidden Reporter', contactChannel: 'demo', exactLocation: 'Private Bldg' },
  }
  const unassignedCase = {
    citizenId: CITIZEN_B_ID,
    departmentId: null,
    identityHiding: false,
  }

  it('enforces citizen cross-account denial', () => {
    const pA = asPrincipal(citizenA)
    expect(canAccessGrievance(pA, dept1Normal)).toBe(true)
    expect(canAccessIdentity(pA, dept1Hidden)).toBe(true)
    expect(canAccessGrievance(pA, unassignedCase)).toBe(false)
    expect(canAccessIdentity(pA, unassignedCase)).toBe(false)
  })

  it('enforces officer cross-department denial and central unassigned review', () => {
    const pOfficer = asPrincipal(officerA)
    const pCentral = asPrincipal(centralOfficer)
    const pAdmin = asPrincipal(adminPlain)

    expect(canAccessGrievance(pOfficer, dept1Normal)).toBe(true)
    expect(canAccessGrievance(pOfficer, { ...dept1Normal, departmentId: 'DEPT-02' })).toBe(false)
    expect(canAccessGrievance(pOfficer, unassignedCase)).toBe(false)
    expect(canAccessUnassignedQueue(pOfficer)).toBe(false)

    expect(canAccessGrievance(pCentral, unassignedCase)).toBe(true)
    expect(canAccessUnassignedQueue(pCentral)).toBe(true)

    expect(canAccessGrievance(pAdmin, dept1Normal)).toBe(true)
    expect(canAccessGrievance(pAdmin, unassignedCase)).toBe(true)
    expect(canAccessUnassignedQueue(pAdmin)).toBe(true)
    expect(canAccessUnassignedQueue(asPrincipal(citizenA))).toBe(false)
  })

  it('denies protected identity for identity-hiding cases unless explicitly authorized', () => {
    const pOfficer = asPrincipal(officerA)
    const pAdmin = asPrincipal(adminPlain)
    const pReviewer = asPrincipal(protectedReviewer)

    expect(canAccessIdentity(pOfficer, dept1Normal)).toBe(true)
    expect(canAccessIdentity(pOfficer, dept1Hidden)).toBe(false)
    expect(canAccessIdentity(pAdmin, dept1Hidden)).toBe(false)
    expect(canAccessIdentity(pReviewer, dept1Hidden)).toBe(true)

    expect(canAccessIdentity(asPrincipal({ ...officerA, canAccessProtectedIdentity: true }), {
      ...dept1Hidden, departmentId: 'other-department',
    })).toBe(false)
    const redactedForOfficer = redactGrievanceForCaller(pOfficer, dept1Hidden)
    expect(redactedForOfficer.citizenId).toBeUndefined()
    expect(redactedForOfficer.identity).toBeUndefined()

    const visibleForReviewer = redactGrievanceForCaller(pReviewer, dept1Hidden)
    expect(visibleForReviewer.citizenId).toBe(CITIZEN_A_ID)
    expect(visibleForReviewer.identity).toEqual(dept1Hidden.identity)
  })

  it('strips sensitive fields from public records and isolates AI_SYSTEM actor', () => {
    const redacted = redactPublicRecord({
      reference: 'GRV-001',
      status: 'HUMAN_REVIEW',
      unknown: 'private', children: [{ email: 'synthetic' }],
      citizenId: CITIZEN_A_ID,
      complaintText: 'private narrative',
      exactLocation: 'Flat 12',
      email: 'citizen@example.invalid',
      accessToken: 'secret',
      nested: { contactName: 'Hidden', categoryId: 'CAT-01' },
    })
    expect(redacted).toEqual({
      status: 'HUMAN_REVIEW',
    })
    expect(isSystemActor(AI_SYSTEM_ACTOR)).toBe(true)
    expect(AI_SYSTEM_ACTOR.isHuman).toBe(false)
    const human = toHumanActor(asPrincipal(officerA))
    expect(isSystemActor(human)).toBe(false)
    expect(human.isHuman).toBe(true)
  })

  it('prevents non-admins from provisioning staff and blocks AI_SYSTEM role', async () => {
    const repo = createInMemoryProfileRepository([citizenA, officerA, adminPlain])
    await expect(
      repo.provisionStaff(asPrincipal(citizenA), { userId: CITIZEN_B_ID, role: 'admin', departmentId: null }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    await expect(
      repo.provisionStaff(asPrincipal(officerA), { userId: CITIZEN_B_ID, role: 'officer', departmentId: 'DEPT-01' }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    await expect(
      repo.provisionStaff(asPrincipal(adminPlain), {
        userId: CITIZEN_B_ID,
        role: 'AI_SYSTEM' as unknown as 'officer',
        departmentId: null,
      }),
    ).rejects.toBeInstanceOf(AuthAuthorizationError)
    const created = await repo.provisionStaff(asPrincipal(adminPlain), {
      userId: CITIZEN_B_ID,
      role: 'officer',
      departmentId: 'DEPT-01',
    })
    expect(created.role).toBe('officer')
    expect(created.departmentId).toBe('DEPT-01')
  })
})

describe('T04 safe redirects, recovery allowlist and auth HTTP routes', () => {
  it('validates same-origin redirects and approved recovery emails only', () => {
    expect(sanitizeRedirectUrl('/reset-password', WEB_ORIGIN)).toBe(`${WEB_ORIGIN}/reset-password`)
    expect(sanitizeRedirectUrl(`${WEB_ORIGIN}/reset-password`, WEB_ORIGIN)).toBe(`${WEB_ORIGIN}/reset-password`)
    expect(sanitizeRedirectUrl('https://evil.example/phish', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('//evil.example/phish', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('javascript:alert(1)', WEB_ORIGIN)).toBeNull()
    expect(sanitizeRedirectUrl('/ok\r\nSet-Cookie: bad', WEB_ORIGIN)).toBeNull()

    const allowlist = new Set(['qa-approved@example.org'])
    expect(isApprovedRecoveryEmail('qa-approved@example.org', allowlist)).toBe(true)
    expect(isApprovedRecoveryEmail('other@example.org', allowlist)).toBe(false)
    expect(isApprovedRecoveryEmail('dept@agency.demo', allowlist)).toBe(false)
  })

  it('enforces auth router validation, sign-up role-elevation denial, session and sign-out', async () => {
    const fixedNow = Date.parse('2026-12-27T10:00:00.000Z')
    const nowSec = Math.floor(fixedNow / 1000)
    const validToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec + 300 })
    const expiredToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec - 10 })

    const gateway: SupabaseAuthGateway = {
      signUp: vi.fn(async () => ({
        userId: CITIZEN_B_ID,
        accessToken: null,
        refreshToken: null,
        confirmationRequired: true,
      })),
      signInWithPassword: vi.fn(async () => ({
        userId: CITIZEN_A_ID,
        accessToken: validToken,
        refreshToken: 'refresh-token',
      })),
      signOutLocal: vi.fn(async () => {}),
      completeRecovery: vi.fn(async () => {}),
      resetPasswordForEmail: vi.fn(async () => {}),
    }

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: createInMemoryProfileRepository([citizenA]),
      gateway,
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
        now: () => fixedNow,
      }),
      allowedRecoveryEmails: new Set(['approved-citizen@example.org']),
    })

    const app = createApp({ auth })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const base = `http://127.0.0.1:${address.port}/api/v1/auth`

      // Missing & expired tokens -> 401
      const noToken = await fetch(`${base}/session`)
      expect(noToken.status).toBe(401)
      expect(errorEnvelope.safeParse(await noToken.json()).success).toBe(true)

      const expired = await fetch(`${base}/session`, {
        headers: { authorization: `Bearer ${expiredToken}` },
      })
      expect(expired.status).toBe(401)

      // Valid token -> 200 with contract session
      const ok = await fetch(`${base}/session`, {
        headers: { authorization: `Bearer ${validToken}` },
      })
      expect(ok.status).toBe(200)
      const body = (await ok.json()) as { data: unknown }
      expect(sessionSchema.parse(body.data).profile.role).toBe('citizen')

      // Role self-elevation attempt on sign-up -> 400 strict validation rejection
      const elevate = await fetch(`${base}/sign-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'new-citizen@example.org',
          password: 'SafePassword123!',
          role: 'admin',
        }),
      })
      expect(elevate.status).toBe(400)
      expect(gateway.signUp).not.toHaveBeenCalled()

      // Recovery: unapproved email returns generic 200 without invoking provider
      const unapprovedRecover = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'dept@placeholder.demo', redirectTo: '/reset-password' }),
      })
      expect(unapprovedRecover.status).toBe(200)
      expect(gateway.resetPasswordForEmail).not.toHaveBeenCalled()

      // Recovery: bad redirect rejected
      const badRedirect = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved-citizen@example.org', redirectTo: 'https://evil.example' }),
      })
      expect(badRedirect.status).toBe(400)

      // Recovery: approved email calls provider with safe redirect
      const approvedRecover = await fetch(`${base}/recover`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'approved-citizen@example.org', redirectTo: '/reset-password' }),
      })
      expect(approvedRecover.status).toBe(200)
      expect(gateway.resetPasswordForEmail).toHaveBeenCalledWith(
        'approved-citizen@example.org',
        `${WEB_ORIGIN}/reset-password`,
      )

      // Sign-in & sign-out
      const signedIn = await fetch(`${base}/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'citizen@example.org', password: 'SafePassword123!' }),
      })
      expect(signedIn.status).toBe(200)

      const signedOut = await fetch(`${base}/sign-out`, {
        method: 'POST',
        headers: { authorization: `Bearer ${validToken}` },
      })
      expect(signedOut.status).toBe(204)
      expect(gateway.signOutLocal).toHaveBeenCalledWith(validToken)
    } finally {
      server.close()
    }
  })

  it('FIX04: maps missing schema (42P01) to 503 DEPENDENCY_UNAVAILABLE and logs sanitized requestId metadata', async () => {
    const fixedNow = Date.parse('2026-12-27T10:00:00.000Z')
    const nowSec = Math.floor(fixedNow / 1000)
    const validToken = makeJwt({ iss: ISSUER, aud: 'authenticated', sub: CITIZEN_A_ID, exp: nowSec + 300 })

    const missingTableError = Object.assign(new Error('relation "public.profiles" does not exist'), { code: '42P01' })
    const logSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: WEB_ORIGIN,
      profiles: {
        findByUserId: async () => { throw missingTableError },
        provisionCitizen: async () => { throw missingTableError },
        provisionStaff: async () => { throw missingTableError },
        seedStaff: async () => { throw missingTableError },
      },
      gateway: {
        signUp: async () => ({
          userId: CITIZEN_B_ID,
          accessToken: null,
          refreshToken: null,
          confirmationRequired: true,
        }),
        signInWithPassword: async () => ({
          userId: CITIZEN_A_ID,
          accessToken: validToken,
          refreshToken: 'refresh-token',
        }),
        signOutLocal: async () => {},
        completeRecovery: async () => {},
        resetPasswordForEmail: async () => {},
      },
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
        now: () => fixedNow,
      }),
    })

    const app = createApp({ auth })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('No listener')
      const res = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/sign-in`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'citizen@example.org', password: 'SafePassword123!' }),
      })
      expect(res.status).toBe(503)
      const parsed = errorEnvelope.parse(await res.json())
      expect(parsed.error.code).toBe('DEPENDENCY_UNAVAILABLE')
      expect(parsed.error.message).toBe('Authentication service unavailable')
      expect(logSpy).toHaveBeenCalledWith('Auth operation failed', {
        requestId: parsed.error.requestId,
        op: 'signIn',
        code: '42P01',
      })
    } finally {
      logSpy.mockRestore()
      server.close()
    }
  })

  it('FIX04: maps Supabase rate-limit, email_not_confirmed, weak_password, and network errors cleanly', async () => {
    const { createSupabaseAuthGateway } = await import('../apps/api/src/modules/auth/supabase-auth.js')

    const makeGateway = (overrides: Record<string, unknown>) =>
      createSupabaseAuthGateway(
        () => ({ auth: overrides }) as unknown as Parameters<typeof createSupabaseAuthGateway>[0] extends () => infer C ? C : never,
        SUPABASE_URL,
        'anon-key',
      )

    const gwNotConfirmed = makeGateway({
      signInWithPassword: async () => ({ data: { session: null, user: null }, error: { status: 400, code: 'email_not_confirmed' } }),
    })
    await expect(gwNotConfirmed.signInWithPassword({ email: 'a@example.org', password: 'SafePassword123!' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Email confirmation required' })

    const gwRateLimited = makeGateway({
      signInWithPassword: async () => ({ data: { session: null, user: null }, error: { status: 429, code: 'over_request_rate_limit' } }),
    })
    await expect(gwRateLimited.signInWithPassword({ email: 'a@example.org', password: 'SafePassword123!' }))
      .rejects.toMatchObject({ code: 'RATE_LIMITED' })

    const gwWeakPassword = makeGateway({
      signUp: async () => ({ data: { user: null, session: null }, error: { status: 422, code: 'weak_password' } }),
    })
    await expect(gwWeakPassword.signUp({ email: 'a@example.org', password: 'short' }))
      .rejects.toMatchObject({ code: 'VALIDATION', message: 'Password does not meet requirements' })

    const gwNetwork = makeGateway({
      signInWithPassword: async () => { throw new TypeError('fetch failed') },
    })
    await expect(gwNetwork.signInWithPassword({ email: 'a@example.org', password: 'SafePassword123!' }))
      .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' })
  })
})
