// Username claim: the card on the profile and the claim sheet (live check, rules, suggestions, preview)
import { api } from '../api'
import { avatar, esc, ic, sfx, tap, toast, $ } from '../lib'
import { S } from '../state'
import { shortAddress, USERNAME_CHANGE_DAYS } from '../../../shared/handle'
import { copyText } from './board'

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** The handle line under the name: @name · NQ20…NHGR, or just the short address. */
export const handleLine = () => (S.me.username ? `<div class="hnd" style="font-size:14px"><b>@${esc(S.me.username)}</b> · <span class="mono fx-mut" style="font-size:12px">${shortAddress(S.me.address)}</span></div>` : `<div class="mono" style="font-size:12px;color:var(--muted)">${shortAddress(S.me.address)}</div>`)

export function usernameCard() {
  const me = S.me
  if (!me.username) {
    const chips = [['search', 'Find you'], ['send', 'Tips'], ['swords', 'Challenges']].map(([i, t]) => `<span class="uchip">${ic(i, 's16')}${t}</span>`).join('')
    return `<div class="sec"><div class="lab">Username</div><div class="card" style="display:flex;flex-direction:column;gap:12px;padding:12px"><div style="display:flex;align-items:center;gap:12px"><span class="gt" style="width:44px;height:44px;border-radius:12px;background:var(--gold);font-size:22px;font-weight:800;color:var(--ink)">@</span><div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><b style="font-size:16px;font-weight:800;line-height:20px">Claim your @username</b><span class="fx-sm fx-ink2">Optional. One unique handle for this wallet</span></div></div><div style="display:flex;gap:8px">${chips}</div><button class="btn gold sm block" data-act="uclaim">Claim username</button></div></div>`
  }
  const next = me.usernameNextAt ?? 0
  const canChange = !next || Date.now() >= next
  return `<div class="sec"><div class="lab">Username</div><div class="card" style="display:flex;flex-direction:column;gap:10px;padding:12px"><div style="display:flex;align-items:center;gap:12px"><span class="gt" style="width:44px;height:44px;border-radius:12px;background:var(--green-tint);color:var(--ink)">${ic('user-check', 's24')}</span><div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><b style="font-family:var(--mono);font-size:18px;font-weight:500;line-height:22px">@${esc(me.username)}</b><span class="fx-sm fx-ink2">Claimed ${me.usernameAt ? day(me.usernameAt) : ''} · linked to ${shortAddress(me.address)}</span></div><button class="btn ghost sm" style="height:40px" data-act="ucopy">${ic('copy', 's16')}Copy</button></div>${canChange ? '<button class="linkb" data-act="uclaim" style="align-self:flex-start">Change username</button>' : `<span class="fx-sm fx-mut">You can change it again on ${day(next)}</span>`}</div></div>`
}

type St = { open: boolean; val: string; res: { ok: boolean; reason: string; suggestions: string[] } | null; busy: boolean }
export const ust: St = { open: false, val: '', res: null, busy: false }

