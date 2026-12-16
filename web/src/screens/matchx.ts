// Screens added to the match page: the posted challenge (link, QR, share), Pick a time (booked, room, no-show),
// the rematch and Double-or-Nothing block, and the chain badge. match.ts decides when each one shows.
import qrcode from 'qrcode-generator'
import { serverNow, type MatchView, type RematchInfo } from '../api'
import { avatar, esc, fmtTime, glyph, GLYPH_BG, ic, pipImg } from '../lib'
import { S } from '../state'
import { pipRow } from '../ui'
import { GAMES, MAX_DOUBLES, NO_SHOW_MS, ROOM_OPENS_MS } from '../../../shared/types'
import { challengeLink, clockAt, gtile, shareSheet, shortCode, winnerGets } from './board'

export const chain = (n: number, label?: string, cls = '') =>
  `<span class="chain ${cls}"><span class="pips">${Array.from({ length: MAX_DOUBLES }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>${label ?? `Double ${n} of ${MAX_DOUBLES}`}</span>`
const banner = (m: MatchView, sub: string) => `<div class="banner" style="background:${GLYPH_BG[m.game]}"><div class="c"><b>${esc(GAMES[m.game].name)}</b><span>${sub}</span></div><span class="art" style="display:block">${glyph(m.game)}</span></div>`
const stakeLine = (m: MatchView) => (m.mode === 'play' ? 'Free play' : `${m.stake} NIM each`) + ' · ' + (m.mode === 'save' ? 'Save' : m.mode === 'win' ? 'Win' : 'Free')
const qrSvg = (text: string) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }
const ago = (t: number) => { const s = Math.max(1, Math.round((serverNow() - t) / 1000)); return s < 60 ? s + ' s' : s < 3600 ? Math.floor(s / 60) + ' min' : Math.floor(s / 3600) + ' h' }

export type ShareState = { open: boolean; copied?: boolean; qr?: boolean }

/** The host's view of a posted challenge (Play now, Pick a time before anyone booked, or an invite link). */
export function posted(m: MatchView & { opened?: number }, st: ShareState) {
  const link = challengeLink(m.code)
  const l = m.listing
  const where = l?.kind === 'now'
    ? `<div class="whereis"><span>${ic('users', 's16')}Also listed on the Match me board</span><span class="live"><i></i>Open ${ago(m.createdAt)}</span></div>`
    : l?.kind === 'sched'
    ? `<div class="whereis"><span>${ic('calendar', 's16')}On the board · starts ${clockAt(l.at!)}</span><span class="live"><i></i>In <span data-at="${l.at}">${fmtLeft(l.at! - serverNow())}</span></span></div>`
    : ''
  const card = `<div class="card" style="display:flex;flex-direction:column;gap:12px">
    <div class="lab" style="margin:0;flex-direction:column;align-items:flex-start;gap:2px">Challenge link<small>Anyone with the link can join</small></div>
    <div class="fxinv"><div class="fxqr" style="width:112px;height:112px;flex:none" aria-label="QR code for the challenge link">${qrSvg(link)}</div>
    <div class="fxinvc" style="flex:1;min-width:0"><div class="codepill" style="flex-direction:column;align-items:flex-start;gap:0"><span>Challenge code</span><b id="code">${esc(shortCode(m.code))}</b></div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px"><button class="btn gold sm" data-act="share">${ic('share-2', 's16')}Share link</button><button class="btn ghost sm" data-act="copy">${ic('copy', 's16')}Copy code</button></div></div></div>${where}</div>`
  const wait = `<div class="wait"><div class="ghostav">${ic('user-plus', 's20')}</div><div class="tx"><b>Waiting for a rival</b><span>No NIM is locked until both players accept</span></div><div class="dotsw"><i></i><i></i><i></i></div></div>`
  const n = m.opened ?? 0
  const views = n ? `<div class="vrow"><span>${ic('eye', 's16')}</span><span><b>${n}</b> ${n === 1 ? 'person' : 'people'} opened your link</span><span class="fx-sp"></span><span class="spchip" style="height:28px;font-size:13px">${ic('eye', 's16')}${n}</span></div>` : ''
  const qr = st.qr ? `<div class="scrim" data-act="qrx"></div><div class="sheet mk" role="dialog" aria-label="Challenge QR code"><div class="grab"></div><div class="sh-h" style="align-items:center"><div><div class="sh-t">Scan to join</div><div class="sub">Code ${esc(shortCode(m.code))}</div></div><button class="sh-x" data-act="qrx" aria-label="Close">${ic('x', 's20')}</button></div><div class="fxqr" style="width:240px;height:240px;margin:0 auto">${qrSvg(link)}</div></div>` : ''
  return {
    body: banner(m, stakeLine(m)) + card + wait + views,
    foot: `<div class="foot"><button class="btn ghost block" data-act="cancel">Cancel challenge</button></div>`,
    sheet: st.open ? shareSheet(m, st) : qr,
  }
}

