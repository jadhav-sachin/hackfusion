import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, language, routes } from '@nivaran/contracts'
import { dictionaries } from '../../apps/web/src/lib/locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222'
const GRIEVANCE_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '44444444-4444-4444-8444-444444444444'

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

test('unauthenticated protected routes redirect to sign-in with returnTo and recover password works', async ({ page }) => {
  await page.goto('/citizen/new')
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  await expect(page.getByRole('navigation', { name: dictionaries.en.authModeLabel }).getByRole('link', { name: dictionaries.en.signIn })).toHaveAttribute('aria-current', 'page')

  await page.route(routes.recover.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.recover.response.parse({ data: { accepted: true } }),
    })
  })
  await page.getByRole('link', { name: dictionaries.en.forgotLink }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByRole('button', { name: dictionaries.en.forgotTitle }).click()
  await expect(page.getByRole('status')).toHaveText(dictionaries.en.recoverSent)
})

test('citizen sign-up, sign-in, text intake, stale conflict, confirm receipt, role guard and sign-out', async ({ page }) => {
  const token = 'test-citizen-token'
  const expiresAt = futureExpiresAt()
  const session = { profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null }, expiresAt }

  let confirmCalls = 0
  let currentDraftVersion = 1

  await page.route(routes.signUp.path, async route => {
    await route.fulfill({
      status: 202,
      json: routes.signUp.response.parse({
        data: { confirmationRequired: true, session: null, accessToken: null, refreshToken: null },
      }),
    })
  })

  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session, accessToken: token, refreshToken: 'refresh-1' },
      }),
    })
  })

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.authSession.response.parse({ data: session }),
    })
  })

  await page.route(routes.signOut.path, async route => {
    await route.fulfill({ status: 204 })
  })

  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
    })
  })

  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.categories.response.parse({
        data: [{
          categoryId: 'CAT-01',
          category: 'Water Supply',
          subcategory: 'Pipe Leak',
          responsibleDepartmentId: 'DEPT-01',
          defaultAssignee: 'Water Desk',
          slaDays: 3,
          defaultPriority: 'HIGH',
          sensitive: false,
          identityHiding: false,
          autoResolutionAllowed: true,
          policyNote: 'Routine confirmation required',
          policyVersion: 'a'.repeat(64),
        }],
        meta: { nextCursor: null },
      }),
    })
  })

  await page.route(routes.conversations.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    currentDraftVersion = 2
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please confirm the broad locality and urgency.',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: null,
            urgency: null,
          },
          draftVersion: 2,
          missingFields: ['location', 'urgency'],
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversation.response.parse({
        data: {
          conversationId: CONVERSATION_ID,
          language: 'en',
          status: 'OPEN',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          draftVersion: currentDraftVersion,
          missingFields: [],
          messages: [
            {
              messageId: randomUUID(),
              role: 'citizen',
              source: 'text',
              content: 'Water pipe leaking near the park',
              createdAt: new Date().toISOString(),
            },
            {
              messageId: randomUUID(),
              role: 'assistant',
              source: 'assistant',
              content: 'Please confirm the broad locality and urgency.',
              createdAt: new Date().toISOString(),
            },
          ],
          submission: null,
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/draft`, async route => {
    currentDraftVersion = 3
    await route.fulfill({
      status: 200,
      json: routes.editDraft.response.parse({
        data: {
          reply: 'Draft updated.',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          draftVersion: 3,
          missingFields: [],
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/confirm`, async route => {
    confirmCalls++
    if (confirmCalls === 1) {
      await route.fulfill({
        status: 409,
        json: errorEnvelope.parse({
          error: { code: 'CONFLICT', message: 'Stale draft version', requestId: randomUUID() },
        }),
      })
      return
    }
    await route.fulfill({
      status: 202,
      json: routes.confirm.response.parse({
        data: { grievanceId: GRIEVANCE_ID, reference: 'GRV-2026-0042', runId: RUN_ID },
      }),
    })
  })

  // Sign up
  await page.goto('/sign-up')
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signUp }).click()
  await expect(page.getByRole('status')).toHaveText(dictionaries.en.signUpConfirmRequired)

  // Sign in -> /citizen (via unified mode switcher tab)
  await page.getByRole('navigation', { name: dictionaries.en.authModeLabel }).getByRole('link', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.citizenHomeTitle)

  // Navigate to new grievance intake (global + New Grievance button in header)
  await page.getByRole('link', { name: dictionaries.en.navNewGrievance }).click()
  await expect(page).toHaveURL(/\/citizen\/new$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.intakeStartHeading)
  await expect(page.locator('#draft-location')).toHaveCount(0)

  // Send text message -> auto-creates conversation, shows progressive read-only summary (no draft version shown)
  await page.getByLabel(dictionaries.en.messageLabel).fill('Water pipe leaking near the park')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please confirm the broad locality and urgency.')).toBeVisible()
  await expect(page.getByRole('heading', { name: dictionaries.en.reviewGrievanceHeading })).toBeVisible()
  await expect(page.getByText(dictionaries.en.draftVersionLabel)).toHaveCount(0)

  // Edit draft -> Confirm disabled while dirty until saved (version 3)
  await page.getByRole('button', { name: dictionaries.en.editDetails }).first().click()
  await page.getByLabel(dictionaries.en.fieldLocation).fill('Shivaji Nagar')
  await page.getByLabel(dictionaries.en.fieldUrgency).selectOption('HIGH')
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeDisabled()
  await expect(page.getByText(dictionaries.en.saveDraftFirst)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.saveDraft }).click()
  expect(currentDraftVersion).toBe(3)
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeEnabled()

  // First confirm -> 409 stale conflict triggers GET reload and honest message
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errConflictReloaded)

  // Second confirm -> 202 honest receipt displayed (no internal correlation runId exposed as live run)
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.receiptTitle)
  await expect(page.getByText('GRV-2026-0042')).toBeVisible()
  await expect(page.getByText(RUN_ID)).toHaveCount(0)

  // Role guard: citizen visiting /officer sees forbidden
  await page.goto('/officer')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.forbiddenTitle)

  // Sign out via ProfileMenu clears session
  await page.getByRole('button', { name: dictionaries.en.profileMenuLabel }).click()
  await page.getByRole('menuitem', { name: dictionaries.en.signOut }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
})

