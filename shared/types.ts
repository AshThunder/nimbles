export type GameId = 'trivia' | 'solitaire' | 'chess' | 'pool' | 'sudoku' | 'bubble' | 'word' | 'lastbite' | 'splat' | 'darts' | 'blocks' | 'speedmath' | 'spider' | 'dominoes' | 'blitz' | 'bowling' | 'carrom' | 'ghost' | 'blokade'
export type Mode = 'play' | 'win' | 'save' | 'settle'
export type OppKind = 'invite' | 'auto' | 'pip'
export type PipLevel = 'easy' | 'med' | 'hard'

export const LUNA = 100_000 // 1 NIM = 100,000 luna

/** Games shown as greyed "Coming soon" tiles that cannot be opened. The server refuses to start them. Empty: every game is open. */
export const COMING_SOON: readonly GameId[] = []
export const isSoon = (id: string) => COMING_SOON.includes(id as GameId)

export const GAMES: Record<GameId, { name: string; blurb: string; tag?: 'Hot' | 'New'; minutes: string; level: number; maxPlayers: number }> = {
  trivia: { name: 'AI Trivia Duel', blurb: 'Any topic', tag: 'Hot', minutes: '2 min', level: 5, maxPlayers: 2 },
  solitaire: { name: 'Solitaire Duel', blurb: 'Same deal', minutes: '3 min', level: 4, maxPlayers: 2 },
  chess: { name: 'Chess Blitz', blurb: '3 min', minutes: '3 min', level: 2, maxPlayers: 2 },
  pool: { name: '8-Ball Pool', blurb: 'Live duel', tag: 'New', minutes: '3 min', level: 1, maxPlayers: 2 },
  sudoku: { name: 'Sudoku', blurb: 'Race a grid', minutes: '3 min', level: 6, maxPlayers: 2 },
  bubble: { name: 'Bubble Shooter', blurb: '90 sec', tag: 'Hot', minutes: '90 sec', level: 3, maxPlayers: 2 },
  word: { name: 'Word Rush', blurb: 'Same letters', tag: 'New', minutes: '1 min', level: 1, maxPlayers: 2 },
  lastbite: { name: 'Last Bite', blurb: 'Quick 4x4 sprint', minutes: '2 min', level: 2, maxPlayers: 2 },
  darts: { name: 'Darts', blurb: '10 darts', tag: 'New', minutes: '1 min', level: 1, maxPlayers: 2 },
  blocks: { name: 'Block Puzzle', blurb: 'Clear the lines', tag: 'New', minutes: '2 min', level: 2, maxPlayers: 2 },
  speedmath: { name: 'Speed Math', blurb: '60 sec sums', tag: 'New', minutes: '1 min', level: 2, maxPlayers: 2 },
  spider: { name: 'Spider Solitaire', blurb: 'One suit', tag: 'New', minutes: '4 min', level: 4, maxPlayers: 2 },
  dominoes: { name: 'Domino Chain', blurb: 'Same tiles', tag: 'New', minutes: '2 min', level: 3, maxPlayers: 2 },
  blitz: { name: '21 Blitz', blurb: 'Four hands', tag: 'New', minutes: '1 min', level: 2, maxPlayers: 2 },
  bowling: { name: 'Bowling', blurb: 'Ten frames', tag: 'New', minutes: '2 min', level: 3, maxPlayers: 2 },
  carrom: { name: 'Carrom', blurb: 'Eight strikes', tag: 'New', minutes: '2 min', level: 3, maxPlayers: 2 },
  ghost: { name: 'Ghost Race', blurb: '45 sec dash', tag: 'New', minutes: '1 min', level: 2, maxPlayers: 2 },
  blokade: { name: 'Blokade', blurb: '3+5', tag: 'New', minutes: '3+5', level: 2, maxPlayers: 2 },
  splat: { name: 'Splat Royale', blurb: '2 to 6 players', tag: 'New', minutes: '3 min', level: 3, maxPlayers: 6 },
}

/** Preset stake chips. Any amount from MIN_STAKE_NIM up is allowed with Custom; the wallet balance is the only ceiling. */
export const STAKES = [10, 50, 100, 500] as const
export const MIN_STAKE_NIM = 1
/** Match me offers an open challenge whose stake is within this share of yours (both players confirm the amount). */
export const NEAR_STAKE_PCT = 50
/** A stake in NIM, rounded to 0.01. NaN when it is not a usable amount. */
export const cleanStake = (v: unknown) => {
  const n = Math.round(Number(v) * 100) / 100
  return Number.isFinite(n) && n >= MIN_STAKE_NIM && n <= 1e9 ? n : NaN
}
export const nearStake = (theirs: number, mine: number) => theirs !== mine && Math.abs(theirs - mine) <= (mine * NEAR_STAKE_PCT) / 100

export type Player = { address: string; name: string; avatar: string; handle?: string }

export type Result = { score: number; time: number; detail?: unknown }

export type MatchStatus =
  | 'lobby' // waiting for opponent(s)
  | 'terms' // Settle: both players are in, agreeing the bill, payee and split
  | 'funding' // opponent present, collecting escrow deposits
  | 'ready' // everyone funded, countdown
  | 'playing'
  | 'settled'
  | 'cancelled'