export const fmtLeft = (ms: number) => (ms <= 0 ? '0:00' : ms >= 3600_000 ? Math.floor(ms / 3600_000) + ' h ' + Math.floor((ms % 3600_000) / 60_000) + ' min' : ms >= 60_000 * 10 ? Math.ceil(ms / 60_000) + ' min' : fmtTime(ms))

export const googleCal = (m: MatchView) => {
  const at = m.listing!.at!
  const f = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const text = `Nimbles: ${GAMES[m.game].name} · ${m.mode === 'play' ? 'Free play' : m.stake + ' NIM'}`
  const details = `The room opens 10 min before the start. Arrive within 5 min of the start or the match is cancelled. No NIM is locked until both players accept.\nOpen the challenge: ${challengeLink(m.code)}`
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(text) + '&dates=' + f(at) + '/' + f(at + 15 * 60_000) + '&details=' + encodeURIComponent(details)
}
export const icsUrl = (m: MatchView) => location.origin + '/api/ics/' + shortCode(m.code) + '.ics'

/** Pick a time, after the seat is booked: the booked confirmation, then the room 10 min before the start. */
export function scheduled(m: MatchView) {
  const me = S.wallet.address
  const l = m.listing!
  const at = l.at!
  const now = serverNow()
  const roomOpen = now >= at - ROOM_OPENS_MS
  const arrived = l.arrived ?? []
  const host = m.players.find((p) => p.player.address === m.host)!
  const other = m.players.find((p) => p.player.address !== me)
  const iAmHost = m.host === me
  const head = `<div class="bkh">${gtile(m.game, 48, 12)}<div class="tx"><b>${esc(GAMES[m.game].name)}${m.mode === 'play' ? '' : ' · ' + m.stake + ' NIM'}</b><span>${m.mode === 'save' ? 'Save' : m.mode === 'win' ? 'Win' : 'Free'} mode · scheduled</span></div><span class="seat bk">${ic('check', 's16')}Booked</span></div>`
  const time = `<div class="bktime"><span class="k">Starts in</span><b class="${roomOpen ? 'mono' : ''}" data-left="${at}">${fmtLeft(at - now)}</b><span class="at">${new Date(at).toDateString() === new Date().toDateString() ? 'Today' : 'Tomorrow'} ${clockAt(at)} · your local time</span></div>`
  const row = (p: MatchView['players'][number]) => {
    const you = p.player.address === me
    const isHost = p.player.address === m.host
    const here = arrived.includes(p.player.address)
    const sub = roomOpen ? (here ? (isHost ? 'Host · in the room' : 'In the room') : 'Not arrived yet') : (isHost ? 'Host · accepted' : (you ? (p.player.handle ?? '') + ' · accepted' : 'Accepted'))
    const mark = roomOpen ? `<span class="pres ${here ? 'on' : ''}">${ic(here ? 'check' : 'clock', 's16')}</span>` : ic('check', 's16')
    return `<div class="${you ? 'me' : ''}">${avatar(p.player.avatar)}<span><b>${you ? 'You' : esc(p.player.handle ?? p.player.name)}</b><small>${esc(sub)}</small></span>${mark}</div>`
  }
  const people = `<div class="bkp">${[host, ...m.players.filter((p) => p !== host)].map(row).join('')}</div>`
  if (!roomOpen) {
    const card = `<div class="bk">${head}${time}${people}<div class="fxn">${ic('lock-open', 's16')}<span>No NIM is locked until both players accept. The match room opens 10 min before start</span></div></div>`
    const cal = `<div class="cal"><span class="slab" style="font-size:14px;font-weight:800">Add to calendar</span><div class="calrow"><button class="btn ghost" data-act="gcal">${ic('external-link', 's16')}Google Calendar</button><button class="btn ghost" data-act="ics">${ic('calendar', 's16')}Other calendar (.ics)</button></div></div>`
    return {
      title: 'Booked',
      body: card + cal + pipRow('happy', '<b>You are booked.</b> We will remind you when the room opens'),
      foot: `<div class="foot" style="gap:8px;flex-direction:row">${iAmHost ? '<button class="btn ghost" style="flex:1" data-act="cancel">Cancel challenge</button>' : '<button class="btn ghost" style="flex:1" data-act="unbook">Cancel booking</button>'}<button class="btn gold" style="flex:1" data-act="home">Done</button></div>`,
    }
  }
  const iHere = arrived.includes(me)
  const card = `<div class="bk">${head}${time}${people}<div class="fxn">${ic('info', 's16')}<span>Arrive by ${clockAt(at + NO_SHOW_MS)}. If a player has not arrived 5 min after start, the match is cancelled and no NIM is locked</span></div></div>`
  const bub = iHere
    ? pipRow('cool', `<b>You are in.</b> The lock-in starts as soon as ${esc(other?.player.handle ?? 'your rival')} arrives`)
    : pipRow('cool', `<b>Room is open.</b> Tap I am here so ${esc(other?.player.handle ?? 'your rival')} knows you are ready`)
  return {
    title: 'Match room',
    body: card + bub,
    foot: `<div class="foot" style="gap:8px">${iHere ? '' : `<button class="btn gold block" data-act="arrive">${ic('check', 's20')}I am here</button>`}${iAmHost ? '<button class="btn ghost block" data-act="cancel">Cancel challenge</button>' : '<button class="btn ghost block" data-act="unbook">Leave booking</button>'}</div>`,
  }
}

