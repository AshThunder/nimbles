// Friend challenges and tournament matches, seen from any screen. Before this, a challenge only showed up on the
// Friends tab (and only while it was open), so most challenges ran out with the friend never knowing.
import { api, type Alert, type Challenge, type RematchIn } from './api'
import { esc, sfx } from './lib'
import { go } from './state'
import { setChallengeCount } from './ui'
import { GAMES, type GameId } from '../../shared/types'

const POLL_MS = 15_000
const dismissed = new Set<string>(JSON.parse(sessionStorage.getItem('nb:dismissed') ?? '[]'))
let timer: ReturnType<typeof setTimeout> | undefined
let bar: HTMLDivElement | null = null
let last: { challenges: Challenge[]; tourney: { id: string; tourney: string } | null; rematch: RematchIn[]; alerts: Alert[] } = { challenges: [], tourney: null, rematch: [], alerts: [] }
let seen = new Set<string>()

const onMatchScreen = () => /^#\/m\//.test(location.hash)

function paint() {
  bar ??= Object.assign(document.createElement('div'), { className: 'cbar', role: 'status' })
  if (!bar.isConnected) document.body.appendChild(bar)
  const c = last.challenges.find((x) => !dismissed.has(x.id))
  const t = last.tourney && !dismissed.has('t:' + last.tourney.id) ? last.tourney : null
  // the Friends tab shows a count too
  setChallengeCount(last.challenges.length)
  document.querySelectorAll<HTMLElement>('[data-badge="friends"]').forEach((el) => { el.textContent = last.challenges.length ? String(last.challenges.length) : '' })
  // a rematch request, a rival who joined your Play now challenge, or a booked room that opened
  const rq = last.rematch.find((x) => !dismissed.has('r:' + x.id + ':' + x.until))
  const al = last.alerts.find((x) => !dismissed.has('a:' + x.id + ':' + x.kind))
  if (onMatchScreen() || (!c && !t && !rq && !al)) { bar.hidden = true; return }
  bar.hidden = false
  if (rq) {
    const game = GAMES[rq.game as GameId]?.name ?? rq.game
    bar.innerHTML = `<span class="t"><b>${esc(rq.from.handle || rq.from.name)} wants a ${rq.kind === 'double' ? 'double' : 'rematch'}</b><span>${esc(game)} · ${rq.stake ? rq.stake + ' NIM' : 'Free'}${rq.chain ? ' · double ' + rq.chain + ' of 3' : ''}</span></span><button class="btn gold sm" data-cb="open" data-id="${esc(rq.id)}">Open</button><button class="btn ghost sm" data-cb="hide" data-id="r:${esc(rq.id)}:${rq.until}">Not now</button>`
  } else if (al) {
    const game = GAMES[al.game as GameId]?.name ?? al.game
    bar.innerHTML = al.kind === 'joined'
      ? `<span class="t"><b>${esc(al.who)} joined your challenge</b><span>${esc(game)} · lock in to start</span></span><button class="btn gold sm" data-cb="open" data-id="${esc(al.id)}">Lock in</button><button class="btn ghost sm" data-cb="hide" data-id="a:${esc(al.id)}:joined">Later</button>`
      : `<span class="t"><b>Your match room is open</b><span>${esc(game)} with ${esc(al.who)} · tap I am here</span></span><button class="btn gold sm" data-cb="open" data-id="${esc(al.id)}">Go</button><button class="btn ghost sm" data-cb="hide" data-id="a:${esc(al.id)}:room">Later</button>`
  } else if (t) {
    bar.innerHTML = `<span class="t"><b>${esc(t.tourney)}</b><span>Your knockout match is ready. Lock in before the round ends</span></span><button class="btn gold sm" data-cb="open" data-id="${esc(t.id)}">Open</button><button class="btn ghost sm" data-cb="hide" data-id="t:${esc(t.id)}">Later</button>`
  } else if (c) {
    const game = GAMES[c.game as GameId]?.name ?? c.game
    const stake = c.mode === 'play' ? 'Free' : `${c.stake} NIM`
    bar.innerHTML = `<span class="t"><b>${esc(c.from.name)} challenged you</b><span>${esc(game)} · ${stake}</span></span><button class="btn gold sm" data-cb="accept" data-code="${esc(c.code)}">Accept</button><button class="btn ghost sm" data-cb="hide" data-id="${esc(c.id)}">Not now</button>`
  }
}

async function poll() {
  clearTimeout(timer)
  if (document.visibilityState !== 'hidden') {
    try {
      const r = await api.challenges()
      last = { challenges: r.challenges, tourney: r.tourney, rematch: r.rematch ?? [], alerts: r.alerts ?? [] }
      const keys = [...r.challenges.map((x) => x.id), ...last.rematch.map((x) => 'r' + x.id + x.until), ...last.alerts.map((x) => 'a' + x.id + x.kind)]
      const fresh = keys.filter((x) => !seen.has(x))
      if (fresh.length) sfx('ui/open')
      seen = new Set(keys)
      paint()
    } catch { /* offline or signed out: try again later */ }
  }
  timer = setTimeout(() => void poll(), POLL_MS)
}

export function startChallengePoll() {
  if (timer) return
  document.addEventListener('click', async (ev) => {
    const el = (ev.target as HTMLElement | null)?.closest?.('[data-cb]') as HTMLElement | null
    if (!el) return
    ev.preventDefault()
    const act = el.dataset.cb
    if (act === 'hide') {
      dismissed.add(el.dataset.id!)
      sessionStorage.setItem('nb:dismissed', JSON.stringify([...dismissed]))
      return paint()
    }
    if (act === 'open') { bar!.hidden = true; return go('/m/' + el.dataset.id) }
    if (act === 'accept') {
      el.setAttribute('disabled', '')
      try {
        const v = await api.join(el.dataset.code!)
        bar!.hidden = true
        sfx('ui/confirm')
        go('/m/' + v.id)
      } catch (e: any) {
        el.removeAttribute('disabled')
        bar!.innerHTML = `<span class="t"><b>Could not join</b><span>${esc(e?.message ?? 'Try again')}</span></span><button class="btn ghost sm" data-cb="hide" data-id="err">OK</button>`
      }
      void poll()
    }
  })
  window.addEventListener('hashchange', paint)
  // presence for Play now challenges: every signed-in call marks you online, so the 15 s poll keeps it fresh for free.
  // Going to the background tells the server at once, so nobody waits on a host who left.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void poll(); else void api.presence(true).catch(() => {}) })
  window.addEventListener('pagehide', () => { void api.presence(true).catch(() => {}) })
  void poll()
}
