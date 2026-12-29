import { generateKeyPairSync, randomUUID, sign, type JsonWebKey } from 'node:crypto'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { routes } from '@nivaran/contracts'
import { createApp } from '../apps/api/src/app.js'
import {
  createAuthService,
  createInMemoryProfileRepository,
  createJwtVerifier,
  type JwkWithMeta,
  type TrustedProfile,
} from '../apps/api/src/modules/auth/index.js'
import {
  createSimulatedDispatchAdapter,
  type SimulatedDispatchAdapter,
} from '../apps/api/src/modules/dispatch/index.js'
import {
  createGrievanceService,
  createInMemoryGrievanceStore,
  makeHumanCaller,
} from '../apps/api/src/modules/grievances/index.js'
import {
  createInMemoryPolicyRepository,
  toPolicySnapshot,
  type CategoryPolicy,
  type DepartmentDetail,
} from '../apps/api/src/modules/policy/index.js'
import {
  DEFAULT_SLA_SCAN_INTERVAL_MS,
  ESTIMATE_LABEL,
  SLA_ADVISORY_LOCK_KEY,
  calculateHolisticPriority,
  computeHistoricalDurationStats,
  createInMemorySlaStore,
  createSlaScheduler,
  createSlaService,
  derivePolicyDeadline,
  deterministicUuidFromKey,
  evaluateSlaRisk,
  type HistoricalCompletionSample,
  type MonitoredGrievance,
} from '../apps/api/src/modules/sla/index.js'

const SUPABASE_URL = 'https://isolated.supabase.co'
const ISSUER = `${SUPABASE_URL}/auth/v1`
const KID = 't11-es256-key'

const CITIZEN_A_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_D1_ID = '22222222-2222-4222-8222-111111111111'
const OFFICER_D2_ID = '22222222-2222-4222-8222-222222222222'
const OFFICER_CENTRAL_ID = '22222222-2222-4222-8222-333333333333'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'

const POLICY_V1 = 'a'.repeat(64)
const POLICY_V2 = 'b'.repeat(64)

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const publicJwk: JwkWithMeta = {
  ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
  kid: KID,
  alg: 'ES256',
  use: 'sig',
}

function makeToken(userId: string) {
  const nowSec = Math.floor(Date.now() / 1000)
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' })).toString('base64url')
  const p = Buffer.from(
    JSON.stringify({ iss: ISSUER, aud: 'authenticated', sub: userId, exp: nowSec + 600 }),
  ).toString('base64url')
  const sig = sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `${h}.${p}.${sig}`
}

function makeCategory(overrides?: Partial<CategoryPolicy>): CategoryPolicy {
  return {
    categoryId: 'C003',
    category: 'Water Supply',
    subcategory: 'Pipeline leakage',
    responsibleDepartmentId: 'D002',
    defaultAssignee: 'Water Supply Duty Officer (Demo)',
    slaDays: 4,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Standard demo policy note',
    policyVersion: POLICY_V1,
    ...overrides,
  }
}

function makeDept(overrides?: Partial<DepartmentDetail>): DepartmentDetail {
  return {
    departmentId: 'D002',
    departmentName: 'Water Supply Department',
    serviceScope: 'Water supply',
    jurisdictionType: 'district',
    jurisdictionMapping: 'all',
    contactChannel: 'mock_webhook',
    mockWebhookId: 'WH-D002',
    isRealContact: false,
    ...overrides,
  }
}

function makeGrievance(overrides?: Partial<MonitoredGrievance>): MonitoredGrievance {
  const submittedAt = '2026-12-01T00:00:00.000Z'
  const dueAt = '2026-12-05T00:00:00.000Z' // 96 hours
  const policy = makeCategory()
  return {
    grievanceId: randomUUID(),
    reference: 'GRV-T11-0001',
    citizenId: CITIZEN_A_ID,
    categoryId: 'C003',
    departmentId: 'D002',
    broadLocation: 'Nanded, Market Square',
    priority: 'HIGH',
    status: 'IN_PROGRESS',
    identityHiding: false,
    sensitive: false,
    policyVersion: POLICY_V1,
    policySnapshot: toPolicySnapshot(policy),
    dueAt,
    reopenedAt: null,
    submittedAt,
    updatedAt: submittedAt,
    version: 1,
    ...overrides,
  }
}

