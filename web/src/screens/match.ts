import qrcode from 'qrcode-generator'
import { api, serverNow, type MatchView } from '../api'
import { LIVE_MODS, MODS } from '../games'
import { SEAT_COL } from '../games/splat'
import { meOf, others, type GameInst } from '../games/common'
import { actions, avatar, confetti, esc, fmtTime, glyph, GLYPH_BG, ic, pipImg, shortAddr, sfx, buzz, toast, tap, $ } from '../lib'
import { S, go, route } from '../state'
import { errBox, pipRow, topbar, refreshBalance, noteIncoming } from '../ui'
import { friendlyWalletError, type Readiness } from '../wallet'
import { classifyPayError, payErrorCode, payErrorLog } from '../../../shared/pay-errors'
import { GAMES, fmtNim, ROOM_OPENS_MS } from '../../../shared/types'
import { chain, fmtLeft, googleCal, icsUrl, noShow, posted, rematchBlock, rmIncoming, rmWaiting, scheduled, type RmState, type ShareState } from './matchx'
import { copyText, shareActions, shortCode } from './board'
import { openCalendarFile, openExternal } from '../external'
import { settleShares } from '../../../shared/economy'
import { draftBody, draftOk, newDraft, payeeLabel, placeRows, termsActions, termsForm, termsInput, type TermsDraft } from './terms'

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th']
const shareLink = (code: string) => `${location.origin}/#/join/${code}`

route('/join/:code', async (root, p) => {
  root.innerHTML = `${topbar('Joining', 'close')}<div class="scroll center" style="justify-content:center">${pipImg('think')}<b>Joining ${esc(p.code)}…</b></div>`
  actions(root, { back: () => go('/') })
  try {
    const m = await api.join(p.code)
    go('/m/' + m.id)
  } catch (e: any) {
    root.innerHTML = `${topbar('Join failed', 'close')}<div class="scroll" style="gap:14px">${errBox(e.message)}<button class="btn gold block" data-act="home">Back home</button></div>`
    actions(root, { back: () => go('/'), home: () => go('/') })
  }
})

