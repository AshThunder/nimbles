// Phone screenshots of the four new features on the in-process mock server (390x844).
// Usage: npm run build && npx tsx tests/e2e/features-shots.ts   (NB_OUT to change the folder)
import { chromium, devices, type Browser, type Page } from 'playwright'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

process.env.CHAIN = 'mock'
delete process.env.GEMINI_API_KEY
const { createApp } = await import('../../server/index')
const PORT = 8801
const BASE = 'http://127.0.0.1:' + PORT
const OUT = process.env.NB_OUT || '/workspace/nimbles-shots/local'
const VW = Number(process.env.NB_W || 390)
mkdirSync(OUT, { recursive: true })
const app = await createApp({ dataDir: mkdtempSync(join(tmpdir(), 'nb-feat-')), persist: false })
await new Promise<void>((r) => app.server.listen(PORT, '127.0.0.1', r))
const ADDR = { chris: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0021', ada: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0022', tobi: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0023' }
const errors: string[] = []
const real: Record<string, string> = {}
const tok: Record<string, string> = {}

async function player(browser: Browser, name: keyof typeof ADDR) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: VW, height: 844 }, baseURL: BASE })
  await ctx.addInitScript(`(() => {
    const addr = ${JSON.stringify(ADDR[name])}
    const call = async (recipient, value, data) => {
      const r = await fetch('/api/dev/mock-tx', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: addr, to: recipient, luna: value, memo: data }) })
      return (await r.json()).hash
    }
    window.nimiq = { listAccounts: async () => [addr], getBalance: async () => 5000 * 1e5, sendBasicTransaction: async (t) => call(t.recipient, t.value, ''), sendBasicTransactionWithData: async (t) => call(t.recipient, t.value, t.data) }
    window.nimiqPay = { network: 'testnet', language: 'en' }
    localStorage.setItem('nb:pay-approved', '1')
  })()`)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push('[' + name + '] pageerror: ' + e.message))
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push('[' + name + '] console: ' + m.text()))
  page.on('response', (r) => r.status() >= 500 && errors.push('[' + name + '] ' + r.status() + ' ' + r.url()))
  await page.goto('/')
  await page.waitForSelector('.gcs')
  tok[name] = (await page.evaluate(() => sessionStorage.getItem('nb:token')))!
  real[name] = (await api(name, 'GET', '/me')).j.address
  return page
}
async function api(name: string, method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok[name] }, body: body ? JSON.stringify(body) : undefined })
  const t = await res.text()
  let j: any = t
  try { j = JSON.parse(t) } catch { /* text */ }
  return { status: res.status, j, headers: res.headers }
}
let step = 0
const issues: string[] = []
const AUDIT = String.raw`(() => { const W = innerWidth; const out = []
  const label = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : '') + (e.dataset && e.dataset.act ? '[' + e.dataset.act + ']' : '')
  for (const e of document.querySelectorAll('#app *, .sheet *')) {
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue
    if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') continue
    if (r.right > W + 1 || r.left < -1) out.push('offscreen ' + label(e) + ' ' + Math.round(r.left) + '..' + Math.round(r.right))
    if (e.matches('button') && e.scrollWidth > e.clientWidth + 2) out.push('button text wider than button ' + label(e) + ' "' + e.textContent.trim().slice(0, 30) + '" ' + e.scrollWidth + '>' + e.clientWidth)
    const par = e.parentElement
    if (par && par.matches('.sheet,.card,.bk,.rm,.req,.wc,.foot,.cfoot')) { const pr = par.getBoundingClientRect(); if (r.right > pr.right + 1) out.push('sticks out of ' + label(par) + ': ' + label(e)) }
  }
  return Array.from(new Set(out)) })()`
const shot = async (p: Page, name: string) => { await p.waitForTimeout(350);
  const found = (await p.evaluate(AUDIT).catch((e) => ['audit failed ' + e])) as string[]
  for (const f of found) issues.push(VW + ' ' + name + ': ' + f)
  await p.screenshot({ path: join(OUT, String(++step).padStart(2, '0') + '-' + name + '.png') }); console.log('  shot', name) }
const deposit = (from: string, luna: number, memo: string) => (app.chain as any).register({ from, to: app.chain.escrowAddress, luna, memo })
const go = async (p: Page, hash: string) => { await p.evaluate((h) => (location.hash = h), hash); await p.waitForTimeout(500) }

