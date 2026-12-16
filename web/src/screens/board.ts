// The Match me page (Quick match plus the Open challenges board), the Create sheet, the 60 s wait for a host who dropped,
// challenge link landing, the share sheet and the read-only spectator view.
import { api, ApiErr, liveSeen, serverNow, type Board, type BoardItem, type JoinWait, type Landing, type MatchView } from '../api'
import { actions, avatar, esc, fmtTime, glyph, GLYPH_BG, ic, keepScroll, pipImg, sfx, tap, toast, $ } from '../lib'
import { S, go, route } from '../state'
import { coin, errBox, pipRow, topbar } from '../ui'
import { GAMES, LUNA, isSoon, type GameId } from '../../../shared/types'
import { shortAddress } from '../../../shared/handle'
import { replayChess, type ChessLive } from '../../../shared/chessgame'
import type { PoolLive } from '../../../shared/poolgame'
import type { BlokadeLive } from '../../../shared/blokadegame'
import { createTable } from '../games/poolDraw'

export const FEATURED: GameId[] = ['chess', 'pool', 'blokade', 'trivia']
const SHORT: Partial<Record<GameId, string>> = { chess: 'Chess', pool: 'Pool', blokade: 'Blokade', trivia: 'Trivia', solitaire: 'Solitaire', sudoku: 'Sudoku', bubble: 'Bubble', word: 'Words', darts: 'Darts', blocks: 'Blocks', speedmath: 'Math', spider: 'Spider', dominoes: 'Domino', blitz: '21', bowling: 'Bowling', carrom: 'Carrom', ghost: 'Ghost' }
export const DUEL_GAMES = (Object.keys(GAMES) as GameId[]).filter((g) => !isSoon(g) && g !== 'splat' && g !== 'lastbite')
const MODE: Record<string, string> = { win: 'Win', save: 'Save', play: 'Free' }
const STAKE_CHIPS = [10, 25, 50, 100]
const SCHED = [15, 30, 45, 60] as const

export const gtile = (g: string, size = 44, r = 12) => `<span class="gt" style="width:${size}px;height:${size}px;border-radius:${r}px;background:${GLYPH_BG[g] ?? 'var(--ink)'}">${glyph(g)}</span>`
export const who = (h: string) => `<span class="h ${h.startsWith('@') ? '' : 'addr'}">${esc(h)}</span>`
export const clockAt = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const startsIn = (ms: number) => (ms <= 0 ? 'now' : ms < 60_000 ? Math.ceil(ms / 1000) + ' s' : Math.ceil(ms / 60_000) + ' min')
const waited = (s: number) => (s < 60 ? Math.max(1, s) + ' s' : s < 3600 ? Math.floor(s / 60) + ' min' : Math.floor(s / 3600) + ' h')
export const winnerGets = (mode: string, stake: number) => Math.round(stake * 2 * (mode === 'save' ? 0.975 : 0.95) * 100) / 100
const canStake = () => !(S.wallet.kind === 'preview' && !S.cfg.mock)

/** The Nimiq Pay mini-app link. Nimiq Pay keeps the path and the query (not the #hash), so the code rides in ?c= */
export const challengeLink = (code: string) => `https://nimpay.app/miniapps/open/${location.host}/?c=${code.replace(/^NMB-/, '')}`
export const shortCode = (code: string) => code.replace(/^NMB-/, '')

/** Copy text in any webview: the Clipboard API first, then a hidden textarea. */
export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true } catch { /* blocked in some webviews */ }
  try {
    const t = document.createElement('textarea')
    t.value = text
    t.setAttribute('readonly', '')
    t.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.appendChild(t)
    t.select()
    const ok = document.execCommand('copy')
    t.remove()
    return ok
  } catch { return false }
}
/** Open a link outside the mini app when the host allows it (X, Telegram, calendars). */
export function openOut(url: string) {
  const w = window.open(url, '_blank', 'noopener')
  if (!w) location.href = url
}

const XLOGO = '<svg class="i" viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><path d="M17.6 3h3.3l-7.2 8.2L22.2 21h-6.6l-5.2-6.8L4.5 21H1.2l7.7-8.8L1.8 3h6.8l4.7 6.2L17.6 3zm-1.2 16h1.8L7.7 4.9H5.8L16.4 19z"/></svg>'
const TGLOGO = '<svg class="i" viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><path d="M21.5 3.4 2.9 10.6c-1.2.5-1.2 1.2-.2 1.5l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.8-1.4-2zM8.3 13.2l9.9-6.2c.5-.3.9-.1.6.2l-8.2 7.4-.3 3.4-1.4-4.3-.6-.5z"/></svg>'

export const shareText = (m: { game: string; mode: string; stake: number }) =>
  m.mode === 'play' ? `Play me at ${GAMES[m.game as GameId]?.name ?? m.game} on Nimbles.` : `I put ${m.stake} NIM on ${GAMES[m.game as GameId]?.name ?? m.game}. Beat me and take the pot.`

