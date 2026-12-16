// Usernames, presence, the Match me board (Play now and Pick a time), rematch and Double-or-Nothing, challenge links and
// spectating. Money still moves only through the Engine's lock-in flow: nothing here locks, pays or refunds NIM.
import { ApiError, type Engine } from './engine'
import type { MatchRec, ProfileRec, RematchRec } from './store'
import { escrowRequired } from '../shared/economy'
import {
  GAMES, HOST_WAIT_MS, LUNA, MAX_DOUBLES, NO_SHOW_MS, REMATCH_COOLDOWN_MS, REMATCH_WINDOW_MS, ROOM_OPENS_MS, SCHED_CHOICES, levelFor,
  type GameId,
} from '../shared/types'
import { USERNAME_CHANGE_DAYS, handleOf, isReservedUsername, shortAddress, usernameProblem } from '../shared/handle'

const bad = (m: string, status = 400) => new ApiError(status, m)
/** A player counts as online while the app made a call this recently (the app polls every 15 s while it is open). */
export const ONLINE_MS = 40_000
/** A Play now challenge whose host has not been seen for this long is cleared from the board. */
export const NOW_TTL_MS = 24 * 3600_000
const WATCH_MS = 8_000
const AFFORD_TTL_MS = 15 * 60_000
const DAY = 864e5
const MAX_OPEN_PER_HOST = 3

export type BoardItem = {
  id?: string; code: string; game: GameId; mode: string; stake: number; topic?: string; kind: 'now' | 'sched'
  host: { name: string; avatar: string; frame: string; handle: string; online: boolean }
  waitingSec: number; at?: number; seat: 'open' | 'booked'; mine: boolean; booked: boolean
}

export class Arena {
  private seen = new Map<string, number>()
  private waits = new Map<string, number>()
  private watchers = new Map<string, Map<string, number>>()
  /** wallets that opened a challenge link, per match (in memory) */
  opened = new Map<string, Set<string>>()
  private names?: Map<string, string>
  constructor(public engine: Engine) {}
  get db() { return this.engine.db }

  // ---------------- presence ----------------
  /** Called on every signed-in API call. Memory only: presence never writes the database. */
  touch(addr: string, now = Date.now()) { this.seen.set(addr, now) }
  away(addr: string) { this.seen.delete(addr) }
  online(addr: string, now = Date.now()) {
    const t = this.seen.get(addr)
    return t !== undefined && now - t < ONLINE_MS
  }

  // ---------------- usernames ----------------
  private index() {
    if (!this.names) {
      this.names = new Map()
      for (const p of Object.values(this.db.profiles)) if (p.username) this.names.set(p.username.toLowerCase(), p.address)
    }
    return this.names
  }
  handle(addr: string) { return handleOf(this.db.profiles[addr]?.username, addr) }
  nextChangeAt(p: ProfileRec) { return p.username && p.usernameAt ? p.usernameAt + USERNAME_CHANGE_DAYS * DAY : 0 }

  check(addr: string, raw: unknown) {
    const u = String(raw ?? '').trim()
    const problem = usernameProblem(u)
    if (problem) return { username: u, ok: false, reason: problem, suggestions: [] as string[] }
    const owner = this.index().get(u.toLowerCase())
    if (owner && owner !== addr) return { username: u, ok: false, reason: 'taken', suggestions: this.suggest(u) }
    return { username: u, ok: true, reason: owner === addr ? 'yours' : 'available', suggestions: [] as string[] }
  }
  private suggest(u: string) {
    const base = u.slice(0, 13)
    const tries = [base + '_ng', base + (1 + Math.floor(Math.random() * 9)), base + 'x', base + '_' + (10 + Math.floor(Math.random() * 89)), base + 'gg']
    return tries.filter((t) => !usernameProblem(t) && !this.index().has(t.toLowerCase())).slice(0, 3)
  }
  claim(addr: string, raw: unknown, now = Date.now()) {
    const p = this.db.profiles[addr]
    if (!p) throw bad('Unknown player', 401)
    const u = String(raw ?? '').trim()
    const problem = usernameProblem(u)
    if (problem) throw bad(problem)
    if (isReservedUsername(u)) throw bad('That name is reserved')
    if (p.username === u) return this.engine.profile(addr)
    const owner = this.index().get(u.toLowerCase())
    if (owner && owner !== addr) throw bad('@' + u + ' is taken', 409)
    const next = this.nextChangeAt(p)
    if (next && now < next) throw bad('You can change your username again on ' + new Date(next).toISOString().slice(0, 10), 429)
    if (p.username) this.index().delete(p.username.toLowerCase())
    p.username = u
    p.usernameAt = now
    this.index().set(u.toLowerCase(), addr)
    this.engine.store.save()
    return this.engine.profile(addr)
  }