function makeProfiles(): TrustedProfile[] {
  return [
    {
      userId: CITIZEN_A_ID,
      role: 'citizen',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_D1_ID,
      role: 'officer',
      departmentId: 'D002',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_D2_ID,
      role: 'officer',
      departmentId: 'D005',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
    },
    {
      userId: OFFICER_CENTRAL_ID,
      role: 'officer',
      departmentId: 'D009',
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: true,
      canAccessProtectedIdentity: false,
    },
    {
      userId: ADMIN_ID,
      role: 'admin',
      departmentId: null,
      active: true,
      preferredLanguage: 'en',
      canReviewUnassigned: true,
      canAccessProtectedIdentity: true,
    },
  ]
}

function makeHuman(profile: TrustedProfile) {
  return makeHumanCaller({ profile, expiresAt: '2027-01-01T00:00:00.000Z' }, randomUUID())
}

describe('T11 holistic priority (R08)', () => {
  it('combines explicit severity, urgency, and affected population', () => {
    const low = calculateHolisticPriority({
      severity: 'LOW',
      urgency: 'LOW',
      affectedPopulation: 5,
      categoryDefaultPriority: 'LOW',
    })
    expect(low.priority).toBe('LOW')
    expect(low.unknowns).toEqual([])
    expect(low.requiresHumanReview).toBe(false)
    expect(low.floorApplied).toBe(false)

    const scaled = calculateHolisticPriority({
      severity: 'MEDIUM',
      urgency: 'MEDIUM',
      affectedPopulation: 250,
      categoryDefaultPriority: 'LOW',
    })
    expect(scaled.priority).toBe('HIGH')
    expect(scaled.unknowns).toEqual([])

    const critical = calculateHolisticPriority({
      severity: 'CRITICAL',
      urgency: 'LOW',
      affectedPopulation: 1,
      categoryDefaultPriority: 'MEDIUM',
    })
    expect(critical.priority).toBe('CRITICAL')
  })

  it('keeps unknowns explicit and requires human review', () => {
    const assessment = calculateHolisticPriority({
      severity: 'MEDIUM',
      urgency: null,
      affectedPopulation: null,
      categoryDefaultPriority: null,
    })
    expect(assessment.unknowns).toEqual(['urgency', 'affectedPopulation', 'categoryPolicy'])
    expect(assessment.requiresHumanReview).toBe(true)
    expect(assessment.affectedPopulation).toBeNull()
    expect(assessment.explanation).toContain('explicitUnknowns=')
  })

  it('applies master default priority as a non-lowerable floor', () => {
    const assessment = calculateHolisticPriority({
      severity: 'LOW',
      urgency: 'LOW',
      affectedPopulation: 2,
      categoryDefaultPriority: 'HIGH',
    })
    expect(assessment.priority).toBe('HIGH')
    expect(assessment.floorApplied).toBe(true)
  })

  it('never lets sentiment alone or duplicate count alone control priority or population', () => {
    const angry = calculateHolisticPriority({
      severity: 'LOW',
      urgency: 'LOW',
      affectedPopulation: null,
      categoryDefaultPriority: 'LOW',
      sentiment: 'VERY_NEGATIVE',
      duplicateCount: 50,
    })
    const neutral = calculateHolisticPriority({
      severity: 'LOW',
      urgency: 'LOW',
      affectedPopulation: null,
      categoryDefaultPriority: 'LOW',
      sentiment: 'NEUTRAL',
      duplicateCount: 0,
    })
    expect(angry.priority).toBe('LOW')
    expect(neutral.priority).toBe('LOW')
    expect(angry.affectedPopulation).toBeNull()
    expect(angry.unknowns).toContain('affectedPopulation')
    expect(angry.sentimentIgnoredAsDriver).toBe(true)
    expect(angry.duplicateCountIgnoredAsPopulation).toBe(true)
  })
})