/** The share sheet: preview, message, link with Copy, X, Telegram, the system share sheet and a QR. */
export function shareSheet(m: { game: string; mode: string; stake: number; code: string }, st: { copied?: boolean }) {
  const link = challengeLink(m.code)
  const g = GAMES[m.game as GameId]?.name ?? m.game
  const sb = (act: string, icn: string, label: string) => `<button class="sb" data-act="${act}"><span class="si">${icn}</span><span>${label}</span></button>`
  return `<div class="scrim" data-act="shx"></div><div class="sheet mk" role="dialog" aria-label="Share challenge"><div class="grab"></div>
    <div class="sh-h" style="align-items:center"><div><div class="sh-t">Share challenge</div><div class="sub">Send it to a friend or post it</div></div><button class="sh-x" data-act="shx" aria-label="Close">${ic('x', 's20')}</button></div>
    <div class="sticket"><div class="sth">${gtile(m.game, 44, 12)}<div class="tx"><b>${esc(g)}${m.mode === 'play' ? '' : ' · ' + m.stake + ' NIM'}</b><span>${MODE[m.mode] ?? m.mode} mode · from ${esc(S.me.handle ?? shortAddress(S.me.address))}</span></div><span class="mtag ${m.mode}">${MODE[m.mode] ?? ''}</span></div>
    <div class="smsg">${esc(shareText(m))}</div></div>
    <div class="linkbox"><span class="u">${esc(link.replace(/^https:\/\//, ''))}</span>${st.copied ? `<button class="cp done" data-act="shcopy">${ic('check', 's16')}Copied</button>` : `<button class="cp" data-act="shcopy">${ic('copy', 's16')}Copy</button>`}</div>
    <div class="sharegrid">${sb('shx-post', XLOGO, 'Post on X')}${sb('shtg', TGLOGO, 'Telegram')}${sb('shmore', ic('share-2'), 'More')}${sb('shqr', ic('qr-code'), 'Show QR')}</div>
    <div class="fxn">${ic('info', 's16')}<span>Opens straight in Nimiq Pay. If the seat is taken, the link turns into a live watch view</span></div></div>`
}
/** Actions for the share sheet. redraw() repaints the screen that holds it. */
export function shareActions(get: () => { game: string; mode: string; stake: number; code: string }, st: { open: boolean; copied?: boolean; qr?: boolean }, redraw: () => void) {
  return {
    share: () => { tap(); st.open = true; st.copied = false; redraw() },
    shx: () => { st.open = false; redraw() },
    shcopy: async () => { const m = get(); st.copied = await copyText(challengeLink(m.code)); if (!st.copied) toast('Your link is ' + challengeLink(m.code)); else sfx('ui/confirm'); redraw() },
    'shx-post': () => { const m = get(); openOut('https://x.com/intent/post?text=' + encodeURIComponent(shareText(m)) + '&url=' + encodeURIComponent(challengeLink(m.code))) },
    shtg: () => { const m = get(); openOut('https://t.me/share/url?url=' + encodeURIComponent(challengeLink(m.code)) + '&text=' + encodeURIComponent(shareText(m))) },
    shmore: async () => {
      const m = get()
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> }
      if (typeof nav.share === 'function') { try { await nav.share({ title: 'Nimbles', text: shareText(m), url: challengeLink(m.code) }); return } catch (e: any) { if (e?.name === 'AbortError') return } }
      st.copied = await copyText(shareText(m) + ' ' + challengeLink(m.code))
      toast(st.copied ? 'Link copied' : 'Your link is ' + challengeLink(m.code))
      redraw()
    },
    shqr: () => { st.open = false; st.qr = true; redraw() },
  }
}

// ---------------- Match me page ----------------
const filterBar = (b: Board | null, sel: string) => {
  const counts = b?.counts ?? {}
  const extra = (Object.keys(counts) as GameId[]).filter((g) => !FEATURED.includes(g)).sort((a, c) => (counts[c] ?? 0) - (counts[a] ?? 0))
  // the four games with the most open challenges, the featured ones first when tied
  const games = [...FEATURED, ...extra].sort((a, c) => (counts[c] ?? 0) - (counts[a] ?? 0) || [...FEATURED, ...extra].indexOf(a) - [...FEATURED, ...extra].indexOf(c)).slice(0, 4)
  if (sel !== 'all' && !games.includes(sel as GameId)) games[3] = sel as GameId
  const chip = (id: string, label: string, icon: string, n: number) => {
    const on = sel === id
    return `<button class="fc ${on ? 'on' : ''}" data-act="filter" data-id="${id}" aria-pressed="${on}">${on ? `<span class="fck">${ic('check')}</span>` : ''}${icon}<span>${esc(label)}</span><span class="cnt">${n}</span></button>`
  }
  return `<div class="filters fgrid mm" role="group" aria-label="Filter by game">${chip('all', 'All', `<span class="fgi allg">${ic('swords', 's16')}</span>`, b?.total ?? 0)}${games.map((g) => chip(g, SHORT[g] ?? GAMES[g].name, `<span class="fgi" style="background:${GLYPH_BG[g]}">${glyph(g)}</span>`, counts[g] ?? 0)).join('')}</div>`
}
const nowRow = (x: BoardItem, pressed: string) => {
  const btn = x.mine ? `<button class="jbtn mine" data-act="open" data-id="${x.id}">Yours</button>` : `<button class="jbtn ${pressed === x.code ? 'pressed' : ''}" data-act="join" data-code="${esc(x.code)}" data-stake="${x.stake}" data-mode="${x.mode}">Join</button>`
  return `<div class="crow mm">${gtile(x.game)}<div class="tx"><b>${esc(GAMES[x.game as GameId]?.name ?? x.game)}<span class="mtag ${x.mode}">${MODE[x.mode] ?? x.mode}</span></b><div class="m">${x.host.online ? '<span class="odot" title="Online"></span>' : ''}${who(x.host.handle)}<span class="dot"></span><span class="w">${waited(x.waitingSec)}</span></div></div><div class="rt"><span class="st">${x.mode === 'play' ? 'Free' : `${x.stake}<small>NIM</small>`}</span>${btn}</div></div>`
}
const schedRow = (x: BoardItem, now: number) => {
  const btn = x.mine ? `<button class="jbtn mine" data-act="open" data-id="${x.id}">Yours</button>`
    : x.booked ? `<button class="jbtn mine" data-act="open" data-id="${x.id}">Booked</button>`
    : x.seat === 'booked' ? `<button class="jbtn watch" data-act="land" data-code="${esc(x.code)}">Watch</button>`
    : `<button class="jbtn" data-act="book" data-code="${esc(x.code)}" data-stake="${x.stake}" data-mode="${x.mode}">Book</button>`
  const pill = `<span class="seat ${x.seat === 'booked' ? 'bk' : 'op'}">${x.seat === 'booked' ? ic('check', 's16') : ''}${x.seat === 'booked' ? 'Booked' : 'Open'}</span>`
  return `<div class="crow mm sch">${gtile(x.game)}<div class="tx"><b>${esc(GAMES[x.game as GameId]?.name ?? x.game)}<span class="mtag ${x.mode}">${MODE[x.mode] ?? x.mode}</span></b><div class="m">${who(x.host.handle)}<span class="dot"></span><span class="at">${clockAt(x.at!)}</span></div><div class="m2"><span class="w cdx" data-at="${x.at}">${ic('clock', 's16')}Starts in ${startsIn(x.at! - now)}</span></div></div><div class="rt"><span class="st">${x.mode === 'play' ? 'Free' : `${x.stake}<small>NIM</small>`}</span>${pill}${btn}</div></div>`
}
const sechead = (title: string, small: string, right = '') => `<div class="sh2"><b>${title}</b><small>${small}</small><span class="fx-sp"></span>${right}</div>`