route('/m/:id', async (root, { id }) => {
  let m: MatchView
  try {
    m = await api.match(id)
  } catch (e: any) {
    root.innerHTML = `${topbar('Match', 'close')}<div class="scroll" style="gap:14px">${errBox(e.message)}<button class="btn gold block" data-act="home">Back home</button></div>`
    actions(root, { back: () => go('/'), home: () => go('/') })
    return
  }
  let alive = true
  let busy = ''
  let err = ''
  let sig = ''
  let game: GameInst | undefined
  let gameRoot: HTMLElement | undefined
  let cdTimer: ReturnType<typeof setInterval> | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  let tail = 0
  let shown = false
  let showQr = false
  let proposing = false
  let draft: TermsDraft = newDraft()
  /** Nimiq Pay said it is not ready: the Lock button waits calmly and asks again on its own */
  let sync: { started: number; tries: number; next: number } | null = null
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  /** Nimiq Pay failed before sending: one friendly card with Try again and Cancel, never a raw error */
  let payCard = false
  /** the share sheet and QR of a posted challenge (opens on its own right after posting) */
  const shareSt: ShareState = { open: sessionStorage.getItem('nb:share') === id }
  sessionStorage.removeItem('nb:share')
  /** the rematch choice on the result screen */
  const rm: RmState = { sel: '', busy: false }
  let reported = false
  let settledAt = 0

  const me = () => meOf(m, S.wallet.address)
  const teardownGame = () => {
    game?.destroy()
    game = undefined
    gameRoot?.remove()
    gameRoot = undefined
  }
  const header = (title = GAMES[m.game].name, left: 'back' | 'close' = 'close') => topbar(title, left, `<div class="coin nb">${m.mode === 'play' ? 'Free play' : m.mode === 'save' || m.mode === 'win' ? `Pot ${m.stake * (m.size ?? 2)}` : `Bill ${m.stake}`}</div>`)

  const refresh = async () => {
    try {
      const next = await api.match(id)
      if (!alive) return
      m = next
      onMatch()
    } catch (e: any) {
      if (e.status === 0) toast('Reconnecting…')
    }
  }

  const finish = async (r: { score: number; time: number; detail?: unknown }) => {
    if (m.game === 'trivia') return refresh()
    try {
      m = await api.result(id, r)
      onMatch()
    } catch (e: any) {
      toast(e.message)
      await refresh()
    }
  }
  const progress = (() => {
    let last = 0
    return (s: number) => {
      if (Date.now() - last > 1200) {
        last = Date.now()
        void api.progress(id, s).catch(() => {})
      }
    }
  })()

  function onMatch() {
    const mine = me()
    const s = [m.status, m.players.length, m.players.map((p) => +p.funded).join(''), m.terms ? m.terms.rev + ':' + m.terms.agreed.length : '', proposing, busy, err, showQr, sync ? 'sync' : '', payCard, m.status === 'playing' && mine?.result ? 'done' : '', m.settlement?.payouts.filter((p) => p.tx).length ?? '', JSON.stringify(m.listing ?? ''), m.listing?.at ? serverNow() >= m.listing.at - ROOM_OPENS_MS : '', shareSt.open, shareSt.copied, shareSt.qr, m.opened ?? '', m.spectators ?? '', m.rematch ? [m.rematch.offer?.status, m.rematch.offer?.from, m.rematch.offer?.until, m.rematch.options.double.state, m.rematch.options.double.stake, m.rematch.cooldownUntil > serverNow()].join(',') : '', rm.sel, rm.busy].join('|')
    if (m.status === 'playing' && game && !mine?.result) game.update(m)
    if (s === sig) return
    sig = s
    render()
  }

  function render() {
    const mine = me()
    clearInterval(cdTimer)
    if (m.status !== 'playing' || mine?.result) teardownGame()
    switch (m.status) {
      case 'lobby': return lobby()
      case 'terms': return terms()
      case 'funding': return (maybeResume(), funding())
      case 'ready': return ready()
      case 'playing': return mine?.result ? waiting() : play()
      case 'settled': return result()
      case 'cancelled': return cancelled()
    }
  }

  // ---------------- lobby ----------------
  function lobby() {
    const need = (m.size ?? 2) - m.players.length
    const staked = m.mode !== 'play'
    const detail = m.mode === 'save' || m.mode === 'win' ? `${m.stake} NIM each` : m.mode === 'settle' ? `${m.stake} NIM bill` : 'Free play'
    if (m.listing?.kind === 'sched' && m.players.length >= 2) {
      const v = scheduled(m)
      root.innerHTML = `${header(v.title)}<div class="scroll" style="gap:12px">${v.body}</div>${v.foot}`
      return tickLeft()
    }
    if (!royale && (m.listing || m.opp === 'invite') && m.host === S.wallet.address) {
      const v = posted(m, shareSt)
      root.innerHTML = `${header()}<div class="scroll" style="gap:14px">${v.body}</div>${v.foot}${v.sheet}`
      return tickLeft()
    }
    if (m.opp === 'auto') {
      root.innerHTML = `${header()}<div class="scroll" style="gap:14px">
        <div class="banner" style="background:${GLYPH_BG[m.game]}"><div class="c"><b>${esc(GAMES[m.game].name)}</b><span>${detail}</span></div><span class="art" style="display:block">${glyph(m.game)}</span></div>
        <div class="wait"><div class="ghostav">${ic('search', 's20')}</div><div class="tx"><b>Looking for an opponent</b><span>Same game, same stake. This can take a minute</span></div><div class="dotsw"><i></i><i></i><i></i></div></div>
        ${pipRow('sleepy', 'Nobody yet. Want to <b>invite a friend</b> instead? Cancel and pick Invite')}</div>
        <div class="foot"><button class="btn ghost block" data-act="cancel">Cancel search</button></div>`
      return
    }
    const link = shareLink(m.code)
    const q = qrcode(0, 'M')
    q.addData(link)
    q.make()
    root.innerHTML = `${header()}<div class="scroll" style="gap:14px">
      <div class="banner" style="background:${GLYPH_BG[m.game]}"><div class="c"><b>${esc(GAMES[m.game].name)}</b><span>${detail}${m.size && m.size > 2 ? `, ${m.size} players` : ''}</span></div><span class="art" style="display:block">${glyph(m.game)}</span></div>
      <div class="card" style="display:flex;flex-direction:column;gap:12px"><div class="lab" style="margin:0">Invite code<small>Share it, they type or scan it</small></div>
        <div class="inv-row"><div class="qrbox" aria-label="QR code for the invite link">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>
        <div class="inv-col"><div class="mono" style="font-size:28px;font-weight:700;letter-spacing:.04em" id="code">${m.code}</div>
        <button class="btn gold sm" data-act="share">${ic('share-2', 's16')}Share link</button><button class="btn ghost sm" data-act="copy">${ic('copy', 's16')}Copy code</button></div></div></div>
      ${royale ? royaleSeats() : ''}
      <div class="wait"><div class="ghostav">${ic('user-plus', 's20')}</div><div class="tx"><b>${royale ? `${m.players.length} of ${m.size} in` : `Waiting for ${need > 1 ? need + ' players' : 'your friend'}`}</b><span>${royale ? (m.mode === 'settle' ? 'When the match fills, or the host starts it, everyone agrees the bill. Nothing is locked until they do' : staked ? 'Everyone locks the stake when the match fills, or when the host starts it' : 'Nimos fill the empty seats when the host starts') : m.mode === 'settle' ? 'You both agree the terms once they join' : staked ? 'Both lock the stake once they join' : 'The game starts when they join'}</span></div><div class="dotsw"><i></i><i></i><i></i></div></div>
      ${pipRow('wink', `Seeds are sealed: <span class="mono" style="font-size:12px">${m.seedCommit.slice(0, 10)}…</span> proves nobody can rig the deal`)}</div>
      <div class="foot">${royale && m.host === S.wallet.address ? `<button class="btn gold block" data-act="start" ${busy || (staked && m.players.length < 2) ? 'disabled' : ''}>${ic('zap', 's20')}${staked ? (m.players.length < 2 ? 'Need one more player' : `Start now with ${m.players.length}`) : 'Start now'}</button>` : ''}<button class="btn ghost block" data-act="cancel">Cancel match</button></div>`
  }
  const royale = m.game === 'splat'
  function royaleSeats() {
    const dots = (i: number) => `<i class="sdot" style="background:${SEAT_COL[i % SEAT_COL.length]}"></i>`
    const rows = Array.from({ length: m.size ?? 2 }, (_, i) => {
      const p = m.players[i]
      if (!p) return `<div class="rw" style="min-height:48px;border-style:dashed"><span class="avs"><span class="ghostav" style="width:36px;height:36px;border-radius:18px;border:2px dashed var(--ink);display:grid;place-items:center">${dots(i)}</span></span><span class="nm"><b style="color:var(--muted)">${m.mode === 'play' ? 'Nimo joins' : 'Open seat'}</b></span></div>`
      const you = p.player.address === S.wallet.address
      return `<div class="rw ${you ? 'me' : ''}" style="min-height:48px"><span class="avs">${p.isBot ? pipImg('cool') : avatar(p.player.avatar)}</span><span class="nm"><b>${you ? 'You' : esc(p.player.name)}${p.player.address === m.host ? '<span class="tg2" style="background:var(--ink)">Host</span>' : ''}</b></span>${dots(i)}</div>`
    }).join('')
    const pay = m.mode === 'settle' ? 'Bill split by place, last pays most' : m.mode === 'save' || m.mode === 'win' ? (royale ? (m.config.payout === 'top3' ? 'Top 3 split the pot 60 / 30 / 10' : 'Last one standing takes the pot') : 'Winner takes the pot') : 'Free play, earns XP'
    return `<div class="sec"><div class="lab">Players<small>${esc(pay)}</small></div><div class="rank" style="gap:8px">${rows}</div></div>`
  }

  // ---------------- terms (Settle) ----------------
  function terms() {
    const t = m.terms!
    const addr = S.wallet.address
    const iAgreed = t.agreed.includes(addr)
    const left = fmtTime((m.fundBy ?? 0) - serverNow())
    if (proposing) {
      root.innerHTML = `${header('Change terms')}<div class="scroll" style="gap:14px"><div class="tc">${termsForm(draft, t.split === 'place' ? m.size ?? m.players.length : 0)}</div>${err ? errBox(err) : ''}</div>
        <div class="foot"><button class="btn gold block" data-act="send-terms" ${draftOk(draft) && !busy ? '' : 'disabled'}>${ic('send', 's20')}Send new terms</button><button class="btn ghost block" data-act="keep">Keep the current terms</button></div>`
      return
    }
    const place = t.split === 'place'
    const isHost = m.host === addr
    const s = settleShares(t.bill, t.loserPct)
    const rows = m.players
      .map((p) => {
        const ok = t.agreed.includes(p.player.address)
        return `<div class="rw ${p.player.address === addr ? 'me' : ''}"><span class="avs">${avatar(p.player.avatar)}</span><span class="nm"><b>${p.player.address === addr ? 'You' : esc(p.player.name)}</b><span>${ok ? 'Agreed' : 'Has not agreed yet'}</span></span><span class="okb ${ok ? 'on' : ''}">${ok ? ic('check', 's16') : ic('clock', 's16')}</span></div>`
      })
      .join('')
    root.innerHTML = `${header('Agree the terms')}<div class="scroll" style="gap:12px">
      <div class="card tc"><div class="row"><b style="font-size:18px">${GAMES[m.game].name}</b>${m.chain ? chain(m.chain) : ''}<span class="sp"></span><span class="mono" style="font-size:13px" id="terms-left">${left}</span></div>
        <div class="kv"><span>Bill</span><b>${t.bill} NIM</b></div>
        ${place ? `<div class="kv"><span>Pays by place</span><b>Last pays most</b></div>${placeRows(t.bill, m.players.length)}<div class="kv"><span>If it is a draw</span><b>Even split</b></div>` : `<div class="kv"><span>Loser pays</span><b>${fmtNim(s.loser)} NIM (${t.loserPct}%)</b></div>
        <div class="kv"><span>Winner pays</span><b>${fmtNim(s.winner)} NIM</b></div>
        <div class="kv"><span>If it is a draw</span><b>Half each</b></div>`}
        <div class="kv"><span>Money goes to</span><b>${esc(payeeLabel(t.payee, m.players, addr))}</b></div>
        <div class="kv"><span>${place ? 'Each player locks' : 'Each of you locks'}</span><b>${fmtNim(t.lock ?? 0)} NIM</b></div></div>
      <div class="rank" style="gap:8px">${rows}</div>
      ${err ? errBox(err) : ''}
      ${iAgreed ? pipRow('sleepy', `<b>You agreed.</b> Waiting for ${place ? 'the others' : 'the other player'}. Nothing is locked yet`) : pipRow('happy', `<b>Check the terms.</b> Nothing is locked until ${place ? 'everyone agrees' : 'you both agree'}`)}</div>
    <div class="foot">${iAgreed ? '' : `<button class="btn gold block" data-act="agree" ${busy ? 'disabled' : ''}>${ic('check', 's20')}Agree to these terms</button>`}${place && !isHost ? '' : `<button class="btn ghost block" data-act="change">${ic('pencil', 's20')}Change terms</button>`}<button class="btn ghost block" data-act="cancel">Decline and cancel</button></div>`
    cdTimer = setInterval(() => {
      const el = $('#terms-left', root)
      if (el) el.textContent = fmtTime((m.fundBy ?? 0) - serverNow())
    }, 500)
  }

  const termsCall = async (body: unknown) => {
    err = ''
    busy = 'Sending…'
    sig = ''
    onMatch()
    try {
      m = await api.terms(id, body)
      proposing = false
      sfx('ui/select')
    } catch (e: any) {
      err = e.message
      sfx('ui/error')
    }
    busy = ''
    sig = ''
    onMatch()
  }

  // ---------------- funding ----------------
  function funding() {
    const mine = me()
    const fundBy = m.fundBy ?? 0
    const required = mine?.escrowed ?? 0
    const need = !mine.funded && required > 0
    const rows = m.players
      .map((p) => `<div class="rw ${p.player.address === S.wallet.address ? 'me' : ''}"><span class="avs">${avatar(p.player.avatar)}</span><span class="nm"><b>${p.player.address === S.wallet.address ? 'You' : esc(p.player.name)}</b><span>${p.funded ? (p.escrowed ? 'Locked ' + fmtNim(p.escrowed) + ' NIM' + (p.paidFrom ? ' · paid from ' + shortAddr(p.paidFrom) : '') : 'Nothing to lock') : 'Waiting to lock ' + fmtNim(p.escrowed ?? 0) + ' NIM'}</span></span><span class="okb ${p.funded ? 'on' : ''}">${p.funded ? ic('check', 's16') : ic('clock', 's16')}</span></div>`)
      .join('')
    const what =
      m.mode === 'win'
        ? royale
          ? `All ${m.players.length} lock <b>${m.stake} NIM</b>. The pot is <b>${m.stake * m.players.length} NIM</b>. ${m.config.payout === 'top3' && m.players.length >= 3 ? 'The top 3 split it 60 / 30 / 10' : 'The last one standing takes it'}, paid straight to their wallets after the 5% fee. If the match cannot finish, every stake comes back`
          : `Both lock <b>${m.stake} NIM</b>. The winner is paid <b>${(m.stake * 2 * 0.95).toFixed(2)} NIM</b> straight to their wallet after the 5% fee. A draw returns both stakes`
        : m.mode === 'save'
        ? royale
          ? `All ${m.players.length} lock <b>${m.stake} NIM</b>. The pot is <b>${m.stake * m.players.length} NIM</b>. ${m.config.payout === 'top3' && m.players.length >= 3 ? 'The top 3 split it 60 / 30 / 10' : 'The last one standing takes it'}, into locked savings jars after the 2.5% fee. If the match cannot finish, every stake comes back`
          : `Both lock <b>${m.stake} NIM</b>. Winner's <b>${(m.stake * 2 * 0.975).toFixed(2)} NIM</b> goes into their locked savings jar after the 2.5% fee. Draw returns both stakes`
        : m.terms
          ? `Terms agreed: bill <b>${m.terms.bill} NIM</b>, ${m.terms.split === 'place' ? 'split by finishing place, last pays most' : `loser pays ${m.terms.loserPct}%`}. Each locks the most they could owe. Whatever is not owed comes back`
          : ''
    const syncRow = sync
      ? `<div class="syncb" role="status"><span class="dot"></span><span class="t"><b>Nimiq Pay is syncing</b><span id="sync-left">${syncLeft()}</span></span><button class="btn ghost sm" data-act="stopsync">Stop</button></div>`
      : ''
    const card = payCard
      ? `<div class="paycard" role="status"><div class="h">${ic('clock', 's20')}<b>Nimiq Pay is busy</b></div><p>Your NIM is safe. Try again in a few minutes.</p><div class="two"><button class="btn gold sm" data-act="retrypay">Try again</button><button class="btn ghost sm" data-act="dismisspay">Cancel</button></div></div>`
      : ''
    root.innerHTML = `${header('Lock in')}<div class="scroll" style="gap:12px">
      <div class="card" style="display:flex;flex-direction:column;gap:6px"><div class="row"><b style="font-size:18px">${GAMES[m.game].name}</b>${m.chain ? chain(m.chain) : ''}<span class="sp"></span><span class="mono" style="font-size:13px" id="fund-left">${fmtTime(fundBy - serverNow())}</span></div><div style="font-size:14px;line-height:20px;color:var(--ink2)">${what}</div></div>
      <div class="rank" style="gap:8px">${rows}</div>
      <div class="note"><span class="paid">${ic('shield-check', 's16')}Held in escrow, refunded if anything fails</span><span class="mono" style="font-size:12px;color:var(--muted)">${shortAddr(m.escrow.address)} · ${esc(m.escrow.network)}</span></div>
      ${err ? errBox(err) : ''}
      ${need ? card : ''}
      ${busy ? pipRow('think', `<b>${esc(busy)}</b>`) : need && sync ? pipRow('think', '<b>Nimiq Pay is catching up with the network.</b> Nimbles asks again on its own. Nothing has been charged') : need && payCard ? '' : need ? pipRow('happy', '<b>Lock your stake</b> to start. Nothing moves until both are in') : pipRow('sleepy', '<b>You are in.</b> Waiting for the others to lock')}</div>
    <div class="foot">${need && sync && !busy ? syncRow : need && !payCard ? `<button class="btn gold block" data-act="fund" ${busy ? 'disabled' : ''}>${busy ? ic('refresh-cw', 's20 spin') + 'Working…' : ic('lock', 's20') + 'Lock ' + fmtNim(required) + ' NIM'}</button>` : ''}<button class="btn ghost block" data-act="cancel">Cancel match</button></div>`
    cdTimer = setInterval(() => {
      const el = $('#fund-left', root)
      if (el) el.textContent = fmtTime((m.fundBy ?? 0) - serverNow())
      const sl = $('#sync-left', root)
      if (sl) sl.textContent = syncLeft()
    }, 500)
  }

  // A payment attempt is remembered per match on this device, so if Nimiq Pay times out, or the screen is rebuilt, the
  // app looks on chain for the deposit before it ever offers to pay again (never a blind second payment).
  const attemptKey = 'nb:pay:' + id
  type Attempt = { at: number; hash?: string; failed?: boolean }
  const attempt = () => { try { return JSON.parse(localStorage.getItem(attemptKey) ?? 'null') as Attempt | null } catch { return null } }
  const setAttempt = (v: Attempt | null) => { try { v ? localStorage.setItem(attemptKey, JSON.stringify(v)) : localStorage.removeItem(attemptKey) } catch { /* private mode */ } }
  const locked = () => !!me()?.funded

  /** Looks on chain (through the server) for this seat's deposit for up to `ms`. True once the seat is locked. */
  async function findOnChain(ms: number) {
    const end = Date.now() + ms
    while (alive && Date.now() < end) {
      try { m = await api.findDeposit(id) } catch { /* network blip, try again */ }
      if (locked() || m.status !== 'funding') return locked()
      if (Date.now() + 5000 > end) break
      await new Promise((r) => setTimeout(r, 5000))
    }
    return locked()
  }

  const syncLeft = () => {
    if (!sync) return ''
    const sec = Math.max(0, Math.ceil((sync.next - Date.now()) / 1000))
    return sec > 0 ? `Trying again in ${sec} s` : 'Checking now…'
  }
  /** How long Nimbles keeps waiting for Nimiq Pay on its own before showing the busy card */
  const SYNC_MAX_MS = 10 * 60_000

  /** Asks the wallet whether it can pay now. Never throws, never hangs past 15 s. */
  async function checkReady(): Promise<Readiness> {
    if (!S.wallet.ready) return { ok: true, waitMs: 0 }
    try {
      return await Promise.race([
        S.wallet.ready(),
        new Promise<Readiness>((r) => setTimeout(() => r({ ok: false, waitMs: 0, why: 'check timed out' }), 15_000)),
      ])
    } catch {
      return { ok: true, waitMs: 0 }
    }
  }

  /** The seat stays, nothing is locked: tell the server this attempt is over (it only logs the raw wallet error). */
  const reportFail = (code: string, error = '', maybeSent = false) => void api.payFailed(id, { code, error, maybeSent }).then((v) => { if (alive) m = v }).catch(() => {})

  /** Nimiq Pay is not ready: show the calm syncing state, then try again on its own (gaps of 15 to 30 s). */
  function startSync(ms: number, why = '') {
    const now = Date.now()
    if (!sync) sync = { started: now, tries: 0, next: now }
    sync.tries++
    const gap = Math.max(ms, Math.min(30_000, 10_000 + sync.tries * 5_000))
    const fundBy = m.fundBy ?? Infinity
    busy = ''
    if (now - sync.started + gap > SYNC_MAX_MS || now + gap > fundBy - 20_000) {
      // waited long enough: stop asking and offer Try again, so the player decides
      sync = null
      payCard = true
      reportFail('sync', why)
    } else {
      sync.next = now + gap
      clearTimeout(syncTimer)
      syncTimer = setTimeout(() => { if (alive && sync && !locked() && m.status === 'funding') void fund(true) }, gap)
    }
    sig = ''
    onMatch()
  }
  function stopSync() {
    clearTimeout(syncTimer)
    sync = null
  }

  async function fund(fromSync = false) {
    const mine = me()
    err = ''
    payCard = false
    if (!fromSync) stopSync()
    if (S.wallet.kind === 'nimiq-pay' && S.wallet.network !== 'unknown' && S.wallet.network !== m.escrow.network) {
      stopSync()
      err = `Nimiq Pay is on ${S.wallet.network}, this match runs on ${m.escrow.network}. Switch networks and try again`
      return void ((sig = ''), onMatch())
    }
    const show = (msg: string) => { busy = msg; sig = ''; onMatch() }
    let sent = false
    resumed = true // this screen is handling the payment now; a rebuild must not start a second search
    try {
      // an earlier attempt from this device: check the chain first (once, quickly, when Pay said it sent nothing)
      const prev = attempt()
      if (prev && Date.now() - prev.at < 30 * 60_000 && !fromSync) {
        show('Checking the network for your earlier payment…')
        if (prev.hash) { try { const v = await api.fund(id, prev.hash); m = v } catch { /* not counted, look by memo */ } }
        if (locked() || (await findOnChain(prev.failed ? 1 : 15_000))) { setAttempt(null); return done(true) }
        if (m.status !== 'funding') return done(false)
      }
      show(fromSync ? 'Checking Nimiq Pay…' : 'Getting ready…')
      // refresh the session now, so a sign-in prompt can never land in the middle of the payment
      if (!fromSync) await api.me().catch(() => {})
      // tell the server a payment is starting, so the lock window waits for a slow wallet. It also says how long ago
      // Nimbles paid this wallet: Nimiq Pay refuses new payments for a while after NIM arrives
      let waitMs = 0
      try { const v = await api.paying(id); waitMs = v.waitMs ?? 0; m = v } catch { /* the window is long anyway */ }
      if (!alive || locked() || m.status !== 'funding') return done(locked())
      // Ask Nimiq Pay whether it can pay before requesting anything: no payment is started while it is syncing
      const r = await checkReady()
      if (!alive) return
      if (!r.ok || waitMs > 0) {
        console.info('[pay] Nimiq Pay not ready yet:', r.why ?? (waitMs ? 'recent payout' : ''))
        return startSync(Math.max(waitMs, r.waitMs), r.why ?? 'recent payout')
      }
      stopSync()
      setAttempt({ at: Date.now() })
      const hash = await S.wallet.send(m.escrow.address, mine.escrowed ?? 0, m.escrow.memo, show, { waitMs: 0 })
      sent = true
      setAttempt({ at: Date.now(), hash })
      show('Confirming on the network…')
      const until = Date.now() + 150_000
      while (alive && Date.now() < until) {
        const v = await api.fund(id, hash)
        m = v
        if (!v.pending) break
        await new Promise((r) => setTimeout(r, 2500))
      }
      if (!locked() && alive) await findOnChain(30_000)
      return done(locked())
    } catch (e: any) {
      stopSync()
      const kind = classifyPayError(e)
      const raw = payErrorLog(e)
      console.warn('[pay] lock failed:', kind, raw)
      const code = String(payErrorCode(e) ?? kind)
      // the wallet gave a hash, then something failed: the payment is out, look for it and never ask again blindly
      if (sent) {
        show('Checking the network for your payment…')
        if (await findOnChain(90_000)) return done(true)
        err = 'Your payment was sent but is not confirmed yet. It is counted as soon as the network confirms it, or refunded if the match ends first'
        return done(false)
      }
      if (kind === 'denied') {
        setAttempt(null)
        reportFail('denied', raw)
        err = friendlyWalletError(e)
        return done(false)
      }
      if (kind === 'funds') {
        setAttempt(null)
        reportFail('funds', raw)
        err = friendlyWalletError(e)
        sfx('ui/error')
        return done(false)
      }
      // busy (nothing was sent), a timeout (it may have gone out) or anything unknown: look on chain first, then one
      // friendly card. The server keeps scanning, so a payment that did go out is still counted or refunded
      show('Checking the network for your payment…')
      if (await findOnChain(kind === 'busy' ? 10_000 : 60_000)) return done(true)
      if (kind === 'busy') setAttempt({ at: Date.now(), failed: true })
      reportFail(code, raw, kind !== 'busy')
      payCard = true
      return done(false)
    }
  }

  // this screen was rebuilt (app reopened, came back from Nimiq Pay) while a payment from this device was in flight:
  // look for it on chain once, instead of asking for a second payment
  let resumed = false
  function maybeResume() {
    const a = attempt()
    if (resumed || busy || locked() || !a || a.failed) return
    resumed = true
    setTimeout(async () => {
      if (!alive || busy || locked()) return
      busy = 'Checking the network for your payment…'
      err = ''
      sig = ''
      onMatch()
      const prev = attempt()
      if (prev?.hash) { try { m = await api.fund(id, prev.hash) } catch { /* look by memo */ } }
      const ok = locked() || (await findOnChain(30_000))
      if (!ok) err = 'No payment from this device has arrived yet. Tap Lock to pay, or wait a moment if you just approved it in Nimiq Pay'
      await done(ok)
    }, 0)
  }

  async function done(ok: boolean) {
    if (ok) { setAttempt(null); sfx('reward/coin'); void refreshBalance() }
    busy = ''
    sig = ''
    try { await refresh() } catch { /* the screen still shows Lock, so the player can try again */ }
    sig = ''
    onMatch()
  }

  // ---------------- ready / play ----------------
  function ready() {
    const players = m.players
    root.innerHTML = `${header()}<div class="scroll center" style="gap:16px;justify-content:center">
      ${royale ? `<div class="sqd">${players.map((p, i) => `<div class="sq" style="border-color:${SEAT_COL[i % SEAT_COL.length]}">${p.isBot ? pipImg('cool') : avatar(p.player.avatar)}<span>${p.player.address === S.wallet.address ? 'You' : esc(p.player.name.split(' ')[0])}</span></div>`).join('')}</div>` : `
      <div class="arena" style="width:100%"><div class="l"></div><div class="r"></div>
      ${[players[0], players[1] ?? players[0]].map((p, i) => `<div class="pl ${i ? 'b' : 'a'}">${p.isBot ? pipImg('cool') : avatar(p.player.avatar)}<span class="nm">${p.player.address === S.wallet.address ? 'You' : esc(p.player.name.split(' ')[0])}</span></div>`).join('')}<div class="vs">VS</div></div>`}
      <div class="cd" id="cd">3</div><div style="font-weight:700;color:var(--ink2)">${royale ? 'Same arena for everyone' : 'Same seed for both'}: <span class="mono" style="font-size:13px">${m.seedCommit.slice(0, 8)}…</span></div></div>`
    let last = -1
    const tick = () => {
      const left = (m.startsAt ?? 0) - serverNow()
      const n = Math.ceil(left / 1000)
      const el = $('#cd', root)
      if (!el) return
      if (n !== last) {
        last = n
        el.textContent = n > 0 ? String(n) : 'Go!'
        el.classList.remove('pop2')
        void el.offsetWidth
        el.classList.add('pop2')
        if (n > 1) sfx('ui/countdown-tick')
        else if (n === 1) sfx('ui/countdown-last')
        else sfx('ui/countdown-go')
        buzz(20)
      }
      if (left <= -200) {
        clearInterval(cdTimer)
        void refresh()
      }
    }
    tick()
    cdTimer = setInterval(tick, 100)
  }

  function play() {
    const mod = m.game === 'splat' ? MODS.splat : m.live ? LIVE_MODS[m.game] : MODS[m.game]
    if (!mod) {
      root.innerHTML = `${header()}<div class="scroll" style="gap:14px">${pipRow('sleepy', `<b>${GAMES[m.game].name} is not built yet.</b> Cancel and pick another game`)}</div>`
      return
    }
    if (game) return
    root.innerHTML = ''
    gameRoot = document.createElement('div')
    gameRoot.className = 'view'
    root.appendChild(gameRoot)
    game = mod({ root: gameRoot, m, me: S.wallet.address, finish, progress, sync: (nm) => { m = nm; onMatch() } })
  }

  function waiting() {
    const rest = others(m, S.wallet.address)
    root.innerHTML = `${header()}<div class="scroll center" style="gap:14px;justify-content:center">${pipImg('sleepy')}<b style="font-size:22px">You are done</b>
      <div class="wait" style="width:100%"><div class="ghostav">${rest[0]?.isBot ? pipImg('cool') : avatar(rest[0]?.player.avatar ?? 'ada')}</div><div class="tx"><b>${rest.length > 1 ? 'Others are' : esc(rest[0]?.player.name ?? 'Opponent') + ' is'} still playing</b><span>The result appears when everyone finishes</span></div><div class="dotsw"><i></i><i></i><i></i></div></div></div>`
  }

  // ---------------- result ----------------
  function result() {
    const st = m.settlement!
    const addr = S.wallet.address
    const r = m.rematch
    if (r && !reported && typeof S.balance === 'number' && S.balance > 0) {
      reported = true
      api.rematch(id, { action: 'balance', luna: S.balance }).then((x) => { m.rematch = x; onMatch() }).catch(() => {})
    }
    if (r?.offer?.status === 'accepted' && r.offer.matchId) return go('/m/' + r.offer.matchId)
    if (r?.offer?.status === 'open') {
      const v = r.offer.from === addr ? rmWaiting(m, r) : rmIncoming(m, r, rm.busy)
      root.innerHTML = `${topbar(v.title, 'close', m.mode === 'play' ? '<div class="coin nb">Free play</div>' : `<div class="coin nb">Pot ${r.offer.stake * 2}</div>`)}<div class="scroll" style="gap:12px">${v.body}</div>${v.foot}`
      return tickLeft()
    }
    const mr = st.ranks.find((r) => r.address === addr)
    const rank = mr?.rank ?? 2
    const win = !st.draw && rank === 1
    const n = m.players.length
    const headline = st.draw ? 'Dead heat' : n > 2 ? `${ORD[rank - 1]} place` : win ? 'Victory' : 'Defeat'
    const mood = st.draw ? 'love' : win ? 'cheer' : rank === 2 && n > 2 ? 'happy' : 'sad'
    const xp = st.xp[addr] ?? 0
    const chestCard = `<button class="card chr" data-act="chests" style="background:var(--gold-tint);min-height:56px;padding:6px 12px 6px 8px"><img src="/badges/chest-closed.svg" alt="" width="40" height="40"><span class="nm"><b>Chest earned</b><span>Hold to open. See what is inside first</span></span><span class="chip gold">Open</span></button>`
    const myPay = st.payouts.filter((p) => (p.for ?? p.to) === addr)
    const jar = st.jarCredit[addr] ?? 0
    const unit = (s: number, a?: string) => (m.game === 'splat' ? splatLine(a) : m.game === 'trivia' ? `${s} pts` : m.game === 'solitaire' ? `${s / 10} cards` : `${s} pts`)
    const splatLine = (a?: string) => {
      const d: any = m.players.find((x) => x.player.address === a)?.result?.detail
      if (!d) return ''
      return `${d.alive ? 'Last standing' : 'Out at ' + fmtTime(d.out ?? 0)} · ${d.splats} ${d.splats === 1 ? 'splat' : 'splats'}`
    }
    const jarOf = (a: string) => st.jarCredit[a] ?? 0
    const prizeOf = (a: string) => st.payouts.filter((p) => p.kind === 'prize' && (p.for ?? p.to) === a).reduce((t, p) => t + p.luna, 0)
    const settle = m.mode === 'settle'
    const rows = st.ranks
      .map((r) => {
        const p = m.players.find((x) => x.player.address === r.address)!
        const you = r.address === addr
        const medal = r.rank === 1 ? 'g' : r.rank === 2 ? 's' : r.rank === 3 ? 'b' : 'c'
        return `<div class="rw ${you ? 'me' : ''}"><span class="med ${medal}">${r.rank}</span><span class="avs">${p.isBot ? pipImg('cool') : avatar(p.player.avatar)}</span><span class="nm"><b>${you ? 'You' : esc(p.player.name)}</b><span>${unit(r.score, r.address)}</span></span>${m.game === 'splat' && jarOf(r.address) ? `<span class="am"><b>+${fmtNim(jarOf(r.address))}</b><span>to jar</span></span>` : ''}${prizeOf(r.address) ? `<span class="am"><b>+${fmtNim(prizeOf(r.address))}</b><span>to wallet</span></span>` : ''}${settle ? `<span class="am"><b>${fmtNim(p.share ?? 0)}</b><span>${st.draw ? 'half' : r.rank === 1 ? 'winner share' : 'owes'}</span></span>` : ''}</div>`
      })
      .join('')
    const lines = [
      ...(jar ? [`<div class="rw" style="min-height:48px"><span class="nm"><b>${ic('piggy-bank', 's16')} Added to your jar</b><span>Joins your ${S.me.plan.lockDays}-day lock</span></span><span class="am"><b>+${fmtNim(jar)}</b><span>NIM</span></span></div>`, ...(st.fee ? [`<div class="rw" style="min-height:48px"><span class="nm"><b>${ic('coins', 's16')} Saver pool</b><span>2% of the pot, shared with savers</span></span><span class="am"><b>${fmtNim(st.fee)}</b><span>NIM</span></span></div>`] : [])] : []),
      ...(settle ? st.payouts.filter((p) => p.kind === 'settle' && (p.for ?? p.to) !== addr).map((p) => `<div class="rw" style="min-height:48px"><span class="nm"><b>Bill paid out</b><span>To ${esc(shortAddr(p.to))}${p.tx ? ' · sent ' + shortAddr(p.tx) : ' · sending…'}</span></span><span class="am"><b>${fmtNim(p.luna)}</b><span>NIM</span></span></div>`) : []),
      ...myPay.map((p) => `<div class="rw" style="min-height:48px"><span class="nm"><b>${p.kind === 'settle' ? 'Bill received' : p.kind === 'prize' ? 'Prize' : 'Refund'}</b><span>${p.tx ? 'Sent ' + shortAddr(p.tx) : 'Sending…'} · ${esc(p.note ?? '')}</span></span><span class="am"><b>+${fmtNim(p.luna)}</b><span>NIM</span></span></div>`),
    ].join('')
    root.innerHTML = `${header(st.draw ? 'Draw' : win ? 'You won' : 'Result')}<div class="scroll" style="gap:12px">
      <div class="res"><canvas class="cf" id="cf"></canvas>${pipImg(mood).replace('<img', '<img class="pipx"')}<div class="txt"><b>${headline}</b><div class="rw2"><span class="rwd">${ic('star', 's16')}+${xp} XP${st.xpBonus?.[addr] ? ` (+${st.xpBonus[addr]}%)` : ''}</span>${m.mode !== 'play' ? `<span class="rwd b">${m.mode === 'save' || m.mode === 'win' ? (st.draw ? 'Stake back' : prizeOf(addr) || jar ? 'Won ' + fmtNim(prizeOf(addr) || jar) : 'Lost ' + m.stake) : 'Bill ' + m.stake}</span>` : ''}</div></div></div>
      <div class="rank" style="gap:8px">${rows}</div>
      ${lines ? `<div class="sec"><div class="lab">Your NIM</div><div class="rank" style="gap:8px">${lines}</div></div>` : ''}
      <div class="note"><span class="paid">${ic('shield-check', 's16')}${esc(st.reason)}</span><span class="mono" style="font-size:12px;color:var(--muted)">Seed ${esc((m.seed ?? '').slice(0, 10))}…</span></div>
      ${r && n === 2 ? rematchBlock(m, r, rm, win) : ''}
      <div id="chestslot">${win && S.me.chests > 0 ? chestCard : r && n === 2 ? '' : pipRow(mood, win ? '<b>Well played.</b> Want a rematch?' : st.draw ? '<b>So close.</b> Rematch settles it' : '<b>Good fight.</b> Rematch and take it back?')}</div></div>
    <div class="foot" style="gap:8px">${rm.sel && r ? `<button class="btn gold block" data-act="rmsend" ${rm.busy ? 'disabled' : ''}>${ic(rm.sel === 'double' ? 'zap' : 'rotate-ccw', 's20')}${rm.sel === 'double' ? 'Ask for ' + r.options.double.stake + ' NIM ' + (r.options.double.state === 'capped' ? 'rematch' : 'double') : m.mode === 'play' ? 'Ask for a rematch' : 'Ask for a ' + r.options.same + ' NIM rematch'}</button>` : `<button class="btn ${r && n === 2 ? 'ghost' : 'gold'} block" data-act="again">${ic('rotate-ccw', 's20')}Play again</button>`}<button class="btn ghost block" data-act="home">Home</button></div>`
    if (!shown && (win || st.draw)) {
      const cv = $('#cf', root) as HTMLCanvasElement | null
      if (cv) confetti(win ? 90 : 40, cv.parentElement!)
    }
    if (!shown) {
      shown = true
      if (win) sfx('reward/win-big')
      else if (st.draw) sfx('reward/draw')
      else sfx('reward/lose')
      if (win) buzz([60, 40, 60])
      if (xp) setTimeout(() => sfx('reward/xp', 0.4), 700)
      // a payout to this wallet: show it as incoming (Nimiq Pay may read 0 for a moment while it moves funds into a new HTLC)
      const owed = myPay.reduce((x, p) => x + p.luna, 0)
      if (owed > 0 && Date.now() - (m.endsAt ?? Date.now()) < 10 * 60_000) noteIncoming(owed)
      else void refreshBalance()
      api.me().then((p) => {
        S.me = p
        const slot = $('#chestslot', root)
        if (slot && p.chests > 0 && win) slot.innerHTML = chestCard
      }).catch(() => {})
    }
  }

  function cancelled() {
    if (m.listing?.noShow?.length) {
      const v = noShow(m)
      root.innerHTML = `${header('Match cancelled')}<div class="scroll" style="gap:12px">${v.body}</div>${v.foot}`
      return
    }
    root.innerHTML = `${header('Cancelled')}<div class="scroll center" style="gap:14px;justify-content:center">${pipImg('sad')}<b style="font-size:22px">Match cancelled</b><div style="color:var(--ink2);font-size:15px;line-height:22px;max-width:300px">${m.mode === 'play' ? 'No stake was involved.' : m.mode === 'settle' ? 'The deal is off. Nothing is locked until both agree, and anything already locked is on its way back.' : 'Any NIM you locked is on its way back to your wallet.'}</div></div><div class="foot"><button class="btn gold block" data-act="home">Home</button></div>`
  }

  /** 1 s ticker for the new views: Starts in, the room opening, request timers and the decline cooldown */
  function tickLeft() {
    clearInterval(cdTimer)
    cdTimer = setInterval(() => {
      const now = serverNow()
      root.querySelectorAll<HTMLElement>('[data-left],[data-at]').forEach((el) => { el.textContent = fmtLeft(+(el.dataset.left ?? el.dataset.at!) - now) })
      const off = m.rematch?.offer
      root.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => { el.textContent = fmtTime(Math.max(0, (off?.until ?? 0) - now)) })
      root.querySelectorAll<HTMLElement>('[data-cool]').forEach((el) => { const left = +el.dataset.cool! - now; el.textContent = left > 0 ? 'Available in ' + fmtTime(left) : 'Ask again' })
      if (m.listing?.at && now >= m.listing.at - ROOM_OPENS_MS && !root.querySelector('[data-act=arrive]') && m.status === 'lobby' && m.players.length >= 2 && !m.listing.arrived?.includes(S.wallet.address)) { sig = ''; onMatch() }
      if (off?.status === 'open' && now > off.until) { sig = ''; void refresh() }
    }, 1000)
  }
  const rmCall = async (b: Parameters<typeof api.rematch>[1]) => {
    rm.busy = true
    onMatch()
    try {
      m.rematch = await api.rematch(id, b)
      rm.sel = ''
      sfx('ui/confirm')
    } catch (e: any) {
      toast(e.message)
      sfx('ui/error')
      void refresh()
    }
    rm.busy = false
    sig = ''
    onMatch()
  }
  const listAct = async (act: 'arrive' | 'unbook') => {
    try {
      m = await api[act](id)
      sfx(act === 'arrive' ? 'ui/confirm' : 'ui/back')
      if (act === 'unbook') return go('/lobby')
      onMatch()
    } catch (e: any) {
      toast(e.message)
    }
  }
  const share4 = shareActions(() => m, shareSt, () => { sig = ''; onMatch() })

  root.addEventListener('input', (ev) => {
    if (proposing && termsInput(draft, ev.target as HTMLInputElement, root, m.terms?.split === 'place' ? m.size ?? m.players.length : 0)) {
      const b = $('[data-act=send-terms]', root) as HTMLButtonElement | null
      if (b) b.disabled = !draftOk(draft)
    }
  })

  actions(root, {
    ...termsActions(draft, () => render()),
    agree: () => void termsCall({ action: 'agree', rev: m.terms!.rev }),
    change: () => {
      const t = m.terms!
      const idx = m.players.findIndex((p) => p.player.address === S.wallet.address)
      Object.assign(draft, newDraft(String(t.bill)))
      draft.pct = t.loserPct
      if ('address' in t.payee) { draft.payee = 'other'; draft.other = t.payee.address } else draft.payee = t.payee.seat === idx ? 'me' : 'friend'
      proposing = true
      err = ''
      sig = ''
      onMatch()
    },
    keep: () => { proposing = false; err = ''; sig = ''; onMatch() },
    'send-terms': () => void termsCall({ action: 'propose', ...draftBody(draft) }),
    back: () => (m.status === 'settled' || m.status === 'cancelled' ? go('/') : m.status === 'lobby' || m.status === 'funding' || m.status === 'terms' ? go('/') : toast('Finish the round first, or you forfeit')),
    home: () => go('/'),
    chests: () => go('/chests'),
    again: () => go('/g/' + m.game),
    start: async () => {
      busy = 'Starting…'
      sig = ''
      onMatch()
      try {
        m = await api.start(id)
        sfx('ui/confirm')
      } catch (e: any) {
        toast(e.message)
        sfx('ui/error')
      }
      busy = ''
      sig = ''
      onMatch()
    },
    cancel: async () => {
      try {
        await api.cancel(id)
        sfx('ui/back')
        go('/')
      } catch (e: any) {
        toast(e.message)
      }
    },
    fund: () => void fund(),
    retrypay: () => { payCard = false; tap(); void fund() },
    dismisspay: () => { payCard = false; sig = ''; onMatch() },
    stopsync: () => { stopSync(); reportFail('stopped'); sig = ''; onMatch() },
    ...share4,
    qrx: () => { shareSt.qr = false; sig = ''; onMatch() },
    gcal: () => void openExternal(googleCal(m), undefined, 'browser'),
    ics: () => void openCalendarFile(icsUrl(m)),
    arrive: () => void listAct('arrive'),
    unbook: () => void listAct('unbook'),
    newch: () => { sessionStorage.setItem('nb:create', '1'); go('/lobby') },
    board: () => go('/lobby'),
    newrival: () => go('/g/' + m.game),
    rmsel: (el) => { const k = el.dataset.k as RmState['sel']; rm.sel = rm.sel === k ? '' : k; tap(); sig = ''; onMatch() },
    rmsend: () => void rmCall({ action: 'offer', kind: rm.sel === 'double' ? 'double' : 'same' }),
    rmcancel: () => void rmCall({ action: 'cancel' }),
    rmdecline: () => void rmCall({ action: 'decline' }),
    rmaccept: async () => {
      rm.busy = true
      sig = ''
      onMatch()
      try {
        const x = await api.rematch(id, { action: 'accept' })
        if (x.offer?.matchId) return go('/m/' + x.offer.matchId)
        m.rematch = x
      } catch (e: any) {
        toast(e.message)
        void refresh()
      }
      rm.busy = false
      sig = ''
      onMatch()
    },
    copy: async () => {
      const ok = await copyText(royale ? m.code : shortCode(m.code))
      toast(ok ? 'Code copied' : 'Your code is ' + shortCode(m.code))
      tap()
    },
    share: async () => {
      if (!royale) return share4.share()
      const data = { title: 'Nimbles duel', text: `Join my ${GAMES[m.game].name} duel on Nimbles. Code ${m.code}`, url: shareLink(m.code) }
      if (navigator.share) await navigator.share(data).catch(() => {})
      else {
        await navigator.clipboard?.writeText(`${data.text} ${data.url}`).catch(() => {})
        toast('Link copied')
      }
    },
  })

  const loop = async () => {
    if (!alive) return
    await refresh()
    if (!alive) return
    if (m.status === 'cancelled') return
    if (m.status === 'settled') {
      settledAt ||= Date.now()
      // keep listening for a rematch request for a few minutes, slowly; otherwise stop once payouts are sent
      const rematchOpen = !!m.rematch && Date.now() - settledAt < 5 * 60_000
      if (!rematchOpen && (tail++ >= 10 || !m.settlement!.payouts.some((p) => !p.tx && p.luna >= 1))) return
    }
    poll = setTimeout(loop, m.live && m.status === 'playing' ? 700 : m.status === 'playing' || m.status === 'ready' ? 1200 : 2000)
  }
  onMatch()
  poll = setTimeout(loop, 1200)
  return () => {
    alive = false
    clearTimeout(poll)
    clearTimeout(syncTimer)
    clearInterval(cdTimer)
    teardownGame()
  }
})
