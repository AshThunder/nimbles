import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { createApp } from '../server/index'
import { usernameProblem, shortAddress, handleOf } from '../shared/handle'
import { challengeLink } from '../server/arena'

process.env.CHAIN = 'mock'
process.env.GEMINI_API_KEY = ''

let app: Awaited<ReturnType<typeof createApp>>
let base = ''
const addr = (n: number) => {
  const chars = '0123456789ABCDEFGHJKLMNPQRSTUVXY'
  const s = Array.from({ length: 32 }, (_, i) => chars[(i * 11 + n * 7) % chars.length]).join('')
  return 'NQ34 ' + s.match(/.{4}/g)!.join(' ')
}
const A = addr(1), B = addr(2), C = addr(3), D = addr(4), E = addr(5)

before(async () => {
  app = await createApp({ persist: false })
  await new Promise<void>((r) => app.server.listen(0, r))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api`
})
after(() => app.close())

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let j: any = text
  try { j = JSON.parse(text) } catch { /* ics */ }
  return { status: res.status, j, headers: res.headers }
}
const login = async (a: string, name: string) => (await call(null, 'POST', '/session', { address: a, name })).j.token as string
const deposit = (from: string, luna: number, memo: string) => (app.chain as any).register({ from, to: app.chain.escrowAddress, luna, memo })

test('username format rules, reserved names and the short address fallback', () => {
  assert.equal(usernameProblem('fuzzbison'), null)
  assert.equal(usernameProblem('ab'), 'At least 3 characters')
  assert.equal(usernameProblem('a'.repeat(17)), 'At most 16 characters')
  assert.equal(usernameProblem('9lives'), 'Start with a letter')
  assert.match(usernameProblem('fu zz!')!, /space.*!/)
  assert.equal(usernameProblem('Nimbles'), 'That name is reserved')
  assert.equal(usernameProblem('the_admin'), 'That name is reserved')
  assert.equal(usernameProblem('support'), 'That name is reserved')
  assert.equal(shortAddress('NQ20 ABCD EFGH JKLM NPQR STUV XY12 3456 NHGR'), 'NQ20…NHGR')
  assert.equal(handleOf(undefined, 'NQ20 ABCD EFGH JKLM NPQR STUV XY12 3456 NHGR'), 'NQ20…NHGR')
  assert.equal(handleOf('kemi_qb', 'NQ20 X'), '@kemi_qb')
})

test('usernames: unique case-insensitive, wallet-bound, 30-day change, optional', async () => {
  const ta = await login(A, 'Ada')
  const tb = await login(B, 'Bisi')
  const me0 = (await call(ta, 'GET', '/me')).j
  assert.equal(me0.username, undefined)
  assert.equal(me0.handle, shortAddress(A), 'no username: short wallet address')
  assert.equal((await call(ta, 'GET', '/username/check?u=Fuzz_Bison')).j.ok, true)
  const c = (await call(ta, 'POST', '/me/username', { username: 'Fuzz_Bison' })).j
  assert.equal(c.username, 'Fuzz_Bison')
  assert.equal(c.handle, '@Fuzz_Bison')
  assert.ok(c.usernameNextAt > Date.now() + 29 * 864e5)
  const taken = (await call(tb, 'GET', '/username/check?u=fuzz_bison')).j
  assert.equal(taken.ok, false)
  assert.equal(taken.reason, 'taken')
  assert.ok(taken.suggestions.length >= 1)
  assert.equal((await call(tb, 'POST', '/me/username', { username: 'FUZZ_BISON' })).status, 409)
  assert.equal((await call(tb, 'POST', '/me/username', { username: 'admin' })).status, 400)
  assert.equal((await call(tb, 'POST', '/me/username', { username: 'bad name' })).status, 400)
  // a second change inside 30 days is refused, the same name again is a no-op
  assert.equal((await call(ta, 'POST', '/me/username', { username: 'Fuzz_Bison' })).status, 200)
  assert.equal((await call(ta, 'POST', '/me/username', { username: 'other_name' })).status, 429)
  app.engine.db.profiles[A].usernameAt = Date.now() - 31 * 864e5
  assert.equal((await call(ta, 'POST', '/me/username', { username: 'other_name' })).j.username, 'other_name')
  // the old name is free again
  assert.equal((await call(tb, 'POST', '/me/username', { username: 'fuzz_bison' })).j.username, 'fuzz_bison')
  // without a session nothing can be claimed
  assert.equal((await call(null, 'POST', '/me/username', { username: 'ghost' })).status, 401)
})

test('Play now: listed only while the host is online, 60 s joiner wait, then gone; cleared after 24 h', async () => {
  const tc = await login(C, 'Cee')
  const td = await login(D, 'Dee')
  const posted = (await call(tc, 'POST', '/board', { game: 'chess', mode: 'win', stake: 10, when: 'now' })).j
  assert.equal(posted.listing.kind, 'now')
  assert.equal(posted.status, 'lobby')
  let board = (await call(td, 'GET', '/board')).j
  assert.ok(board.now.some((x: any) => x.code === posted.code && x.host.online && x.seat === 'open'))
  assert.equal(board.counts.chess >= 1, true)
  // the host goes to the background: hidden from the board at once
  await call(tc, 'POST', '/presence', { away: true })
  board = (await call(td, 'GET', '/board')).j
  assert.ok(!board.now.some((x: any) => x.code === posted.code))
  // a joiner who tapped just before waits, nothing is seated or locked
  const ar = app.engine.arena
  const t0 = Date.now()
  const w = await ar.boardJoin(D, posted.code, t0)
  assert.ok('wait' in w && w.wait!.until === t0 + 60_000)
  assert.equal(app.engine.db.matches[posted.id].players.length, 1)
  await assert.rejects(ar.boardJoin(D, posted.code, t0 + 61_000), /did not come back/)
  // host back: the join goes through and the normal lock-in starts
  ar.touch(C)
  const j = await ar.boardJoin(D, posted.code)
  assert.ok('match' in j && j.match!.status === 'funding')
  const alerts = (await call(tc, 'GET', '/challenges')).j.alerts
  assert.ok(alerts.some((a: any) => a.id === posted.id && a.kind === 'joined'))
  // a host gone for 24 h: the challenge is cleared
  const p2 = (await call(tc, 'POST', '/board', { game: 'pool', mode: 'save', stake: 10, when: 'now' })).j
  const m2 = app.engine.db.matches[p2.id]
  ar.away(C)
  app.engine.db.profiles[C].lastSeen = Date.now() - 25 * 3600_000
  m2.createdAt = Date.now() - 25 * 3600_000
  app.engine.tick(m2)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(m2.status, 'cancelled')
  assert.equal(m2.settlement!.payouts.length, 0, 'nothing locked, nothing refunded')
})

test('Pick a time: at most 1 hour ahead, book, room opens 10 min before, both in starts the lock-in', async () => {
  const ta = await login(A, 'Ada')
  const te = await login(E, 'Eve')
  assert.equal((await call(ta, 'POST', '/board', { game: 'chess', mode: 'win', stake: 10, when: 90 })).status, 400)
  assert.equal((await call(ta, 'POST', '/board', { game: 'chess', mode: 'win', stake: 10, when: 20 })).status, 400)
  const t = Date.now()
  const p = (await call(ta, 'POST', '/board', { game: 'chess', mode: 'win', stake: 10, when: 30 })).j
  assert.equal(p.listing.kind, 'sched')
  assert.ok(Math.abs(p.listing.at - (t + 30 * 60_000)) < 5000)
  // scheduled challenges stay on the board while the host is away
  await call(ta, 'POST', '/presence', { away: true })
  const b = (await call(te, 'GET', '/board')).j
  assert.ok(b.sched.some((x: any) => x.code === p.code && x.seat === 'open'))
  const booked = (await call(te, 'POST', '/board/join', { code: p.code })).j.match
  assert.equal(booked.status, 'lobby', 'booking locks nothing')
  assert.equal(booked.players.length, 2)
  assert.ok((await call(ta, 'GET', '/board')).j.sched.some((x: any) => x.code === p.code && x.seat === 'booked'))
  // too early for the room
  assert.equal((await call(te, 'POST', `/matches/${p.id}/arrive`)).status, 400)
  const m = app.engine.db.matches[p.id]
  m.listing!.at = Date.now() + 7 * 60_000
  assert.ok((await call(te, 'GET', '/challenges')).j.alerts.some((a: any) => a.kind === 'room'))
  const a1 = (await call(te, 'POST', `/matches/${p.id}/arrive`)).j
  assert.equal(a1.status, 'lobby')
  assert.deepEqual(a1.listing.arrived, [E])
  const a2 = (await call(ta, 'POST', `/matches/${p.id}/arrive`)).j
  assert.equal(a2.status, 'funding', 'both in: the normal lock-in')
  // the fee model is unchanged: each locks the stake
  assert.equal(m.players[0].escrowed, 10 * 100_000)
  // a calendar file with a link back to the challenge
  const ics = await call(null, 'GET', '/ics/' + p.code)
  assert.equal(ics.status, 200, 'the calendar file still works once the lock-in starts')
})

test('Pick a time: no-show 5 min after start cancels with nothing locked; ics and leave booking', async () => {
  const ta = await login(A, 'Ada')
  const te = await login(E, 'Eve')
  const p = (await call(ta, 'POST', '/board', { game: 'pool', mode: 'win', stake: 10, when: 15 })).j
  const ics = await call(null, 'GET', '/ics/' + p.code)
  assert.equal(ics.status, 200)
  assert.match(ics.headers.get('content-type')!, /text\/calendar/)
  assert.match(ics.j, /BEGIN:VEVENT/)
  assert.match(ics.j, /nimpay\.app\/miniapps\/open\//)
  assert.match(ics.j, /TRIGGER:-PT10M/)
  await call(te, 'POST', '/board/join', { code: p.code })
  // leaving a booking before the lock-in frees the seat
  assert.equal((await call(te, 'POST', `/matches/${p.id}/unbook`)).j.players.length, 1)
  await call(te, 'POST', '/board/join', { code: p.code })
  const m = app.engine.db.matches[p.id]
  m.listing!.at = Date.now() - 1000
  await call(ta, 'POST', `/matches/${p.id}/arrive`)
  m.listing!.at = Date.now() - 5 * 60_000 - 1000
  app.engine.tick(m)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(m.status, 'cancelled')
  assert.deepEqual(m.listing!.noShow, [E])
  assert.match(m.settlement!.reason, /No-show/)
  assert.equal(m.settlement!.payouts.length, 0)
})

async function settledPair(ta: string, tb: string, a: string, b: string, stake: number) {
  const c = (await call(ta, 'POST', '/matches', { game: 'speedmath', mode: 'win', stake, opp: 'invite' })).j
  await call(tb, 'POST', '/matches/join', { code: c.code })
  await call(ta, 'POST', `/matches/${c.id}/fund`, { txHash: deposit(a, stake * 100_000, c.escrow.memo) })
  await call(tb, 'POST', `/matches/${c.id}/fund`, { txHash: deposit(b, stake * 100_000, c.escrow.memo) })
  const m = app.engine.db.matches[c.id]
  m.startsAt = Date.now() - 10
  app.engine.tick(m)
  m.status = 'playing'
  m.endsAt = Date.now() - 200_000
  app.engine.tick(m)
  assert.equal(m.status, 'settled')
  return m
}

test('rematch: same stake only, Double-or-Nothing is refused, decline cooldown, 60 s window', async () => {
  const ta = await login(A, 'Ada')
  const tb = await login(B, 'Bisi')
  const m = await settledPair(ta, tb, A, B, 10)
  const v = (await call(ta, 'GET', `/matches/${m.id}`)).j
  assert.deepEqual(v.rematch.options, { same: 10 }, 'the only option is a rematch at the same stake')
  assert.equal(JSON.stringify(v.rematch).includes('double'), false)
  // Double-or-Nothing was removed: the server refuses it
  assert.equal((await call(ta, 'POST', `/matches/${m.id}/rematch`, { action: 'offer', kind: 'double' })).status, 400)
  // offer, decline, cooldown
  const off = (await call(ta, 'POST', `/matches/${m.id}/rematch`, { action: 'offer' })).j
  assert.equal(off.offer.status, 'open')
  assert.equal(off.offer.stake, 10)
  assert.ok((await call(tb, 'GET', '/challenges')).j.rematch.some((r: any) => r.id === m.id && r.stake === 10))
  assert.equal((await call(tb, 'POST', `/matches/${m.id}/rematch`, { action: 'offer' })).status, 400)
  assert.equal((await call(tb, 'POST', `/matches/${m.id}/rematch`, { action: 'decline' })).j.offer.status, 'declined')
  assert.equal((await call(ta, 'POST', `/matches/${m.id}/rematch`, { action: 'offer' })).status, 429)
  m.rematch!.decidedAt = Date.now() - 3 * 60_000
  await call(ta, 'POST', `/matches/${m.id}/rematch`, { action: 'offer' })
  // the window is 60 s
  m.rematch!.until = Date.now() - 1
  assert.equal((await call(tb, 'POST', `/matches/${m.id}/rematch`, { action: 'accept' })).status, 410)
  await call(ta, 'POST', `/matches/${m.id}/rematch`, { action: 'offer' })
  const acc = (await call(tb, 'POST', `/matches/${m.id}/rematch`, { action: 'accept' })).j
  assert.equal(acc.offer.status, 'accepted')
  const nm = app.engine.db.matches[acc.offer.matchId]
  assert.equal(nm.stake, 10, 'same stake')
  assert.equal(nm.rematchOf, m.id)
  assert.equal(nm.status, 'funding', 'the existing lock-in, nothing locked yet')
  assert.ok(nm.players.every((p) => !p.funded))
  // an open double offer saved before the removal is shown and played as a same-stake rematch
  const m2 = await settledPair(ta, tb, A, B, 10)
  m2.rematch = { from: A, to: B, kind: 'double', stake: 20, chain: 1, at: Date.now(), until: Date.now() + 60_000, status: 'open' }
  assert.equal((await call(tb, 'GET', `/matches/${m2.id}`)).j.rematch.offer.stake, 10)
  const acc2 = (await call(tb, 'POST', `/matches/${m2.id}/rematch`, { action: 'accept' })).j
  assert.equal(app.engine.db.matches[acc2.offer.matchId].stake, 10)
  // only the two players can touch it
  const tc = await login(C, 'Cee')
  assert.equal((await call(tc, 'POST', `/matches/${m.id}/rematch`, { action: 'accept' })).status, 404)
})

test('challenge links and spectating: read-only, pot, live, spectator count', async () => {
  const ta = await login(A, 'Ada')
  const tb = await login(B, 'Bisi')
  const tc = await login(C, 'Cee')
  const c = (await call(ta, 'POST', '/matches', { game: 'chess', mode: 'win', stake: 10, opp: 'invite' })).j
  const land = (await call(tc, 'GET', '/c/' + c.code.replace('NMB-', ''))).j
  assert.equal(land.seat, 'open')
  assert.equal(land.host.handle, '@other_name')
  assert.equal((await call(tc, 'GET', '/watch/' + c.id)).status, 409, 'nothing to watch before the start')
  await call(tb, 'POST', '/matches/join', { code: c.code })
  await call(ta, 'POST', `/matches/${c.id}/fund`, { txHash: deposit(A, 10 * 100_000, c.escrow.memo) })
  await call(tb, 'POST', `/matches/${c.id}/fund`, { txHash: deposit(B, 10 * 100_000, c.escrow.memo) })
  const m = app.engine.db.matches[c.id]
  m.startsAt = Date.now() - 10
  app.engine.tick(m)
  assert.equal(m.status, 'playing')
  assert.equal((await call(tc, 'GET', '/c/' + c.code)).j.seat, 'taken')
  const w = (await call(tc, 'GET', '/watch/' + c.id)).j
  assert.equal(w.spectating, true)
  assert.equal(w.stake * 2, 20)
  assert.equal(w.live.kind, 'chess')
  assert.equal(w.escrow, undefined)
  assert.equal(w.spectators, 1)
  // read-only: a spectator cannot move, resign, submit or cancel
  assert.equal((await call(tc, 'POST', `/matches/${c.id}/move`, { from: 'e2', to: 'e4' })).status, 404)
  assert.equal((await call(tc, 'POST', `/matches/${c.id}/move`, { resign: true })).status, 404)
  assert.equal((await call(tc, 'POST', `/matches/${c.id}/result`, { score: 1, time: 1 })).status >= 400, true)
  assert.equal((await call(tc, 'POST', `/matches/${c.id}/cancel`)).status, 403)
  // a real move shows up for the spectator on the next poll, with no delay
  const white = m.live!.kind === 'chess' && m.live!.white === 0 ? ta : tb
  assert.equal((await call(white, 'POST', `/matches/${c.id}/move`, { from: 'e2', to: 'e4' })).status, 200)
  const w2 = (await call(tc, 'GET', '/watch/' + c.id)).j
  assert.equal(w2.live.moves.length, 1)
  assert.equal((await call(ta, 'GET', '/matches/' + c.id)).j.spectators, 1)
})

test('challenge link format keeps the path and query for Nimiq Pay', () => {
  assert.equal(challengeLink('https://nimbles-mainnet.fly.dev', 'NMB-K7Q2'), 'https://nimpay.app/miniapps/open/nimbles-mainnet.fly.dev/?c=K7Q2')
})

test('ics ?dl=1 is served as a binary download for the Android Nimiq Pay webview; plain .ics stays text/calendar', async () => {
  const ta = await login(D, 'Dee')
  const p = (await call(ta, 'POST', '/board', { game: 'pool', mode: 'win', stake: 10, when: 30 })).j
  const plain = await fetch(base + '/ics/' + p.code.replace('NMB-', '') + '.ics')
  const dl = await fetch(base + '/ics/' + p.code.replace('NMB-', '') + '.ics?dl=1')
  assert.equal(plain.status, 200)
  assert.equal(dl.status, 200)
  assert.match(plain.headers.get('content-type') ?? '', /^text\/calendar/)
  assert.equal(dl.headers.get('content-type'), 'application/octet-stream')
  assert.match(dl.headers.get('content-disposition') ?? '', /attachment; filename=".*\.ics"/)
  const body = await dl.text()
  assert.equal(body, await plain.text())
  assert.match(body, /BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT/)
})