test('citizen intake is localized in en, hi, mr and passes axe accessibility at mobile and desktop', async ({ page }) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
  }, token)

  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/citizen/new')
    for (const locale of language.options) {
      await page.getByLabel(dictionaries[locale === 'en' ? 'en' : locale].language).or(page.locator('.picker select')).selectOption(locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries[locale].intakeStartHeading)
      await expect(page.locator('body')).not.toContainText(/undefined|NaN|TODO|\[object Object\]|\uFFFD/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations.map(v => v.id)).toEqual([])
    }
  }
})

test('voice input edits transcript before send, never auto-submits, and preserves typed text on permission denial', async ({ page }) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  let capturedSource: string | null = null
  let capturedText: string | null = null

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
    class FakeSpeechRecognition {
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      private static calls = 0
      start() {
        FakeSpeechRecognition.calls++
        if (FakeSpeechRecognition.calls === 1) {
          setTimeout(() => {
            this.onerror?.({ error: 'not-allowed' })
            this.onend?.()
          }, 10)
        } else {
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: [{ isFinal: true, 0: { transcript: 'पाइप फुटला आहे' } }],
            })
            this.onend?.()
          }, 10)
        }
      }
      stop() { this.onend?.() }
      abort() { this.onend?.() }
    }
    ;(window as unknown as Record<string, unknown>).SpeechRecognition = FakeSpeechRecognition
  }, token)

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({ status: 200, json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }) })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    const body = route.request().postDataJSON() as { source: string; text: string }
    capturedSource = body.source
    capturedText = body.text
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please add location.',
          draft: { description: body.text, categoryId: null, location: null, urgency: null },
          draftVersion: 2,
          missingFields: ['location', 'urgency'],
        },
      }),
    })
  })

  await page.goto('/citizen/new')
  const textarea = page.getByLabel(dictionaries.en.messageLabel)
  await textarea.fill('Existing note')

  // First voice attempt denied -> preserves existing typed text and enables retry
  await page.getByRole('button', { name: dictionaries.en.voiceStart }).click()
  await expect(page.getByRole('alert')).toHaveText(dictionaries.en.voiceDenied)
  await expect(textarea).toHaveValue('Existing note')

  // Retry succeeds -> appends transcript, marks source as transcript, does NOT auto-submit
  await page.getByRole('button', { name: dictionaries.en.voiceRetry }).click()
  await expect(page.getByText(dictionaries.en.voiceReadyEdit)).toBeVisible()
  expect(capturedSource).toBeNull()
  await expect(textarea).toHaveValue('Existing note पाइप फुटला आहे')

  // User edits transcript, then explicitly sends
  await textarea.fill('Existing note पाइप फुटला आहे (Shivaji Nagar)')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please add location.')).toBeVisible()
  expect(capturedSource).toBe('transcript')
  expect(capturedText).toBe('Existing note पाइप फुटला आहे (Shivaji Nagar)')
})

