import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, language, routes } from '@nivaran/contracts'
import { dictionaries } from '../../apps/web/src/lib/locale.js'

for (const width of [320, 360, 768, 1440]) {
  test('public shell at ' + width, async ({ page }, testInfo) => {
    const problems: string[] = []
    page.on('pageerror', e => problems.push(e.name))
    page.on('console', message => { if (message.type() === 'error') problems.push('console error') })
    page.on('response', response => { if (!response.ok() && response.status() !== 304) problems.push('HTTP ' + response.status()) })
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')

    const selector = page.getByRole('combobox')
    await selector.focus()
    await expect(selector).toBeFocused()

    for (const locale of language.options) {
      const strings = dictionaries[locale]
      await selector.selectOption(locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await page.reload()
      await expect(selector).toHaveValue(locale)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(strings.title)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(strings.titleAccent)
      await expect(page.locator('.connection-recovery')).toHaveCount(0)
      await expect(page.getByText(strings.privacy)).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/undefined|NaN|TODO|\[object Object\]|\uFFFD/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.images).every(img => img.complete && img.naturalWidth > 0))).toBe(true)

      // Exercise the user-controlled illustrative example walkthrough
      const stage = page.locator('.stage')
      await expect(stage).toContainText(strings.exampleStep1Label)
      await stage.getByRole('button', { name: strings.exampleNext }).click()
      await expect(stage).toContainText(strings.exampleStep2Label)
      await stage.getByRole('button', { name: strings.exampleNext }).click()
      await expect(stage).toContainText(strings.exampleStep3Label)
      await stage.getByRole('button', { name: strings.exampleReplay }).click()
      await expect(stage).toContainText(strings.exampleStep1Label)

      await page.screenshot({ path: testInfo.outputPath(locale + '-' + width + '.png'), fullPage: true })

      const secondFaq = page.locator('.faq-list summary').nth(1)
      await secondFaq.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText(strings.faqGovA)).toBeVisible()
      await page.keyboard.press('Space')
      await expect(page.getByText(strings.faqGovA)).toBeHidden()
    }
    expect(problems).toEqual([])
  })
}

test('localized accessibility and reflow with double text size', async ({ page }, info) => {
  await page.setViewportSize({ width: 720, height: 450 })
  await page.goto('/')
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  for (const locale of language.options) {
    await page.getByRole('combobox').selectOption(locale)
    await expect(page.locator('.connection-recovery')).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations.map(v => [v.id, v.nodes.map(node => node.target)])).toEqual([])
    await page.screenshot({ path: info.outputPath(locale + '-double-text.png'), fullPage: true })
  }
})

test('pending, sanitized failure, retry, offline and reconnect', async ({ page, context }, info) => {
  let resume!: () => void
  const waiting = new Promise<void>(resolve => { resume = resolve })
  const requestId = randomUUID()
  await page.route(routes.health.path, async route => {
    await waiting
    await route.fulfill({
      status: 503,
      json: errorEnvelope.parse({ error: {
        code: 'DEPENDENCY_UNAVAILABLE', message: 'test-only internal detail', requestId,
      } }),
    })
  }, { times: 1 })
  await page.goto('/')
  const recovery = page.locator('.connection-recovery')
  const button = recovery.locator('button')
  // No developer diagnostic box shown while background check is pending.
  await expect(recovery).toHaveCount(0)
  resume()
  await expect(recovery).toContainText(dictionaries.en.unavailable)
  await recovery.locator('summary').click()
  await expect(page.getByText(requestId, { exact: false })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('internal detail')
  await page.screenshot({ path: info.outputPath('unavailable.png') })
  await button.click()
  await expect(recovery).toHaveCount(0)
  await context.setOffline(true)
  await expect(recovery).toContainText(dictionaries.en.offline)
  await expect(button).toBeDisabled()
  await context.setOffline(false)
  await expect(recovery).toHaveCount(0)
})