type CreateState = { kind: 'now' | 'sched'; mins: number; game: GameId; mode: 'win' | 'save'; stake: number; more: boolean; busy: boolean; err: string }
export const newCreate = (game: GameId = 'chess'): CreateState => ({ kind: 'now', mins: 30, game, mode: 'win', stake: 25, more: false, busy: false, err: '' })

function createSheet(c: CreateState) {
  const seg = (key: 'now' | 'sched', icn: string, t: string, d: string) => {
    const on = c.kind === key
    return `<button class="topt ${on ? 'on' : ''}" data-act="ckind" data-k="${key}" aria-pressed="${on}">${on ? ic('check') : ''}<span class="k">${ic(icn, 's16')}${t}</span><span class="d">${d}</span></button>`
  }
  const startAt = serverNow() + c.mins * 60_000
  const when = c.kind === 'now'
    ? `<div class="fxn">${ic('info', 's16')}<span>Shown on the board only while you are online. If you drop, it is hidden until you return</span></div>`
    : `<div class="tchips">${SCHED.map((n) => { const on = c.mins === n; return `<button class="pc tchip ${on ? 'on' : ''}" data-act="cmins" data-n="${n}" aria-pressed="${on}">${on ? ic('check', 's16') : ''}${n === 60 ? '1 hour' : n === 15 ? 'In 15 min' : n + ' min'}</button>` }).join('')}</div><div class="startsat">${ic('clock', 's16')}<span>Starts <b>${clockAt(startAt)}</b> ${new Date(startAt).getDate() === new Date().getDate() ? 'today' : 'tomorrow'} · your local time</span></div>`
  const list = c.more ? DUEL_GAMES : [...new Set([...FEATURED, c.game])]
  const games = list.map((g) => { const on = c.game === g; return `<button class="gopt ${on ? 'on' : ''}" data-act="cgame" data-id="${g}" aria-pressed="${on}">${on ? ic('check') : ''}${gtile(g, 32, 9)}<span>${esc(GAMES[g].name)}</span></button>` }).join('')
  const modes = (['win', 'save'] as const).map((k) => { const on = c.mode === k; return `<button class="mopt ${on ? 'on' : ''}" data-act="cmode" data-m="${k}" aria-pressed="${on}">${on ? ic('check') : ''}<b>${k === 'win' ? 'Win' : 'Save'}</b><span>${k === 'win' ? 'Winner takes the pot' : 'Pot goes to your jar'}</span></button>` }).join('')
  const stakes = STAKE_CHIPS.map((s) => { const on = c.stake === s; return `<button class="pc stk ${on ? 'on' : ''}" data-act="cstake" data-n="${s}" aria-pressed="${on}">${on ? ic('check') : ''}${s}<small>NIM</small></button>` }).join('')
  return `<div class="scrim" data-act="cx"></div><div class="sheet mk" role="dialog" aria-label="Create a challenge"><div class="grab"></div>
    <div class="sh-h" style="align-items:center"><div><div class="sh-t">Create a challenge</div><div class="sub">Goes on the Match me board for anyone to join</div></div><button class="sh-x" data-act="cx" aria-label="Close">${ic('x', 's20')}</button></div>
    <div class="fsec"><span class="slab">When</span><div class="topts">${seg('now', 'zap', 'Play now', 'Listed while you are online')}${seg('sched', 'clock', 'Pick a time', 'Starts within 1 hour')}</div>${when}</div>
    <div class="fsec"><div class="slabrow"><span class="slab">Game</span><button class="linkb" data-act="cmore">${c.more ? 'Fewer games' : 'More games'}</button></div><div class="gopts">${games}</div></div>
    <div class="fsec"><span class="slab">Mode</span><div class="mopts">${modes}</div></div>
    <div class="fsec"><div class="fl2 slabrow"><span class="slab">Stake</span><small>NIM each</small></div><div class="fxstk">${stakes}</div></div>
    <div class="sumline"><span>${c.stake} NIM each · winner gets ${winnerGets(c.mode, c.stake)} NIM · no NIM locked until both accept</span></div>
    ${c.err ? errBox(c.err) : ''}
    <div style="display:flex;gap:10px"><button class="btn ghost" data-act="cinvite" style="flex:1;height:52px;white-space:nowrap;padding:0 12px" ${c.busy ? 'disabled' : ''}>${ic('link', 's20')}Invite link</button><button class="btn gold" data-act="cpost" style="flex:1.4;height:52px;white-space:nowrap" ${c.busy ? 'disabled' : ''}>${ic('swords', 's20')}${c.kind === 'now' ? 'Post challenge' : 'Schedule challenge'}</button></div></div>`
}
function createActions(c: CreateState, redraw: () => void, close: () => void) {
  const body = () => ({ game: c.game, mode: c.mode, stake: c.stake, config: c.game === 'trivia' ? { topic: 'General knowledge', count: 5 } : {} })
  const guard = () => {
    if (!canStake()) { c.err = 'Open Nimbles inside Nimiq Pay to stake NIM'; redraw(); return false }
    // no balance check here: Nimiq Pay can read 0 for a moment, and the lock-in payment is the real guard (as in the rest of the app)
    return true
  }
  return {
    cx: () => { sfx('ui/back'); close() },
    ckind: (el: HTMLElement) => { tap(); c.kind = el.dataset.k === 'sched' ? 'sched' : 'now'; redraw() },
    cmins: (el: HTMLElement) => { tap(); c.mins = Number(el.dataset.n); redraw() },
    cgame: (el: HTMLElement) => { tap(); c.game = el.dataset.id as GameId; redraw() },
    cmore: () => { tap(); c.more = !c.more; redraw() },
    cmode: (el: HTMLElement) => { tap(); c.mode = el.dataset.m === 'save' ? 'save' : 'win'; redraw() },
    cstake: (el: HTMLElement) => { tap(); c.stake = Number(el.dataset.n); redraw() },
    cpost: async () => {
      if (c.busy || !guard()) return
      c.busy = true; c.err = ''; redraw()
      try {
        const m = await api.boardPost({ ...body(), when: c.kind === 'now' ? 'now' : c.mins })
        sfx('ui/confirm')
        go('/m/' + m.id)
      } catch (e: any) { c.err = e.message; c.busy = false; sfx('ui/error'); redraw() }
    },
    cinvite: async () => {
      if (c.busy || !guard()) return
      c.busy = true; c.err = ''; redraw()
      try {
        const m = await api.create({ ...body(), opp: 'invite' })
        sfx('ui/confirm')
        sessionStorage.setItem('nb:share', m.id)
        go('/m/' + m.id)
      } catch (e: any) { c.err = e.message; c.busy = false; sfx('ui/error'); redraw() }
    },
  }
}