test('D2: returnTo normalizes paths, blocks traversal/cross-origin/wrong-role targets, and preserves query & fragment', async ({ page }) => {
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session, accessToken: 'test-token', refreshToken: 'refresh-1' },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })

  for (const unsafe of ['/citizen/../admin', '//evil.example/citizen', 'https://evil.example/citizen', '/officer', '/citizen\\@evil.example']) {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(unsafe)}`)
    await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
    await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
    await page.getByRole('button', { name: dictionaries.en.signIn }).click()
    await expect(page).toHaveURL(/\/citizen$/)
    await page.evaluate(() => sessionStorage.clear())
  }

  await page.goto(`/sign-in?returnTo=${encodeURIComponent('/citizen/./new?step=1#draft')}`)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen\/new\?step=1#draft$/)
})

test('S02: unified auth panel handles deep links, mode switch, Back, password reset, zero side art, locales, zoom, and axe', async ({ page }, info) => {
  const streetRequests: string[] = []
  page.on('request', req => {
    if (req.url().includes('street')) streetRequests.push(req.url())
  })

  // Direct /sign-in deep link with returnTo at 360px
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/sign-in?returnTo=%2Fcitizen%2Fnew')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.locator('#signup-lang')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(streetRequests).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-360.png'), fullPage: true })

  // Invalid submit focuses email field & shows alert
  await page.locator('form button[type="submit"]').click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errValidation)
  await expect(page.getByLabel(dictionaries.en.emailLabel)).toBeFocused()
  await page.screenshot({ path: info.outputPath('signin-error-en-360.png'), fullPage: true })

  // Password visibility toggle & mode switch clears password and error, preserves ?returnTo=
  const signInPwd = page.locator('#signin-password')
  await signInPwd.fill('TemporaryPass1')
  await expect(signInPwd).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: dictionaries.en.showPassword }).click()
  await expect(signInPwd).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: dictionaries.en.hidePassword }).click()
  await expect(signInPwd).toHaveAttribute('type', 'password')

  const modeNav = page.getByRole('navigation', { name: dictionaries.en.authModeLabel })
  await modeNav.getByRole('link', { name: dictionaries.en.signUp }).click()
  await expect(page).toHaveURL(/\/sign-up\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(modeNav.getByRole('link', { name: dictionaries.en.signUp })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#signin-password')).toHaveCount(0)
  await expect(page.locator('#signup-password')).toHaveValue('')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText(dictionaries.en.passwordHint)).toBeVisible()
  await expect(page.locator('#signup-lang')).toBeVisible()

  // Browser Back returns to /sign-in with returnTo preserved
  await page.locator('#signup-password').fill('AnotherPass2')
  await page.goBack()
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(modeNav.getByRole('link', { name: dictionaries.en.signIn })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#signin-password')).toHaveValue('')

  // Direct /sign-up desktop (1440px) — zero street downloads, passes axe
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-up')
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  expect(streetRequests).toEqual([])
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signup-en-1440.png'), fullPage: true })

  // Desktop /sign-in (1440px) & tablet (768px) — zero street downloads
  await page.goto('/sign-in')
  expect(streetRequests).toEqual([])
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-1440.png'), fullPage: true })

  await page.setViewportSize({ width: 768, height: 900 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-768.png'), fullPage: true })

  // Hindi at 360px
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('combobox').selectOption('hi')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.hi.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-hi-360.png'), fullPage: true })

  // Marathi at 320px
  await page.setViewportSize({ width: 320, height: 800 })
  await page.getByRole('combobox').selectOption('mr')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-mr-320.png'), fullPage: true })

  // Marathi 200% zoom reflow
  await page.setViewportSize({ width: 720, height: 600 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('signin-mr-200pct.png'), fullPage: true })

  // Forgot-password shares centered panel with no footer or street image
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/forgot-password')
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.forgotTitle)
  expect(streetRequests).toEqual([])
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('forgot-mr-360.png'), fullPage: true })
})

test('S03–S05: citizen dashboard, empty state, pagination, department labels, and intake pass axe across viewports and locales', async ({ page }, info) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  const secondGrievanceId = randomUUID()
  const thirdGrievanceId = randomUUID()
  let returnEmpty = true

  await page.addInitScript(t => { sessionStorage.setItem('nivaran.accessToken', t) }, token)
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.departments.response.parse({
        data: [
          { departmentId: 'DEPT-01', departmentName: 'Electrical Department' },
          { departmentId: 'DEPT-02', departmentName: 'Public Works Department' },
        ],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    const statusParam = url.searchParams.get('status')
    if (returnEmpty) {
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
      })
      return
    }
    if (cursor === 'page-2') {
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({
          data: [
            {
              grievanceId: thirdGrievanceId,
              reference: 'GRV-EXAMPLE-3',
              status: 'CLOSED',
              priority: 'LOW',
              categoryId: 'CAT-02',
              departmentId: 'DEPT-02',
              summary: 'Footpath tiles replaced near bus stop',
              submittedAt: new Date(Date.now() - 345_600_000).toISOString(),
              dueAt: null,
              version: 3,
            },
          ],
          meta: { nextCursor: null },
        }),
      })
      return
    }
    const items = [
      {
        grievanceId: GRIEVANCE_ID,
        reference: 'GRV-EXAMPLE-1',
        status: 'RESOLVED' as const,
        priority: 'HIGH' as const,
        categoryId: 'CAT-01',
        departmentId: 'DEPT-01',
        summary: 'Streetlight outage outside school gate',
        submittedAt: new Date(Date.now() - 86_400_000).toISOString(),
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        version: 2,
      },
      {
        grievanceId: secondGrievanceId,
        reference: 'GRV-EXAMPLE-2',
        status: 'HUMAN_REVIEW' as const,
        priority: 'MEDIUM' as const,
        categoryId: null,
        departmentId: null,
        summary: 'Drain cover uneven near crossing',
        submittedAt: new Date(Date.now() - 172_800_000).toISOString(),
        dueAt: null,
        version: 1,
      },
    ]
    const filtered = statusParam ? items.filter(i => i.status === statusParam) : items
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({
        data: filtered,
        meta: { nextCursor: statusParam ? null : 'page-2' },
      }),
    })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }),
    })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please share the broad locality.',
          draft: { description: 'Streetlight out near school gate', categoryId: null, location: null, urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: ['location'],
        },
      }),
    })
  })

  // S03 empty state (no fake totals, no unbuilt notifications link)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen')
  await expect(page.getByRole('heading', { name: dictionaries.en.emptyCasesTitle })).toBeVisible()
  await expect(page.getByRole('link', { name: /notifications/i })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s03-empty-1440.png'), fullPage: true })

  // S03 populated across locales and viewports
  returnEmpty = false
  for (const [width, locale] of [[1440, 'en'], [360, 'en'], [1440, 'hi'], [360, 'mr'], [320, 'mr']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/citizen')
    await page.getByRole('combobox').first().selectOption(locale)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries[locale].citizenHomeTitle)
    await expect(page.getByRole('heading', { name: dictionaries[locale].pendingActionHeading })).toBeVisible()
    await expect(page.getByText('Electrical Department')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
    await page.screenshot({ path: info.outputPath(`citizen-s03-${locale}-${width}.png`), fullPage: true })
  }

  // S03 Hindi 200% zoom reflow
  await page.setViewportSize({ width: 720, height: 600 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  await page.getByRole('combobox').selectOption('hi')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('citizen-s03-hi-200pct.png'), fullPage: true })

  // S05 My grievances list: real Load more pagination, no inactive View details button, no fake Sort dropdown
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen/grievances')
  await page.getByRole('combobox').first().selectOption('en')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.trackTitle)
  await expect(page.getByText('GRV-EXAMPLE-1')).toBeVisible()
  await expect(page.getByRole('button', { name: /view details/i })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s05-en-1440.png'), fullPage: true })

  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByText('GRV-EXAMPLE-3')).toBeVisible()
  await expect(page.getByText('Public Works Department')).toBeVisible()

  // S05 deep-linked ?status=RESOLVED pre-filters
  await page.setViewportSize({ width: 360, height: 900 })
  await page.goto('/citizen/grievances?status=RESOLVED')
  await page.getByRole('combobox').first().selectOption('mr')
  await expect(page.getByText('GRV-EXAMPLE-1')).toBeVisible()
  await expect(page.getByText('GRV-EXAMPLE-2')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s05-mr-360.png'), fullPage: true })

  // S04 Active conversational intake with progressive summary & edit toggle
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen/new?input=text')
  await page.getByRole('combobox').first().selectOption('en')
  await expect(page.getByLabel(dictionaries.en.messageLabel)).toBeFocused()
  await expect(page.locator('#draft-location')).toHaveCount(0)
  await page.getByLabel(dictionaries.en.messageLabel).fill('Streetlight out near school gate')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please share the broad locality.')).toBeVisible()
  await expect(page.getByRole('heading', { name: dictionaries.en.reviewGrievanceHeading })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s04-en-1440.png'), fullPage: true })

  await page.setViewportSize({ width: 360, height: 900 })
  await page.getByRole('button', { name: dictionaries.en.editDetails }).first().click()
  await page.getByLabel(dictionaries.en.fieldLocation).fill('Station Road')
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('citizen-s04-dirty-en-360.png'), fullPage: true })

  await page.getByRole('combobox').first().selectOption('mr')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s04-mr-360.png'), fullPage: true })
})

test('C1 regressions: S05 abort/stale/URL filter sync, long-page sticky nav scroll, S04 409 reload retry & idempotency, S02 reset token cleanup', async ({ page }, info) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }

  // 1) S02: ResetPassword strips token_hash from URL and focuses missing tokenHash
  await page.goto('/reset-password?email=citizen%40example.org&token_hash=secret-token-value')
  await expect(page).toHaveURL(/\/reset-password\?email=citizen%40example\.org$/)
  await expect(page.locator('#reset-token')).toHaveValue('secret-token-value')
  await page.locator('#reset-token').fill('')
  await page.locator('#reset-password').fill('SafePassword123!')
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#reset-token')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#reset-token')).toBeFocused()

  // 2) S05: Long list sticky bottom nav top/middle/bottom normal-viewport screenshots + abort & filter sync
  const longItems = Array.from({ length: 12 }, (_, idx) => ({
    grievanceId: randomUUID(),
    reference: `GRV-LONG-${String(idx + 1).padStart(2, '0')}`,
    status: (idx % 3 === 0 ? 'RESOLVED' : idx % 3 === 1 ? 'IN_PROGRESS' : 'SUBMITTED') as 'RESOLVED' | 'IN_PROGRESS' | 'SUBMITTED',
    priority: 'MEDIUM' as const,
    categoryId: 'CAT-01',
    departmentId: 'DEPT-01',
    summary: `Civic maintenance report ${idx + 1} near public crossing`,
    submittedAt: new Date(Date.now() - (idx + 1) * 86_400_000).toISOString(),
    dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    version: 1,
  }))

  let failNextFiltered = false
  let delayCursor = true
  let releaseCursor!: () => void
  const cursorGate = new Promise<void>(resolve => { releaseCursor = resolve })
  const seenRequests: string[] = []

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
  }, token)
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.departments.response.parse({
        data: [{ departmentId: 'DEPT-01', departmentName: 'Public Works Department' }],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    const statusParam = url.searchParams.get('status')
    const searchParam = url.searchParams.get('search')
    seenRequests.push(url.search)

    if (searchParam === 'broken' && failNextFiltered) {
      failNextFiltered = false
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'db unavailable', requestId: randomUUID() },
        }),
      })
      return
    }
    if (cursor === 'page-2' && delayCursor) {
      await cursorGate
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
      })
      return
    }
    const filtered = longItems.filter(item =>
      (!statusParam || item.status === statusParam) &&
      (!searchParam || item.reference.includes(searchParam) || item.summary.includes(searchParam)),
    )
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({
        data: cursor === 'page-2' ? [longItems[0]!] : filtered,
        meta: { nextCursor: statusParam || searchParam || cursor === 'page-2' ? null : 'page-2' },
      }),
    })
  })

  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/citizen/grievances')
  await expect(page.getByText('GRV-LONG-01')).toBeVisible()
  await page.screenshot({ path: info.outputPath('s05-scroll-top-360.png') })

  const docHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.evaluate(y => window.scrollTo(0, y), Math.round(docHeight / 2))
  await page.waitForTimeout(100)
  await page.screenshot({ path: info.outputPath('s05-scroll-mid-360.png') })

  await page.evaluate(y => window.scrollTo(0, y), docHeight)
  await page.waitForTimeout(100)
  await page.screenshot({ path: info.outputPath('s05-scroll-bottom-360.png') })

  const bottomNavBox = await page.locator('.bottom-nav').boundingBox()
  expect(bottomNavBox).not.toBeNull()
  expect(Math.round((bottomNavBox?.y ?? 0) + (bottomNavBox?.height ?? 0))).toBeLessThanOrEqual(741)

  // Start Load more (delayed), then immediately change status filter via status tab -> URL syncs, loadMore button never stuck
  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByRole('button', { name: dictionaries.en.loadingMoreCases })).toBeVisible()
  await page.getByRole('tab', { name: dictionaries.en.status_RESOLVED }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances\?status=RESOLVED$/)
  releaseCursor()
  delayCursor = false
  await expect(page.getByText('GRV-LONG-01')).toBeVisible()
  await expect(page.getByText('GRV-LONG-02')).toHaveCount(0)

  // Clicking My cases link resets ?status= filter even on same pathname
  await page.locator('.bottom-nav').getByRole('link', { name: dictionaries.en.navMyCasesShort }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances$/)
  await expect(page.getByRole('tab', { name: dictionaries.en.allStatuses })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('GRV-LONG-02')).toBeVisible()
  await expect(page.getByRole('button', { name: dictionaries.en.loadMoreCases })).toBeEnabled()

  // Append deduplicates duplicate grievanceId
  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByRole('button', { name: dictionaries.en.loadMoreCases })).toHaveCount(0)
  await expect(page.getByText('GRV-LONG-01')).toHaveCount(1)

  // Failed filtered query clears stale rows and retries without stale cursor
  failNextFiltered = true
  await page.locator('#case-search').fill('broken')
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await expect(page.getByText('GRV-LONG-01')).toHaveCount(0)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('heading', { name: dictionaries.en.emptyFilteredTitle })).toBeVisible()
  expect(seenRequests.at(-1)).not.toContain('cursor=page-2')

  // 3) S04: 409 conflict with failed reload exposes retry button, network failure keeps same idempotencyKey
  let getConvCalls = 0
  let confirmAttempts = 0
  const confirmKeys: string[] = []

  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({ status: 200, json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }) })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}`, async route => {
    getConvCalls++
    if (getConvCalls === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'down', requestId: randomUUID() } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.conversation.response.parse({
        data: {
          conversationId: CONVERSATION_ID,
          language: 'en',
          status: 'OPEN',
          draft: { description: 'Water leak on main road', categoryId: null, location: 'Station Road', urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: [],
          messages: [],
          submission: null,
        },
      }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Review draft.',
          draft: { description: 'Water leak on main road', categoryId: null, location: 'Station Road', urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: [],
        },
      }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/confirm`, async route => {
    confirmAttempts++
    const body = route.request().postDataJSON() as { idempotencyKey: string }
    confirmKeys.push(body.idempotencyKey)
    if (confirmAttempts === 1) {
      await route.fulfill({
        status: 409,
        json: errorEnvelope.parse({ error: { code: 'CONFLICT', message: 'stale', requestId: randomUUID() } }),
      })
      return
    }
    if (confirmAttempts === 2) {
      await route.abort('timedout')
      return
    }
    await route.fulfill({
      status: 202,
      json: routes.confirm.response.parse({ data: { grievanceId: GRIEVANCE_ID, reference: 'GRV-RETRY-1', runId: RUN_ID } }),
    })
  })

  // Voice entry link focuses voice button after start without auto-starting mic
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.addInitScript(() => {
    let started = false
    ;(window as unknown as Record<string, unknown>).__micStarted = () => started
    class FakeSR {
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      start() { started = true }
      stop() { this.onend?.() }
      abort() { this.onend?.() }
    }
    ;(window as unknown as Record<string, unknown>).SpeechRecognition = FakeSR
  })
  await page.goto('/citizen/new?input=voice')
  await expect(page.getByRole('button', { name: dictionaries.en.voiceStart })).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { __micStarted: () => boolean }).__micStarted())).toBe(false)

  // Cancel voice clears recording cleanly without inserting text
  await page.getByRole('button', { name: dictionaries.en.voiceStart }).click()
  await expect(page.getByText(dictionaries.en.voiceRecording)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.voiceCancel }).click()
  await expect(page.getByText(dictionaries.en.voiceRecording)).toHaveCount(0)
  await expect(page.getByLabel(dictionaries.en.messageLabel)).toHaveValue('')

  // First confirm -> 409 + failed reload shows Retry button; click Retry reloads latest draft
  await page.getByLabel(dictionaries.en.messageLabel).fill('Water leak on main road')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errConflictReloadFailed)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('status')).toContainText(dictionaries.en.errConflictReloaded)

  // Second confirm -> network timeout preserves idempotencyKey; third confirm succeeds with same key
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errNetwork)
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByText('GRV-RETRY-1')).toBeVisible()
  expect(confirmKeys[1]).toBe(confirmKeys[2])
})

test('FIX04: auth fits desktop viewports without scrolling, renders compact errors with expandable ref, and passes mobile locales/axe', async ({ page }, info) => {
  const desktopViewports = [
    [1280, 720],
    [1366, 768],
    [1440, 900],
    [1536, 864],
    [1920, 1080],
  ] as const

  for (const route of ['/sign-in', '/sign-up', '/forgot-password', '/reset-password']) {
    for (const [width, height] of desktopViewports) {
      await page.setViewportSize({ width, height })
      await page.goto(route)
      await page.evaluate(() => document.fonts.ready)
      const dims = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      expect(dims.scrollHeight, `${route} ${width}x${height} scrollHeight`).toBeLessThanOrEqual(dims.innerHeight)
      expect(dims.scrollWidth, `${route} ${width}x${height} scrollWidth`).toBeLessThanOrEqual(dims.innerWidth)
      const headerBox = await page.locator('.site-header').boundingBox()
      expect(headerBox).not.toBeNull()
      expect(headerBox!.y).toBeGreaterThanOrEqual(0)
      const submitBox = await page.locator('form button[type="submit"]').boundingBox()
      expect(submitBox).not.toBeNull()
      expect(submitBox!.y + submitBox!.height).toBeLessThanOrEqual(height)
      if ((route === '/sign-in' || route === '/sign-up') && (width === 1280 || width === 1440)) {
        await page.screenshot({ path: info.outputPath(`fix04-${route.slice(1)}-${width}x${height}.png`) })
      }
    }
  }

  // Error presentation: compact alert with expandable support reference + mapped messages
  const reqId = randomUUID()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/sign-in')
  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 503,
      json: errorEnvelope.parse({
        error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Authentication service unavailable', requestId: reqId },
      }),
    })
  }, { times: 1 })
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText(dictionaries.en.errAuthUnavailable)
  await expect(page.locator('.ref-code')).toBeHidden()
  await alert.locator('summary').click()
  await expect(page.locator('.ref-code')).toHaveText(reqId)
  await page.screenshot({ path: info.outputPath('fix04-signin-error-1280x720.png') })

  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 403,
      json: errorEnvelope.parse({
        error: { code: 'FORBIDDEN', message: 'Email confirmation required', requestId: randomUUID() },
      }),
    })
  }, { times: 1 })
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(alert).toContainText(dictionaries.en.errEmailNotConfirmed)

  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 401,
      json: errorEnvelope.parse({
        error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password', requestId: randomUUID() },
      }),
    })
  }, { times: 1 })
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(alert).toContainText(dictionaries.en.errInvalidCredentials)

  // Mobile widths & locales (320, 360, 390, 768) + axe check
  for (const [width, locale] of [[320, 'mr'], [360, 'hi'], [390, 'en'], [768, 'en']] as const) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/sign-up')
    await page.getByRole('combobox').first().selectOption(locale)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
    if (width === 390 || width === 768) {
      await page.screenshot({ path: info.outputPath(`fix04-signup-${locale}-${width}.png`), fullPage: true })
    }
  }
})

test('FIX05: redesigned citizen header, ProfileMenu/AccountPanel, dashboard, 2-col My Grievances, read-only tracking, non-linear states, and receipt tracking', async ({ page }, info) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  const caseAId = GRIEVANCE_ID
  const caseBId = randomUUID()
  const missingId = randomUUID()

  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({ data: { session, accessToken: token, refreshToken: 'r1' } }),
    })
  })
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(routes.signOut.path, async route => {
    await route.fulfill({ status: 204 })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.departments.response.parse({
        data: [
          { departmentId: 'DEPT-01', departmentName: 'Electrical Department' },
          { departmentId: 'DEPT-02', departmentName: 'Water Supply Department' },
        ],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.categories.response.parse({
        data: [{
          categoryId: 'CAT-01',
          category: 'Streetlighting',
          subcategory: 'Outage',
          responsibleDepartmentId: 'DEPT-01',
          defaultAssignee: 'Electrical Desk',
          slaDays: 3,
          defaultPriority: 'HIGH',
          sensitive: false,
          identityHiding: false,
          autoResolutionAllowed: true,
          policyNote: 'Routine',
          policyVersion: 'a'.repeat(64),
        }],
        meta: { nextCursor: null },
      }),
    })
  })
  const cases = [
    {
      grievanceId: caseAId,
      reference: 'GRV-2026-1001',
      status: 'HUMAN_REVIEW' as const,
      priority: 'HIGH' as const,
      categoryId: 'CAT-01',
      departmentId: 'DEPT-01',
      summary: 'Streetlight outage outside school',
      submittedAt: '2026-12-28T09:10:00.000Z',
      dueAt: '2027-01-02T09:10:00.000Z',
      version: 2,
    },
    {
      grievanceId: caseBId,
      reference: 'GRV-2026-1002',
      status: 'ASSIGNED' as const,
      priority: 'MEDIUM' as const,
      categoryId: null,
      departmentId: 'DEPT-02',
      summary: 'Water supply pressure drop',
      submittedAt: '2026-12-27T08:00:00.000Z',
      dueAt: '2027-01-01T08:00:00.000Z',
      version: 1,
    },
  ]
  await page.route(`${routes.grievances.path}?*`, async route => {
    const url = new URL(route.request().url())
    const statusParam = url.searchParams.get('status')
    const data = statusParam ? cases.filter(c => c.status === statusParam) : cases
    await route.fulfill({ status: 200, json: routes.grievances.response.parse({ data, meta: { nextCursor: null } }) })
  })
  await page.route(`${routes.grievances.path}/${caseAId}`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievance.response.parse({
        data: {
          ...cases[0]!,
          description: 'Three poles near the school gate have been dark for two evenings.',
          location: 'Station Road, Nanded',
          assignee: 'Electrical Desk',
          resolutionVersion: null,
          resolution: null,
        },
      }),
    })
  })
  await page.route(`${routes.grievances.path}/${caseAId}/events*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.timeline.response.parse({
        data: [
          { eventId: randomUUID(), grievanceId: caseAId, previous: 'SUBMITTED', status: 'HUMAN_REVIEW', at: '2026-12-28T09:15:00.000Z' },
          { eventId: randomUUID(), grievanceId: caseAId, previous: null, status: 'SUBMITTED', at: '2026-12-28T09:10:00.000Z' },
        ],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.grievances.path}/${missingId}`, async route => {
    await route.fulfill({
      status: 404,
      json: errorEnvelope.parse({ error: { code: 'NOT_FOUND', message: 'Not found', requestId: randomUUID() } }),
    })
  })
  await page.route(`${routes.grievances.path}/${missingId}/events*`, async route => {
    await route.fulfill({
      status: 404,
      json: errorEnvelope.parse({ error: { code: 'NOT_FOUND', message: 'Not found', requestId: randomUUID() } }),
    })
  })

  // Sign in interactively -> ProfileMenu avatar derives initial from real email (no hardcoded name)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/sign-in')
  await page.getByLabel(dictionaries.en.emailLabel).fill('qa.citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen$/)

  // Compact header: no standalone Sign out button, no repeated footer, no hardcoded "Sachin"
  await expect(page.locator('header').getByRole('button', { name: dictionaries.en.signOut })).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Sachin')
  await expect(page.locator('.profile-avatar-initial')).toHaveText('Q')
  await expect(page.locator('.attention-card')).toContainText(dictionaries.en.reviewAttentionHeading)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('fix05-dashboard-1280x720.png'), fullPage: true })

  // ProfileMenu dropdown + Escape focus restoration + AccountPanel dialog
  const avatarBtn = page.getByRole('button', { name: dictionaries.en.profileMenuLabel })
  await avatarBtn.click()
  await expect(page.getByRole('menu')).toContainText('qa***@example.org')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(avatarBtn).toBeFocused()
  await avatarBtn.click()
  await page.getByRole('menuitem', { name: dictionaries.en.menuProfile }).click()
  await expect(page.getByRole('dialog')).toContainText(dictionaries.en.accountTitle)
  await page.screenshot({ path: info.outputPath('fix05-account-1280x720.png') })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // My Grievances: 2-col desktop grid, readable dates (28 Dec 2026), filter -> Track -> Back preserves filter
  await page.locator('.desktop-nav').getByRole('link', { name: dictionaries.en.navMyGrievances }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances$/)
  await expect(page.getByText('28 Dec 2026')).toBeVisible()
  await page.screenshot({ path: info.outputPath('fix05-grievances-1280x720.png'), fullPage: true })
  await page.getByRole('tab', { name: dictionaries.en.status_HUMAN_REVIEW }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances\?status=HUMAN_REVIEW$/)
  await page.getByRole('link', { name: dictionaries.en.trackGrievanceCta }).click()
  await expect(page).toHaveURL(new RegExp(`/citizen/grievances/${caseAId}`))
  await expect(page.locator('.tracking-branch-note')).toBeVisible()
  await expect(page.locator('.timeline-list')).toContainText(dictionaries.en.status_HUMAN_REVIEW)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('fix05-tracking-1280x720.png'), fullPage: true })

  await page.locator('.original-report-summary').click()
  await expect(page.getByText('Three poles near the school gate have been dark for two evenings.')).toBeVisible()

  await page.getByRole('link', { name: dictionaries.en.backToGrievances }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances\?status=HUMAN_REVIEW$/)

  // 404 safe missing record state
  await page.goto(`/citizen/grievances/${missingId}`)
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errNotFound)

  // Conversational intake start screen at 1366x768 & 390px mobile
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/citizen/new')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.intakeStartHeading)
  await expect(page.locator('#draft-description')).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('fix05-intake-start-1366x768.png'), fullPage: true })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/citizen')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('fix05-dashboard-390.png'), fullPage: true })
})