export function noShow(m: MatchView) {
  const me = S.wallet.address
  const l = m.listing!
  const at = l.at!
  const ns = l.noShow ?? []
  const missing = m.players.filter((p) => ns.includes(p.player.address))
  const names = missing.map((p) => (p.player.address === me ? 'You' : p.player.handle ?? p.player.name)).join(' and ')
  const row = (p: MatchView['players'][number]) => {
    const you = p.player.address === me
    const gone = ns.includes(p.player.address)
    return `<div class="${you ? 'me' : ''} ${gone ? 'off' : ''}">${avatar(p.player.avatar)}<span><b>${you ? 'You' : esc(p.player.handle ?? p.player.name)}</b><small>${gone ? 'Did not arrive' : 'Arrived'}</small></span><span class="pres ${gone ? 'bad' : 'on'}">${ic(gone ? 'x' : 'check', 's16')}</span></div>`
  }
  const card = `<div class="bk"><div class="bkh">${gtile(m.game, 48, 12)}<div class="tx"><b>${esc(GAMES[m.game].name)}${m.mode === 'play' ? '' : ' · ' + m.stake + ' NIM'}</b><span>${m.mode === 'save' ? 'Save' : 'Win'} mode · scheduled ${clockAt(at)}</span></div><span class="seat cx">${ic('x', 's16')}Cancelled</span></div>
    <div class="nsline"><span class="nsi">${ic('clock', 's20')}</span><div><b>No-show: match cancelled</b><span>${esc(names || 'A player')} had not arrived by ${clockAt(at + NO_SHOW_MS)}, 5 min after start</span></div></div>
    <div class="bkp">${m.players.map(row).join('')}</div>
    <div class="refund">${ic('lock-open', 's16')}<span>No NIM was locked, so there is nothing to refund</span></div></div>`
  return {
    body: card + pipRow('sad', '<b>Sorry about that.</b> Your time was not wasted on a locked stake'),
    foot: `<div class="foot" style="gap:8px"><button class="btn gold block" data-act="newch">${ic('plus', 's20')}Create a new challenge</button><button class="btn ghost block" data-act="board">Back to Match me</button></div>`,
  }
}

// ---------------- rematch and Double-or-Nothing ----------------
export type RmState = { sel: '' | 'same' | 'double'; busy: boolean }
const ring = (left: number) => {
  const frac = Math.max(0, Math.min(1, left / 60_000))
  const C = 2 * Math.PI * 28
  return `<div class="fxring"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="none" stroke="#ECE5D5" stroke-width="6"/><circle cx="32" cy="32" r="28" fill="none" stroke="#F4B323" stroke-width="6" stroke-dasharray="${(C * frac).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 32 32)"/><circle cx="32" cy="32" r="28" fill="none" stroke="#1F2348" stroke-width="2"/><circle cx="32" cy="32" r="22" fill="none" stroke="#1F2348" stroke-width="2"/></svg><b data-until>${fmtTime(left)}</b></div>`
}
const fee = (m: MatchView, stake: number) => winnerGets(m.mode, stake)