route('/lobby', async (root) => {
  let b: Board | null = null
  let err = ''
  let sel = sessionStorage.getItem('nb:bfilter') || 'all'
  let pressed = ''
  let creating: CreateState | null = sessionStorage.getItem('nb:create') ? newCreate((sessionStorage.getItem('nb:create') as GameId) || 'chess') : null
  sessionStorage.removeItem('nb:create')
  if (creating && !GAMES[creating.game]) creating.game = 'chess'
  let timer: ReturnType<typeof setTimeout> | undefined
  let tick: ReturnType<typeof setInterval> | undefined
  const list = () => {
    if (!b) return { now: [] as BoardItem[], sched: [] as BoardItem[] }
    const f = (x: BoardItem) => sel === 'all' || x.game === sel
    return { now: b.now.filter(f), sched: b.sched.filter(f) }
  }
  const boardHtml = () => {
    const now = serverNow()
    const l = list()
    const head = `<div class="bh"><b>Open challenges</b><span class="live"><i></i>${b ? b.total : '…'} open</span><span class="fx-sp"></span><button class="qm" data-act="create">${ic('plus', 's16')}Create</button></div>`
    let inner = filterBar(b, sel)
    if (!b) inner += '<div class="hint" style="padding:12px 14px">Looking…</div>'
    else if (!l.now.length && !l.sched.length) {
      inner += sel === 'all'
        ? `<div class="empty">${pipImg('sleepy')}<b>No open challenges right now</b><span>Create one and it shows up here for everyone. Nothing is locked until both players accept</span><button class="btn gold sm" data-act="create" style="margin-top:4px">${ic('plus', 's16')}Create a challenge</button></div>`
        : `<div class="empty">${pipImg('think')}<b>No ${esc(GAMES[sel as GameId]?.name ?? sel)} challenges open</b><span>Be the first to post one, or look at all games</span><div style="display:flex;gap:8px;margin-top:4px"><button class="btn ghost sm" data-act="filter" data-id="all">Show all</button><button class="btn gold sm" data-act="create" data-g="${sel}">${ic('plus', 's16')}Create ${esc(SHORT[sel as GameId] ?? '')}</button></div></div>`
    } else {
      if (l.now.length) inner += sechead('Play now', l.now.length + ' waiting', '<span class="lgd"><i class="odot"></i>Host online</span>') + l.now.map((x) => nowRow(x, pressed)).join('')
      if (l.sched.length) inner += sechead('Scheduled', l.sched.length + ' booked or open', '<span class="lgd">Within 1 hour</span>') + l.sched.map((x) => schedRow(x, now)).join('')
    }
    return `<div class="board mmb">${head}${inner}</div>`
  }
  const draw = () => {
    root.innerHTML = `${topbar('Match me')}<div class="scroll" style="gap:12px">
      <button class="qcard" data-act="quick"><span class="qi">${ic('zap', 's24')}</span><span class="tx"><b>Quick match</b><span>Start one now, we find you a rival</span></span>${ic('chevron-right', 's20')}</button>
      ${boardHtml()}${err ? errBox(err) : ''}</div>${creating ? createSheet(creating) : ''}`
  }
  const load = async () => {
    clearTimeout(timer)
    try { b = await api.boardList(); err = '' } catch (e: any) { err = e.message }
    if (!root.isConnected) return
    if (!creating && !pressed) { const back = keepScroll(root); draw(); back() }
    timer = setTimeout(() => void load(), 5000)
  }
  draw()
  void load()
  // the countdowns tick every second without a server call
  tick = setInterval(() => {
    const now = serverNow()
    root.querySelectorAll<HTMLElement>('[data-at]').forEach((el) => { const at = Number(el.dataset.at); el.innerHTML = ic('clock', 's16') + 'Starts in ' + startsIn(at - now) })
  }, 1000)
  const join = async (el: HTMLElement) => {
    if (pressed) return
    if (Number(el.dataset.stake) > 0 && el.dataset.mode !== 'play' && !canStake()) return toast('Open Nimbles inside Nimiq Pay to stake NIM')
    pressed = el.dataset.code!
    draw()
    try {
      const r = await api.boardJoin(pressed)
      sfx('ui/confirm')
      if (r.wait) { sessionStorage.setItem('nb:wait', JSON.stringify(r.wait)); go('/wait/' + shortCode(pressed)) } else go('/m/' + r.match!.id)
    } catch (e: any) {
      err = e.message
      pressed = ''
      sfx('ui/error')
      void load()
    }
  }
  actions(root, {
    back: () => (sfx('ui/back'), history.length > 1 ? history.back() : go('/')),
    quick: () => (tap(), go('/quick')),
    filter: (el) => { tap(); sel = el.dataset.id || 'all'; sessionStorage.setItem('nb:bfilter', sel); draw() },
    create: (el) => { tap(); creating = newCreate((el.dataset.g as GameId) || (sel !== 'all' ? (sel as GameId) : 'chess')); draw() },
    open: (el) => go('/m/' + el.dataset.id),
    land: (el) => go('/c/' + shortCode(el.dataset.code!)),
    join,
    book: join,
    ...(creatingActions()),
  })
  function creatingActions() {
    const proxy: Record<string, (el: HTMLElement) => void | Promise<void>> = {}
    for (const k of ['cx', 'ckind', 'cmins', 'cgame', 'cmore', 'cmode', 'cstake', 'cpost', 'cinvite']) {
      proxy[k] = (el) => { if (!creating) return; const a = createActions(creating, draw, () => { creating = null; draw() }) as any; return a[k](el) }
    }
    return proxy
  }
  return () => { clearTimeout(timer); clearInterval(tick) }
})

