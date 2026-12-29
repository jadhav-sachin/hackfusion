import { randomUUID } from 'node:crypto'
import { slaAlert as slaAlertSchema, type SlaAlert } from '@nivaran/contracts'
import { AI_SYSTEM_ACTOR, canAccessGrievance, type TrustedPrincipal } from '../auth/index.js'
import type { SimulatedDispatchAdapter } from '../dispatch/index.js'
import type { GrievancePriority, HumanCaller } from '../grievances/index.js'
import {
  DomainError,
  decodeTimeCursor,
  encodeTimeCursor,
  hashRequestPayload,
  sanitizeAuditSummary,
  type PolicyRepository,
} from '../policy/index.js'
import { calculateHolisticPriority } from './priority.js'
import {
  deterministicUuidFromKey,
  evaluateSlaRisk,
  resolveSlaThresholds,
} from './risk.js'
import {
  SLA_ADVISORY_LOCK_KEY,
  type GrievanceSlaEvaluation,
  type HolisticPriorityInput,
  type MonitoredGrievance,
  type PlannedAlert,
  type SlaScanResult,
  type SlaStore,
  type SlaThresholds,
  type StoredSlaAlert,
} from './types.js'

const MAX_LIST_LIMIT = 100
const MS_PER_DAY = 24 * 3_600_000

export function toSlaAlertDto(record: StoredSlaAlert): SlaAlert {
  return slaAlertSchema.parse({
    alertId: record.alertId,
    grievanceId: record.grievanceId,
    kind: record.kind,
    createdAt: record.createdAt,
    acknowledgedAt: record.acknowledgedAt,
    version: record.version,
    status: record.status,
    severity: record.severity,
    heuristicScore: record.heuristicScore,
    estimateLabel: record.estimateLabel,
    riskFactors: record.riskFactors,
    escalationWorkOrderId: record.escalationWorkOrderId,
    escalationStatus: record.escalationStatus,
    acknowledgedBy: record.acknowledgedBy,
    reference: record.reference,
    departmentId: record.departmentId,
    updatedAt: record.updatedAt,
  })
}

function canAccessAlert(principal: TrustedPrincipal, alert: StoredSlaAlert): boolean {
  if (!principal.profile.active) return false
  if (principal.profile.role === 'admin') return true
  if (principal.profile.role !== 'officer') return false
  return canAccessGrievance(principal, {
    citizenId: alert.citizenId,
    departmentId: alert.departmentId,
    identityHiding: alert.identityHiding,
  })
}

function assertStaffCaller(caller: HumanCaller): void {
  const role = caller.principal.profile.role
  if (role !== 'officer' && role !== 'admin') {
    throw new DomainError('FORBIDDEN', 'Only authorized staff can access SLA alerts')
  }
}