const browser = await chromium.launch()
try {
  const chris = await player(browser, 'chris')
  const ada = await player(browser, 'ada')
  const tobi = await player(browser, 'tobi')

  // ---- 1. usernames
  await go(chris, '/me')
  await chris.waitForSelector('[data-act=uclaim]')
  await shot(chris, 'f1-profile-unclaimed')
  await chris.click('[data-act=uclaim]')
  await chris.fill('#uname', 'fu zz!')
  await chris.waitForSelector('.fxs.bad')
  await shot(chris, 'f1-claim-invalid')
  assert.equal((await api('ada', 'POST', '/me/username', { username: 'nimbles' })).status, 400, 'reserved')
  assert.equal((await api('ada', 'POST', '/me/username', { username: 'Taken1' })).status, 200)
  await chris.fill('#uname', 'taken1')
  await chris.waitForSelector('.fxs.bad')
  await shot(chris, 'f1-claim-taken')
  await chris.fill('#uname', 'chrisg')
  await chris.waitForSelector('.fxs.ok')
  await shot(chris, 'f1-claim-available')
  await chris.click('[data-act=udo]')
  await chris.waitForSelector('.hnd b')
  await shot(chris, 'f1-profile-claimed')
  assert.equal((await api('ada', 'POST', '/me/username', { username: 'ChrisG' })).status, 409, 'case-insensitive unique')
  assert.equal((await api('chris', 'POST', '/me/username', { username: 'chrisg2' })).status, 429, '30-day lock')
  await api('ada', 'POST', '/me/username', { username: 'adaplays' }).then(() => {})
  await go(chris, '/')
  await shot(chris, 'f1-home-handle')

  // ---- 2. Match me board + create
  await go(chris, '/lobby')
  await chris.waitForSelector('[data-act=create]')
  await shot(chris, 'f2-board-empty')
  await chris.click('[data-act=create] >> nth=0')
  await chris.waitForSelector('[data-act=cpost]')
  await shot(chris, 'f2-create-now')
  await chris.click('[data-act=ckind][data-k=sched]')
  await chris.click('[data-act=cmins][data-n="30"]')
  await shot(chris, 'f2-create-sched')
  await chris.click('[data-act=ckind][data-k=now]')
  await chris.click('[data-act=cgame][data-id=chess]')
  await chris.click('[data-act=cmode][data-m=win]')
  await chris.click('[data-act=cstake][data-n="10"]')
  await chris.click('[data-act=cpost]')
  await chris.waitForFunction(() => /#\/m\//.test(location.hash))
  const nowId = (await chris.evaluate(() => location.hash)).split('/m/')[1]
  await chris.waitForSelector('.codepill')
  await shot(chris, 'f4-posted')
  await chris.click('[data-act=share]')
  await chris.waitForSelector('.sharegrid')
  await shot(chris, 'f4-share-sheet')
  await chris.click('.sheet [data-act=shx]')
  const nowCode = app.engine.db.matches[nowId].code.replace('NMB-', '')

  const sched = (await api('ada', 'POST', '/board', { game: 'pool', mode: 'win', stake: 25, when: 30 })).j
  assert.ok(sched.id, 'scheduled post ' + JSON.stringify(sched).slice(0, 200))
  await go(tobi, '/lobby')
  await tobi.waitForSelector('[data-act=join]')
  await shot(tobi, 'f2-board')

  // ---- 4. landing from a challenge link
  await tobi.goto('/?c=' + nowCode)
  await tobi.waitForSelector('.ticket, [data-act=accept]')
  await shot(tobi, 'f4-landing')

  // ---- 2b. Play now while the host is away: the joiner waits 60 s, nothing is seated or locked
  await chris.goto('about:blank')
  await api('chris', 'POST', '/presence', { away: true })
  await go(ada, '/lobby')
  const bAway = (await api('ada', 'GET', '/board')).j
  assert.equal(bAway.now.length, 0, 'a Play now challenge is hidden while its host is away')
  await ada.goto(BASE + '/#/wait/' + nowCode)
  await ada.waitForSelector('.hw')
  await shot(ada, 'f2-wait-host')
  assert.equal(app.engine.db.matches[nowId].players.length, 1, 'nobody seated while the host is away')
  await chris.goto(BASE + '/#/m/' + nowId)
  await ada.waitForFunction(() => /#\/m\//.test(location.hash), null, { timeout: 15000 })
  await ada.waitForSelector('[data-act=fund]')
  await shot(ada, 'f2-joined-lockin')
  await ada.click('[data-act=fund]')
  await chris.waitForSelector('[data-act=fund]')
  await chris.click('[data-act=fund]')
  await chris.waitForFunction(() => !document.querySelector('[data-act=fund]'), null, { timeout: 15000 })
  const mm = app.engine.db.matches[nowId]
  mm.startsAt = Date.now() - 10
  ;(app.engine as any).tick(mm)
  await chris.waitForTimeout(1500)
  console.log('  chess status', mm.status)

  // ---- 4b. spectator
  await tobi.goto(BASE + '/#/watch/' + nowId)
  await tobi.waitForSelector('.spbar, .ronly, .fxn', { timeout: 10000 })
  await tobi.waitForTimeout(1200)
  await shot(tobi, 'f4-spectator')
  const w = await api('tobi', 'GET', '/watch/' + nowId)
  assert.equal(w.j.spectating, true)
  assert.ok(w.j.spectators >= 1)
  assert.equal((await api('tobi', 'POST', '/matches/' + nowId + '/cancel')).status >= 400, true, 'spectator cannot act')

  // ---- 2c. Pick a time: book, calendar, room, no-show
  await go(chris, '/lobby')
  await chris.waitForSelector('[data-act=book]')
  await chris.click('[data-act=book]')
  await chris.waitForSelector('[data-act=gcal]', { timeout: 10000 })
  await shot(chris, 'f2-booked-calendar')
  const ics = await fetch(BASE + '/api/ics/' + sched.code.replace('NMB-', '') + '.ics')
  assert.equal(ics.status, 200)
  assert.match(await ics.text(), /BEGIN:VCALENDAR/)
  const sm = app.engine.db.matches[sched.id]
  sm.listing!.at = Date.now() + 4 * 60_000
  await chris.waitForSelector('[data-act=arrive]', { timeout: 8000 })
  await shot(chris, 'f2-room-open')
  await chris.click('[data-act=arrive]')
  await chris.waitForTimeout(800)
  await shot(chris, 'f2-room-arrived')
  sm.listing!.at = Date.now() - 6 * 60_000
  ;(app.engine as any).tick(sm)
  console.log('  sched status', sm.status, sm.listing?.noShow)
  await chris.waitForSelector('[data-act=newch]', { timeout: 8000 })
  await shot(chris, 'f2-noshow')

  // ---- 3. rematch + Double-or-Nothing
  const c = (await api('chris', 'POST', '/matches', { game: 'speedmath', mode: 'win', stake: 10, opp: 'invite' })).j
  await api('ada', 'POST', '/matches/join', { code: c.code })
  await api('chris', 'POST', '/matches/' + c.id + '/fund', { txHash: deposit(real.chris, 10e5, c.escrow.memo) })
  await api('ada', 'POST', '/matches/' + c.id + '/fund', { txHash: deposit(real.ada, 10e5, c.escrow.memo) })
  const m = app.engine.db.matches[c.id]
  m.startsAt = Date.now() - 10
  ;(app.engine as any).tick(m)
  m.status = 'playing'
  m.players[0].result = { score: 30, time: 60_000, done: true } as any
  m.players[1].result = { score: 20, time: 60_000, done: true } as any
  m.endsAt = Date.now() - 200_000
  ;(app.engine as any).tick(m)
  console.log('  speedmath status', m.status)
  // the mock wallet reads 0 NIM here, so report the balances the way the result screen does in Nimiq Pay
  await api('chris', 'POST', '/matches/' + c.id + '/rematch', { action: 'balance', luna: 5000e5 })
  await api('ada', 'POST', '/matches/' + c.id + '/rematch', { action: 'balance', luna: 5000e5 })
  await go(chris, '/m/' + c.id)
  await go(ada, '/m/' + c.id)
  await chris.waitForSelector('.rm')
  await chris.waitForSelector('[data-act=rmsel][data-k=double]', { timeout: 10000 })
  await shot(chris, 'f3-result-rematch')
  await chris.click('[data-act=rmsel][data-k=double]')
  await shot(chris, 'f3-double-selected')
  await chris.click('[data-act=rmsend]')
  await chris.waitForSelector('[data-act=rmcancel]')
  await shot(chris, 'f3-waiting')
  await ada.waitForSelector('[data-act=rmaccept]', { timeout: 10000 })
  await shot(ada, 'f3-incoming')
  await ada.click('[data-act=rmaccept]')
  await ada.waitForFunction((id) => /#\/m\//.test(location.hash) && !location.hash.includes(id), c.id, { timeout: 10000 })
  await ada.waitForSelector('.chain', { timeout: 10000 })
  await shot(ada, 'f3-double-lockin')
  await chris.waitForFunction((id) => !location.hash.includes(id), c.id, { timeout: 10000 })
  const nid = (await ada.evaluate(() => location.hash)).split('/m/')[1]
  assert.equal(app.engine.db.matches[nid].stake, 20)
  assert.equal(app.engine.db.matches[nid].chain, 1)

  // decline + cooldown on a second pair
  const c2 = (await api('chris', 'POST', '/matches', { game: 'speedmath', mode: 'win', stake: 10, opp: 'invite' })).j
  await api('ada', 'POST', '/matches/join', { code: c2.code })
  await api('chris', 'POST', '/matches/' + c2.id + '/fund', { txHash: deposit(real.chris, 10e5, c2.escrow.memo) })
  await api('ada', 'POST', '/matches/' + c2.id + '/fund', { txHash: deposit(real.ada, 10e5, c2.escrow.memo) })
  const m2 = app.engine.db.matches[c2.id]
  m2.startsAt = Date.now() - 10; (app.engine as any).tick(m2); m2.status = 'playing'
  m2.players[0].result = { score: 10, time: 60_000, done: true } as any
  m2.players[1].result = { score: 20, time: 60_000, done: true } as any
  m2.endsAt = Date.now() - 200_000; (app.engine as any).tick(m2)
  await api('chris', 'POST', '/matches/' + c2.id + '/rematch', { action: 'offer', kind: 'same' })
  await api('ada', 'POST', '/matches/' + c2.id + '/rematch', { action: 'decline' })
  await go(chris, '/m/' + c2.id)
  await chris.waitForSelector('[data-cool]', { timeout: 8000 })
  await shot(chris, 'f3-declined')

  console.log('errors:', errors.length ? errors.join('\n') : 'none')
  console.log('layout issues:', issues.length ? '\n' + issues.join('\n') : 'none')
} finally {
  await browser.close()
  app.close()
}
