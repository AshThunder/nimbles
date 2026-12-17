// Links that leave Nimbles (X, Telegram, Google Calendar, .ics).
//
// Inside Nimiq Pay, mini apps run in an in-app browser that keeps every link inside itself: target=_blank and
// window.open load in the same webview, and non-https schemes such as intent:// are blocked (Nimiq Pay opens mini apps
// with preventDeeplink: true). The mini-app SDK has no "open externally" call. What the webview can still reach is the
// phone's share sheet (navigator.share), and on Android a download is handed to the system when its type is not text.
// So inside Nimiq Pay:
//   - X and Telegram: open the phone's share sheet with the message and link. The user picks X, Telegram or anything else.
//   - .ics on Android: request it as application/octet-stream, which the host saves and opens with the calendar app.
//   - anything else (Google Calendar, other phones): copy the link and say where to paste it.
// Outside Nimiq Pay (a normal browser) links open in a new tab as before.
import { ic, toast } from './lib'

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


export const insideNimiqPay = () => typeof window !== 'undefined' && (!!(window as any).nimiqPay || !!(window as any).nimiq)
const isAndroid = () => /android/i.test(navigator.userAgent)
type Nav = Navigator & { share?: (d: ShareData) => Promise<void>; canShare?: (d: ShareData) => boolean }

/** A small sheet with the link, a Copy button and a visible X. Used when nothing else can take the link out. */
function linkSheet(url: string, why: string) {
  document.querySelector('.extsheet')?.remove()
  const wrap = document.createElement('div')
  wrap.className = 'extsheet'
  wrap.style.cssText = 'position:fixed;inset:0;z-index:60'
  wrap.innerHTML = `<div class="scrim" data-ext="close"></div><div class="sheet mk" role="dialog" aria-label="Open this link outside Nimiq Pay"><div class="grab"></div>
    <div class="sh-h" style="align-items:center"><div><div class="sh-t">Open in your browser</div><div class="sub">${why}</div></div><button class="sh-x" data-ext="close" aria-label="Close">${ic('x', 's20')}</button></div>
    <div class="linkbox"><span class="u"></span><button class="cp" data-ext="copy">${ic('copy', 's16')}Copy</button></div></div>`
  ;(wrap.querySelector('.u') as HTMLElement).textContent = url.replace(/^https:\/\//, '')
  wrap.addEventListener('click', async (ev) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-ext]')
    if (!el) return
    if (el.dataset.ext === 'close') return wrap.remove()
    const ok = await copyText(url)
    el.innerHTML = ok ? ic('check', 's16') + 'Copied' : 'Copy failed'
    el.classList.toggle('done', ok)
    toast(ok ? 'Link copied' : 'Press and hold the link to copy it')
  })
  document.body.appendChild(wrap)
}

async function copyFallback(url: string, why: string) {
  const ok = await copyText(url)
  toast(ok ? 'Link copied. ' + why : 'Copy this link to open it outside Nimiq Pay')
  if (!ok) linkSheet(url, why)
}

/**
 * X, Telegram or Google Calendar.
 * Inside Nimiq Pay, `share` (the message plus the challenge link) goes to the phone's share sheet when there is one;
 * otherwise the link is copied. `url` is what opens in a new tab outside Nimiq Pay.
 */
export async function openExternal(url: string, share?: { text: string; url: string }, kind: 'share' | 'browser' = 'share') {
  if (!insideNimiqPay()) {
    const w = window.open(url, '_blank', 'noopener')
    if (!w) location.href = url
    return
  }
  const nav = navigator as Nav
  if (kind === 'share' && share && typeof nav.share === 'function') {
    try {
      await nav.share({ title: 'Nimbles', text: share.text, url: share.url })
      return
    } catch (e: any) {
      if (e?.name === 'AbortError') return
    }
  }
  const link = share?.url ?? url
  await copyFallback(link, kind === 'share' ? 'Paste it in X, Telegram or any chat' : 'Paste it in your browser to add the event')
}

/** The .ics file for a booked challenge. */
export async function openCalendarFile(url: string) {
  if (!insideNimiqPay()) {
    const w = window.open(url, '_blank', 'noopener')
    if (!w) location.href = url
    return
  }
  if (isAndroid()) {
    // Android's in-app browser saves downloads and opens them with a matching app, except text types, which it shows as text
    location.href = url + (url.includes('?') ? '&' : '?') + 'dl=1'
    return
  }
  const nav = navigator as Nav
  try {
    const text = await (await fetch(url)).text()
    const file = new File([text], 'nimbles-challenge.ics', { type: 'text/calendar' })
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try { await nav.share({ files: [file], title: 'Nimbles challenge' }); return } catch (e: any) { if (e?.name === 'AbortError') return }
    }
  } catch { /* fall through to copy */ }
  await copyFallback(url, 'Paste it in your browser to download the calendar file')
}
