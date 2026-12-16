// Usernames (@handles) and the short wallet address shown when a player has none.
// Shared by the server (which decides) and the app (which explains the rules while typing).

export const USERNAME_MIN = 3
export const USERNAME_MAX = 16
export const USERNAME_CHANGE_DAYS = 30
export const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{2,15}$/

/** Exact names nobody may take (compared lower case). */
export const RESERVED_USERNAMES = new Set([
  'nimbles', 'nimble', 'nimiq', 'nimiqpay', 'nimpay', 'admin', 'administrator', 'support', 'help', 'helpdesk', 'mod', 'moderator', 'staff',
  'official', 'team', 'system', 'root', 'owner', 'nimo', 'pip', 'escrow', 'treasury', 'wallet', 'security', 'payments', 'billing',
  'null', 'undefined', 'everyone', 'here', 'me', 'you', 'bot', 'api', 'info', 'contact', 'news', 'faq', 'tos', 'terms', 'privacy',
])
/** Parts that would let a name pose as the app or its staff, anywhere in the name. */
const RESERVED_PARTS = ['nimbles', 'nimiq', 'admin', 'support', 'official', 'moderator']

export type UsernameRules = { length: boolean; chars: boolean; start: boolean }

/** Which of the three visible rules a typed name passes. */
export function usernameRules(raw: string): UsernameRules {
  const s = String(raw ?? '')
  return {
    length: s.length >= USERNAME_MIN && s.length <= USERNAME_MAX,
    chars: s.length > 0 && /^[A-Za-z0-9_]+$/.test(s),
    start: /^[A-Za-z]/.test(s),
  }
}

export const isReservedUsername = (raw: string) => {
  const l = String(raw ?? '').toLowerCase()
  return RESERVED_USERNAMES.has(l) || RESERVED_PARTS.some((p) => l.includes(p))
}

/** null when the format is fine (uniqueness is a server question), otherwise a short reason. */
export function usernameProblem(raw: string): string | null {
  const s = String(raw ?? '')
  const r = usernameRules(s)
  if (!s) return 'Type a username'
  if (!r.chars) {
    const bad = [...new Set(s.replace(/[A-Za-z0-9_]/g, '').split(''))]
    const named = bad.map((c) => (c === ' ' ? 'the space' : 'the ' + c)).join(' and ')
    return 'Remove ' + named + ' to continue'
  }
  if (!r.start) return 'Start with a letter'
  if (!r.length) return s.length < USERNAME_MIN ? 'At least 3 characters' : 'At most 16 characters'
  if (isReservedUsername(s)) return 'That name is reserved'
  return null
}

/** NQ20…NHGR: first and last four characters of the address, spaces removed. */
export const shortAddress = (a: string) => {
  const s = String(a ?? '').replace(/\s+/g, '')
  return s.length > 9 ? s.slice(0, 4) + '…' + s.slice(-4) : s
}

/** How a player is named on boards and screens: @username, or the short wallet address. */
export const handleOf = (username: string | undefined | null, address: string) => (username ? '@' + username : shortAddress(address))