export function createSlaService(deps: {
  readonly store: SlaStore
  readonly policies: PolicyRepository
  readonly dispatchAdapter: SimulatedDispatchAdapter
  readonly thresholds?: Partial<SlaThresholds>
  readonly lockKey?: number
  readonly now?: () => Date
}) {
  const { store, policies, dispatchAdapter } = deps
  const baseThresholds = resolveSlaThresholds(deps.thresholds)
  const lockKey = deps.lockKey ?? SLA_ADVISORY_LOCK_KEY
  const now = deps.now ?? (() => new Date())

  async function dispatchEscalationForAlert(params: {
    readonly alert: StoredSlaAlert
    readonly grievance: MonitoredGrievance
    readonly requestId: string
    readonly dispatchChannel: string
  }): Promise<{ readonly status: 'COMPLETED' | 'FAILED'; readonly alert: StoredSlaAlert }> {
    const { alert, grievance, requestId, dispatchChannel } = params
    const workOrderIdemKey = deterministicUuidFromKey(`escalation:${alert.dedupeKey}`)

    // Phase 1: short transaction to ensure one PENDING escalation work order exists.
    const phase1 = await store.withTransaction(async tx => {
      const existingOrder = await tx.getWorkOrderByIdempotencyKey(workOrderIdemKey)
      if (existingOrder) {
        if (existingOrder.status === 'COMPLETED' || existingOrder.status === 'FAILED') {
          const updatedAlert = await tx.updateAlertEscalation({
            alertId: alert.alertId,
            escalationWorkOrderId: existingOrder.workOrderId,
            escalationStatus: existingOrder.status,
            receiptId: existingOrder.status === 'COMPLETED' ? existingOrder.receiptId : null,
            at: now().toISOString(),
          })
          return {
            done: true as const,
            status: existingOrder.status,
            alert: updatedAlert ?? alert,
          }
        }
        return { done: false as const, order: existingOrder }
      }

      const order = await tx.insertEscalationWorkOrder({
        workOrderId: randomUUID(),
        grievanceId: grievance.grievanceId,
        dispatchChannel,
        idempotencyKey: workOrderIdemKey,
        at: now().toISOString(),
      })
      return { done: false as const, order }
    })

    if (phase1.done) {
      return { status: phase1.status, alert: phase1.alert }
    }

    // Phase 2: simulated internal escalation dispatch outside any DB transaction (N12).
    const dispatchResult = await dispatchAdapter.dispatch({
      workOrderId: phase1.order.workOrderId,
      grievanceId: grievance.grievanceId,
      action: 'ESCALATION',
      dispatchChannel,
    })

    // Phase 3: persist outcome, notification, event, and audit atomically.
    const phase3 = await store.withTransaction(async tx => {
      const at = now().toISOString()
      const finalStatus = dispatchResult.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED'
      const receipt =
        dispatchResult.status === 'COMPLETED'
          ? { receiptId: dispatchResult.receiptId, outcome: dispatchResult.outcome, at: dispatchResult.at }
          : null

      const updatedOrder = await tx.updateEscalationWorkOrderStatus({
        workOrderId: phase1.order.workOrderId,
        status: finalStatus,
        receipt,
        at,
      })

      const effectiveOrder = updatedOrder ?? (await tx.getWorkOrderByIdempotencyKey(workOrderIdemKey))
      const resolvedStatus = effectiveOrder?.status === 'COMPLETED' ? ('COMPLETED' as const) : ('FAILED' as const)
      const resolvedReceiptId = effectiveOrder?.receiptId ?? null

      const updatedAlert = await tx.updateAlertEscalation({
        alertId: alert.alertId,
        escalationWorkOrderId: effectiveOrder?.workOrderId ?? phase1.order.workOrderId,
        escalationStatus: resolvedStatus,
        receiptId: resolvedReceiptId,
        at,
      })

      // Only emit event, notification, and audit when this worker actually finalized the PENDING order.
      if (!updatedOrder) {
        return { status: resolvedStatus, alert: updatedAlert ?? alert }
      }

      if (resolvedStatus === 'COMPLETED') {
        const eventId = randomUUID()
        await tx.insertGrievanceEvent({
          eventId,
          grievanceId: grievance.grievanceId,
          actorKind: 'system',
          actorId: AI_SYSTEM_ACTOR.actorId,
          previous: grievance.status,
          status: grievance.status,
          reason: `SLA escalation (${alert.kind})`,
          at,
        })
        await tx.insertNotificationIfNew({
          notificationId: randomUUID(),
          citizenId: grievance.citizenId,
          grievanceId: grievance.grievanceId,
          eventId,
          key: 'grievance.escalated',
          dedupeKey: `grievance.escalated:${alert.dedupeKey}`,
          createdAt: at,
        })
      }

      await tx.insertAuditLog({
        eventId: randomUUID(),
        requestId,
        runId: null,
        targetId: grievance.grievanceId,
        actor: 'AI_SYSTEM',
        actorId: AI_SYSTEM_ACTOR.actorId,
        action: 'sla.escalation.dispatch',
        model: null,
        tool: 'create_escalation',
        // Explicit null: heuristic score is NOT a calibrated probability (N03).
        confidence: null,
        policyVersion: grievance.policyVersion,
        reason: null,
        decisionSummary: sanitizeAuditSummary(
          resolvedStatus === 'COMPLETED'
            ? `Simulated ESCALATION dispatch completed for ${alert.kind} alert (${alert.dedupeKey}); heuristic estimate not calibrated`
            : `Simulated ESCALATION dispatch failed for ${alert.kind} alert (${alert.dedupeKey})`,
        ),
        outcome: resolvedStatus === 'COMPLETED' ? 'SUCCEEDED' : 'FAILED',
        at,
      })

      return { status: resolvedStatus, alert: updatedAlert ?? alert }
    })

    return phase3
  }

  async function evaluateGrievanceInternal(
    grievance: MonitoredGrievance,
    nowIso: string,
    thresholds: SlaThresholds,
  ): Promise<GrievanceSlaEvaluation> {
    const nowMs = Date.parse(nowIso)
    const sinceIso = new Date(nowMs - thresholds.recurrenceWindowDays * MS_PER_DAY).toISOString()

    const [currentPolicy, historicalSamples, distinctRecurringIncidents] = await Promise.all([
      grievance.categoryId ? policies.getCategoryById(grievance.categoryId) : Promise.resolve(null),
      store.listHistoricalCompletions(grievance.categoryId),
      store.countDistinctRecurringIncidents({
        categoryId: grievance.categoryId,
        broadLocation: grievance.broadLocation,
        sinceIso,
        untilIso: nowIso,
      }),
    ])

    return evaluateSlaRisk({
      grievance,
      currentPolicy,
      historicalSamples,
      distinctRecurringIncidents,
      nowIso,
      thresholds,
    })
  }

  async function persistPlannedAlert(
    grievance: MonitoredGrievance,
    planned: PlannedAlert,
    requestId: string,
    at: string,
  ): Promise<{ readonly created: boolean; readonly alert: StoredSlaAlert }> {
    return store.withTransaction(async tx => {
      const outcome = await tx.insertAlertIfNew({
        alertId: randomUUID(),
        grievanceId: grievance.grievanceId,
        kind: planned.kind,
        status: 'OPEN',
        severity: planned.severity,
        heuristicScore: planned.heuristicScore,
        riskFactors: planned.riskFactors,
        dedupeKey: planned.dedupeKey,
        escalationStatus: planned.shouldEscalate ? 'PENDING' : 'NOT_REQUIRED',
        at,
      })

      if (outcome.created) {
        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId,
          runId: null,
          targetId: grievance.grievanceId,
          actor: 'AI_SYSTEM',
          actorId: AI_SYSTEM_ACTOR.actorId,
          action: 'sla.alert.create',
          model: null,
          tool: 'calculate_sla_risk',
          confidence: null,
          policyVersion: grievance.policyVersion,
          reason: null,
          decisionSummary: sanitizeAuditSummary(
            `Created ${planned.kind} alert (${planned.riskFactors.basis}); heuristic estimate not calibrated`,
          ),
          outcome: 'REVIEW',
          at,
        })
      }

      return outcome
    })
  }

  return {
    getThresholds(): SlaThresholds {
      return { ...baseThresholds }
    },

    evaluatePriority(input: HolisticPriorityInput) {
      return calculateHolisticPriority(input)
    },

    async evaluateGrievanceSla(
      grievanceId: string,
      options?: { readonly thresholds?: Partial<SlaThresholds> },
    ): Promise<GrievanceSlaEvaluation> {
      const grievance = await store.getMonitoredGrievance(grievanceId)
      if (!grievance) {
        throw new DomainError('NOT_FOUND', 'Grievance not found')
      }
      const thresholds = options?.thresholds
        ? resolveSlaThresholds({ ...baseThresholds, ...options.thresholds })
        : baseThresholds
      return evaluateGrievanceInternal(grievance, now().toISOString(), thresholds)
    },

    async overridePriority(
      caller: HumanCaller,
      grievanceId: string,
      input: {
        readonly priority: GrievancePriority
        readonly reason: string
        readonly expectedVersion: number
        readonly idempotencyKey: string
      },
    ): Promise<{ readonly grievanceId: string; readonly priority: GrievancePriority; readonly version: number }> {
      assertStaffCaller(caller)
      const trimmedReason = input.reason.trim()
      if (!trimmedReason) {
        throw new DomainError('VALIDATION', 'Override reason is required')
      }
      const callerId = caller.principal.profile.userId
      const scope = `sla_priority_override:${grievanceId}`
      const requestHash = hashRequestPayload({
        priority: input.priority,
        reason: trimmedReason,
        expectedVersion: input.expectedVersion,
      })

      return store.withTransaction(async tx => {
        const grievance = await tx.getGrievanceForUpdate(grievanceId)
        if (!grievance) throw new DomainError('NOT_FOUND', 'Grievance not found')
        if (
          !canAccessGrievance(caller.principal, {
            citizenId: grievance.citizenId,
            departmentId: grievance.departmentId,
            identityHiding: grievance.identityHiding,
          })
        ) {
          throw new DomainError('FORBIDDEN', 'Not authorized to override priority for this grievance')
        }

        const existingIdem = await tx.getIdempotency(scope, callerId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return existingIdem.responseBody as { grievanceId: string; priority: GrievancePriority; version: number }
        }

        if (grievance.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale grievance version')
        }

        const at = now().toISOString()
        const updated = await tx.updateGrievancePriorityVersioned({
          grievanceId,
          expectedVersion: grievance.version,
          priority: input.priority,
          updatedAt: at,
        })
        if (!updated) {
          throw new DomainError('CONFLICT', 'Concurrent grievance update conflict')
        }

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId: caller.requestId,
          runId: null,
          targetId: grievanceId,
          actor: caller.principal.profile.role,
          actorId: callerId,
          action: 'sla.priority.override',
          model: null,
          tool: null,
          confidence: null,
          policyVersion: updated.policyVersion,
          reason: null,
          decisionSummary: sanitizeAuditSummary(
            `Priority overridden ${grievance.priority} -> ${input.priority}: ${trimmedReason}`,
          ),
          outcome: 'SUCCEEDED',
          at,
        })

        const result = {
          grievanceId: updated.grievanceId,
          priority: updated.priority,
          version: updated.version,
        }
        await tx.saveIdempotency({
          scope,
          callerId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: result,
        })
        return result
      })
    },

    async scanOnce(options?: {
      readonly requestId?: string
      readonly thresholds?: Partial<SlaThresholds>
    }): Promise<SlaScanResult> {
      const startedAt = now().toISOString()
      const requestId = options?.requestId ?? randomUUID()
      const thresholds = options?.thresholds
        ? resolveSlaThresholds({ ...baseThresholds, ...options.thresholds })
        : baseThresholds

      const lockOutcome = await store.withAdvisoryLock(lockKey, async () => {
        const activeGrievances = await store.listActiveMonitoredGrievances(thresholds.maxCasesPerScan)
        let createdAlertCount = 0
        let deduplicatedAlertCount = 0
        let escalationCompletedCount = 0
        let escalationFailedCount = 0
        const createdAlerts: SlaAlert[] = []

        for (const grievance of activeGrievances) {
          const scanAt = now().toISOString()
          const evaluation = await evaluateGrievanceInternal(grievance, scanAt, thresholds)
          if (evaluation.monitoringStopped || evaluation.alerts.length === 0) continue

          const dept = grievance.departmentId
            ? await policies.getDepartmentById(grievance.departmentId)
            : null
          const dispatchChannel = dept?.contactChannel ?? 'internal_mock_dispatch'

          for (const planned of evaluation.alerts) {
            const persisted = await persistPlannedAlert(grievance, planned, requestId, scanAt)
            let alert = persisted.alert

            if (persisted.created) {
              createdAlertCount++
            } else {
              deduplicatedAlertCount++
            }

            // Dispatch escalation when newly created or resuming a PENDING order after crash/restart.
            // Terminal FAILED orders remain visible for human review/explicit retry instead of looping.
            if (planned.shouldEscalate && alert.escalationStatus === 'PENDING') {
              const escalated = await dispatchEscalationForAlert({
                alert,
                grievance,
                requestId,
                dispatchChannel,
              })
              alert = escalated.alert
              if (escalated.status === 'COMPLETED') escalationCompletedCount++
              else escalationFailedCount++
            }

            if (persisted.created) {
              createdAlerts.push(toSlaAlertDto(alert))
            }
          }
        }

        return {
          scannedCount: activeGrievances.length,
          createdAlertCount,
          deduplicatedAlertCount,
          escalationCompletedCount,
          escalationFailedCount,
          createdAlerts,
        }
      })

      const finishedAt = now().toISOString()
      if (!lockOutcome.acquired) {
        return {
          skipped: true,
          skipReason: 'LOCK_HELD',
          scannedCount: 0,
          createdAlertCount: 0,
          deduplicatedAlertCount: 0,
          escalationCompletedCount: 0,
          escalationFailedCount: 0,
          createdAlerts: [],
          startedAt,
          finishedAt,
        }
      }

      return {
        skipped: false,
        skipReason: null,
        ...lockOutcome.result,
        startedAt,
        finishedAt,
      }
    },

    async listAlerts(
      caller: HumanCaller,
      input: { readonly cursor?: string | undefined; readonly limit: number },
    ): Promise<{ readonly items: SlaAlert[]; readonly nextCursor: string | null }> {
      assertStaffCaller(caller)
      const limit = Math.max(1, Math.min(MAX_LIST_LIMIT, Math.floor(input.limit)))
      const decoded = input.cursor ? decodeTimeCursor(input.cursor) : null
      if (input.cursor && !decoded) {
        throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      }

      if (caller.principal.profile.role === 'admin') {
        const page = await store.listAlerts({ cursor: decoded, limit })
        return {
          items: page.items.map(toSlaAlertDto),
          nextCursor: page.nextCursor,
        }
      }

      // Filter strictly for department / central-review officers without leaking cross-dept alerts.
      const collected: StoredSlaAlert[] = []
      let scanCursor = decoded
      let moreAvailable = true
      let lastScanned: StoredSlaAlert | null = null

      while (collected.length < limit && moreAvailable) {
        const batch = await store.listAlerts({ cursor: scanCursor, limit: Math.min(MAX_LIST_LIMIT, limit * 2) })
        if (batch.items.length === 0) {
          moreAvailable = false
          break
        }
        for (const item of batch.items) {
          lastScanned = item
          if (canAccessAlert(caller.principal, item)) {
            collected.push(item)
            if (collected.length >= limit) break
          }
        }
        if (collected.length >= limit) {
          moreAvailable =
            batch.nextCursor !== null ||
            (lastScanned !== null && batch.items[batch.items.length - 1]?.alertId !== lastScanned.alertId)
          break
        }
        if (!batch.nextCursor) {
          moreAvailable = false
          break
        }
        scanCursor = decodeTimeCursor(batch.nextCursor)
        if (!scanCursor) {
          moreAvailable = false
          break
        }
      }

      const last = collected[collected.length - 1]
      return {
        items: collected.map(toSlaAlertDto),
        nextCursor: moreAvailable && last ? encodeTimeCursor(last.createdAt, last.alertId) : null,
      }
    },

    async acknowledgeAlert(
      caller: HumanCaller,
      alertId: string,
      input: {
        readonly expectedVersion: number
        readonly idempotencyKey: string
      },
    ): Promise<SlaAlert> {
      assertStaffCaller(caller)
      const callerId = caller.principal.profile.userId
      const scope = `sla_alert_ack:${alertId}`
      const requestHash = hashRequestPayload({ expectedVersion: input.expectedVersion })

      return store.withTransaction(async tx => {
        const current = await tx.getAlertForUpdate(alertId)
        if (!current) throw new DomainError('NOT_FOUND', 'SLA alert not found')
        if (!canAccessAlert(caller.principal, current)) {
          throw new DomainError('FORBIDDEN', 'Not authorized to acknowledge this SLA alert')
        }

        const existingIdem = await tx.getIdempotency(scope, callerId, input.idempotencyKey)
        if (existingIdem) {
          if (existingIdem.requestHash !== requestHash) {
            throw new DomainError('CONFLICT', 'Idempotency key reused with different payload')
          }
          return slaAlertSchema.parse(existingIdem.responseBody)
        }

        if (current.version !== input.expectedVersion) {
          throw new DomainError('CONFLICT', 'Stale SLA alert version')
        }
        if (current.status === 'ACKNOWLEDGED') {
          throw new DomainError('CONFLICT', 'SLA alert is already acknowledged')
        }

        const at = now().toISOString()
        const updated = await tx.acknowledgeAlertVersioned({
          alertId,
          expectedVersion: current.version,
          acknowledgedBy: callerId,
          acknowledgedAt: at,
        })
        if (!updated) {
          throw new DomainError('CONFLICT', 'Concurrent SLA alert update conflict')
        }

        await tx.insertAuditLog({
          eventId: randomUUID(),
          requestId: caller.requestId,
          runId: null,
          targetId: updated.grievanceId,
          actor: caller.principal.profile.role,
          actorId: callerId,
          action: 'sla.alert.acknowledge',
          model: null,
          tool: null,
          confidence: null,
          policyVersion: null,
          reason: null,
          decisionSummary: sanitizeAuditSummary(`Acknowledged ${updated.kind} SLA alert ${updated.alertId}`),
          outcome: 'SUCCEEDED',
          at,
        })

        const dto = toSlaAlertDto(updated)
        await tx.saveIdempotency({
          scope,
          callerId,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          statusCode: 200,
          responseBody: dto,
        })
        return dto
      })
    },
  }
}

export type SlaService = ReturnType<typeof createSlaService>