  // ---------------- board ----------------
  private hostCard(addr: string, now: number) {
    const p = this.db.profiles[addr]
    return { name: p?.name ?? 'Player', avatar: p?.avatar ?? 'me', frame: p?.frame ?? '', handle: this.handle(addr), online: this.online(addr, now) }
  }
  private isOpenListing(m: MatchRec) {
    return !!m.listing && m.status === 'lobby'
  }
  board(viewer: string, game?: string, now = Date.now()) {
    const items: BoardItem[] = []
    const counts: Record<string, number> = {}
    for (const m of Object.values(this.db.matches)) {
      if (!this.isOpenListing(m)) continue
      const l = m.listing!
      const mine = m.host === viewer
      const booked = m.players.some((p) => p.player.address === viewer) && !mine
      if (l.kind === 'now') {
        if (m.players.length >= m.size) continue
        if (!mine && !this.online(m.host, now)) continue
      } else if (!l.at || now > l.at + NO_SHOW_MS) continue
      const it: BoardItem = {
        code: m.code, game: m.game, mode: m.mode, stake: m.stake, topic: m.game === 'trivia' ? String(m.config.topic ?? '') : undefined, kind: l.kind,
        host: this.hostCard(m.host, now), waitingSec: Math.round((now - m.createdAt) / 1000), at: l.at,
        seat: m.players.length >= m.size ? 'booked' : 'open', mine, booked,
      }
      if (mine || booked || it.seat === 'booked') it.id = m.id
      if (!mine) counts[m.game] = (counts[m.game] ?? 0) + 1
      if (!game || m.game === game || mine) items.push(it)
    }
    const nowList = items.filter((x) => x.kind === 'now').sort((a, b) => Number(b.mine) - Number(a.mine) || b.waitingSec - a.waitingSec).slice(0, 40)
    const sched = items.filter((x) => x.kind === 'sched').sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, 40)
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    return { now: nowList, sched, counts, total, serverNow: now }
  }

  /** Create a board challenge. when: 'now' or minutes ahead (15, 30, 45, 60). Uses the normal create, so stakes are checked the same way. */
  async post(host: string, b: any, now = Date.now()) {
    const when = b?.when === 'now' ? 'now' : Number(b?.when)
    if (when !== 'now' && !(SCHED_CHOICES as readonly number[]).includes(when)) throw bad('Pick a start in 15, 30, 45 or 60 minutes. The latest is 1 hour from now')
    const game = b?.game as GameId
    if (!GAMES[game] || game === 'splat' || game === 'lastbite') throw bad('Pick a two-player game')
    if (!['win', 'save', 'play'].includes(b?.mode)) throw bad('Pick Win or Save')
    const open = Object.values(this.db.matches).filter((m) => m.host === host && m.listing && m.status === 'lobby').length
    if (open >= MAX_OPEN_PER_HOST) throw bad('You have ' + MAX_OPEN_PER_HOST + ' open challenges. Cancel one first')
    const v: any = await this.engine.create(host, { ...b, opp: 'auto', post: true, noNearby: true })
    const m = this.db.matches[v.id]
    m.listing = when === 'now' ? { kind: 'now' } : { kind: 'sched', at: now + when * 60_000, arrived: [] }
    this.engine.store.save()
    return this.engine.view(m, host)
  }

  private byCode(codeIn: string) {
    const code = String(codeIn || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^NMB/, '')
    if (!code) return undefined
    const all = Object.values(this.db.matches).filter((x) => x.code.replace('-', '') === 'NMB' + code)
    return all.find((x) => x.status === 'lobby') ?? all.sort((a, b) => b.createdAt - a.createdAt)[0]
  }

  /** Join from the board or a link. A Play now host who just dropped gets 60 s to come back; nothing is seated meanwhile. */
  async boardJoin(addr: string, codeIn: string, now = Date.now()) {
    const m = this.byCode(codeIn)
    if (!m || m.status !== 'lobby') throw bad('This challenge is gone. Pick another one', 410)
    if (m.players.some((p) => p.player.address === addr)) return { match: this.engine.view(m, addr) }
    if (m.listing?.kind === 'now' && !this.online(m.host, now)) {
      const key = m.id + '|' + addr
      const start = this.waits.get(key) ?? now
      this.waits.set(key, start)
      if (now - start > HOST_WAIT_MS) {
        this.waits.delete(key)
        throw bad(this.handle(m.host) + ' did not come back. No NIM was locked', 410)
      }
      return { wait: { until: start + HOST_WAIT_MS, host: this.hostCard(m.host, now), game: m.game, mode: m.mode, stake: m.stake, code: m.code }, serverNow: now }
    }
    this.waits.delete(m.id + '|' + addr)
    return { match: await this.engine.join(addr, m.code) }
  }
  /** The Engine asks before seating anyone in a Play now challenge. */
  hostAway(m: MatchRec, now = Date.now()) { return m.listing?.kind === 'now' && !this.online(m.host, now) }

  /** Pick a time: say you are in the room. When both players are in, the normal lock-in starts. */
  arrive(addr: string, id: string, now = Date.now()) {
    const m = this.db.matches[id]
    if (!m || m.listing?.kind !== 'sched') throw bad('Match not found', 404)
    if (!m.players.some((p) => p.player.address === addr)) throw bad('Not your match', 403)
    if (m.status !== 'lobby') return this.engine.view(m, addr)
    const at = m.listing.at!
    if (m.players.length < m.size) throw bad('Nobody has booked the other seat yet')
    if (now < at - ROOM_OPENS_MS) throw bad('The room opens 10 min before the start')
    if (now > at + NO_SHOW_MS) throw bad('Too late, this match was cancelled')
    const arrived = (m.listing.arrived ??= [])
    if (!arrived.includes(addr)) arrived.push(addr)
    if (m.players.every((p) => arrived.includes(p.player.address))) this.engine.readyUp(m)
    this.engine.store.save()
    return this.engine.view(m, addr)
  }
  /** Leave a booked seat before the lock-in. Nothing was locked, so nothing moves. */
  unbook(addr: string, id: string) {
    const m = this.db.matches[id]
    if (!m || m.listing?.kind !== 'sched') throw bad('Match not found', 404)
    if (m.host === addr) throw bad('You host this one. Cancel the challenge instead')
    if (m.status !== 'lobby') throw bad('Too late to leave, the lock-in has started')
    m.players = m.players.filter((p) => p.player.address !== addr)
    m.listing.arrived = (m.listing.arrived ?? []).filter((a) => a !== addr)
    this.engine.store.save()
    return this.engine.view(m, addr)
  }

  /** Board rules the engine runs every second for open listings. Returns true when it took care of the match. */
  tick(m: MatchRec, now = Date.now()): boolean {
    const l = m.listing
    if (!l || m.status !== 'lobby') return false
    if (l.kind === 'sched') {
      if (now > (l.at ?? 0) + NO_SHOW_MS) {
        if (m.players.length < m.size) void this.engine.cancelMatch(m, 'Nobody booked this time. Nothing was locked')
        else {
          l.noShow = m.players.map((p) => p.player.address).filter((a) => !(l.arrived ?? []).includes(a))
          void this.engine.cancelMatch(m, 'No-show: a player had not arrived 5 min after the start. No NIM was locked')
        }
      }
      return true
    }
    const last = Math.max(this.seen.get(m.host) ?? 0, this.db.profiles[m.host]?.lastSeen ?? 0, m.createdAt)
    if (now - last > NOW_TTL_MS) void this.engine.cancelMatch(m, 'The host did not come back within 24 hours. Nothing was locked')
    return true
  }

  // ---------------- calendar ----------------
  ics(codeIn: string, base: string) {
    const m = this.byCode(codeIn)
    if (!m || m.listing?.kind !== 'sched' || !m.listing.at) throw bad('No scheduled challenge with that code', 404)
    const at = m.listing.at
    const f = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const name = GAMES[m.game].name
    const stake = m.mode === 'play' ? 'Free play' : m.stake + ' NIM each'
    const link = challengeLink(base, m.code)
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nimbles//Challenge//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', 'UID:' + m.id + '@nimbles', 'DTSTAMP:' + f(Date.now()), 'DTSTART:' + f(at), 'DTEND:' + f(at + 15 * 60_000),
      'SUMMARY:' + esc('Nimbles: ' + name + ' · ' + stake),
      'DESCRIPTION:' + esc('Your ' + name + ' match on Nimbles. The room opens 10 min before the start. Arrive within 5 min of the start or the match is cancelled. No NIM is locked until both players accept. Open the challenge: ' + link),
      'URL:' + link, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc('Your Nimbles room is open'), 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
    ]
    return { name: 'nimbles-' + m.code.toLowerCase() + '.ics', body: lines.join('\r\n') + '\r\n' }
  }

  // ---------------- rematch and Double-or-Nothing ----------------
  private rematchable(m: MatchRec) {
    return m.status === 'settled' && m.size === 2 && m.players.length === 2 && m.players.every((p) => !p.isBot) && !m.tourney && ['play', 'win', 'save'].includes(m.mode)
  }
  private fresh(m: MatchRec, now: number) {
    const r = m.rematch
    if (r && r.status === 'open' && now > r.until) { r.status = 'cancelled'; r.decidedAt = r.until }
    return r
  }
  /** What the viewer may offer: same stake always; double only when both wallets cover it, otherwise the most both can cover. */
  options(m: MatchRec, viewer: string, now = Date.now()) {
    const chain = m.chain ?? 0
    const base = m.stake
    const out = { same: base, chain, max: MAX_DOUBLES, double: { state: 'none' as 'none' | 'full' | 'capped' | 'maxed' | 'unknown', stake: 0 } }
    if (m.mode === 'play') return out
    if (chain >= MAX_DOUBLES) { out.double.state = 'maxed'; return out }
    const bal = m.players.map((p) => m.afford?.[p.player.address]).map((a) => (a && now - a.at < AFFORD_TTL_MS ? a.luna : null))
    if (bal.some((x) => x === null)) { out.double.state = 'unknown'; return out }
    const cover = Math.floor((Math.min(...(bal as number[])) / LUNA) * 100) / 100
    const dbl = base * 2
    if (escrowRequired(m.mode, dbl) <= Math.min(...(bal as number[]))) out.double = { state: 'full', stake: dbl }
    else if (Math.floor(cover) > base) out.double = { state: 'capped', stake: Math.floor(cover) }
    return out
  }
  async rematch(addr: string, id: string, b: any, now = Date.now()) {
    const m = this.db.matches[id]
    if (!m || !m.players.some((p) => p.player.address === addr)) throw bad('Match not found', 404)
    if (!this.rematchable(m)) throw bad('A rematch is for two-player matches between people')
    const other = m.players.find((p) => p.player.address !== addr)!.player.address
    const r = this.fresh(m, now)
    const act = String(b?.action ?? '')
    if (b?.luna !== undefined) {
      const luna = Math.floor(Number(b.luna))
      if (Number.isFinite(luna) && luna >= 0 && luna < 1e15) (m.afford ??= {})[addr] = { luna, at: now }
    }
    if (act === 'balance') { this.engine.store.save(); return this.rematchView(m, addr, now) }
    if (act === 'offer') {
      if (r?.status === 'accepted') throw bad('The rematch already started')
      if (r?.status === 'open') throw bad(r.from === addr ? 'Your request is still open' : 'They already asked. Answer their request')
      if (r?.status === 'declined' && r.from === addr && now < (r.decidedAt ?? 0) + REMATCH_COOLDOWN_MS) {
        throw bad('They said no. You can ask again in ' + Math.ceil(((r.decidedAt ?? 0) + REMATCH_COOLDOWN_MS - now) / 1000) + ' s', 429)
      }
      const kind = b?.kind === 'double' ? 'double' : 'same'
      let stake = m.stake
      let chain = 0
      if (kind === 'double') {
        const o = this.options(m, addr, now).double
        if (o.state === 'maxed') throw bad('3 doubles in a row is the max. A rematch keeps the same stake')
        if (o.state === 'unknown') throw bad('Checking both balances. Try again in a moment')
        if (o.state === 'none') throw bad('One of you cannot cover a higher stake. Play a rematch at the same stake')
        stake = o.stake
        chain = (m.chain ?? 0) + 1
      }
      m.rematch = { from: addr, to: other, kind, stake, chain, at: now, until: now + REMATCH_WINDOW_MS, status: 'open' }
    } else if (act === 'cancel') {
      if (!r || r.status !== 'open' || r.from !== addr) throw bad('No open request to cancel')
      r.status = 'cancelled'; r.decidedAt = now
    } else if (act === 'decline') {
      if (!r || r.status !== 'open' || r.to !== addr) throw bad('No request to answer')
      r.status = 'declined'; r.decidedAt = now
    } else if (act === 'accept') {
      if (!r || r.status !== 'open' || r.to !== addr) throw bad('That request ran out. Ask for a new one', 410)
      if (r.kind === 'double') {
        const mine = m.afford?.[addr]
        if (mine && escrowRequired(m.mode, r.stake) > mine.luna) throw bad('Your wallet cannot cover ' + r.stake + ' NIM right now')
      }
      const v: any = await this.engine.create(r.from, { game: m.game, mode: m.mode, opp: 'invite', stake: r.stake, config: { ...m.config } })
      const nm = this.db.matches[v.id]
      nm.players.push({ player: this.engine.playerOf(addr), funded: false, escrowed: 0 })
      nm.chain = r.chain
      nm.rematchOf = m.id
      this.engine.readyUp(nm)
      r.status = 'accepted'; r.decidedAt = now; r.matchId = nm.id
    } else throw bad('Unknown action')
    this.engine.store.save()
    return this.rematchView(m, addr, now)
  }
  rematchView(m: MatchRec, viewer: string, now = Date.now()) {
    if (!this.rematchable(m) || !m.players.some((p) => p.player.address === viewer)) return undefined
    const r = this.fresh(m, now)
    const cooldownUntil = r?.status === 'declined' && r.from === viewer ? (r.decidedAt ?? 0) + REMATCH_COOLDOWN_MS : 0
    return { offer: r ? { ...r } : null, options: this.options(m, viewer, now), cooldownUntil }
  }
  /** Open rematch requests waiting for this player (shown from any screen). */
  incoming(addr: string, now = Date.now()) {
    const out: { id: string; game: GameId; kind: RematchRec['kind']; stake: number; chain: number; from: { name: string; handle: string; avatar: string }; until: number }[] = []
    for (const m of Object.values(this.db.matches)) {
      const r = m.rematch
      if (!r || r.to !== addr || r.status !== 'open' || now > r.until) continue
      const p = this.db.profiles[r.from]
      out.push({ id: m.id, game: m.game, kind: r.kind, stake: r.stake, chain: r.chain, from: { name: p?.name ?? 'Player', handle: this.handle(r.from), avatar: p?.avatar ?? 'me' }, until: r.until })
    }
    return out
  }
  /** Things on the board that need this player now: a joiner in your Play now challenge, or a booked room that opened. */
  alerts(addr: string, now = Date.now()) {
    const out: { id: string; kind: 'joined' | 'room'; game: GameId; stake: number; who: string; at?: number }[] = []
    for (const m of Object.values(this.db.matches)) {
      if (!m.listing || !m.players.some((p) => p.player.address === addr)) continue
      const other = m.players.find((p) => p.player.address !== addr)
      if (m.status === 'funding' && !m.players.find((p) => p.player.address === addr)!.funded) out.push({ id: m.id, kind: 'joined', game: m.game, stake: m.stake, who: other ? this.handle(other.player.address) : '' })
      else if (m.status === 'lobby' && m.listing.kind === 'sched' && m.players.length >= m.size && now >= (m.listing.at ?? 0) - ROOM_OPENS_MS && !(m.listing.arrived ?? []).includes(addr)) {
        out.push({ id: m.id, kind: 'room', game: m.game, stake: m.stake, who: other ? this.handle(other.player.address) : '', at: m.listing.at })
      }
    }
    return out
  }

  // ---------------- links and spectating ----------------
  watchCount(id: string, now = Date.now()) {
    const w = this.watchers.get(id)
    if (!w) return 0
    let n = 0
    for (const [a, t] of w) { if (now - t < WATCH_MS) n++; else w.delete(a) }
    return n
  }
  private noteWatcher(id: string, addr: string, now: number) {
    let w = this.watchers.get(id)
    if (!w) this.watchers.set(id, (w = new Map()))
    w.set(addr, now)
  }
  /** What a challenge link shows: the challenge, whether the seat is open, and the match id once it is live. */
  landing(viewer: string, codeIn: string, now = Date.now()) {
    const m = this.byCode(codeIn)
    if (!m) throw bad('No challenge with that code', 404)
    const h = this.db.profiles[m.host]
    const isPlayer = m.players.some((p) => p.player.address === viewer)
    if (!isPlayer && m.status === 'lobby') { let o = this.opened.get(m.id); if (!o) this.opened.set(m.id, (o = new Set())); o.add(viewer) }
    const open = m.status === 'lobby' && m.players.length < m.size && !(m.listing?.kind === 'sched' && now > (m.listing.at ?? 0))
    return {
      id: m.id, code: m.code, game: m.game, mode: m.mode, stake: m.stake, status: m.status, size: m.size, listing: m.listing ?? null,
      host: { name: h?.name ?? 'Player', avatar: h?.avatar ?? 'me', handle: this.handle(m.host), level: h ? levelFor(h.xp).level : 1, wins: h?.wins ?? 0, played: h?.played ?? 0, online: this.online(m.host, now) },
      players: m.players.map((p) => ({ name: p.player.name, avatar: p.player.avatar, handle: this.handle(p.player.address) })),
      seat: open ? 'open' : 'taken', isPlayer, isHost: m.host === viewer, waitingSec: Math.round((now - m.createdAt) / 1000),
      watchable: ['ready', 'playing', 'settled'].includes(m.status), spectators: this.watchCount(m.id, now), serverNow: now,
    }
  }
  /** Read-only view for anyone signed in. Same data the players get, minus anything private. No delay. */
  watch(viewer: string, id: string, seenShot?: number, now = Date.now()) {
    const m = this.db.matches[id]
    if (!m) throw bad('Match not found', 404)
    this.engine.tick(m)
    if (!['funding', 'ready', 'playing', 'settled'].includes(m.status)) throw bad('This match has not started yet', 409)
    if (!m.players.some((p) => p.player.address === viewer)) this.noteWatcher(id, viewer, now)
    const v: any = this.engine.view(m, undefined, seenShot)
    if (v.trivia) v.trivia = { topic: v.trivia.topic, count: v.trivia.count }
    for (const p of v.players) { delete p.paidFrom; if (m.status !== 'settled' && p.result) p.result = { score: 0, time: 0, done: true } }
    delete v.escrow
    delete v.afford
    delete v.rematch
    v.spectators = this.watchCount(id, now)
    v.spectating = true
    return v
  }
}

/** The Nimiq Pay mini-app link for a challenge: https://nimpay.app/miniapps/open/{host}/?c=CODE (path and query are kept). */
export function challengeLink(base: string, code: string) {
  const host = base.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return 'https://nimpay.app/miniapps/open/' + host + '/?c=' + code.replace(/^NMB-/, '')
}
export { shortAddress }