// Quick match: the existing "start your own" list, reached from the Quick match card
route('/quick', (root) => {
  root.innerHTML = `${topbar('Quick match')}<div class="scroll" style="gap:12px">${pipRow('cool', '<b>Pick a game</b> and we find you a rival with the same stake')}
    <div class="lab" style="margin:4px 0 0">Start your own</div>
    <div class="pick">${(Object.keys(GAMES) as GameId[]).filter((g) => !isSoon(g) && g !== 'lastbite').map((g) => `<button class="pc" data-act="game" data-id="${g}">${esc(GAMES[g].name)}</button>`).join('')}</div></div>`
  actions(root, {
    back: () => (sfx('ui/back'), go('/lobby')),
    game: (el) => { tap(); sessionStorage.setItem('nb:opp', 'auto'); go('/g/' + el.dataset.id) },
  })
})

// ---------------- waiting for a Play now host who just dropped ----------------
const ring2 = (label: string, frac: number, size = 72) => {
  const C = 2 * Math.PI * 30
  return `<div class="ring2" style="width:${size}px;height:${size}px"><svg viewBox="0 0 68 68"><circle cx="34" cy="34" r="30" fill="none" stroke="#ECE5D5" stroke-width="6"/><circle cx="34" cy="34" r="30" fill="none" stroke="#F4B323" stroke-width="6" stroke-dasharray="${(C * Math.max(0, frac)).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 34 34)"/></svg><b>${label}</b></div>`
}
route('/wait/:code', (root, p) => {
  let w: JoinWait | null = null
  try { w = JSON.parse(sessionStorage.getItem('nb:wait') || 'null') } catch { /* none */ }
  let gone = ''
  let alive = true
  let poll: ReturnType<typeof setTimeout> | undefined
  let tick: ReturnType<typeof setInterval> | undefined
  const banner = () => w ? `<div class="banner" style="background:${GLYPH_BG[w.game]}"><div class="c"><b>${esc(GAMES[w.game as GameId]?.name ?? '')}</b><span>${w.mode === 'play' ? 'Free play' : w.stake + ' NIM each'} · ${MODE[w.mode]} · Play now</span></div><span class="art" style="display:block">${glyph(w.game)}</span></div>` : ''
  const draw = () => {
    if (!w) { root.innerHTML = `${topbar('Challenge', 'close')}<div class="scroll center" style="justify-content:center">${pipImg('think')}<b>Checking…</b></div>`; return }
    const left = Math.max(0, w.until - serverNow())
    const h = w.host.handle
    const card = gone
      ? `<div class="hw"><div class="hrow"><span class="hav offg">${avatar(w.host.avatar)}<i class="offb">${ic('x')}</i></span></div><div class="hc"><b>${esc(h)} did not come back</b><span>The 60 s ran out, so this challenge was removed from the board. No NIM was locked</span></div></div>`
      : `<div class="hw"><div class="hrow"><span class="hav">${avatar(w.host.avatar)}<i class="odot big" style="background:var(--muted)"></i></span>${ring2(fmtTime(left), left / 60_000)}<span class="hav off">${avatar(S.me.avatar)}</span></div>
        <div class="hc"><b>Waiting for ${esc(h)}… 60s</b><span>${esc(h)} went offline just now. If they come back in time, the match starts</span></div>
        <div class="kv2"><div><span>Your stake</span><b>${w.mode === 'play' ? 'Free' : w.stake + ' NIM'}</b></div><div><span>Locked so far</span><b>Nothing yet</b></div></div></div>`
    const bub = gone ? pipRow('cool', '<b>No worries.</b> Pick another challenge or start a Quick match') : pipRow('think', '<b>No NIM is locked</b> until both players accept')
    const foot = gone ? `<div class="foot" style="gap:8px"><button class="btn gold block" data-act="board">${ic('swords', 's20')}Back to board</button><button class="btn ghost block" data-act="quick">Quick match</button></div>` : '<div class="foot"><button class="btn ghost block" data-act="board">Back to board</button></div>'
    root.innerHTML = `${topbar(GAMES[w.game as GameId]?.name ?? 'Challenge', 'close', w.mode === 'play' ? '<span style="width:40px"></span>' : `<div class="coin nb">Pot ${w.stake * 2}</div>`)}<div class="scroll" style="gap:12px">${banner()}${card}${bub}</div>${foot}`
  }
  const check = async () => {
    clearTimeout(poll)
    if (!alive || gone) return
    try {
      const r = await api.boardJoin(p.code)
      if (!alive) return
      if (r.match) { sfx('ui/confirm'); return go('/m/' + r.match.id) }
      if (r.wait) w = r.wait
    } catch (e: any) {
      if (e instanceof ApiErr && e.status === 410) { gone = e.message; sfx('ui/error'); clearInterval(tick); draw(); return }
    }
    draw()
    poll = setTimeout(() => void check(), 3000)
  }
  draw()
  void check()
  tick = setInterval(() => { if (!gone && w) { const el = $('.ring2 b', root); if (el) el.textContent = fmtTime(Math.max(0, w.until - serverNow())) } }, 500)
  actions(root, { back: () => go('/lobby'), board: () => go('/lobby'), quick: () => go('/quick') })
  return () => { alive = false; clearTimeout(poll); clearInterval(tick) }
})