describe('T11 SLA risk, boundary times, history, policy changes, and recurrence (R07, N03)', () => {
  it('enforces exact 75% and deadline overdue boundaries', () => {
    const g = makeGrievance() // 2026-12-01T00:00Z -> 2026-12-05T00:00Z (96h)
    const policy = makeCategory()

    // 71.9h / 96h = 0.7490 -> no alert
    const justBefore75 = evaluateSlaRisk({
      grievance: g,
      currentPolicy: policy,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-03T23:54:00.000Z',
    })
    expect(justBefore75.alerts).toHaveLength(0)

    // Exact 72.0h / 96h = 0.7500 -> AT_RISK (DEADLINE_ONLY fallback)
    const exact75 = evaluateSlaRisk({
      grievance: g,
      currentPolicy: policy,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-04T00:00:00.000Z',
    })
    expect(exact75.alerts).toHaveLength(1)
    expect(exact75.alerts[0]!.kind).toBe('AT_RISK')
    expect(exact75.alerts[0]!.riskFactors.basis).toBe('DEADLINE_ONLY')
    expect(exact75.alerts[0]!.riskFactors.estimateLabel).toBe(ESTIMATE_LABEL)
    expect(exact75.alerts[0]!.riskFactors.historical.insufficientData).toBe(true)
    expect(exact75.alerts[0]!.riskFactors.historical.medianDurationHours).toBeNull()
    expect(exact75.alerts[0]!.riskFactors.historical.breachRateHeuristic).toBeNull()

    // 1ms before deadline -> AT_RISK, NOT overdue
    const oneMsBefore = evaluateSlaRisk({
      grievance: g,
      currentPolicy: policy,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-04T23:59:59.999Z',
    })
    expect(oneMsBefore.alerts[0]!.kind).toBe('AT_RISK')
    expect(oneMsBefore.alerts[0]!.riskFactors.isOverdue).toBe(false)

    // Exact deadline -> OVERDUE
    const exactDue = evaluateSlaRisk({
      grievance: g,
      currentPolicy: policy,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-05T00:00:00.000Z',
    })
    expect(exactDue.alerts).toHaveLength(1)
    expect(exactDue.alerts[0]!.kind).toBe('OVERDUE')
    expect(exactDue.alerts[0]!.riskFactors.basis).toBe('OVERDUE_DEADLINE')
    expect(exactDue.alerts[0]!.riskFactors.isOverdue).toBe(true)
    expect(exactDue.alerts[0]!.heuristicScore).toBe(1)
  })

  it('uses comparable completed historical durations (> age) and breach rates, disclosing selection bias', () => {
    const g = makeGrievance() // 96h SLA; evaluate at 24h elapsed (25% — well below 75%)
    const policy = makeCategory()
    const samples: HistoricalCompletionSample[] = [
      { categoryId: 'C003', departmentId: 'D002', durationHours: 12, slaDays: 4 }, // excluded from longer-than-age
      { categoryId: 'C003', departmentId: 'D002', durationHours: 100, slaDays: 4 }, // breach
      { categoryId: 'C003', departmentId: 'D002', durationHours: 110, slaDays: 4 }, // breach
      { categoryId: 'C003', departmentId: 'D002', durationHours: 120, slaDays: 4 }, // breach
      { categoryId: 'C003', departmentId: 'D002', durationHours: 130, slaDays: 4 }, // breach
      { categoryId: 'C003', departmentId: 'D002', durationHours: 140, slaDays: 4 }, // breach
    ]

    // At 24h age: 5 samples > 24h, median(longer) = 120h -> remaining = 96h > 72h left -> AT_RISK!
    const evalResult = evaluateSlaRisk({
      grievance: g,
      currentPolicy: policy,
      historicalSamples: samples,
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-02T00:00:00.000Z',
    })
    expect(evalResult.alerts).toHaveLength(1)
    const alert = evalResult.alerts[0]!
    expect(alert.kind).toBe('AT_RISK')
    expect(alert.riskFactors.basis).toBe('HISTORICAL_AND_DEADLINE')
    expect(alert.riskFactors.estimateLabel).toBe(ESTIMATE_LABEL)
    expect(alert.riskFactors.historical.insufficientData).toBe(false)
    expect(alert.riskFactors.historical.sampleSize).toBe(6)
    expect(alert.riskFactors.historical.eligibleLongerSampleSize).toBe(5)
    expect(alert.riskFactors.historical.medianRemainingHours).toBe(96)
    expect(alert.riskFactors.historical.breachCount).toBe(5)
    expect(alert.riskFactors.historical.breachRateHeuristic).toBeCloseTo(5 / 6, 3)
    expect(alert.riskFactors.historical.selectionBiasDisclosure.toLowerCase()).toContain('selection bias')
    expect(alert.riskFactors.historical.selectionBiasDisclosure.toLowerCase()).toContain('not a calibrated probability')
  })

  it('falls back to DEADLINE_ONLY when comparable history has fewer than 5 completed cases', () => {
    const sparse = computeHistoricalDurationStats(
      [
        { categoryId: 'C003', departmentId: 'D002', durationHours: 120, slaDays: 4 },
        { categoryId: 'C003', departmentId: 'D002', durationHours: 130, slaDays: 4 },
        { categoryId: 'C003', departmentId: 'D002', durationHours: 140, slaDays: 4 },
        { categoryId: 'C003', departmentId: 'D002', durationHours: 150, slaDays: 4 },
      ],
      24,
      5,
    )
    expect(sparse.sampleSize).toBe(4)
    expect(sparse.insufficientData).toBe(true)
    expect(sparse.medianDurationHours).toBeNull()
    expect(sparse.p75DurationHours).toBeNull()
    expect(sparse.medianRemainingHours).toBeNull()
    expect(sparse.breachRateHeuristic).toBeNull()
  })

  it('stops active SLA monitoring for RESOLVED and CLOSED cases', () => {
    const policy = makeCategory()
    for (const status of ['RESOLVED', 'CLOSED'] as const) {
      const g = makeGrievance({ status })
      const res = evaluateSlaRisk({
        grievance: g,
        currentPolicy: policy,
        historicalSamples: [],
        distinctRecurringIncidents: 5,
        nowIso: '2026-12-20T00:00:00.000Z',
      })
      expect(res.monitoringStopped).toBe(true)
      expect(res.alerts).toHaveLength(0)
    }
  })

  it('preserves original deadline and flags reopened cases for review', () => {
    const g = makeGrievance({
      status: 'REOPENED',
      reopenedAt: '2026-12-01T12:00:00.000Z',
    })
    const res = evaluateSlaRisk({
      grievance: g,
      currentPolicy: makeCategory(),
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-01T13:00:00.000Z', // only 13h / 96h elapsed
    })
    expect(res.effectiveDueAt).toBe(g.dueAt)
    expect(res.alerts).toHaveLength(1)
    expect(res.alerts[0]!.kind).toBe('AT_RISK')
    expect(res.alerts[0]!.riskFactors.reopened).toBe(true)
    expect(res.alerts[0]!.riskFactors.explanation.toLowerCase()).toContain('original deadline')
  })

  it('does not fabricate a deadline when stored dueAt and policy SLA are unknown', () => {
    const g = makeGrievance({
      categoryId: null,
      policyVersion: null,
      policySnapshot: null,
      dueAt: null,
    })
    const res = evaluateSlaRisk({
      grievance: g,
      currentPolicy: null,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-20T00:00:00.000Z',
    })
    expect(res.effectiveDueAt).toBeNull()
    expect(res.alerts).toHaveLength(0)
  })

  it('detects policy SLA changes without silently rewriting existing dueAt', () => {
    const g = makeGrievance({ dueAt: '2026-12-05T00:00:00.000Z' }) // original 4d policy
    const tightenedPolicy = makeCategory({ slaDays: 2, policyVersion: POLICY_V2 })

    const deadline = derivePolicyDeadline({
      submittedAtIso: g.submittedAt,
      existingDueAt: g.dueAt,
      policySnapshot: g.policySnapshot,
      currentPolicy: tightenedPolicy,
    })
    expect(deadline.effectiveDueAt).toBe('2026-12-05T00:00:00.000Z')
    expect(deadline.derivedPolicyDueAt).toBe('2026-12-03T00:00:00.000Z')
    expect(deadline.policyChanged).toBe(true)
    expect(deadline.policySlaTightened).toBe(true)

    const evalAt2d = evaluateSlaRisk({
      grievance: g,
      currentPolicy: tightenedPolicy,
      historicalSamples: [],
      distinctRecurringIncidents: 0,
      nowIso: '2026-12-03T00:00:00.000Z', // 50% of original 4d, 100% of new 2d
    })
    expect(evalAt2d.effectiveDueAt).toBe('2026-12-05T00:00:00.000Z')
    expect(evalAt2d.alerts).toHaveLength(1)
    expect(evalAt2d.alerts[0]!.kind).toBe('AT_RISK')
    expect(evalAt2d.alerts[0]!.riskFactors.policyChanged).toBe(true)
    expect(evalAt2d.alerts[0]!.riskFactors.policySlaTightened).toBe(true)
    expect(evalAt2d.alerts[0]!.riskFactors.derivedPolicyDueAt).toBe('2026-12-03T00:00:00.000Z')
  })

  it('produces distinct chronic recurrence signals without counting raw duplicate clusters', async () => {
    const g = makeGrievance()
    const store = createInMemorySlaStore({
      grievances: [g],
      recurringIncidents: [
        {
          incidentId: randomUUID(),
          kind: 'DUPLICATE_CLUSTER', // must NOT count as distinct recurring incident
          status: 'CONFIRMED',
          categoryId: 'C003',
          broadLocation: 'nanded market square',
          createdAt: '2026-11-20T00:00:00.000Z',
          updatedAt: '2026-11-20T00:00:00.000Z',
        },
        {
          incidentId: randomUUID(),
          kind: 'RECURRING_INCIDENT',
          status: 'CONFIRMED',
          categoryId: 'C003',
          broadLocation: 'nanded market square',
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    })
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    const sla = createSlaService({
      store,
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter(),
      now: () => new Date('2026-12-01T12:00:00.000Z'),
    })

    // Only 1 RECURRING_INCIDENT (DUPLICATE_CLUSTER excluded) -> no RECURRENCE alert
    const first = await sla.evaluateGrievanceSla(g.grievanceId)
    expect(first.distinctRecurringIncidents).toBe(1)
    expect(first.alerts).toHaveLength(0)

    // Add a 2nd distinct RECURRING_INCIDENT -> RECURRENCE alert emitted
    store.addIncident({
      incidentId: randomUUID(),
      kind: 'RECURRING_INCIDENT',
      status: 'CANDIDATE',
      categoryId: 'C003',
      broadLocation: 'Nanded, Market Square',
      createdAt: '2026-11-15T00:00:00.000Z',
      updatedAt: '2026-11-15T00:00:00.000Z',
    })
    const second = await sla.evaluateGrievanceSla(g.grievanceId)
    expect(second.distinctRecurringIncidents).toBe(2)
    expect(second.alerts.map(a => a.kind)).toEqual(['RECURRENCE'])
  })
})

describe('T11 deduplication, escalation dispatch, recovery, and scheduler overlap prevention (N13)', () => {
  it('deduplicates repeat alerts, escalation work orders, and notifications across repeat scans', async () => {
    const g = makeGrievance()
    const store = createInMemorySlaStore({ grievances: [g] })
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    const sla = createSlaService({
      store,
      policies,
      dispatchAdapter: createSimulatedDispatchAdapter({ now: () => new Date('2026-12-06T00:00:00.000Z') }),
      now: () => new Date('2026-12-06T00:00:00.000Z'), // overdue by 24h
    })

    const scan1 = await sla.scanOnce()
    expect(scan1.skipped).toBe(false)
    expect(scan1.createdAlertCount).toBe(1)
    expect(scan1.deduplicatedAlertCount).toBe(0)
    expect(scan1.escalationCompletedCount).toBe(1)
    expect(scan1.createdAlerts[0]!.escalationStatus).toBe('COMPLETED')
    expect(scan1.createdAlerts[0]!.riskFactors?.escalationReceiptId).toBeTruthy()
    expect(store.getWorkOrders()).toHaveLength(1)
    expect(store.getNotifications()).toHaveLength(1)
    expect(store.getNotifications()[0]!.key).toBe('grievance.escalated')

    // Second scan on same overdue grievance -> strictly deduplicated
    const scan2 = await sla.scanOnce()
    expect(scan2.skipped).toBe(false)
    expect(scan2.createdAlertCount).toBe(0)
    expect(scan2.deduplicatedAlertCount).toBe(1)
    expect(scan2.escalationCompletedCount).toBe(0)
    expect(store.getWorkOrders()).toHaveLength(1)
    expect(store.getNotifications()).toHaveLength(1)
  })

  it('records FAILED escalation honestly and does not loop or duplicate audit/work orders on repeat scans', async () => {
    const g = makeGrievance()
    const store = createInMemorySlaStore({ grievances: [g] })
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept()],
    })
    let shouldFail = true
    let dispatchCalls = 0
    const flakyAdapter: SimulatedDispatchAdapter = {
      async dispatch() {
        dispatchCalls++
        if (shouldFail) return { status: 'FAILED', reason: 'mock_down' }
        return {
          status: 'COMPLETED',
          receiptId: randomUUID(),
          outcome: 'Simulated escalation recovered',
          at: '2026-12-06T00:05:00.000Z',
        }
      },
    }
    const sla = createSlaService({
      store,
      policies,
      dispatchAdapter: flakyAdapter,
      now: () => new Date('2026-12-06T00:00:00.000Z'),
    })

    const scan1 = await sla.scanOnce()
    expect(scan1.createdAlertCount).toBe(1)
    expect(scan1.escalationFailedCount).toBe(1)
    expect(scan1.createdAlerts[0]!.escalationStatus).toBe('FAILED')
    expect(store.getWorkOrders()).toHaveLength(1)
    expect(store.getWorkOrders()[0]!.status).toBe('FAILED')
    expect(store.getNotifications()).toHaveLength(0)
    expect(dispatchCalls).toBe(1)

    // Deterministic UUID guarantees identical key across retry
    const expectedKey = deterministicUuidFromKey(`escalation:sla:overdue:${g.grievanceId}:${g.dueAt}`)
    expect(store.getWorkOrders()[0]!.idempotencyKey).toBe(expectedKey)
    const auditCountAfterScan1 = store.getAuditLogs().length

    // Repeat scan keeps the FAILED record immutable without re-dispatching or spamming audit logs
    shouldFail = false
    const scan2 = await sla.scanOnce()
    expect(scan2.createdAlertCount).toBe(0)
    expect(scan2.deduplicatedAlertCount).toBe(1)
    expect(scan2.escalationFailedCount).toBe(0)
    expect(scan2.escalationCompletedCount).toBe(0)
    expect(dispatchCalls).toBe(1)
    expect(store.getWorkOrders()).toHaveLength(1)
    expect(store.getWorkOrders()[0]!.status).toBe('FAILED')
    expect(store.getAuditLogs()).toHaveLength(auditCountAfterScan1)
    expect(
      store.getAuditLogs().some(
        l => l.action === 'sla.escalation.dispatch' && l.outcome === 'FAILED' && l.confidence === null,
      ),
    ).toBe(true)
  })

  it('prevents overlapping scans both via scheduler in-flight guard and advisory lock', async () => {
    let releaseScan!: () => void
    const gate = new Promise<void>(resolve => {
      releaseScan = resolve
    })
    let calls = 0
    const scheduler = createSlaScheduler({
      intervalMs: DEFAULT_SLA_SCAN_INTERVAL_MS,
      scanFn: async () => {
        calls++
        await gate
        const ts = new Date().toISOString()
        return {
          skipped: false,
          skipReason: null,
          scannedCount: 1,
          createdAlertCount: 0,
          deduplicatedAlertCount: 0,
          escalationCompletedCount: 0,
          escalationFailedCount: 0,
          createdAlerts: [],
          startedAt: ts,
          finishedAt: ts,
        }
      },
    })

    const first = scheduler.trigger()
    const second = await scheduler.trigger()
    expect(second.skipped).toBe(true)
    expect(second.skipReason).toBe('ALREADY_RUNNING')
    expect(scheduler.getStatus().skippedOverlapCount).toBe(1)
    expect(calls).toBe(1)

    releaseScan()
    await first
    await scheduler.stop()
    expect(scheduler.getStatus().inFlight).toBe(false)

    // Verify advisory lock skip directly on store
    const store = createInMemorySlaStore({ grievances: [makeGrievance()] })
    const sla = createSlaService({
      store,
      policies: createInMemoryPolicyRepository({ categories: [makeCategory()], departments: [makeDept()] }),
      dispatchAdapter: createSimulatedDispatchAdapter(),
      now: () => new Date('2026-12-06T00:00:00.000Z'),
    })
    const lockRes = await store.withAdvisoryLock(SLA_ADVISORY_LOCK_KEY, async () => {
      return sla.scanOnce()
    })
    expect(lockRes.acquired).toBe(true)
    if (lockRes.acquired) {
      expect(lockRes.result.skipped).toBe(true)
      expect(lockRes.result.skipReason).toBe('LOCK_HELD')
    }
  })
})