export type PublicMatch = {
  id: string
  code: string
  game: GameId
  mode: Mode
  opp: OppKind
  pipLevel?: PipLevel
  stake: number // NIM per player (Settle: the whole bill in NIM)
  status: MatchStatus
  host: string
  players: { player: Player; funded: boolean; result?: Result; progress?: number; share?: number; paidFrom?: string }[]
  seedCommit: string // sha256(seed), published before play
  seed?: string // revealed once playing
  config: Record<string, unknown>
  startsAt?: number
  endsAt?: number
  settlement?: Settlement
  terms?: SettleTerms
  escrow: { address: string; network: string; memo: string }
  createdAt: number
  /** An open challenge on the Match me board: Play now (shown while the host is online) or Pick a time (starts at "at"). */
  listing?: Listing
  /** Doubles in a row that led to this match (0 or missing: a normal match). Capped at MAX_DOUBLES. */
  chain?: number
  /** people who opened the challenge link (host only) */
  opened?: number
  rematchOf?: string
}

export type Listing = { kind: 'now' | 'sched'; at?: number; arrived?: string[]; noShow?: string[] }
/** Pick a time: how far ahead a start may be, in minutes. The longest is one hour. */
export const SCHED_CHOICES = [15, 30, 45, 60] as const
export const ROOM_OPENS_MS = 10 * 60_000
export const NO_SHOW_MS = 5 * 60_000
export const HOST_WAIT_MS = 60_000
export const MAX_DOUBLES = 3
export const REMATCH_WINDOW_MS = 60_000
export const REMATCH_COOLDOWN_MS = 2 * 60_000

/** Who receives the bill: one of the two players (by seat) or any other wallet address. */
export type Payee = { seat: number } | { address: string }

/** Settle: what both friends agree to before anything is locked. Changing any field clears the other side's agreement. */
export type SettleTerms = {
  bill: number // NIM
  loserPct: number // 50..100: share of the bill the loser pays, the winner pays the rest. A draw splits 50/50
  payee: Payee
  split?: 'place' // Splat Royale: the bill is split by finishing place (see PLACE_SPLIT), not winner and loser
  agreed: string[] // addresses that agreed to this exact revision
  proposedBy: string
  rev: number
  lock?: number // luna each player locks (the most they could owe), filled in by the server view
}

/** `for` is the seat the money belongs to, when it was paid out to a different address than the seat's own */
export type Payout = { to: string; for?: string; luna: number; kind: 'prize' | 'refund' | 'settle' | 'jar'; tx?: string; note?: string }

export type Settlement = {
  winner?: string
  draw?: boolean
  ranks: { address: string; rank: number; score: number; time: number }[]
  payouts: Payout[]
  xp: Record<string, number>
  jarCredit: Record<string, number>
  fee?: number // the saver pool's share of the pot
  xpBonus?: Record<string, number> // percent added to each player's XP from streak and lock
  reason: string
}

export type Profile = {
  address: string
  name: string
  avatar: string
  xp: number
  level: number
  levelXp: number
  nextXp: number
  streak: number
  lastStreakDay: string
  streakDays: string[]
  wins: number
  played: number
  jarLuna: number
  jarUnlockAt: number
  plan: { goalLuna: number; lockDays: 7 | 30 | 90; lockStartAt: number }
  questWins: number
  questDay: string
  weekXp: number
  chests: number // earned and not opened yet
  badges: string[]
  unlocked: string[] // frames and themes the player may wear
  style: { frame: string; theme: string }
  username?: string
  usernameAt?: number
  /** When the username may be changed again (0: now) */
  usernameNextAt?: number
  /** @username or the short wallet address */
  handle?: string
}

export function levelFor(xp: number) {
  // level n needs 100*n*(n+1)/2 ... gentle curve; level 1 at 0 xp
  let level = 1
  let need = 300
  let base = 0
  while (xp >= base + need) {
    base += need
    level++
    need = 300 + (level - 1) * 100
  }
  return { level, levelXp: xp - base, nextXp: need }
}

export const nim = (luna: number) => luna / LUNA

/** Exact NIM for detail views. Floors to 0.01 NIM so the UI never overstates spendable funds. */
export const fmtNim = (luna: number) => {
  const sign = luna < 0 ? '-' : ''
  const v = Math.floor(Math.abs(luna) / 1000) / 100 // 1000 luna = 0.01 NIM
  // min 0 so 1.50 NIM reads as 1.5; still never more than 2 dp after the floor
  return sign + v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

/**
 * Compact header amount. Floors so large balances never look bigger than the wallet.
 * Under 10k NIM: same as fmtNim. 10k+: 12k / 100k. 1M+: 1.2M.
 */
export const fmtNimCompact = (luna: number) => {
  const sign = luna < 0 ? '-' : ''
  const abs = Math.abs(luna) / LUNA
  if (abs >= 1_000_000) {
    const m = Math.floor(abs / 100_000) / 10 // one decimal of millions, floored
    return sign + (Number.isInteger(m) ? String(m) : m.toFixed(1)) + 'M'
  }
  if (abs >= 10_000) return sign + Math.floor(abs / 1000) + 'k'
  return fmtNim(luna)
}