// ---------------- challenge link landing ----------------
route('/c/:code', async (root, p) => {
  let L: Landing | null = null
  let err = ''
  let busy = false
  let alive = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const draw = () => {
    const top = `<div class="top"><span class="brand">${pipImg('happy').replace('<img', '<img style="width:36px;height:36px"')}<b>Nimbles</b></span><span class="fx-sp"></span>${coin()}</div>`
    if (!L) { root.innerHTML = top + `<div class="scroll" style="gap:12px">${err ? errBox(err) + '<button class="btn gold block" data-act="home">Home</button>' : `<div class="center" style="padding:40px 0">${pipImg('think')}<b>Opening challenge…</b></div>`}</div>`; return }
    const open = L.seat === 'open'
    const name = GAMES[L.game as GameId]?.name ?? L.game
    const sched = L.listing?.kind === 'sched' ? L.listing.at! : 0
    const tag = open ? '<span class="liveb open"><i></i>Open</span>' : L.status === 'settled' ? '<span class="liveb" style="background:var(--muted)"><i></i>Over</span>' : L.status === 'cancelled' ? '<span class="liveb" style="background:var(--muted)"><i></i>Closed</span>' : '<span class="liveb"><i></i>Live</span>'
    const title = open ? 'You are invited to play' : L.status === 'settled' ? 'This match is over' : L.status === 'cancelled' ? 'This challenge is closed' : 'This match has started'
    const ticket = `<div class="ticket"><div class="th">${gtile(L.game, 52, 12)}<div class="tx"><b>${esc(name)}</b><span>${L.mode === 'save' ? 'Save mode · pot goes to the jar' : L.mode === 'play' ? 'Free play' : 'Win mode · winner takes pot'}</span></div>${tag}</div>
      <div class="who">${avatar(L.host.avatar)}<div class="tx"><b>${esc(L.host.name)} <span class="hnd">${esc(L.host.handle)}</span></b><span>Level ${L.host.level} · ${L.host.wins} wins · ${L.host.played} played</span></div><span class="codepill" style="flex-direction:column;align-items:flex-end;gap:0"><span style="font-size:11px">Code</span><b style="font-size:15px">${esc(shortCode(L.code))}</b></span></div>
      ${L.mode === 'play' ? '' : `<div class="stakes"><div><span class="k">Stake each</span><span class="v">${L.stake}<small>NIM</small></span></div><div><span class="k">Winner gets</span><span class="v">${winnerGets(L.mode, L.stake)}<small>NIM</small></span></div></div>`}</div>`
    let mid = ''
    let note = ''
    let foot = ''
    if (open) {
      mid = `<div class="oseat"><span class="ghostav">${ic('user-plus', 's20')}</span><div class="tx"><b>Open seat</b><span>${sched ? 'Starts ' + clockAt(sched) + ', your local time' : 'Be the first to accept'}</span></div><span class="live"><i></i>${sched ? 'In ' + startsIn(sched - serverNow()) : 'Waiting ' + waited(L.waitingSec)}</span></div>`
      note = `<div class="fxn">${ic('lock', 's16')}<span>No NIM is locked until both players accept. If nobody finishes, it is refunded</span></div>`
      foot = L.isHost ? `<div class="foot"><button class="btn gold block" data-act="mine">Open my challenge</button></div>`
        : `<div class="foot" style="gap:8px"><button class="btn gold block" data-act="accept" ${busy ? 'disabled' : ''}>${ic('lock', 's20')}${sched ? 'Book seat' : L.mode === 'play' ? 'Accept and play' : 'Accept and lock ' + L.stake + ' NIM'}</button><button class="btn ghost block" data-act="watch">${ic('eye', 's20')}Just watch</button></div>`
    } else {
      const ps = L.players
      mid = ps.length >= 2 ? `<div class="oseat taken"><div class="pl2">${avatar(ps[0].avatar)}<span>${esc(ps[0].handle)}</span></div><span class="vsx">${ic('swords', 's16')}</span><div class="pl2">${avatar(ps[1].avatar)}<span>${esc(ps[1].handle)}</span></div></div>` : ''
      note = `<div class="fxn">${ic('info', 's16')}<span>${L.status === 'cancelled' ? 'Nothing was locked. Start your own challenge instead' : ps[1] ? esc(ps[1].handle) + ' took this seat. You can watch live, or start your own challenge' : 'You can start your own challenge'}</span></div>`
      foot = `<div class="foot" style="gap:8px">${L.isPlayer ? '<button class="btn gold block" data-act="mine">Open my match</button>' : L.watchable ? `<button class="btn gold block" data-act="watch">${ic('eye', 's20')}Watch live</button>` : ''}<button class="btn ghost block" data-act="own">Start my own challenge</button></div>`
    }
    root.innerHTML = top + `<div class="scroll" style="gap:12px"><div class="lttl">${title}</div>${ticket}${mid}${note}${err ? errBox(err) : ''}${open && L.game === 'chess' ? pipRow('cool', '<b>Same rules as the app.</b> Chess clocks, 3 minutes each') : ''}</div>${foot}`
  }
  const load = async () => {
    clearTimeout(timer)
    try { L = await api.landing(p.code); err = '' } catch (e: any) { err = e.message }
    if (!alive) return
    if (!busy) draw()
    timer = setTimeout(() => void load(), 5000)
  }
  draw()
  await load()
  actions(root, {
    back: () => go('/'),
    home: () => go('/'),
    mine: () => go('/m/' + L!.id),
    own: () => { sessionStorage.setItem('nb:create', L?.game ?? 'chess'); go('/lobby') },
    watch: () => { if (L?.watchable) go('/watch/' + L.id); else toast('It goes live once both players lock in. Stay here, this page updates') },
    accept: async () => {
      if (!L || busy) return
      if (L.mode !== 'play' && !canStake()) return toast('Open Nimbles inside Nimiq Pay to stake NIM')
      busy = true
      draw()
      try {
        const r = await api.boardJoin(L.code)
        sfx('ui/confirm')
        if (r.wait) { sessionStorage.setItem('nb:wait', JSON.stringify(r.wait)); go('/wait/' + shortCode(L.code)) } else go('/m/' + r.match!.id)
      } catch (e: any) { err = e.message; busy = false; sfx('ui/error'); void load() }
    },
  })
  return () => { alive = false; clearTimeout(timer) }
})