/** The block under the result: Rematch (same stake) and Double or nothing (or the most both can cover, or capped). */
export function rematchBlock(m: MatchView, r: RematchInfo, st: RmState, won: boolean) {
  const opp = m.players.find((p) => p.player.address !== S.wallet.address)!
  const oh = esc(opp.player.handle ?? opp.player.name)
  const o = r.options
  const offer = r.offer
  const now = serverNow()
  if (offer?.status === 'declined' && offer.from === S.wallet.address) {
    const left = Math.max(0, r.cooldownUntil - now)
    return `<div class="rm"><div class="rh"><span class="dav">${avatar(opp.player.avatar)}<i>${ic('x')}</i></span><div class="tx"><b>${oh} declined</b><span>No NIM moved. Find a new rival or ask again later</span></div></div>
      <div class="rmopt"><button class="ro" ${left > 0 ? 'disabled style="opacity:.5"' : 'data-act="rmsel" data-k="same"'}><span class="k">${ic('rotate-ccw', 's16')}Rematch</span><span class="big">${m.mode === 'play' ? 'Free' : m.stake + '<small>NIM</small>'}</span><span class="d" ${left > 0 ? `data-cool="${r.cooldownUntil}"` : ''}>${left > 0 ? 'Available in ' + fmtTime(left) : 'Ask again'}</span></button><button class="ro dbl" data-act="newrival"><span class="k">${ic('swords', 's16')}New rival</span><span class="big">${m.mode === 'play' ? 'Free' : m.stake + '<small>NIM</small>'}</span><span class="d">Quick match, same stake</span></button></div></div>`
  }
  const opt = (key: 'same' | 'double', icn: string, k: string, big: string, d: string, cls = '', disabled = false) => {
    const s = st.sel === key
    return `<button class="ro ${cls} ${s ? 'sel' : ''}" ${disabled ? 'disabled' : `data-act="rmsel" data-k="${key}"`} aria-pressed="${s}">${s ? `<span class="selck">${ic('check')}</span>` : ''}<span class="k">${ic(icn, 's16')}${k}</span><span class="big">${big}</span><span class="d">${d}</span></button>`
  }
  const same = opt('same', 'rotate-ccw', 'Rematch', m.mode === 'play' ? 'Free' : `${o.same}<small>NIM</small>`, m.mode === 'play' ? 'Same game, for fun' : `Same stake · win ${fee(m, o.same)}`)
  let dbl = ''
  let note = ''
  let headChain = ''
  const d = o.double
  if (m.mode !== 'play') {
    if (d.state === 'maxed') {
      dbl = `<button class="ro dbl maxed" disabled><span class="k">${ic('lock', 's16')}Double or<br>nothing</span><span class="d" style="margin-top:6px">${MAX_DOUBLES} doubles in a row is the max</span></button>`
      note = `<div class="dnote">${chain(MAX_DOUBLES, MAX_DOUBLES + ' of ' + MAX_DOUBLES + ' doubles played', 'full')}<span>A rematch keeps the same stake</span></div>`
    } else if (d.state === 'capped') {
      dbl = opt('double', 'zap', 'Raise stake', `${d.stake}<small>NIM</small>`, `Highest both can cover · win ${fee(m, d.stake)}`, 'dbl lim')
      note = `<div class="dnote">${chain(o.chain + 1)}<span>Double to ${m.stake * 2} NIM needs more than one of you has. ${d.stake} NIM is the most both can cover</span></div>`
    } else if (d.state === 'full') {
      dbl = opt('double', 'zap', 'Double or<br>nothing', `${d.stake}<small>NIM</small>`, `Double stake · win ${fee(m, d.stake)}`, 'dbl')
      headChain = chain(o.chain + 1)
    } else if (d.state === 'unknown') {
      dbl = `<button class="ro dbl maxed" disabled><span class="k">${ic('zap', 's16')}Double or<br>nothing</span><span class="d" style="margin-top:6px">Checking both balances…</span></button>`
    } else {
      dbl = `<button class="ro dbl maxed" disabled><span class="k">${ic('lock', 's16')}Double or<br>nothing</span><span class="d" style="margin-top:6px">One of you cannot cover a higher stake</span></button>`
    }
  }
  return `<div class="rm"><div class="rh">${avatar(opp.player.avatar)}<div class="tx"><b>${won ? 'Run it back?' : 'Take it back?'}</b><span>Same rival, same game. ${oh} has 60 s to answer</span></div></div>${headChain ? `<div class="chainrow">${headChain}</div>` : ''}
    <div class="rmopt">${same}${dbl}</div>${note}</div>`
}

