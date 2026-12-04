import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { firstQuestion, followUpQuestion, initialStatus } from '../src/contract.ts'

const base = new URL(process.argv[2] ?? 'http://localhost:4340/')
assert.equal(base.origin, 'http://localhost:4340', 'The workshop browser fixture runs on loopback.')

const fixtureSdk = `
  export async function createEmbeddingContext() {
    return {
      async embedQuickChat(frame, content) {
        if (content.agentOptions.fixedAgentId !== 'fixture-agent') throw new Error('Unexpected agent')
        const iframe = document.createElement('iframe')
        iframe.title = 'Quick fixture conversation'
        iframe.srcdoc = '<p>Quick fixture conversation</p>'
        frame.container.appendChild(iframe)
        frame.onChange({ eventName: 'FRAME_LOADED' })
        content.onMessage({ eventName: 'CONTENT_LOADED' })
      }
    }
  }
  export default { createEmbeddingContext }
`

async function setup(browser, viewport) {
  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(8000)
  let status = { ...initialStatus }
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== base.origin) return route.abort()
    if (url.pathname.includes('amazon-quicksight-embedding-sdk')) {
      return route.fulfill({ body: fixtureSdk, contentType: 'text/javascript' })
    }
    if (url.pathname === '/api/auth/session') return route.fulfill({ json: { authenticated: true } })
    if (url.pathname === '/api/workshop') {
      if (request.method() === 'POST') {
        status = { ...status, activeHolds: 0, availableSeats: 18, demoTime: '16:06' }
      }
      return route.fulfill({ json: { status, live: false } })
    }
    if (url.pathname === '/api/quick') {
      return route.fulfill({ json: { url: 'https://fixture.invalid/embed', agentId: 'fixture-agent' } })
    }
    return route.continue()
  })
  await page.goto(base.href)
  await page.getByRole('button', { name: 'Sign out' }).waitFor()
  return page
}

const browser = await chromium.launch()
try {
  const desktop = await setup(browser, { width: 1440, height: 900 })
  const dialog = desktop.getByRole('dialog', { name: 'Scramble Desk' })
  const chatButton = desktop.getByRole('button', { name: 'Chat', exact: true })
  const workshopButton = desktop.getByRole('button', { name: 'Ask about this workshop' })
  const seats = desktop.getByTestId('seat-map').locator('[data-seat-state]')
  assert.equal(await seats.count(), 60)
  assert.equal(await desktop.locator('[data-seat-state="checked-in"]').count(), 42)
  assert.equal(await desktop.locator('[data-seat-state="held"]').count(), 18)
  assert.equal(await desktop.locator('[data-seat-state="available"]').count(), 0)
  assert.ok(await desktop.getByText('Sold out', { exact: true }).isVisible())

  await chatButton.click()
  await dialog.waitFor()
  assert.ok(await dialog.getByText(firstQuestion, { exact: true }).isVisible())
  await dialog.getByRole('button', { name: 'Open Quick Chat' }).click()
  const iframe = dialog.locator('iframe[title="Quick fixture conversation"]')
  await iframe.waitFor()
  await iframe.evaluate(element => { globalThis.firstWorkshopFrame = element })
  await desktop.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await chatButton.evaluate(button => button === document.activeElement), true)

  await desktop.getByRole('button', { name: 'Advance to 4:06' }).click()
  await desktop.getByText('18 available', { exact: true }).waitFor()
  assert.equal(await desktop.locator('[data-seat-state="held"]').count(), 0)
  assert.equal(await desktop.locator('[data-seat-state="available"]').count(), 18)

  await workshopButton.click()
  await dialog.waitFor()
  assert.ok(await dialog.getByText(followUpQuestion, { exact: true }).isVisible())
  assert.equal(await iframe.evaluate(element => element === globalThis.firstWorkshopFrame), true)
  assert.ok(await dialog.getByText(initialStatus.sessionId, { exact: true }).isVisible())
  await dialog.getByRole('button', { name: 'Close chat' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await workshopButton.evaluate(button => button === document.activeElement), true)

  const mobile = await setup(browser, { width: 390, height: 844 })
  const mobileChat = mobile.getByRole('navigation', { name: 'Workshop navigation' })
    .getByRole('button', { name: 'Chat', exact: true })
  const mobileDialog = mobile.getByRole('dialog', { name: 'Scramble Desk' })
  assert.ok(await mobileChat.isVisible())
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await mobileChat.click()
  await mobileDialog.waitFor()
  await mobile.keyboard.press('Escape')
  await mobileDialog.waitFor({ state: 'hidden' })
  assert.equal(await mobileChat.evaluate(button => button === document.activeElement), true)

  console.log('Workshop browser fixture passed at both times with 60 seats, desktop and mobile chat, focus restoration, and the same iframe across turns.')
} finally {
  await browser.close()
}