// ---------------- spectating (read-only) ----------------
const FILES = 'abcdefgh'
const PIECE: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
function chessBoard(live: ChessLive) {
  const ch = replayChess(live)
  const bd = ch.board()
  const hist = ch.history({ verbose: true })
  const last = hist[hist.length - 1]
  let h = ''
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const s = FILES[c] + (8 - r)
    const pc = bd[r][c]
    const lm = last && (last.from === s || last.to === s)
    h += `<span class="sqr ${(r + c) % 2 ? 'dk' : 'lt'} ${lm ? 'lm' : ''}">${pc ? `<img src="/chess/pieces/${pc.color}-${PIECE[pc.type]}.svg" alt="">` : ''}</span>`
  }
  const sans = ch.history()
  const tailStart = Math.max(0, sans.length - 4 - (sans.length % 2))
  let mv = ''
  for (let i = tailStart; i < sans.length; i++) {
    if (i % 2 === 0) mv += `<span class="no">${i / 2 + 1}.</span>`
    mv += `<span class="mv ${i === sans.length - 1 ? 'last' : ''}">${esc(sans[i])}</span>`
  }
  return { board: `<div class="cb specb" style="pointer-events:none" aria-label="Chess board, read-only">${h}</div>`, moves: sans.length ? `<div class="moves">${mv}</div>` : '', turn: ch.turn() }
}
function blokadeBoard(live: BlokadeLive) {
  const b = live.board
  let h = ''
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    const s = b.pawns.s.r === r && b.pawns.s.c === c
    const n = b.pawns.n.r === r && b.pawns.n.c === c
    h += `<span class="bkc ${r === 0 ? 'gs' : r === 8 ? 'gn' : ''}">${s ? '<i class="pw s"></i>' : n ? '<i class="pw n"></i>' : ''}</span>`
  }
  const walls = b.walls.map((w) => w.dir === 'h'
    ? `<i class="bkw h ${w.by ?? ''}" style="left:calc(${w.c} * 100% / 9);top:calc(${w.r + 1} * 100% / 9 - 2px);width:calc(200% / 9)"></i>`
    : `<i class="bkw v ${w.by ?? ''}" style="top:calc(${w.r} * 100% / 9);left:calc(${w.c + 1} * 100% / 9 - 2px);height:calc(200% / 9)"></i>`).join('')
  return `<div class="bkspec" aria-label="Blokade board, read-only">${h}${walls}</div>`
}