describe('T11 HTTP API, RBAC, priority override audit, and acknowledgement idempotency', () => {
  it('enforces auth, department scoping, unassigned central review, stale version 409, and idempotency', async () => {
    const gDept1 = makeGrievance({ grievanceId: randomUUID(), departmentId: 'D002', reference: 'GRV-D1' })
    const gDept2 = makeGrievance({ grievanceId: randomUUID(), departmentId: 'D005', reference: 'GRV-D2' })
    const gUnassigned = makeGrievance({
      grievanceId: randomUUID(),
      departmentId: null,
      categoryId: null,
      reference: 'GRV-UN',
    })
    // Make unassigned overdue by giving it an explicit due date
    const slaStore = createInMemorySlaStore({ grievances: [gDept1, gDept2, gUnassigned] })
    const policies = createInMemoryPolicyRepository({
      categories: [makeCategory()],
      departments: [makeDept(), makeDept({ departmentId: 'D005', departmentName: 'Electricity' })],
    })
    const dispatchAdapter = createSimulatedDispatchAdapter({ now: () => new Date('2026-12-06T00:00:00.000Z') })
    const sla = createSlaService({
      store: slaStore,
      policies,
      dispatchAdapter,
      now: () => new Date('2026-12-06T00:00:00.000Z'),
    })

    const scan = await sla.scanOnce()
    expect(scan.createdAlertCount).toBe(3)

    // Priority override requires staff access and audits reason
    const profiles = makeProfiles()
    const officer1 = makeHuman(profiles[1]!)
    const officer2 = makeHuman(profiles[2]!)
    const citizen = makeHuman(profiles[0]!)
    await expect(
      sla.overridePriority(citizen, gDept1.grievanceId, {
        priority: 'CRITICAL',
        reason: 'Citizen cannot self-override',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      sla.overridePriority(officer2, gDept1.grievanceId, {
        priority: 'CRITICAL',
        reason: 'Cross-dept denied',
        expectedVersion: 1,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const overridden = await sla.overridePriority(officer1, gDept1.grievanceId, {
      priority: 'CRITICAL',
      reason: 'Hospital access blocked nearby',
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
    })
    expect(overridden.priority).toBe('CRITICAL')
    expect(
      slaStore.getAuditLogs().some(l => l.action === 'sla.priority.override' && l.actorId === OFFICER_D1_ID),
    ).toBe(true)

    const auth = createAuthService({
      supabaseUrl: SUPABASE_URL,
      webOrigin: 'http://localhost:5173',
      profiles: createInMemoryProfileRepository(profiles),
      allowedRecoveryEmails: new Set(),
      gateway: {
        async signUp() { throw new Error('unused') },
        async signInWithPassword() { throw new Error('unused') },
        async signOutLocal() { return undefined },
        async completeRecovery() { return undefined },
        async resetPasswordForEmail() { return undefined },
      },
      jwtVerifier: createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        fetchJwks: async () => [publicJwk],
      }),
    })
    const grievances = createGrievanceService({
      store: createInMemoryGrievanceStore(),
      policies,
      dispatchAdapter,
    })

    const app = createApp({
      auth,
      domain: { policies, grievances, sla },
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address() as { port: number }
    const base = `http://127.0.0.1:${addr.port}`

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${base}${routes.alerts.path}`)
      expect(unauth.status).toBe(401)

      // Citizen -> 403
      const citRes = await fetch(`${base}${routes.alerts.path}`, {
        headers: { Authorization: `Bearer ${makeToken(CITIZEN_A_ID)}` },
      })
      expect(citRes.status).toBe(403)

      // Officer D002 sees ONLY D002 alerts (1)
      const d1Res = await fetch(`${base}${routes.alerts.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}` },
      })
      expect(d1Res.status).toBe(200)
      const d1Body = routes.alerts.response.parse(await d1Res.json())
      expect(d1Body.data).toHaveLength(1)
      expect(d1Body.data[0]!.grievanceId).toBe(gDept1.grievanceId)
      expect(d1Body.data[0]!.estimateLabel).toBe(ESTIMATE_LABEL)

      // Central-review officer sees unassigned alert (1)
      const centralRes = await fetch(`${base}${routes.alerts.path}`, {
        headers: { Authorization: `Bearer ${makeToken(OFFICER_CENTRAL_ID)}` },
      })
      const centralBody = routes.alerts.response.parse(await centralRes.json())
      expect(centralBody.data).toHaveLength(1)
      expect(centralBody.data[0]!.grievanceId).toBe(gUnassigned.grievanceId)

      // Admin sees all 3 alerts
      const adminRes = await fetch(`${base}${routes.alerts.path}`, {
        headers: { Authorization: `Bearer ${makeToken(ADMIN_ID)}` },
      })
      const adminBody = routes.alerts.response.parse(await adminRes.json())
      expect(adminBody.data).toHaveLength(3)

      const d1Alert = d1Body.data[0]!
      const ackPath = routes.acknowledge.path.replace(':id', d1Alert.alertId)

      // Cross-dept officer cannot acknowledge D002 alert -> 403
      const crossAck = await fetch(`${base}${ackPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeToken(OFFICER_D2_ID)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: d1Alert.version, idempotencyKey: randomUUID() }),
      })
      expect(crossAck.status).toBe(403)

      // Stale version -> 409
      const staleAck = await fetch(`${base}${ackPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: d1Alert.version + 99, idempotencyKey: randomUUID() }),
      })
      expect(staleAck.status).toBe(409)

      // Authorized acknowledge succeeds
      const ackKey = randomUUID()
      const okAck = await fetch(`${base}${ackPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: d1Alert.version, idempotencyKey: ackKey }),
      })
      expect(okAck.status).toBe(200)
      const okBody = routes.acknowledge.response.parse(await okAck.json())
      expect(okBody.data.status).toBe('ACKNOWLEDGED')
      expect(okBody.data.acknowledgedBy).toBe(OFFICER_D1_ID)

      // Idempotent replay returns same result
      const replayAck = await fetch(`${base}${ackPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: d1Alert.version, idempotencyKey: ackKey }),
      })
      expect(replayAck.status).toBe(200)
      const replayBody = routes.acknowledge.response.parse(await replayAck.json())
      expect(replayBody.data.version).toBe(okBody.data.version)

      // Reused idempotency key with different payload -> 409
      const mismatchAck = await fetch(`${base}${ackPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${makeToken(OFFICER_D1_ID)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expectedVersion: d1Alert.version + 1, idempotencyKey: ackKey }),
      })
      expect(mismatchAck.status).toBe(409)
    } finally {
      server.close()
    }
  })
})