const rulesOf = (u: string) => [
  ['3 to 16 characters', u.length >= 3 && u.length <= 16],
  ['Letters, numbers and _ only', /^[A-Za-z0-9_]*$/.test(u)],
  ['Starts with a letter', u === '' || /^[A-Za-z]/.test(u)],
] as const
function parts() {
  const u = ust.val
  const r = ust.res
  const okNow = !!r?.ok && r.reason !== 'yours'
  const state = !u ? '' : r ? (r.ok ? 'ok' : 'bad') : ''
  const end = state === 'ok' ? `<span class="end" style="color:var(--green)">${ic('circle-check', 's24')}</span>` : state === 'bad' ? `<span class="end" style="color:var(--coral)">${ic('circle-x', 's24')}</span>` : `<span class="cnt">${u.length}/16</span>`
  const stat = !u || !r ? '' : r.ok ? `<div class="fxs ok">${ic('check')}${r.reason === 'yours' ? 'This is already your username' : '@' + esc(u) + ' is available'}</div>` : `<div class="fxs bad">${ic('x')}${r.reason === 'taken' ? '@' + esc(u) + ' is taken' + (r.suggestions.length ? '. Try one of these' : '') : esc(r.reason)}</div>`
  const sugg = r && !r.ok && r.suggestions.length ? `<div class="sugg">${r.suggestions.map((s) => `<button class="pc" data-act="usugg" data-u="${esc(s)}">@${esc(s)}</button>`).join('')}</div>` : ''
  const rules = `<div class="rules">${rulesOf(u).map(([t, ok]) => `<div class="rule ${u && !ok ? 'bad' : 'ok'}"><span class="rb">${ic(u && !ok ? 'x' : 'check')}</span>${t}</div>`).join('')}<div class="fxn" style="margin-top:2px">${ic('info', 's16')}<span>Unique and not case sensitive. You can change it once every ${USERNAME_CHANGE_DAYS} days</span></div></div>`
  const prev = okNow ? `<div class="prev"><span class="k">How others will see you</span><div class="rw" style="background:var(--card)"><span class="avs">${avatar(S.me.avatar)}</span><span class="nm"><b>${esc(S.me.name)}</b><span>@${esc(u)}</span></span></div></div>` : ''
  const btn = `<button class="btn gold block" data-act="udo" ${okNow && !ust.busy ? '' : 'disabled'}>${ust.busy ? 'Claiming…' : okNow ? 'Claim @' + esc(u) : 'Claim username'}</button>`
  return { state, end, stat, sugg, rules, prev, btn }
}
export function claimSheet() {
  if (!ust.open) return ''
  const p = parts()
  return `<div class="scrim" data-act="ux"></div><div class="sheet mk" role="dialog" aria-label="Claim a username"><div class="grab"></div><div class="sh-h" style="align-items:center"><div><div class="sh-t">${S.me.username ? 'Change username' : 'Claim a username'}</div><div class="sub">Your unique handle, tied to this wallet</div></div><button class="sh-x" data-act="ux" aria-label="Close">${ic('x', 's20')}</button></div>
    <div class="sec" style="gap:8px"><label class="uin ${p.state}" id="uin"><span class="at">@</span><input id="uname" value="${esc(ust.val)}" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Username" style="flex:1;min-width:0;border:0;background:transparent;font:inherit;color:inherit;outline:none"><span id="uend">${p.end}</span></label><div id="ustat">${p.stat}</div></div>
    <div id="usugg">${p.sugg}</div><div id="urules">${p.rules}</div><div id="uprev">${p.prev}</div><div id="ubtn">${p.btn}</div></div>`
}
function patch(root: HTMLElement) {
  const p = parts()
  const set = (id: string, h: string) => { const el = $('#' + id, root); if (el) el.innerHTML = h }
  const uin = $('#uin', root)
  if (uin) uin.className = 'uin ' + p.state
  set('uend', p.end); set('ustat', p.stat); set('usugg', p.sugg); set('urules', p.rules); set('uprev', p.prev); set('ubtn', p.btn)
}
let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0
async function check(root: HTMLElement) {
  const u = ust.val
  const my = ++seq
  if (!u) { ust.res = null; return patch(root) }
  try {
    const r = await api.usernameCheck(u)
    if (my !== seq) return
    ust.res = r
  } catch (e: any) {
    if (my !== seq) return
    ust.res = { ok: false, reason: e.message, suggestions: [] }
  }
  patch(root)
}
/** Wires the input (debounced live check). Call once per screen. */
export function wireUsername(root: HTMLElement) {
  root.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement
    if (t.id !== 'uname') return
    ust.val = t.value.trim()
    ust.res = null
    patch(root)
    clearTimeout(timer)
    timer = setTimeout(() => void check(root), 300)
  })
}
export function usernameActions(root: HTMLElement, redraw: () => void) {
  return {
    uclaim: () => { tap(); ust.open = true; ust.val = ''; ust.res = null; redraw(); setTimeout(() => ($('#uname', root) as HTMLInputElement | null)?.focus(), 50) },
    ux: () => { ust.open = false; redraw() },
    usugg: (el: HTMLElement) => { ust.val = el.dataset.u!; const i = $('#uname', root) as HTMLInputElement | null; if (i) i.value = ust.val; ust.res = null; patch(root); void check(root) },
    ucopy: async () => { const ok = await copyText('@' + S.me.username); toast(ok ? 'Username copied' : '@' + S.me.username); tap() },
    udo: async () => {
      ust.busy = true
      patch(root)
      try {
        const p = await api.claimUsername(ust.val)
        S.me = { ...S.me, ...p }
        ust.open = false
        sfx('ui/confirm')
        toast('@' + S.me.username + ' is yours')
      } catch (e: any) {
        ust.res = { ok: false, reason: e.message, suggestions: [] }
        sfx('ui/error')
      }
      ust.busy = false
      redraw()
    },
  }
}