route('/watch/:id', async (root, p) => {
  let m: MatchView | null = null
  let err = ''
  let alive = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let table: ReturnType<typeof createTable> | null = null
  let sig = ''
  const strip = (i: number, side: string, clk: string, active: boolean) => {
    const pl = m!.players[i]
    return `<div class="cp ${active ? 'act' : ''}">${avatar(pl.player.avatar)}<b>${esc(pl.player.name)} <span class="hnd">${esc(pl.player.handle ?? '')}</span></b><span class="mono">${side}</span>${clk ? `<span class="clk">${clk}</span>` : ''}</div>`
  }
  const draw = () => {
    const pot = m && m.mode !== 'play' ? `<div class="coin nb">Pot ${m.stake * 2}</div>` : '<span style="width:40px"></span>'
    if (!m) { root.innerHTML = `${topbar('Spectating', 'back', pot)}<div class="scroll" style="gap:12px">${err ? errBox(err) : `<div class="center" style="padding:40px 0">${pipImg('think')}<b>Joining as a spectator…</b></div>`}</div>`; return }
    const name = GAMES[m.game]?.name ?? m.game
    const over = m.status === 'settled'
    const live = m.status === 'playing'
    const bar = `<div class="spbar">${live ? '<span class="liveb"><i></i>Live</span>' : over ? '<span class="liveb" style="background:var(--muted)"><i></i>Over</span>' : '<span class="liveb" style="background:var(--gold);color:var(--ink)"><i></i>Starting</span>'}<span class="gtag">${gtile(m.game, 20, 6)}${esc(name)} · ${MODE[m.mode] ?? ''}</span><span class="fx-sp"></span><span class="spchip">${ic('eye', 's16')}${m.spectators ?? 0}</span></div>`
    let body = ''
    const L: any = m.live
    if (L?.kind === 'chess') {
      const cl = L as ChessLive
      const cb = chessBoard(cl)
      const leftOf = (side: 'w' | 'b') => { let t = cl.left[side]; if (!cl.over && live && ((cl.moves.length % 2 === 0) === (side === 'w'))) t = Math.max(0, t - (serverNow() - cl.lastAt)); return fmtTime(t) }
      const whiteSeat = cl.white
      const blackSeat = 1 - whiteSeat
      const toMove = cb.turn === 'w' ? whiteSeat : blackSeat
      body = strip(blackSeat, 'Black', leftOf('b'), !cl.over && cb.turn === 'b') + cb.board + strip(whiteSeat, 'White', leftOf('w'), !cl.over && cb.turn === 'w') +
        `<div class="cst">${cl.over ? (cl.over.winner === null ? 'Draw' : esc(m.players[cl.over.winner === 'w' ? whiteSeat : blackSeat].player.handle ?? '') + ' wins') : esc(m.players[toMove].player.handle ?? '') + ' to move'}</div>` + cb.moves
    } else if (L?.kind === 'blokade') {
      const bl = L as BlokadeLive
      const sSeat = bl.south
      body = strip(1 - sSeat, 'North', fmtTime(bl.leftMs.n), !bl.over && bl.board.turn === 'n') + blokadeBoard(bl) + strip(sSeat, 'South', fmtTime(bl.leftMs.s), !bl.over && bl.board.turn === 's') +
        `<div class="cst">${bl.over ? esc(m.players[bl.over.winner === 's' ? sSeat : 1 - sSeat].player.handle ?? '') + ' wins' : esc(m.players[bl.board.turn === 's' ? sSeat : 1 - sSeat].player.handle ?? '') + ' to move'}</div>`
    } else if (L?.kind === 'pool') {
      body = strip(0, 'Player 1', '', (L as PoolLive).turn === 0) + '<div class="plw" id="spw"><canvas id="spcv"></canvas></div>' + strip(1, 'Player 2', '', (L as PoolLive).turn === 1)
    } else {
      // score races: both play the same seed; show each player's running score
      body = '<div class="rank" style="gap:8px">' + m.players.map((pl) => `<div class="rw"><span class="avs">${avatar(pl.player.avatar)}</span><span class="nm"><b>${esc(pl.player.name)}</b><span>${esc(pl.player.handle ?? '')}</span></span><span class="am"><b>${over ? (m!.settlement?.ranks.find((r) => r.address === pl.player.address)?.score ?? 0) : pl.result ? 'Done' : (pl.progress ?? 0)}</b><span>${over ? 'final' : pl.result ? 'finished' : 'score'}</span></span></div>`).join('') + '</div>'
    }
    if (over && m.settlement) {
      const w = m.settlement.ranks.find((r) => r.rank === 1)
      const wp = m.players.find((x) => x.player.address === w?.address)
      body += `<div class="fxn" style="justify-content:center">${ic('trophy', 's16')}<span>${m.settlement.draw ? 'Draw. Stakes went back' : esc(wp?.player.handle ?? 'Winner') + ' won' + (m.mode !== 'play' ? ' the pot' : '')}</span></div>`
    }
    const watch = `<div class="wcard"><div class="tx"><b>${m.spectators ?? 0} watching</b><span>Spectators cannot move or chat in the match</span></div></div>`
    root.innerHTML = `<div class="top"><button class="back" data-act="back" aria-label="Back">${ic('chevron-left', 's20')}</button><div class="ttl">Spectating</div>${pot}</div><div class="scroll" style="gap:8px">${bar}${body}${watch}</div>
      <div class="foot" style="gap:8px;flex-direction:row"><span class="ronly" style="flex:1;justify-content:flex-start">${ic('eye', 's16')}Read-only</span><button class="btn ghost" data-act="cw" style="flex:1">${ic('swords', 's20')}<span style="white-space:nowrap">${over ? 'Challenge winner' : 'Start my own'}</span></button></div>`
    if (L?.kind === 'pool') {
      const cv = $('#spcv', root) as HTMLCanvasElement
      table = createTable(cv, $('#spw', root)!)
      table.draw((L as PoolLive).balls, { guide: null, place: false })
    }
  }
  const load = async () => {
    clearTimeout(timer)
    try {
      m = await api.watch(p.id)
      err = ''
      if (m.live?.kind === 'pool' && (m.live as PoolLive).last) liveSeen['w' + p.id] = (m.live as PoolLive).last!.no
    } catch (e: any) { err = e.message }
    if (!alive) return
    const s = JSON.stringify([m?.status, (m?.live as any)?.moves?.length, (m?.live as any)?.last?.no, (m?.live as any)?.turn, m?.players.map((x) => [x.progress, !!x.result]), m?.spectators, err, Math.floor(Date.now() / 1000)])
    if (s !== sig) { sig = s; draw() }
    if (m?.status === 'settled' || m?.status === 'cancelled') return
    timer = setTimeout(() => void load(), m?.status === 'playing' ? 900 : 2000)
  }
  draw()
  await load()
  actions(root, {
    back: () => (history.length > 1 ? history.back() : go('/lobby')),
    cw: () => { sessionStorage.setItem('nb:create', m?.game ?? 'chess'); go('/lobby') },
  })
  return () => { alive = false; clearTimeout(timer) }
})