/** Full screen while my request waits for an answer. */
export function rmWaiting(m: MatchView, r: RematchInfo) {
  const offer = r.offer!
  const opp = m.players.find((p) => p.player.address !== S.wallet.address)!
  const oh = esc(opp.player.handle ?? opp.player.name)
  const name = offer.kind === 'double' ? 'Double or nothing' : 'Rematch'
  const vs = `<div class="fxvs"><div class="p">${avatar(S.me.avatar)}<b>You</b><span>${esc(S.me.handle ?? '')}</span></div><div class="x">${ic(offer.kind === 'double' ? 'zap' : 'rotate-ccw', 's20')}</div><div class="p"><span class="waitav">${avatar(opp.player.avatar)}</span><b>${oh}</b><span>deciding</span></div></div>`
  const body = `<div class="wc">${vs}<div style="display:flex;align-items:center;gap:12px">${ring(offer.until - serverNow())}<div style="text-align:left;display:flex;flex-direction:column;gap:2px"><b style="font-size:17px;font-weight:800">Waiting for ${oh}</b><span class="fx-sm fx-ink2">${name} request sent. The offer expires when the timer ends</span></div></div>
    <div class="kv2"><div><span>Game</span><b>${esc(GAMES[m.game].name)} · ${m.mode === 'save' ? 'Save' : m.mode === 'win' ? 'Win' : 'Free'}</b></div>${m.mode === 'play' ? '' : `<div><span>Your stake</span><b>${offer.stake} NIM</b></div><div><span>Winner gets</span><b>${fee(m, offer.stake)} NIM</b></div>`}<div><span>Charged now</span><b>Nothing until both accept</b></div></div>${offer.chain ? `<div style="display:flex;justify-content:center">${chain(offer.chain)}</div>` : ''}</div>
    ${pipRow('think', '<b>Hang tight.</b> You can cancel any time before they answer')}`
  return { title: name, pot: m.mode === 'play' ? 0 : offer.stake * 2, body, foot: '<div class="foot"><button class="btn ghost block" data-act="rmcancel">Cancel request</button></div>' }
}

/** Full screen when the other player asked me. */
export function rmIncoming(m: MatchView, r: RematchInfo, busy: boolean) {
  const offer = r.offer!
  const opp = m.players.find((p) => p.player.address !== S.wallet.address)!
  const oh = esc(opp.player.handle ?? opp.player.name)
  const name = offer.kind === 'double' ? 'double or nothing' : 'rematch'
  const iWon = m.settlement?.ranks.find((x) => x.address === S.wallet.address)?.rank === 1 && !m.settlement?.draw
  const cmp = offer.kind === 'double' ? `<div class="cmp"><div><span class="k">Last match</span><span class="v">${m.stake} NIM</span></div><div class="on"><span class="k">This rematch</span><span class="v">${offer.stake} NIM</span></div></div>` : ''
  const req = `<div class="req"><div class="hd">${avatar(opp.player.avatar)}<div style="flex:1;display:flex;flex-direction:column"><b>${oh} wants a ${name}</b><span>${esc(GAMES[m.game].name)} · ${m.mode === 'save' ? 'Save' : m.mode === 'win' ? 'Win' : 'Free'} · ${m.settlement?.draw ? 'the last one was a draw' : iWon ? 'you won the last one' : 'they won the last one'}</span></div>${ring(offer.until - serverNow())}</div>
    ${offer.chain ? chain(offer.chain) : ''}${m.mode === 'play' ? '' : `<div class="stakebig"><span class="k">Your stake</span><span class="v">${offer.stake}<small>NIM</small></span><span class="w">Winner gets ${fee(m, offer.stake)} NIM after the ${m.mode === 'save' ? '2.5' : '5'}% fee</span></div>`}${cmp}</div>`
  const lock = m.mode === 'play' ? 'Accept and play' : `Accept and lock ${offer.stake} NIM`
  return {
    title: (offer.kind === 'double' ? 'Double or nothing' : 'Rematch') + ' request',
    body: req + pipRow('cool', '<b>Same rival, fresh board.</b> No NIM is locked until both players accept'),
    foot: `<div class="foot" style="gap:8px"><button class="btn gold block" data-act="rmaccept" ${busy ? 'disabled' : ''}>${ic('lock', 's20')}${lock}</button><button class="btn ghost block" data-act="rmdecline" ${busy ? 'disabled' : ''}>Decline</button></div>`,
  }
}
export { pipImg }
