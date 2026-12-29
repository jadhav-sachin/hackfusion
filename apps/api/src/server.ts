import { createClient } from '@supabase/supabase-js'
import { createFallbackIntakeExtractor, createGeminiIntakeExtractor } from './ai/intake/index.js'
import { createClients } from './ai/providers/clients.js'
import { createAuthService, createPgProfileRepository, createSupabaseAuthGateway } from './modules/auth/index.js'
import { createSimulatedDispatchAdapter } from './modules/dispatch/index.js'
import { createGrievanceService, createPgGrievanceStore } from './modules/grievances/index.js'
import { createIntakeService, createPgConversationStore } from './modules/intake/index.js'
import { createPgPolicyRepository } from './modules/policy/index.js'
import { createApp } from './app.js'
import { createTracing } from './ai/tracing/index.js'
import { loadSettings } from './config/env.js'
import { connectDatabase } from './lib/database.js'

function start() {
  const settings = loadSettings()
  const database = connectDatabase(settings)
  const tracing = createTracing(settings)
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, AUTH_RECOVERY_EMAIL: email } = settings
  const auth = url && key && database ? createAuthService({
    supabaseUrl: url, webOrigin: settings.WEB_ORIGIN, profiles: createPgProfileRepository(database.pool),
    allowedRecoveryEmails: new Set(email ? [email] : []),
    gateway: createSupabaseAuthGateway(() => createClient(url, key, { auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    } }), url, key),
  }) : undefined
  if (!auth) {
    console.warn('Auth routes disabled: configure DATABASE_URL, SUPABASE_URL, and SUPABASE_ANON_KEY.')
  }
  const domain = auth && database ? (() => {
    const policies = createPgPolicyRepository(database.pool)
    const store = createPgGrievanceStore(database.pool)
    const dispatchAdapter = createSimulatedDispatchAdapter()
    const grievances = createGrievanceService({ store, policies, dispatchAdapter })
    const clients = createClients(settings)
    const extractor = clients.gemini
      ? createGeminiIntakeExtractor(clients.gemini, settings.GEMINI_MODEL)
      : settings.NODE_ENV === 'production'
        ? undefined
        : (() => {
            console.warn('GEMINI_API_KEY not configured; using deterministic development intake fallback extractor.')
            return createFallbackIntakeExtractor()
          })()
    const intake = extractor
      ? createIntakeService({
          store: createPgConversationStore(database.pool),
          policies,
          grievances,
          extractor,
          onExtractorFallback: ({ requestId, reason }) => {
            console.warn('Intake extractor fallback triggered', { requestId, reason })
          },
        })
      : undefined
    return { policies, grievances, intake }
  })() : undefined
  const app = createApp({ database, tracing, auth, domain })
  const host = settings.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
  const server = app.listen(settings.PORT, host, error => {
    if (error) {
      console.error('API listener failed')
      process.exitCode = 1
      return
    }
    console.info('API listening on port', settings.PORT)
  })
  function shutdown() {
    const timer = setTimeout(() => {
      console.warn('Forced API shutdown after timeout')
      process.exit(1)
    }, 10_000)
    timer.unref()
    server.close(() => {
      void Promise.allSettled([database?.close(), tracing?.shutdown()]).finally(() => clearTimeout(timer))
    })
    server.closeAllConnections?.()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

try {
  start()
} catch (error) {
  const message = error instanceof Error ? error.message : ''
  console.error(/^Invalid configuration: [A-Z_, ]+$/.test(message) ? message : 'API configuration failed')
  process.exitCode = 1
}
