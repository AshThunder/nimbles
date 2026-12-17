import { chromium, devices } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.CHAIN = 'mock'
const { createApp } = await import('../../server/index')
const PORT = 8802, BASE = 'http://127.0.0.1:' + PORT
const OUT = '/workspace/nimbles-shots/external'
mkdirSync(OUT, { recursive: true })
const app = await createApp({ dataDir: mkdtempSync(join(tmpdir(), 'nb-ext-')), persist: false })
await new Promise<void>((r) => app.server.listen(PORT, '127.0.0.1', r))
const browser = await chromium.launch()
const notes: string[] = []
async function session(inPay: boolean, ua?: string) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, baseURL: BASE, ...(ua ? { userAgent: ua } : {}) })
  const addr = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0031'
  await ctx.addInitScript(`(() => {
    const addr = ${JSON.stringify(addr)}
    ${inPay ? `window.nimiq = { listAccounts: async () => [addr], getBalance: async () => 0 }; window.nimiqPay = { network: 'testnet', language: 'en' };` : ''}
    localStorage.setItem('nb:pay-approved', '1')
    window.__shared = []; window.__opened = []
    Object.defineProperty(navigator, 'share', { value: async (d) => { window.__shared.push(JSON.parse(JSON.stringify({ title: d.title, text: d.text, url: d.url, files: d.files ? d.files.map(f => f.name + ':' + f.type) : undefined }))) }, configurable: true })
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true })
    const wo = window.open; window.open = (u, ...a) => { window.__opened.push(String(u)); return null }
  })()`)
  const p = await ctx.newPage()
  await p.goto('/')
  if (!inPay) {
    // outside Nimiq Pay the app asks to open in Nimiq Pay; use a preview session through the API instead
  }
  await p.waitForTimeout(2500)
  return { ctx, p }
}
const tok = (p: any) => p.evaluate(() => sessionStorage.getItem('nb:token'))
const api = async (p: any, method: string, path: string, body?: unknown) => (await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (await tok(p)) }, body: body ? JSON.stringify(body) : undefined })).json() as any

// ---- inside Nimiq Pay (mocked host)
{
  const { p } = await session(true)
  await p.waitForSelector('.gcs', { timeout: 30000 })
  const a = await api(p, 'POST', '/matches', { game: 'chess', mode: 'win', stake: 10, opp: 'invite' })
  await p.evaluate((id) => (location.hash = '/m/' + id), a.id)
  await p.waitForSelector('.codepill', { timeout: 15000 })
  await p.click('[data-act=share]')
  await p.waitForSelector('.sharegrid')
  await p.click('[data-act="shx-post"]')
  await p.waitForTimeout(400)
  await p.click('[data-act=shtg]')
  await p.waitForTimeout(400)
  const r = await p.evaluate(() => ({ shared: (window as any).__shared, opened: (window as any).__opened, hash: location.hash }))
  notes.push('in Pay, X/Telegram: share sheet calls = ' + JSON.stringify(r.shared) + '; window.open = ' + JSON.stringify(r.opened) + '; still on ' + r.hash)
  await p.screenshot({ path: join(OUT, '01-share-sheet.png') })

  // share unavailable -> copy + toast; clipboard blocked -> sheet with X
  await p.evaluate("Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })")
  await p.click('[data-act="shx-post"]')
  await p.waitForTimeout(500)
  notes.push('in Pay, no share API: toast = ' + (await p.locator('.toast').allInnerTexts()).join(' / '))
  await p.screenshot({ path: join(OUT, '02-copied-toast.png') })
  await p.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('blocked') } }, configurable: true }); document.execCommand = () => false")
  await p.click('[data-act=shtg]')
  await p.waitForSelector('.extsheet .sheet', { timeout: 5000 })
  notes.push('clipboard blocked: sheet shown, X buttons = ' + (await p.locator('.extsheet .sh-x').count()))
  await p.screenshot({ path: join(OUT, '03-copy-sheet.png') })
  await p.click('.extsheet .sh-x')
  notes.push('sheet closed by X: ' + ((await p.locator('.extsheet').count()) === 0))

  // booked scheduled challenge: calendar buttons
  const s = await api(p, 'POST', '/board', { game: 'pool', mode: 'win', stake: 10, when: 30 })
  await p.evaluate((id) => (location.hash = '/m/' + id), s.id)
  // book from a second player
  const ctx2 = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, baseURL: BASE })
  const addr2 = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0032'
  await ctx2.addInitScript(`(() => { const addr = ${JSON.stringify(addr2)}; window.nimiq = { listAccounts: async () => [addr], getBalance: async () => 0 }; window.nimiqPay = { network: 'testnet', language: 'en' }; localStorage.setItem('nb:pay-approved', '1') })()`)
  const p2 = await ctx2.newPage()
  await p2.goto('/')
  await p2.waitForSelector('.gcs', { timeout: 30000 })
  const bk = await api(p2, 'POST', '/board/join', { code: s.code })
  await p2.evaluate((id) => (location.hash = '/m/' + id), s.id)
  await p2.waitForSelector('[data-act=gcal]', { timeout: 15000 })
  await p2.click('[data-act=gcal]')
  await p2.waitForTimeout(600)
  notes.push('in Pay, Google Calendar: toast = ' + (await p2.locator('.toast').allInnerTexts()).join(' / ') + '; hash ' + (await p2.evaluate(() => location.hash)))
  await p2.screenshot({ path: join(OUT, '04-gcal-copied.png') })
  const dl = p2.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  const nav = p2.waitForEvent('framenavigated', { timeout: 8000 }).catch(() => null)
  await p2.click('[data-act=ics]')
  const d = await dl
  if (d) notes.push('in Pay Android, .ics: download ' + d.suggestedFilename() + ' from ' + d.url().replace(BASE, ''))
  else { await nav; notes.push('in Pay Android, .ics: no download event; page url ' + p2.url().replace(BASE, '')) }
  await p2.waitForTimeout(800)
  await p2.screenshot({ path: join(OUT, '05-ics-android.png') })
  await api(p2, 'POST', '/matches/' + s.id + '/unbook')
  await api(p, 'POST', '/matches/' + s.id + '/cancel')
}
// ---- a normal browser (no Nimiq Pay, preview identity): links still open in a new tab
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, baseURL: BASE })
  await ctx.addInitScript(`(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null } })()`)
  const p = await ctx.newPage()
  await p.goto('/?preview')
  await p.waitForSelector('.gcs', { timeout: 30000 })
  const a = await api(p, 'POST', '/matches', { game: 'chess', mode: 'win', stake: 10, opp: 'invite' })
  await p.evaluate((id: string) => (location.hash = '/m/' + id), a.id)
  await p.waitForSelector('.codepill', { timeout: 15000 })
  await p.click('[data-act=share]')
  await p.waitForSelector('.sharegrid')
  const popup = ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null)
  await p.click('[data-act="shx-post"]')
  await p.waitForTimeout(800)
  const opened = await p.evaluate(() => (window as any).__opened)
  const popupPage = await popup
  notes.push('plain browser, Post on X: new tab ' + (popupPage ? popupPage.url().slice(0, 60) : 'none') + '; window.open stub ' + JSON.stringify(opened).slice(0, 60) + '; url ' + p.url().replace(BASE, '') + '; pay ' + (await p.evaluate(() => !!(window as any).nimiqPay || !!(window as any).nimiq)))
  if (popupPage) await popupPage.close()
}
await browser.close()
app.close()
console.log(notes.join('\n'))
