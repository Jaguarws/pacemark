import type { ClientModule, JsonValue, RenderElement } from 'claude-code'

// The crab: it lives in a clear layer over the chat and runs where it is drawn, so it moves with no delay.
// Distances are in columns, both ways (a row is about 1 / ROW columns), so a throw looks the same in every direction.

export type CrabProps = {
  isWorking: boolean
  /** in its Santa hat */
  isWinter?: boolean
  /** percent of the 5-hour limit used */
  used: number
  /** columns of the chat, the free ones right of the prompt, and the rows below the top of the bar that the layer covers */
  chat: number
  gutter: number
  below: number
  /** this computer can carry the crab over the rest of the screen */
  canLeave: boolean
  /** the helper is not there yet, but nothing says that it cannot come */
  mayLeave?: boolean
  /** ms the helper takes to start on this computer */
  startMs?: number
  /** it is out there now */
  isAway: boolean
  /** the last trip that ended, or came to nothing */
  back?: number
  /** where the one outside stood then, from the bottom of the chat */
  stood?: { x: number; y: number } | null
  /** where the crab that was here before stood last, from the bottom of the chat: this one goes on from there */
  stands?: { x: number; y: number } | null
}

export type Gear = '' | 'chute' | 'jet' | 'rocket' | 'tramp'
type Flight = { x0: number; y0: number; x1: number; y1: number; t: number; wait: number; len: number; up: number; style: Gear; to: { x: number; y: number }; dx: number; dy: number }

type Rect = { x: number; y: number; r: number; b: number }
type Paint = [x: number, y: number, w: number, tall: number, color: string]

export const ROW = 0.41
const DOT = 0.43 // one dot of the drawing
const ACROSS = 14
const DOWN = 9
const STRIP = 0.5
export const W = ACROSS * DOT
export const TALL = DOWN * DOT

const TICK = 4 // short steps: at any screen speed each frame then moves it by nearly the same time
const DT = TICK / 1000
const FRAME = 16 // the app's clock runs no faster
const MOST = 100 // after a longer stop it goes on from where it was
const GRAVITY = 208
const THROW = 190 // top speed of a throw
const WALK = 5
const SLEEP_AFTER = 60
const FOLD = 0.3 // seconds the trampoline takes to unfold, and to fold
const HAT = 1.9 // how far that sticks out
const CARRY = 1000 // how fast it is carried round something
const SHIP_OFF = 0.85 // seconds the rocket takes to go once its engines are out
const SQUASH = 0.18 // seconds a landing flattens it
const LEAD = 0.04 // seconds ahead of the hand that it asks to leave, so the window outside is there when the hand is
const GIVE_UP = 2.5 // seconds without any word from the helper, once the button is up; it takes no question older than 1.5
const ASK_AGAIN = 0.3 // seconds without an answer after which it asks once more
const AFTER = 2000 // ms the hand is followed after it let go outside
const WARM_AFTER = 1200 // ms a chat is looked at before its helper is started
const WARM_AGAIN = 60_000 // ms between two signs that it still is
const UNSENT = 200 // ms a message may be waiting: another one in that time takes it along

const SHELL = '#D97757'
const HOT = '#D9483B'
const DARK = '#1a1a1a'
const WHITE = '#f5f5f5'
const PINK = '#F2A7A0'
const WATER = '#7fb0f5'
const STEEL = '#c9ced6'
const FIRE = '#FFB347'
const GOLD = '#FFD166'
const RED = '#C8322F'
const PINE = '#2F7D55'

const RIDE = 1.6 / ROW // text that scrolls by up to this much takes it along
const SOFT = 9 // from this high up it lands with some gear
const BURN = 170 // how hard the rocket brakes

export type Face =
  | 'calm' | 'blink' | 'happy' | 'wink' | 'love' | 'surprised' | 'scared' | 'dizzy' | 'angry' | 'sad'
  | 'curious' | 'sleepy' | 'asleep' | 'focus' | 'cheer' | 'sweat' | 'panic' | 'cool'

const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** Time since the last frame. The clock is read up to 2 ms early or late: that is evened out, real gaps come through whole. */
export class Pace {
  private last = NaN
  private even = 0
  private behind = 0
  step(now: number) {
    const gap = now - this.last
    this.last = now
    if (!(gap >= 0)) return 0
    const isUsual = this.even > 0 && Math.abs(gap - this.even) < Math.min(2, this.even * 0.45)
    this.even += (gap - this.even) * (isUsual ? 0.06 : this.even ? 0.2 : 1)
    if (!isUsual) { const all = gap + this.behind; this.behind = 0; return clamp(all, 0, MOST) }
    this.behind += gap - this.even
    const fix = this.behind * 0.08
    this.behind -= fix
    return clamp(this.even + fix, 0, MOST)
  }
}

/** ms since 1970, columns, columns */
export type Way = [t: number, x: number, y: number][]
type Film = { t: number; moved: number }

export class Crab {
  x = -1
  y = 0
  vx = 0
  vy = 0
  dir = 1
  isOnGround = false
  /** quarter turns while it tumbles */
  turn = 0
  spin = 0
  squash = 0

  t = 0
  idle = 0
  rest = 1
  going = 0
  mood: Face | '' = ''
  moodLeft = 0
  words = ''
  wordsLeft = 0
  wasThrown = false

  isHeld = false
  heldFor = 0
  grab = { x: 0, y: 0 }
  start = { x: 0, y: 0 }
  aim = { x: 0, y: 0 }
  isDragged = false
  trail: { x: number; y: number }[] = []
  pokes: number[] = []
  strokes = 0
  strokeAt = 0
  strokeDir = 0
  strokeX = 0

  /** how it comes down, once it has fallen for `gearIn` seconds */
  plan: Gear = ''
  gearIn = 0
  gear: Gear = ''
  hover = 0
  isBurning = false
  pad: { x: number; y: number; left: number; age: number } | null = null
  flight: Flight | null = null
  onArrive: (() => void) | null = null
  isAway = false
  canLeave = false
  mayLeave = false
  startMs = 500
  /** The button is down. The app keeps what is new from this layer for as long as it is, so no answer means nothing then. */
  isDown = false
  /** when the helper was called, 0 once it is known to be there */
  calledAt = 0
  /** seconds it is still shown here after it asked to go out */
  private linger = 0.1
  private sinceUp = 0
  /** held against the edge of what the app lets it draw */
  isPushing = false
  /** The trip it asked the helper for, 0 for none. From then on the helper has it: however late the answer, it is not drawn here too. */
  asked = 0
  askedFor = 0
  /** how the last question to go out went, for the record */
  waited: { n: number; end: string; ms: number; asks: number } | null = null
  asks = 0
  private noteWait(end: string) { this.waited = { n: this.asked, end, ms: Math.round(this.askedFor * 1000), asks: this.asks } }
  /** let go outside: the hand slows down then, and is listened to until this time */
  trackTill = 0
  /** what it asked, to ask it again, and when next */
  asking: { [key: string]: JsonValue } | null = null
  askAt = 0
  private mail: { [key: string]: { value: JsonValue; at: number } } = {}
  /** The app takes one message a frame, and a later one replaces one that has not left yet: so each takes along what was said just before. */
  pack(data: { [key: string]: JsonValue }, now = Date.now()) {
    for (const key of Object.keys(this.mail)) if (now - this.mail[key]!.at > UNSENT) delete this.mail[key]
    for (const [key, value] of Object.entries(data)) this.mail[key] = { value, at: now }
    return Object.fromEntries(Object.entries(this.mail).map(([key, m]) => [key, m.value]))
  }
  private wasOut = false
  /** the hand it left with still holds the one outside */
  isTracking = false
  /** goes for a ride by itself now and then */
  canRide = true
  /** sideways push that lasts while it climbs past something */
  leap = 0
  /** walking speed right now: it speeds up and slows down */
  pace = 0
  barTop = 0
  /** the bottom of the chat, on this layer: what is said to the helper counts from there */
  foot = 0
  hasFoot = false
  stands: { x: number; y: number } | null = null
  cols = 0
  gutter = 0
  rows = 0
  solids: Rect[] = []
  lines: Rect[] = []
  isWorking = false
  isWinter = false
  used = 0
  isStill = false
  isWatched = true
  /** each picture of it in the hand: when it was drawn, and the first move of the hand it shows */
  film: Film[] = []
  private movedAt = 0
  /** it is back and has not said so yet */
  isBackNow = false
  /** it stands at home, on a bar that only the chat knows of */
  isDocked = false
  /** where the hand was in the chat, and when: the helper finds the chat on the screen by it */
  way: Way = []
  /** The hand is well past where it can go in here: outside it shows already. */
  private isLeft = false

  // Only for drawing: what would jump glides, and frames fall between two steps.
  private owed = 0
  private before = { x: -1, y: 0, turn: 0 }
  /** how far the drawing still is from where the crab really is */
  slip = { x: 0, y: 0, turn: 0 }
  stride = 0
  lift = 0
  arms = 0
  gaze = 0
  open = 0
  private fold = 0
  /** how strongly its flames burn */
  thrust = 0
  shownGear: Gear = ''
  /** how far it is drawn aside, so that nothing of it is cut off at an edge */
  nudge = { x: 0, y: 0 }
  private nudgedAt = 0
  /** false while it still glides back from being drawn aside */
  isSettled = true
  /** the height at which it is carried over something in the way, and which way */
  private detour: { y: number; dir: number } | null = null
  private side = 0
  private seenBeneath: unknown = null
  private seenSize = ''

  /** Time passes: whole steps, and the rest is kept for the next frame. `step` may end it by returning false. */
  advance(ms: number, step: () => boolean | void = () => this.tick()) {
    this.owed += ms
    while (this.owed >= TICK) {
      this.owed -= TICK
      this.before = { x: this.x, y: this.y, turn: this.turn }
      if (step() === false) return
      this.ease()
    }
  }

  /** Where to draw it now. */
  view() {
    const b = this.before
    const n = this.isHeld || Math.hypot(this.x - b.x, this.y - b.y) > 2 || Math.abs(this.turn - b.turn) > 0.5 ? 1 : this.owed / TICK
    return { x: b.x + (this.x - b.x) * n + this.slip.x, y: b.y + (this.y - b.y) * n + this.slip.y, turn: b.turn + (this.turn - b.turn) * n + this.slip.turn }
  }

  /** Moves it at once, while the drawing glides after it. */
  shift(x: number, y: number) {
    this.slip.x += this.x - x
    this.slip.y += this.y - y
    this.before.x += x - this.x
    this.before.y += y - this.y
    this.x = x
    this.y = y
  }

  /** Feet down again: the drawing turns the short way round. */
  upright() {
    const left = this.turn - Math.round(this.turn / 4) * 4
    this.slip.turn += left
    this.turn = this.spin = 0
    this.before.turn = 0
  }

  private ease() {
    const go = (now: number, to: number, rate: number) => (this.isStill || Math.abs(to - now) < 0.004 ? to : now + (to - now) * Math.min(1, DT * rate))
    const isWalking = this.isOnGround && this.vx !== 0
    const isUp = !this.isOnGround || this.isHeld
    const face = this.face()
    this.slip = { x: go(this.slip.x, 0, 16), y: go(this.slip.y, 0, 16), turn: go(this.slip.turn, 0, 14) }
    if (isWalking) this.stride += DT * Math.PI * 2 * Math.min(6, 1.4 + Math.abs(this.vx) * 0.45)
    this.lift = go(this.lift, isUp ? 1 : 0, 22)
    this.arms = go(this.arms, face === 'cheer' || face === 'scared' || face === 'panic' || (isUp && face !== 'cool') ? 1 : 0, 20)
    this.gaze = go(this.gaze, face === 'curious' ? this.dir * 0.8 : isWalking ? this.dir * 0.5 : 0, 12)
    // What it has on folds away before the next thing unfolds; both start and end softly.
    const isOpening = this.gear !== '' && this.gear === this.shownGear
    // Down and standing it takes off the rocket in peace: the engines die, then the ship goes. Otherwise something else may be waiting for it.
    const isCalm = this.shownGear === 'rocket' && !this.gear && !this.plan && this.isOnGround && !this.isHeld && !this.flight
    const step = isOpening ? DT / 0.42 : !isCalm ? -DT / 0.42 : this.thrust > 0.06 ? 0 : -DT / SHIP_OFF
    this.fold = this.isStill ? Number(isOpening) : clamp(this.fold + step, 0, 1)
    if (this.fold === 0) this.shownGear = this.gear
    this.open = this.fold * this.fold * (3 - 2 * this.fold)
    this.thrust = go(this.thrust, this.gear === 'jet' || (this.gear === 'rocket' && this.isBurning) ? 1 : 0, 13)
  }

  sync(p: CrabProps, cols: number, rows: number, beneath: readonly { x: number; y: number; columns: number; rows: number; kind: string }[]) {
    if (this.isWorking && !p.isWorking) this.finished()
    if (!this.isWorking && p.isWorking && this.idle > SLEEP_AFTER) this.feel('surprised', 0.8, '!')
    if (this.isWorking !== p.isWorking) this.idle = 0
    this.canLeave = p.canLeave
    this.mayLeave = p.mayLeave === true
    this.startMs = p.startMs ?? 500
    if (p.canLeave) this.calledAt = 0
    const isBack = p.isAway ? false : this.isAway || (this.asked !== 0 && p.back === this.asked)
    if (p.isAway) this.isHeld = this.isPushing = false
    if (this.asked && (p.isAway || isBack)) this.noteWait(p.isAway ? 'out' : 'back')
    if (p.isAway || isBack) this.asked = 0
    this.isAway = p.isAway
    if (isBack && p.stood) this.told = p.stood
    if (isBack && this.wasOut) this.comeHome(true)
    else if (isBack) this.letFall()
    this.wasOut = p.isAway
    this.stands = p.stands ?? null
    this.isWorking = p.isWorking
    this.isWinter = p.isWinter === true
    this.used = p.used
    this.cols = cols
    this.gutter = p.gutter
    this.barTop = (rows - p.below) / ROW
    this.rows = rows
    // Called for every picture, and what is there seldom changes.
    const size = `${cols} ${rows} ${p.chat} ${p.gutter} ${p.below}`
    if (beneath === this.seenBeneath && size === this.seenSize) return
    this.seenBeneath = beneath
    this.seenSize = size
    const all = beneath.map(b => ({ x: b.x, y: b.y / ROW, r: b.x + b.columns, b: (b.y + b.rows) / ROW, kind: b.kind }))
    this.solids = all.filter(b => b.kind === 'interface')
    this.lines = all.filter(b => b.kind === 'conversation')
    // The layer hangs on the top of the message box, in whole rows, and so shifts when that grows. The bottom of the chat keeps still.
    // Only what is as wide as the layer and goes on past its end is that bottom; a message box is neither.
    const feet = this.solids.filter(b => b.b > rows / ROW - 0.5 && b.x < 0.5 && b.r > cols - 0.5).map(b => b.y)
    this.hasFoot = feet.length > 0
    const was = this.foot
    this.foot = this.hasFoot ? Math.max(...feet) : 0
    // The layer shifted: where the hand was just before is told by either, so it is left out.
    const last = this.way[this.way.length - 1]
    if (last && Math.abs(this.foot - was) > 0.01) this.way = this.way.filter(([t]) => t < last[0] - 120)
    // An app that does not say what is there: keep to the chat, above the bar.
    if (this.solids.length === 0) {
      this.solids = [
        { x: -99, y: (rows - p.below) / ROW, r: cols + 99, b: rows / ROW + 99 },
        { x: cols - p.gutter, y: -99, r: cols + 99, b: rows / ROW },
        { x: -99, y: -99, r: cols - p.gutter - p.chat, b: rows / ROW },
      ]
    }
    this.stay()
    this.makeWay()
  }

  /** Something solid moved over it, a message box that grew say: it is out of there at once, as what is under that is not drawn. */
  makeWay() {
    if (this.x < 0 || this.isAway || this.cols < W || this.isFree(this.x, this.y)) return
    if (this.flight) {
      if (!this.canRide) return // on its way home over the screen, where nothing covers it
      this.flight = this.pad = this.onArrive = null
      this.gear = this.mood = this.words = ''
      this.upright()
    }
    const to = this.nearest(this.x, this.y)
    if (!to) return
    const isLifted = this.isOnGround && Math.abs(to.x - this.x) < 0.01 && to.y < this.y
    const at = this.view()
    this.x = to.x
    this.y = to.y
    this.slip.x = this.slip.y = 0
    this.before = { x: to.x, y: to.y, turn: this.before.turn }
    // Out on the screen nothing covers it: let go past the edge it glides back in, and does not jump.
    if (!this.canRide) { this.slip.x = at.x - to.x; this.slip.y = at.y - to.y }
    if (!isLifted) this.isOnGround = false
  }

  /** What is free round it, from its body on: above, below, left and right. */
  private room(x: number, y: number, top: number, bottom: number) {
    const free = { up: y, down: this.rows / ROW - y - TALL, left: x, right: this.cols - x - W }
    for (const s of this.solids) {
      if (s.x < x + W - 0.2 && s.r > x + 0.2) {
        if (s.b <= y + 0.3) free.up = Math.min(free.up, Math.max(y - s.b, 0))
        else if (s.y >= y + TALL - 0.3) free.down = Math.min(free.down, Math.max(s.y - y - TALL, 0))
      } else if (s.y < bottom && s.b > top) {
        if (s.r <= x + 0.3) free.left = Math.min(free.left, Math.max(x - s.r, 0))
        else free.right = Math.min(free.right, Math.max(s.x - x - W, 0))
      }
    }
    return free
  }

  /** From where to where it is free beside a place. */
  aside(x: number, y: number): [number, number] {
    const free = this.room(x, y, y, y + TALL)
    return [x - free.left, x + W + free.right]
  }

  /** Where to draw it so that its hat, gear and limbs show too: they stick out further than the body it moves by. `b` is all of it, in dots. */
  fit(b: Bounds) {
    const v = this.view()
    const need = { x: 0, y: 0 }
    let free = { up: 99, down: 99, left: 99, right: 99 }
    if (this.cols >= W && this.x >= 0) {
      free = this.room(v.x, v.y, v.y + b.top * DOT, v.y + b.bottom * DOT)
      const aside = (before: number, after: number, roomBefore: number, roomAfter: number) => {
        const [a, z] = [Math.max(before - roomBefore, 0), Math.max(after - roomAfter, 0)]
        return clamp(a && z ? (a - z) / 2 : a - z, -roomBefore, roomAfter)
      }
      need.x = aside(-b.left * DOT, b.right * DOT - W, free.left, free.right)
      need.y = aside(-b.top * DOT, b.bottom * DOT - TALL, free.up, free.down)
    }
    // Aside at once, and back gently.
    const back = Math.exp(-Math.max(this.t - this.nudgedAt, 0) * 11)
    this.nudgedAt = this.t
    const to = (now: number, want: number) => {
      if (this.isStill || Math.abs(want - now) < 0.02 || Math.abs(want) >= Math.abs(now) || want * now < 0) return want
      return want + (now - want) * back
    }
    this.nudge = { x: clamp(to(this.nudge.x, need.x), -free.left, free.right), y: clamp(to(this.nudge.y, need.y), -free.up, free.down) }
    this.isSettled = this.nudge.x === need.x && this.nudge.y === need.y
    return { x: v.x + this.nudge.x, y: v.y + this.nudge.y }
  }

  /** A place for its words beside it where all of them show, `long` columns; null where there is none. `at` is where it is drawn. */
  speech(long: number, at: { x: number; y: number }) {
    const tall = 1 / ROW
    const places = [
      [at.x + W - 0.5, at.y - tall], [at.x - long - 0.5, at.y - tall],
      [at.x + W + 0.8, at.y + 0.4], [at.x - long - 0.8, at.y + 0.4],
    ] as const
    const shows = ([x, y]: readonly [number, number]) => x >= 0 && y >= 0 && x + long <= this.cols && y + tall <= this.rows / ROW &&
      !this.solids.some(s => x < s.r && x + long > s.x && y < s.b - 0.05 && y + tall > s.y + 0.05)
    const now = places[this.side]
    if (!now || !shows(now)) this.side = places.findIndex(shows)
    const place = places[this.side]
    if (!place) { this.side = 0; return null }
    return { x: place[0], y: place[1], isLeft: this.side % 2 === 1 }
  }

  /** The text it stands on scrolled a bit: it goes along with the nearest line instead of falling from one to the next. */
  stay() {
    if (!this.isOnGround || this.isHeld || this.flight || !this.isFree(this.x, this.y) || this.support(0.3) !== null) return
    const foot = this.y + TALL
    let to: number | null = null
    for (const s of this.lines) {
      if (this.x + W - 1 < s.x || this.x + 1 > s.r || Math.abs(s.y - foot) > RIDE) continue
      if ((to === null || Math.abs(s.y - foot) < Math.abs(to - foot)) && this.isFree(this.x, s.y - TALL)) to = s.y
    }
    if (to !== null) this.shift(this.x, to - TALL)
  }

  isFree(x: number, y: number) {
    return x >= 0 && y >= 0 && x + W <= this.cols && y + TALL <= this.rows / ROW + 0.001 &&
      !this.solids.some(s => x < s.r - 0.01 && x + W > s.x + 0.01 && y < s.b - 0.01 && y + TALL > s.y + 0.01)
  }

  /** The nearest place where all of it shows. */
  nearest(x: number, y: number) {
    if (this.isFree(x, y)) return { x, y }
    const near = (to: number, list: number[]) => [...new Set(list)].sort((a, b) => Math.abs(a - to) - Math.abs(b - to))
    const xs = near(x, [clamp(x, 0, this.cols - W), ...this.solids.flatMap(s => [s.x - W, s.r])])
    const ys = near(y, [clamp(y, 0, this.rows / ROW - TALL), ...this.solids.flatMap(s => [s.y - TALL, s.b])])
    let best: { x: number; y: number } | null = null
    let far = Infinity
    for (const a of xs) {
      if ((a - x) ** 2 >= far) break
      for (const b of ys) {
        const d = (a - x) ** 2 + (b - y) ** 2
        if (d >= far) break
        if (this.isFree(a, b)) { best = { x: a, y: b }; far = d }
      }
    }
    return best
  }

  feel(face: Face, seconds: number, words = '') {
    this.mood = face
    this.moodLeft = seconds
    this.words = words
    this.wordsLeft = words ? Math.max(seconds, 0.9) : 0
  }

  jump(speed: number) {
    if (!this.isOnGround || this.isStill) return
    this.vy = -speed
    this.isOnGround = false
  }

  finished() {
    if (this.isHeld || this.gear || this.flight || this.isAway || this.asked) return
    this.feel('cheer', 1.8, pick(this.isWinter ? ['done!', 'ho ho ho!', 'ta-da!'] : ['done!', 'ta-da!', 'yay!']))
    this.jump(40)
  }

  /** Where it stands when it comes back: on the bar, toward the right. */
  spot() {
    return this.nearest(this.cols - this.gutter - W - 8, this.barTop - TALL) ?? { x: this.x, y: this.y }
  }

  /** Not to be drawn here: it is out, or about to be. The one outside shows after about 0.1 s; any longer here and there would be two. */
  get isGone() { return this.isAway || (this.asked !== 0 && (this.askedFor > this.linger || (this.linger === 0.1 && this.isLeft && this.askedFor > 0.05))) }

  get wantsOut() { return this.isHeld && this.isPushing && (this.canLeave || this.mayLeave) }

  /** Hands it over, once. */
  leave() {
    this.asked = 1 + Math.floor(Math.random() * 1e9)
    this.askedFor = this.sinceUp = 0
    // While the helper is still starting it waits at the edge.
    const since = this.calledAt ? Date.now() - this.calledAt : 0
    this.linger = this.canLeave ? 0.1 : clamp((Math.min(this.startMs, 900) + 100 - since) / 1000, 0.1, 1)
    this.isLeft = false
    this.isHeld = this.isPushing = false
    this.isTracking = true
    this.trackTill = 0
    return this.asked
  }

  /** It asked to leave and nothing came of it: down from where it was held. */
  letFall() {
    this.vx = this.vy = 0
    this.isOnGround = false
    this.isTracking = false
    this.plan = pick(['chute', 'jet'])
    this.gearIn = 0
    this.feel('surprised', 1)
  }

  comeHome(isShownThere = false) {
    const at = this.spot()
    this.x = at.x
    this.y = at.y
    this.vx = this.vy = this.spin = this.turn = this.going = 0
    this.gear = this.plan = this.shownGear = ''
    this.fold = this.thrust = 0
    this.flight = this.pad = this.onArrive = null
    this.mood = this.words = ''
    this.slip = { x: 0, y: 0, turn: 0 }
    this.before = { x: at.x, y: at.y, turn: 0 }
    this.open = 0
    this.idle = 0
    if (isShownThere) {
      // The one outside stands there just like this, until it hears that this one shows.
      this.isOnGround = this.isBackNow = true
      this.lift = this.arms = this.gaze = this.squash = 0
      this.rest = 1.2
      // The message box grew just as it landed: it shows where the one outside stands, and glides from there.
      const off = this.told && { x: this.told.x - at.x, y: this.told.y + this.foot - at.y }
      if (off && Math.hypot(off.x, off.y) < 40) this.slip = { ...off, turn: 0 }
      return
    }
    this.isOnGround = false
    this.squash = SQUASH
    this.feel('cheer', 1.8, pick(["i'm back!", 'home!', 'phew']))
  }

  // --- the mouse

  isOver(x: number, y: number) {
    const [l, t] = [this.x + this.nudge.x, this.y + this.nudge.y]
    return x >= l - 0.6 && x <= l + W + 0.6 && y >= t - 0.8 && y <= t + TALL + 0.8
  }

  press(x: number, y: number) {
    this.isDown = true
    if (this.isAway || this.asked || !this.isOver(x, y)) return
    this.isHeld = true
    this.isPushing = false
    this.gear = this.plan = ''
    this.flight = null
    if (this.pad) this.pad.left = Math.min(this.pad.left, FOLD)
    this.isDragged = false
    this.heldFor = 0
    this.detour = null
    this.grab = { x: x - this.x, y: y - this.y }
    this.start = { x, y }
    this.aim = { x: this.x, y: this.y }
    this.trail = []
    this.film = []
    this.isTracking = false
    this.movedAt = 0
    this.isDocked = false
    this.upright()
    this.vx = this.vy = this.leap = this.pace = 0
  }

  /** Drawn in the hand, now. */
  shoot(now: number) {
    if (this.movedAt && this.film.length < 5000) this.film.push({ t: now, moved: this.movedAt })
    this.movedAt = 0
  }

  /** Remembers where the hand is, with the time. */
  mark(now: number, x: number, y: number) {
    if (this.isAway && !this.isTracking) return
    // From before it is picked up, when the hand is slow and near its place: that tells the most. Outside, the first seconds do.
    if (this.isTracking && this.way.length >= 300) return
    const way = this.isTracking ? this.way : this.way.slice(-149).filter(([t]) => now - t < 6000)
    this.way = [...way, [now, Math.round(x * 100) / 100, Math.round((y - this.foot) * 100) / 100]]
  }

  /** How fast the hand was just now, wherever it is. */
  lastSpeed(now: number) {
    const late = this.way.filter(([t]) => now - t < 70)
    const [a, b] = [late[0], late[late.length - 1]]
    if (!a || !b || b[0] - a[0] < 8) return { x: 0, y: 0 }
    const s = (b[0] - a[0]) / 1000
    return { x: clamp((b[1] - a[1]) / s, -THROW, THROW), y: clamp((b[2] - a[2]) / s, -THROW, THROW) }
  }

  /** the place at home that the one outside heard of last */
  told: { x: number; y: number } | null = null
  fromFoot(p: { x: number; y: number }) { return { x: p.x, y: p.y - this.foot } }

  /** How it looks in the hand, for the one outside to go on from. */
  pose() { return { lift: this.lift, arms: this.arms, gaze: this.gaze, heldFor: this.heldFor } }

  /** The hand moved, now. */
  stir(now: number) { if (this.isHeld && this.isDragged) this.movedAt ||= now }

  move(x: number, y: number) {
    if (this.asked && !this.isGone) {
      // The window outside is on its way: until then it stays with the hand as far as it can.
      const to = this.nearest(x - this.grab.x, y - this.grab.y)
      if (to && this.isWay(to.x, to.y)) { this.x = to.x; this.y = to.y; this.before = { x: to.x, y: to.y, turn: this.turn } }
      this.isLeft = Math.hypot(this.x - (x - this.grab.x), this.y - (y - this.grab.y)) > 1
      return
    }
    if (!this.isHeld) return this.stroke(x)
    if (Math.hypot(x - this.start.x, y - this.start.y) > 0.9) this.isDragged = true
    if (!this.isDragged) return
    this.aim = { x: x - this.grab.x, y: y - this.grab.y }
    const to = this.nearest(this.aim.x, this.aim.y)
    // Straight there if the way is free; else it is carried round what is in between, a bit with every step.
    if (to && this.isWay(to.x, to.y)) { this.x = to.x; this.y = to.y; this.detour = null }
    this.isPushing = !!to && Math.hypot(to.x - this.aim.x, to.y - this.aim.y) > 0.5
    if (!this.isPushing && (this.canLeave || this.mayLeave)) {
      // Not down: there is the bar, where it lives, and a quick hand that stops above it does not mean to take it out.
      const { x: vx, y: vy } = this.hand()
      const soon = { x: this.aim.x + vx * LEAD, y: this.aim.y + Math.min(vy, 0) * LEAD }
      const there = Math.hypot(vx, vy) > 60 ? this.nearest(soon.x, soon.y) : null
      this.isPushing = !!there && Math.hypot(there.x - soon.x, there.y - soon.y) > 0.5
    }
    this.isOnGround = false
  }

  /** Whether it can go straight to a place without passing through anything solid. */
  isWay(x: number, y: number) {
    const n = Math.ceil(Math.hypot(x - this.x, y - this.y) / 0.8)
    for (let i = 1; i <= n; i++) if (!this.isFree(this.x + ((x - this.x) * i) / n, this.y + ((y - this.y) * i) / n)) return false
    return true
  }

  /** In the hand, and the hand is behind something: along its side and over its top. */
  chase() {
    const to = this.nearest(this.aim.x, this.aim.y)
    if (!to) return
    let left = CARRY * DT
    while (left > 0) {
      if (this.isWay(to.x, to.y)) this.detour = null
      const dx = to.x - this.x
      const goal = this.detour ? this.detour.y : to.y
      const dy = goal - this.y
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return
      const step = Math.min(left, 0.4)
      left -= step
      const [mx, my] = [clamp(dx, -step, step), clamp(dy, -step, step)]
      if (this.detour) {
        if (Math.sign(dx) !== this.detour.dir) { this.detour = null; continue }
        if (Math.abs(dy) > 0.01) { if (!this.isFree(this.x, this.y + my)) return; this.y += my } else if (this.isFree(this.x + mx, this.y)) this.x += mx
        else return
      } else if (this.isFree(this.x + mx, this.y + my)) { this.x += mx; this.y += my }
      else if (mx && this.isFree(this.x + mx, this.y)) this.x += mx
      else {
        const wall = this.solids.filter(s => this.x + mx < s.r - 0.01 && this.x + mx + W > s.x + 0.01 && this.y < s.b - 0.01 && this.y + TALL > s.y + 0.01)
        const top = Math.min(...wall.map(s => s.y))
        if (Math.abs(dx) > 0.01 && wall.length && this.isFree(this.x + mx, top - TALL - 0.05)) this.detour = { y: top - TALL - 0.05, dir: Math.sign(dx) }
        else if (my && this.isFree(this.x, this.y + my)) this.y += my
        else return
      }
    }
  }

  release() {
    this.isDown = false
    if (!this.isHeld) return
    this.isHeld = this.isPushing = false
    this.idle = 0
    this.going = 0
    if (!this.isDragged) return this.poke()
    if (this.isStill) {
      for (let i = 0; i < 1600 && !this.isOnGround; i++) this.fall(DT)
      this.vx = this.vy = 0
      return
    }
    const hand = this.hand()
    this.vx = hand.x
    this.vy = hand.y
    const speed = Math.hypot(this.vx, this.vy)
    this.wasThrown = speed > 45
    if (this.wasThrown) {
      this.spin = clamp(this.vx / 12, -11, 11)
      this.feel('scared', 0.9, pick(['aaaah!', 'wheee!', 'nooo!', '']))
    } else this.feel('happy', 0.8)
    this.plan = pick(['chute', 'jet', 'rocket'])
    this.gearIn = this.wasThrown ? 0.7 : 0.1
  }

  // --- gear

  /** How far down the next thing to stand on is. */
  height() {
    const foot = this.y + TALL
    let top = this.rows / ROW
    for (const s of [...this.solids, ...this.lines]) if (this.x + W - 1 >= s.x && this.x + 1 <= s.r && s.y >= foot - 0.05 && s.y < top) top = s.y
    return top - foot
  }

  deploy() {
    this.gear = this.plan
    this.plan = ''
    this.upright()
    this.isBurning = false
    this.wasThrown = false
    if (this.gear === 'jet') this.hover = Math.max(this.hover, 1.4)
    const words = { chute: 'geronimo!', jet: 'jetpack!', rocket: 'belly flop!', tramp: '', '': '' }[this.gear]
    this.feel(this.gear === 'rocket' ? 'cool' : 'happy', 1.4, words)
  }

  /** Coming down softly: sets the speed, `fall` does the moving. */
  steer() {
    const high = this.height()
    if (this.gear === 'chute') {
      this.vy += (clamp(high * 0.5, 13, 48) - this.vy) * Math.min(1, DT * 6)
      this.vx += (Math.sin(this.t * 1.8) * 7 - this.vx) * DT * 2.5
    } else if (this.gear === 'jet') {
      this.vx *= 1 - DT * 4
      this.hover -= DT
      const want = this.hover > 0 ? Math.sin(this.t * 5) * 3 : clamp(high * 1.1, 4, 50)
      this.vy += (want - this.vy) * Math.min(1, DT * 9)
    } else {
      this.vx *= 1 - DT * 2
      const brake = Math.sqrt(2 * BURN * Math.max(0, high - 1))
      if (!this.isBurning) {
        this.vy = Math.min(this.vy + GRAVITY * 0.6 * DT, 90)
        if (this.vy >= brake) { this.isBurning = true; this.feel('focus', 9) }
      }
      if (this.isBurning) this.vy = Math.max(4, Math.min(this.vy, brake))
      this.turn += ((this.isBurning ? 0 : 1) - this.turn) * Math.min(1, DT * 9) // flat on its belly, then upright for the landing burn
    }
    this.fall(DT, 0)
  }

  /** Where a flight is, `n` from 0 to 1: it starts and ends without a jerk. */
  private along(f: { x0: number; y0: number; x1: number; y1: number; up: number; style: Gear }, n: number) {
    // Off the trampoline it goes like a ball, and comes down from right above.
    const s = f.style === 'tramp' ? n : n ** 3 * (n * (6 * n - 15) + 10)
    const across = f.style === 'tramp' ? 1 - (1 - n) ** 2 : s
    return { x: f.x0 + (f.x1 - f.x0) * across, y: f.y0 + (f.y1 - f.y0) * s - f.up * 4 * s * (1 - s) }
  }

  /** How high above the straight line it can fly there with all of its gear showing, null if something is in the way at any height. */
  arc(x: number, y: number, style: Gear) {
    const far = Math.hypot(x - this.x, y - this.y)
    const [above, beside] = style === 'rocket' ? [4.6, 0] : style === 'tramp' ? [2, 1] : [1.9, 0.3]
    // on the trampoline it goes straight up first
    if (style === 'tramp') for (let up = 0; up <= 13; up++) if (!this.isFree(this.x, this.y - up)) return null
    for (const part of [1, 0.6, 0.3, 0.1, 0]) {
      const high = (style === 'jet' ? 6 : 14 + far * 0.18) * part
      let isClear = true
      for (let i = 1; i <= 40 && isClear; i++) {
        const at = this.along({ x0: this.x, y0: this.y, x1: x, y1: y, up: high, style }, i / 40)
        isClear = this.isFree(at.x, at.y) && this.isFree(at.x, at.y - above) && this.isFree(clamp(at.x - beside, 0, this.cols - W), at.y) && this.isFree(clamp(at.x + beside, 0, this.cols - W), at.y)
      }
      if (isClear) return high
    }
    return null
  }

  /** Through the air to a place. That may move on the way: `flight.to` says where it is now, and the flight bends after it. */
  flyTo(x: number, y: number, style: Gear, done: () => void) {
    const far = Math.hypot(x - this.x, y - this.y)
    this.upright()
    this.vx = this.vy = this.going = this.pace = 0
    this.plan = ''
    this.gear = style === 'tramp' ? '' : style
    this.isBurning = true
    this.isOnGround = false
    this.flight = { x0: this.x, y0: this.y, x1: x, y1: y, to: { x, y }, dx: 0, dy: 0, t: 0, wait: style === 'tramp' ? 1.9 : style === 'rocket' ? 1.5 : 0.5, len: clamp(far / 70, 1.1, 3.4), up: this.arc(x, y, style) ?? 0, style }
    this.onArrive = done
    if (style === 'tramp') this.pad = { x: this.x, y: this.y + TALL, left: 2.3, age: 0 }
    this.feel(style === 'rocket' ? 'cool' : 'happy', 9, { tramp: 'boing!', rocket: '3', jet: 'up up!', chute: '', '': '' }[style])
  }

  fly(f: Flight) {
    f.t += DT
    const [offX, offY] = [f.to.x - f.x1, f.to.y - f.y1]
    // Pulled there as by a spring that does not swing: no jerk, wherever it jumps to.
    f.dx += (offX * 49 - f.dx * 14) * DT
    f.dy += (offY * 49 - f.dy * 14) * DT
    f.x1 += f.dx * DT
    f.y1 += f.dy * DT
    if (f.t < f.wait) {
      if (f.style === 'tramp') {
        const n = f.t / (f.wait / 3) // three bounces, each higher
        const was = (f.t - DT) / (f.wait / 3)
        this.y = f.y0 - Math.sin((n % 1) * Math.PI) * (3 + Math.floor(n) * 4)
        if (Math.floor(n) !== Math.floor(was)) this.squash = SQUASH
      } else if (f.style === 'rocket') {
        this.words = String(3 - Math.floor(f.t * 2))
        const x = f.x0 + Math.sin(f.t * 60) * 0.1
        if (this.isFree(x, this.y)) this.x = x
      }
      return
    }
    const n = Math.min(1, (f.t - f.wait) / f.len)
    if (n < 0.1 && f.style === 'rocket') this.words = 'liftoff!'
    const at = this.along(f, n)
    this.x = at.x
    this.y = at.y
    if (f.style === 'tramp') this.turn = 8 * n * n * (3 - 2 * n)
    // It is there once it has caught up with a place that moved, or that keeps running away.
    if (n < 1 || (Math.hypot(offX, offY) > 0.1 && f.t < f.wait + f.len + 2)) return
    this.flight = null
    this.gear = ''
    this.upright()
    // Off a trampoline it is still falling at the end; the others have come to a stop.
    if (f.style === 'tramp') this.vy = (f.y1 - f.y0 + f.up * 4) / f.len
    this.mood = this.words = ''
    const done = this.onArrive
    this.onArrive = null
    done?.()
  }

  /** It keeps what it came with, and goes on down with it. */
  goOn(gear: Gear) {
    this.isOnGround = false
    if (gear === 'tramp' || !gear) { this.plan = 'chute'; this.gearIn = 0; return }
    this.gear = gear
    this.vy = 0
    this.isBurning = false
    this.hover = 0.3
  }

  /** How fast the hand holding it moves. */
  hand() {
    const a = this.trail[0]
    const b = this.trail[this.trail.length - 1]
    if (!a || !b || this.trail.length < 2) return { x: 0, y: 0 }
    const seconds = (this.trail.length - 1) * DT
    return { x: clamp((b.x - a.x) / seconds, -THROW, THROW), y: clamp((b.y - a.y) / seconds, -THROW, THROW) }
  }

  /** The mouse going back and forth over it, no button down. */
  stroke(x: number) {
    if (this.t - this.strokeAt > 0.8) this.strokes = 0
    const step = x - this.strokeX
    if (Math.abs(step) < 0.4) return
    const d = Math.sign(step)
    if (d !== this.strokeDir) this.strokes += 1
    this.strokeDir = d
    this.strokeX = x
    this.strokeAt = this.t
    if (this.idle > SLEEP_AFTER) return
    if (this.strokes >= 4) {
      this.strokes = 0
      this.idle = 0
      this.vx = 0
      this.rest = 2
      this.feel('love', 2, '\u2665')
    } else if (!this.mood && this.isOnGround) this.feel('curious', 0.7)
  }

  poke() {
    this.isOnGround = true // a click in mid-air counts too: it can be juggled
    this.pokes = [...this.pokes.filter(t => this.t - t < 3), this.t]
    const n = this.pokes.length
    this.rest = 1.2
    this.vx = 0
    if (n >= 6) {
      this.pokes = []
      this.feel('angry', 3, pick(['hey!', 'stop it!', 'grr']))
      this.going = 3
      this.dir = this.start.x > this.x + W / 2 ? -1 : 1
      return
    }
    const quick = n > 1 && this.t - (this.pokes[n - 2] ?? 0) < 0.4
    if (quick && n % 4 === 0 && this.ride()) return
    if (quick) {
      this.feel('happy', 1, pick(['flip!', 'whoo!', '']))
      this.jump(58)
      if (!this.isStill) this.spin = this.dir * 7
      return
    }
    const [face, words] = this.isWinter && Math.random() < 0.4 ? pick([['cheer', 'ho ho ho!'], ['happy', 'so cozy'], ['happy', 'merry xmas!'], ['surprised', 'brrr!']] as const) : pick([['happy', 'hi!'], ['wink', ''], ['surprised', '!'], ['cool', ''], ['happy', 'boop'], ['curious', '?'], ['cheer', '\u266a']] as const)
    this.feel(face, 1.4, words)
    this.jump(face === 'cool' ? 28 : 42)
  }

  /** A ride inside the chat: up on a rocket or a jetpack, and down again somewhere else. */
  ride() {
    if (this.isStill || this.flight) return false
    const x = clamp(this.x + (Math.random() < 0.5 ? -1 : 1) * (25 + Math.random() * 45), 1, this.cols - W - 1)
    const y = Math.max(12, this.y - 20 - Math.random() * 30)
    const gear = pick(['rocket', 'rocket', 'jet', 'tramp'] as const)
    if (!this.isFree(this.x, y) || this.arc(x, y, gear) === null) return false
    this.flyTo(x, y, gear, () => this.goOn(gear))
    return true
  }

  // --- moving

  /** One step sideways and down, stopping at what is solid; lines of text only carry it from above. */
  fall(dt: number, pull = GRAVITY) {
    this.vy = Math.min(this.vy + pull * dt, THROW)
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(this.vx), Math.abs(this.vy)) * dt / 0.4))
    for (let i = 0; i < n; i++) {
      const dx = (this.vx * dt) / n
      if (dx && !this.isFree(this.x + dx, this.y)) {
        if (this.leap && this.vy < 0) this.vx = this.leap // going up along a wall: over it at the top
        else {
        if (Math.abs(this.vx) > 40) this.feel('dizzy', 0.5)
        this.vx *= -0.6
        this.spin *= -0.6
        }
      } else this.x += dx
      const dy = (this.vy * dt) / n
      if (dy < 0) {
        if (this.isFree(this.x, this.y + dy)) this.y += dy
        else this.vy = Math.abs(this.vy) * 0.4
        continue
      }
      const top = this.support(dy)
      if (top === null) { this.y += dy; continue }
      this.y = top - TALL
      this.land()
      return
    }
  }

  /** The height of what it would come to stand on, going down by `dy`. */
  support(dy: number): number | null {
    const foot = this.y + TALL
    let top: number | null = null
    if (foot + dy >= this.rows / ROW) top = this.rows / ROW
    for (const s of [...this.solids, ...this.lines]) {
      if (this.x + W - 1 < s.x || this.x + 1 > s.r) continue
      if (s.y >= foot - 0.05 && s.y <= foot + dy && (top === null || s.y < top)) top = s.y
    }
    // Hanging over an edge by less than its feet still counts, where it would sink into something solid.
    if (top === null && !this.isFree(this.x, this.y + dy)) return foot
    return top
  }

  land() {
    this.leap = 0
    const hit = this.vy
    const gear = this.gear
    this.gear = this.plan = ''
    if (gear) {
      this.isOnGround = true
      this.upright()
      this.vx = this.vy = 0
      this.squash = SQUASH
      this.rest = 1.8
      this.feel(gear === 'rocket' ? 'cheer' : 'happy', 1.6, { chute: 'soft!', jet: 'smooth', rocket: 'touchdown!', tramp: '' }[gear])
      return
    }
    if (hit > 28) this.squash = SQUASH
    if (this.wasThrown && hit > 34) {
      this.vy = -hit * 0.42
      this.vx *= 0.7
      this.spin *= 0.5
      return
    }
    const wasThrown = this.wasThrown
    this.isOnGround = true
    this.wasThrown = false
    this.upright()
    this.vx = this.vy = this.pace = 0
    this.rest = wasThrown ? 2 : 0.8
    if (wasThrown) this.feel('dizzy', 1.8, pick(['@_@', 'ow', 'again!']))
  }

  tick() {
    if (this.isAway || this.cols < W || this.rows < TALL * ROW) return
    this.t += DT
    if (this.asked) {
      this.askedFor += DT
      if ((this.isDown ? this.askedFor - 60 : this.sinceUp += DT) > GIVE_UP) { this.noteWait('gave up'); this.asked = 0; this.letFall() }
      return
    }
    this.squash = Math.max(0, this.squash - DT)
    if ((this.moodLeft -= DT) <= 0) this.mood = ''
    if ((this.wordsLeft -= DT) <= 0) this.words = ''

    if (this.pad) {
      this.pad.age += DT
      if ((this.pad.left -= DT) <= 0) this.pad = null
    }

    if (this.x < 0) this.arrive()
    if (this.flight) {
      this.fly(this.flight)
      return this.makeWay()
    }
    if (this.isHeld) {
      this.heldFor += DT
      this.trail.push({ x: this.aim.x, y: this.aim.y })
      if (this.trail.length > 24) this.trail.shift()
      if (this.isDragged) this.chase()
      return
    }
    if (this.isDocked) return
    if (!this.isFree(this.x, this.y)) {
      this.makeWay()
      if (!this.isFree(this.x, this.y)) return
    }
    if (this.isOnGround && this.support(0.3) === null) this.isOnGround = false // the text scrolled away
    if (!this.isOnGround) {
      this.turn += this.spin * DT
      if (this.plan && !this.isStill && (this.gearIn -= DT) <= 0 && this.vy > 6) {
        if (this.height() > SOFT) this.deploy()
        else this.plan = ''
      }
      if (this.gear && !this.isStill) return this.steer()
      if (this.isStill) { for (let i = 0; i < 1600 && !this.isOnGround; i++) this.fall(DT) } else this.fall(DT)
      return
    }
    this.idle += this.isWorking ? 0 : DT
    if (this.isStill || !this.isWatched) { this.vx = this.pace = 0; return }
    this.wander()
  }

  arrive() {
    const was = this.stands && this.nearest(this.stands.x, this.stands.y + this.foot)
    const to = was ?? this.nearest(this.cols - this.gutter - W - 8, 0)
    if (!to) return
    this.x = to.x
    this.y = to.y
    this.before = { x: to.x, y: to.y, turn: 0 }
  }

  wander() {
    if (this.idle > SLEEP_AFTER) { this.vx = this.pace = 0; return }
    this.rest -= DT
    if (this.going > 0) {
      this.going -= DT
      const speed = this.mood === 'angry' || this.used >= 95 ? 14 : this.used >= 80 ? 2.5 : WALK
      this.pace += (Math.min(speed, 1 + this.going * 8) - this.pace) * Math.min(1, DT * 7)
      const next = this.x + this.dir * this.pace * DT
      this.vx = this.dir * this.pace
      if (!this.isFree(next, this.y)) return this.climb()
      // too low for its hat in there
      if (!this.isFree(next, this.y - HAT) && this.isFree(this.x, this.y - HAT)) { this.dir *= -1; this.pace = 0; return }
      const was = this.x
      this.x = next
      // At the end of a line of text it mostly turns round, and sometimes steps off.
      if (this.support(0.3) === null && Math.random() < 0.9) { this.x = was; this.dir *= -1; this.pace = 0 }
      if (this.going <= 0) { this.vx = 0; this.rest = 1 + Math.random() * 3 }
      return
    }
    this.vx = this.pace = 0
    if (this.rest > 0 || this.mood) return
    const n = Math.random()
    if (n < 0.55) {
      this.dir = Math.random() < 0.5 ? -1 : 1
      this.going = 1.5 + Math.random() * 3
    } else if (n < 0.67 && this.hopUp()) this.rest = 2
    else if (n < 0.71 && this.canRide && !this.isWorking && this.ride()) this.rest = 2
    else if (n < 0.8) { this.feel('curious', 1.4); this.dir *= -1; this.rest = 1.6 }
    else if (n < 0.88) { this.feel('happy', 1.6, '\u266a'); this.rest = 2 }
    else if (n < 0.93) { this.feel('wink', 0.8); this.rest = 1.5 }
    else { this.jump(28); this.rest = 1.5 }
  }

  /** Something solid in the way: over it if it can jump that high, else back. */
  climb() {
    for (let up = 0.5; up < 45 && this.isFree(this.x, this.y - up); up += 0.5) {
      if (!this.isFree(this.x + this.dir * 1.5, this.y - up)) continue
      this.jump(Math.sqrt(2 * GRAVITY * (up + 1.5)) + 4)
      this.vx = this.leap = this.dir * 14
      if (up > 6) { this.pad = { x: this.x, y: this.y + TALL, left: 0.8, age: 0 }; this.feel('cheer', 1.2, 'boing!') }
      return
    }
    this.dir *= -1
    this.pace = 0
    this.going = Math.min(this.going, 1.5)
  }

  /** Up to a line of text just above, if there is one. */
  hopUp() {
    const foot = this.y + TALL
    const above = this.lines.filter(s => s.y < foot - 3 && s.y > foot - 16 && s.x < this.x + W - 1.5 && s.r > this.x + 1.5 && s.r - s.x > W && this.isFree(this.x, s.y - TALL - 2))
    if (above.length === 0) return false
    this.jump(Math.sqrt(2 * GRAVITY * (foot - pick(above).y + 1.2)))
    this.vx = 0
    return true
  }

  // --- what it looks like

  face(): Face {
    if (this.isHeld && this.isDragged) return this.heldFor > 4 ? 'angry' : this.heldFor > 2 ? 'sad' : 'surprised'
    if (this.mood) return this.mood
    if (this.gear) return this.gear === 'rocket' ? 'cool' : 'happy'
    if (!this.isOnGround && this.vy > 60) return 'scared'
    if (this.idle > SLEEP_AFTER) return 'asleep'
    if (this.idle > SLEEP_AFTER - 8) return 'sleepy'
    if (this.used >= 95) return 'panic'
    if (this.isWorking) return this.t % 5 < 0.15 && !this.isStill ? 'blink' : 'focus'
    if (this.used >= 80) return 'sweat'
    return this.t % 4 < 0.14 && !this.isStill ? 'blink' : 'calm'
  }

  look() {
    const face = this.face()
    const isWalking = this.isOnGround && this.vx !== 0
    const isQuick = this.mood === 'angry' || this.used >= 95
    const isMoving = !this.isStill && (this.isWatched || !this.isOnGround)
    const round = (n: number) => Math.round(n * 100) / 100
    // Smooth swings, and only where something swings: what looks the same is not drawn again.
    const swing = (isOn: boolean, hz: number) => (isOn && isMoving ? round(Math.sin(this.t * Math.PI * 2 * hz)) : 0)
    const isPuffing = this.thrust > 0.02 && (this.shownGear === 'jet' || this.shownGear === 'rocket')
    const isCounting = face === 'focus' || face === 'asleep' || face === 'sleepy'
    const turn = this.view().turn
    return {
      face,
      // it takes its hat off where that does not fit
      isWinter: this.isWinter && !(this.isOnGround && !this.isFree(this.x, this.y - HAT)),
      wave: swing(this.arms > 0 || face === 'wink' || face === 'angry' || face === 'panic', isQuick ? 7 : 4),
      drift: swing(this.shownGear === 'chute' || ['cheer', 'dizzy', 'sweat', 'panic', 'sad'].includes(face), 0.7),
      flicker: swing(isPuffing, 9),
      slow: isCounting && isMoving ? Math.floor(this.t * 2) % 3 : 0,
      step: isWalking && !this.isStill ? round(Math.sin(this.stride)) : 0,
      lift: round(this.lift),
      arms: round(this.arms),
      gaze: round(this.gaze),
      turn: Math.abs(turn - Math.round(turn)) < 0.02 ? ((Math.round(turn) % 4) + 4) % 4 : round(turn),
      squash: this.squash > 0 ? round(Math.sin(Math.min(1, this.squash / SQUASH) * Math.PI)) : 0,
      gear: this.shownGear,
      open: Math.round(this.open * 1000) / 1000, // finer: the rocket's nose goes a long way
      thrust: isPuffing ? round(this.thrust) : 0,
      // flames end where the ground is
      ground: isPuffing ? round(Math.min(this.height() / DOT, 6)) : 6,
      pad: this.pad ? { x: (this.pad.x - this.x) / DOT, y: (this.pad.y - this.y) / DOT, open: round(padOpen(this.pad)) } : null,
    }
  }
}

/** A box turned round the middle of the crab, as thin level strips: the app draws no turned boxes. */
function turned([x, y, w, tall, color]: Paint, turn: number, out: Paint[]) {
  const [cos, sin] = [Math.cos(turn * Math.PI / 2), Math.sin(turn * Math.PI / 2)]
  const at = [[x, y], [x + w, y], [x + w, y + tall], [x, y + tall]].map(([a, b]) => {
    const [dx, dy] = [(a as number) - ACROSS / 2, (b as number) - DOWN / 2]
    return [ACROSS / 2 + dx * cos - dy * sin, DOWN / 2 + dx * sin + dy * cos] as const
  })
  const top = Math.min(...at.map(p => p[1]))
  const n = Number.isInteger(turn) ? 1 : Math.max(1, Math.round((Math.max(...at.map(p => p[1])) - top) / STRIP))
  const high = (Math.max(...at.map(p => p[1])) - top) / n
  for (let i = 0; i < n; i++) {
    const mid = top + (i + 0.5) * high
    let [l, r] = [Infinity, -Infinity]
    at.forEach((a, k) => {
      const b = at[(k + 1) % 4] as typeof a
      if ((a[1] <= mid) === (b[1] <= mid)) return
      const cut = a[0] + ((b[0] - a[0]) * (mid - a[1])) / (b[1] - a[1])
      l = Math.min(l, cut)
      r = Math.max(r, cut)
    })
    if (r > l) out.push([l, top + i * high, r - l, high, color])
  }
}

/** The drawing, in dots: 14 across and 9 down, with room around it. */
export function paint(v: ReturnType<Crab['look']>): Paint[] {
  const { face, wave, drift, flicker, slow, arms, lift } = v
  let out: Paint[] = []
  const dot = (x: number, y: number, w: number, tall: number, color: string) => void out.push([x, y, w, tall, color])
  const shell = face === 'angry' ? HOT : SHELL
  const shake = face === 'panic' || face === 'angry' ? wave * 0.25 : 0
  const low = face === 'asleep' ? 1.2 : 0

  const flame = (x: number, y: number, w: number) => {
    // on its side the flames point along the ground, not at it
    const short = (Math.abs(v.turn) > 0.3 && Math.abs(v.turn) < 3.7 ? 1 : clamp((DOWN + v.ground - y) / 5, 0, 1)) * v.thrust * (v.gear === 'rocket' ? v.open : 1) // no flames before there is a ship
    const long = (2.5 + flicker * 0.5) * short
    if (short < 0.02) return
    dot(x, y, w, long, FIRE)
    dot(x + w * 0.25, y, w * 0.5, (1.6 - flicker * 0.4) * short, WHITE)
    dot(x + w * 0.2, y + long, w * 0.6, (1.5 + flicker * 0.5) * short, HOT)
  }
  if (v.gear === 'jet') {
    for (const x of [-0.6, 12.2]) { dot(x, 0.4, 2.4, 5.6, STEEL); dot(x + 0.5, -0.5, 1.4, 0.9, HOT); flame(x + 0.4, 6, 1.6) }
  }
  if (v.gear === 'rocket') {
    // a steel ship with the crab at the window
    // It keeps its shape and sinks behind the crab: the flaps slide in, the tail goes up, the nose comes down.
    const part = (from: number, to: number) => { const n = clamp((from - v.open) / (from - to), 0, 1); return n * n * (3 - 2 * n) }
    const sunk = (1 - v.open) * 11.5
    const flaps = part(1, 0.55) * 2
    const tail = DOWN - part(0.9, 0.35) * 2.6
    const ship = (x: number, y: number, w: number, tall: number, color: string) => { const end = Math.min(y + sunk + tall, tail); if (end > y + sunk) dot(x, y + sunk, w, end - y - sunk, color) }
    if (flaps < 2) for (const x of [0.8 + flaps, 11.2 - flaps]) { ship(x, -6.6, 2, 3.4, '#3a3d44'); dot(x, 5.6, 2, tail - 5.6, '#3a3d44') }
    ship(5.5, -10.5, 3, 1.5, STEEL); ship(4, -9, 6, 1.6, STEEL); ship(2.8, -7.4, 8.4, 16.4, STEEL)
    ship(9.6, -7.4, 1.6, 16.4, '#3a3d44')
    for (const x of [3.2, 6, 8.8]) flame(x, tail, 2)
  }
  if (v.gear === 'chute') {
    const sway = drift * 0.35
    ;(v.isWinter ? [RED, WHITE, PINE, WHITE, RED] : [SHELL, WHITE, SHELL, WHITE, SHELL]).forEach((c, i) => dot(-3 + i * 4 + sway, i === 0 || i === 4 ? -8 : -9.4, 4, i === 0 || i === 4 ? 2.4 : 3.2, c))
    dot(1 + sway, -10.6, 12, 1.3, WHITE)
    for (let i = 0; i < 6; i++) { dot(-2 + i * 0.75 + sway, -5.6 + i, 0.35, 1.1, STEEL); dot(15.6 - i * 0.75 + sway, -5.6 + i, 0.35, 1.1, STEEL) }
  }
  // it opens, and folds away again, from where it is fixed
  if (v.gear && v.gear !== 'rocket' && v.open < 1) {
    const [cx, cy] = v.gear === 'chute' ? [7, 0] : [7, 3]
    out = out.map(([x, y, w, tall, color]): Paint => [cx + (x - cx) * v.open, cy + (y - cy) * v.open, w * v.open, tall * v.open, color])
  }
  const worn = v.gear === 'rocket' ? out.length : 0
  dot(2 + shake, low, 10, 7 - low / 3, shell)
  // arms
  const down = low + 3
  const up = 1 + wave * 0.4
  dot(0 + shake, down + (up - down) * arms, 2, 2, shell)
  dot(12 + shake, down + (up - down) * (face === 'wink' ? 1 : arms), 2, 2, shell)
  // legs
  if (face !== 'asleep') {
    ;[3, 5, 8, 10].forEach((x, i) => dot(x + lift * (i < 2 ? -0.3 : 0.3), 7, 1, 2 - Math.max(0, i % 2 ? v.step : -v.step), shell))
  } else [2.6, 5, 8, 10.4].forEach(x => dot(x, 7.8, 1.4, 1.2, shell))

  // eyes
  const s = v.gaze
  const L = 4 + s + shake
  const R = 8.8 + s + shake
  const pair = (y: number, w: number, tall: number) => { dot(L + 0.6 - w / 2, y, w, tall, DARK); dot(R + 0.6 - w / 2, y, w, tall, DARK) }
  const arch = (x: number) => { dot(x - 0.2, 2.8, 0.6, 0.8, DARK); dot(x + 0.3, 2.2, 0.7, 0.7, DARK); dot(x + 0.9, 2.8, 0.6, 0.8, DARK) }
  const cross = (x: number) => [[0, 0], [1.2, 0], [0.6, 0.6], [0, 1.2], [1.2, 1.2]].forEach(([a, b]) => dot(x - 0.2 + (a as number), 2 + (b as number), 0.6, 0.6, DARK))
  switch (face) {
    case 'blink': pair(3, 1.6, 0.5); break
    case 'happy': case 'cheer': arch(L); arch(R); if (face === 'cheer') dot(6.2, 4.4, 1.6, 1.1, DARK); break
    case 'wink': dot(L, 2, 1.2, 2, DARK); arch(R); break
    case 'love':
      for (const x of [L, R]) { dot(x - 0.4, 1.8, 0.8, 0.9, HOT); dot(x + 0.8, 1.8, 0.8, 0.9, HOT); dot(x - 0.2, 2.5, 1.6, 0.8, HOT); dot(x + 0.25, 3.2, 0.7, 0.6, HOT) }
      break
    case 'surprised': pair(1.5, 1.5, 2.6); dot(6.4, 4.8, 1.2, 1.1, DARK); break
    case 'scared': case 'panic':
      for (const x of [L, R]) { dot(x - 0.4, 1.4, 2, 2.4, WHITE); dot(x + 0.2, 2.2, 0.8, 0.9, DARK) }
      dot(5.8, 4.8, 2.4, 1.2, DARK)
      break
    case 'dizzy': cross(L); cross(R); dot(6, 5, 2, 0.5, DARK); break
    case 'angry':
      pair(2.6, 1.2, 1.5)
      dot(L - 0.6, 1.4, 1, 0.6, DARK); dot(L + 0.4, 1.9, 1.1, 0.6, DARK)
      dot(R + 0.8, 1.4, 1, 0.6, DARK); dot(R - 0.3, 1.9, 1.1, 0.6, DARK)
      dot(6, 5.2, 2, 0.5, DARK)
      break
    case 'sad': pair(2.6, 1.1, 1.4); dot(L - 0.4, 2, 1, 0.5, DARK); dot(R + 0.6, 2, 1, 0.5, DARK); dot(6.2, 5, 1.6, 0.5, DARK); dot(L + 0.2, 4.7 + drift * 0.4, 0.7, 0.9, WATER); break
    case 'curious': dot(L - 0.1, 1.7, 1.4, 2.4, DARK); dot(R, 2.2, 1.2, 1.7, DARK); break
    case 'sleepy': pair(2.9, 1.4, slow === 0 ? 0.5 : 0.9); break
    case 'asleep': pair(3.9, 1.8, 0.5); break
    case 'focus': pair(2.6, 1.3, 1); for (const x of [L, R]) dot(x - 0.2, 1.9, 1.6, 0.45, DARK); break
    case 'cool': dot(3 + s, 1.8, 8, 0.6, DARK); dot(3.4 + s, 2, 2.8, 1.8, DARK); dot(7.8 + s, 2, 2.8, 1.8, DARK); dot(3.9 + s, 2.4, 0.7, 0.5, WHITE); dot(8.3 + s, 2.4, 0.7, 0.5, WHITE); break
    case 'sweat': dot(L, 2.6, 1.4, 1.2, DARK); dot(R - 0.2, 2.6, 1.4, 1.2, DARK); break
    default: dot(L, 2, 1.2, 2, DARK); dot(R, 2, 1.2, 2, DARK)
  }
  if (face === 'happy' || face === 'love' || face === 'wink') { dot(2.6, 4.3, 1.3, 0.7, PINK); dot(10.1, 4.3, 1.3, 0.7, PINK); dot(5.7, 4.2, 0.6, 0.6, DARK); dot(6.2, 4.7, 1.6, 0.6, DARK); dot(7.7, 4.2, 0.6, 0.6, DARK) }
  if (face === 'sweat' || face === 'panic') dot(12.6, -0.3 + drift * 0.6, 0.9, 1.3, WATER)
  if (face === 'focus') for (let i = 0; i <= slow; i++) dot(5.2 + i * 1.5, -1.7, 0.7, 0.7, SHELL)
  if (face === 'dizzy') { dot(6 + drift * 3, -1.6, 0.8, 0.8, GOLD); dot(8 - drift * 3, -2.3, 0.8, 0.8, GOLD) }
  if (face === 'cheer') { dot(-0.6, -1.8 - drift * 0.4, 0.8, 0.8, GOLD); dot(13.6, -1.4 + drift * 0.4, 0.8, 0.8, '#7FC8A9'); dot(6.6, -2.5 - drift * 0.3, 0.8, 0.8, WATER) }

  // a Santa hat, its tip hanging to the side it does not look at; there is no room for it inside the rocket
  const bare = v.gear === 'rocket' ? clamp((0.4 - v.open) / 0.4, 0, 1) : 1 // back on when the ship is nearly gone
  const hat = bare * bare * (3 - 2 * bare)
  if (v.isWinter && hat > 0.05) {
    const first = out.length
    const [x, y, tip] = [2.6 + shake, low, v.gaze < 0 ? 1 : -1]
    dot(x + 1, y - 2.2, 6.8, 1.6, RED)
    dot(x + 2.2, y - 3.5, 4.6, 1.4, RED)
    dot(x + (tip > 0 ? 4.4 : 0), y - 4.3, 4.4, 1.3, RED)
    dot(x + (tip > 0 ? 7.9 : -1.2), y - 3.5 + v.step * 0.2, 2, 1.9, WHITE)
    dot(x - 0.2, y - 0.9, 9.2, 1.3, WHITE)
    if (hat < 1) for (let i = first; i < out.length; i++) { const [a, b, w, tall, color] = out[i] as Paint; out[i] = [7 + (a - 7) * hat, low + 0.4 + (b - low - 0.4) * hat, w * hat, tall * hat, color] }
  }

  // tumbling turns it, landing flattens it
  const flat = 1 - 0.3 * Number(v.squash)
  const round: Paint[] = []
  out.forEach((box, i) => {
    const from = round.length
    if (v.turn) turned(box, v.turn, round)
    else round.push(box)
    if (flat < 1 && i >= worn) for (let k = from; k < round.length; k++) { // not the rocket behind it, that is steel
      const [x, y, w, tall, color] = round[k] as Paint
      round[k] = [x, DOWN - (DOWN - y) * flat, w, tall * flat, color]
    }
  })
  return round
}

export type Bounds = { left: number; top: number; right: number; bottom: number }

/** How far a drawing reaches, in dots, turned by so many quarters. */
export function bounds(dots: Paint[], turn = 0): Bounds {
  const [cos, sin] = [Math.cos(turn * Math.PI / 2), Math.sin(turn * Math.PI / 2)]
  const b = { left: 0, top: 0, right: ACROSS, bottom: DOWN }
  if (turn) { b.left = b.right = ACROSS / 2; b.top = b.bottom = DOWN / 2 }
  for (const [x, y, w, tall] of dots) for (const [p, q] of [[x, y], [x + w, y], [x, y + tall], [x + w, y + tall]] as const) {
    const [dx, dy] = [p - ACROSS / 2, q - DOWN / 2]
    const [a, c] = turn ? [ACROSS / 2 + dx * cos - dy * sin, DOWN / 2 + dx * sin + dy * cos] : [p, q]
    b.left = Math.min(b.left, a); b.right = Math.max(b.right, a); b.top = Math.min(b.top, c); b.bottom = Math.max(b.bottom, c)
  }
  return b
}

/** All of it for one picture: its parts and where they go. The trampoline stays where it stands. */
export function picture(crab: Crab) {
  const look = crab.look()
  const dots = paint(look)
  const at = crab.fit(bounds(dots))
  return { look, at, dots: [...mat(crab, at), ...dots] }
}

/** 0 to 1: it unfolds from its middle and folds back into it. */
function padOpen(pad: { left: number; age: number }) {
  const n = clamp(Math.min(pad.age, pad.left) / FOLD, 0, 1)
  return n * n * (3 - 2 * n)
}

/** The trampoline, in dots from where the crab is drawn, no wider than there is room. */
export function mat(crab: Crab, at: { x: number; y: number }): Paint[] {
  if (!crab.pad) return []
  const y = (crab.pad.y - at.y) / DOT
  const [left, right] = crab.aside(crab.pad.x, crab.pad.y - TALL)
  const [from, to] = [Math.max((crab.pad.x - at.x) / DOT - 1, (left - at.x) / DOT), Math.min((crab.pad.x - at.x) / DOT + 15, (right - at.x) / DOT)]
  const sag = crab.squash > 0 ? Math.sin(Math.min(1, crab.squash / SQUASH) * Math.PI) : 0
  const k = padOpen(crab.pad)
  const mid = (from + to) / 2
  const all: Paint[] = [[from, y - 1.7 + 0.9 * sag, to - from, 0.7, '#4a6fa5'], [from + 0.6, y - 0.9, 0.8, 0.9, STEEL], [to - 1.4, y - 0.9, 0.8, 0.9, STEEL]]
  return k === 1 ? all : all.map(([a, b, w, tall, color]): Paint => [mid + (a - mid) * k, y + (b - y) * k, w * k, tall * k, color])
}

/** How evenly it was drawn in the hand, in ms. A hand that keeps still needs no new pictures: that is no stutter. */
export function evenness(film: Film[]) {
  const gaps: number[] = []
  const waits: number[] = []
  film.forEach((f, i) => {
    const last = film[i - 1]
    waits.push(f.t - f.moved)
    if (last && f.moved - last.t < 100) gaps.push(f.t - last.t)
  })
  if (gaps.length < 20) return null
  const at = (all: number[], part: number) => Math.round((all.sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * part))] ?? 0) * 10) / 10
  const ms = gaps.reduce((a, b) => a + b, 0)
  return { fps: Math.round((gaps.length / ms) * 1000), gap: at(gaps, 0.5), slowGap: at(gaps, 0.99), worstGap: at(gaps, 1), slowWait: at(waits, 0.99), pictures: film.length }
}

type State = { crab: Crab; n: number }

/** Milliseconds since the last call, from the computer's own clock: the app's ticks come early, late or not at all. */
function stopwatch() {
  const pace = new Pace()
  const clock = typeof performance === 'undefined' ? null : performance
  let start = NaN
  let ticks = 0
  return () => {
    const now = clock ? clock.now() : ticks
    ticks += FRAME
    if (Number.isNaN(start)) { start = now; pace.step(now); return FRAME }
    // Many ticks and hardly any time: nobody is watching a clock, this is a test that moves the app's own on.
    if (!clock || ticks - (now - start) > 250) return FRAME
    return pace.step(now)
  }
}

const CrabLayer: ClientModule<CrabProps, State> = (p, surface) => {
  const { Box, Text } = surface.elements
  const crab = surface.state?.crab ?? new Crab()
  crab.sync(p, surface.columns, surface.rows, surface.beneath)
  crab.isStill = surface.isMotionReduced
  crab.isWatched = surface.isWindowFocused
  const send = (data: { [key: string]: JsonValue }) => surface.post(crab.pack(data))
  // Past what the app lets it draw: the rest of the screen takes over, from right under the mouse.
  const handOver = () => {
    const [x, y] = [crab.aim.x + crab.grab.x, crab.aim.y + crab.grab.y]
    const at = crab.spot()
    const hand = crab.hand()
    crab.told = crab.fromFoot(at)
    crab.asking = { out: true, n: crab.leave(), at: Date.now(), since: Date.now(), grabX: crab.grab.x, grabY: crab.grab.y, homeX: at.x - x, homeY: at.y - y, speedX: hand.x, speedY: hand.y, drag: evenness(crab.film), way: crab.way, size: [crab.cols, crab.rows, crab.hasFoot], spot: crab.fromFoot(at), from: crab.fromFoot(crab), pose: crab.pose() }
    crab.askAt = ASK_AGAIN
    crab.asks = 1
    send(crab.asking)
  }
  /** The same question once more, with what is new: the hand has gone on since. */
  const askOnce = () => {
    if (!crab.asking) return
    crab.asks++
    if (crab.isDown) { const { x, y } = crab.lastSpeed(Date.now()); crab.asking = { ...crab.asking, at: Date.now(), speedX: x, speedY: y } }
    send({ ...crab.asking, way: crab.way })
  }
  const call = (data: { [key: string]: JsonValue }) => { if (!crab.canLeave && Date.now() - crab.calledAt > 2000) crab.calledAt = Date.now(); send(data) }
  if (typeof performance !== 'undefined') crab.shoot(performance.now())

  if (!surface.state) {
    let n = 0
    let shown = ''
    let checked = 0
    let looks = 0
    let seenLayout = ''
    let seenStand = ''
    let warmFor = 0
    let isWarm = false
    surface.setState({ crab, n })
    const passed = stopwatch()
    surface.every(FRAME, () => {
      crab.advance(passed())
      // While it is out, its place at home may move: the message box grows, a panel opens.
      // What the app says is on this layer, each time it looks different: kept with the timings, to see how it really is.
      if (!crab.isHeld && ++looks % 60 === 0) {
        const shapes = surface.beneath.filter(b => b.kind === 'interface').slice(0, 16).map(b => [b.x, b.y, b.columns, b.rows].map(n => Math.round(n * 100) / 100))
        const layout = { cols: crab.cols, rows: crab.rows, foot: crab.hasFoot ? Math.round(crab.foot * ROW * 100) / 100 : null, shapes }
        const text = JSON.stringify(layout)
        const { x, y } = crab.fromFoot(crab)
        const stands = crab.isAway || crab.asked || crab.x < 0 ? null : { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }
        const isMoved = stands && `${stands.x} ${stands.y}` !== seenStand
        if (isMoved) seenStand = `${stands.x} ${stands.y}`
        if (text !== seenLayout || isMoved) send({ ...(text !== seenLayout ? { layout } : {}), ...(isMoved ? { stands } : {}) })
        seenLayout = text
      }
      // The chat being looked at has its helper ready before anyone reaches for the crab; one that is left lets it go.
      if (!crab.isWatched) { warmFor = 0; isWarm = false } else if (!crab.isAway && !crab.asked && !crab.isHeld && (warmFor += FRAME) > (isWarm ? WARM_AGAIN : WARM_AFTER)) {
        warmFor = 0
        send({ warm: isWarm ? 'still' : 'first' })
        isWarm = true
      }
      if (crab.waited) { send({ waited: crab.waited }); crab.waited = null }
      if (crab.trackTill && Date.now() > crab.trackTill) { crab.trackTill = 0; if (crab.isTracking) { crab.isTracking = false; send({ way: crab.way }) } }
      if (crab.isAway && ++checked % 4 === 0) {
        const spot = crab.fromFoot(crab.spot())
        if (crab.told && Math.hypot(spot.x - crab.told.x, spot.y - crab.told.y) > 0.1) { send({ spot, size: [crab.cols, crab.rows, crab.hasFoot] }); crab.told = spot }
      }
      if (crab.wantsOut) handOver() // the helper got ready while the hand kept still
      else if (crab.asked && !crab.isAway && crab.asking && crab.askedFor > crab.askAt) {
        crab.askAt = crab.askedFor + ASK_AGAIN * Math.min(4, crab.asks) // the button down for long: less often
        askOnce()
      }
      const at = crab.view()
      // Draw again only when something looks different: a sleeping crab costs next to nothing.
      const now = `${at.x.toFixed(2)} ${at.y.toFixed(2)} ${crab.words} ${JSON.stringify(crab.look())}`
      if (crab.isGone ? shown === 'away' : now === shown && crab.isSettled) return
      shown = crab.isGone ? 'away' : now
      surface.setState({ crab, n: ++n })
    })
  }
  let nearAt = 0
  surface.onPointer(e => {
    const x = e.fine?.x ?? e.x + 0.5
    const y = (e.fine?.y ?? e.y + 0.5) / ROW
    if (e.type === 'enter' && !crab.asked) call({ near: true }) // get the helper ready before it is picked up
    if (e.type === 'down' && (e.button ?? 'left') === 'left') {
      crab.press(x, y)
      crab.mark(Date.now(), x, y)
      if (crab.isHeld) call({ near: true, held: true })
    } else if (e.type === 'move') {
      crab.move(x, y)
      crab.mark(Date.now(), x, y)
      if (typeof performance !== 'undefined') crab.stir(performance.now())
      if (!crab.isHeld && !crab.asked) {
        if (Date.now() - nearAt > 1000 && !crab.isAway) { nearAt = Date.now(); call({ near: true }) } // the helper goes on watching the mouse
        return
      }
      surface.setState({ crab, n: -1 }) // under the hand at once, not at the next tick
      if (crab.wantsOut) handOver()
    }
    else if (e.type === 'up') {
      const drag = crab.isHeld && crab.isDragged ? evenness(crab.film) : null
      // Let go before the one outside took over: that is how fast it flies on.
      if (crab.asked && !crab.isAway && crab.isDown) askOnce()
      crab.release()
      if (drag) send({ drag })
      // The whole way of the hand, also outside: from it the helper knows better where the chat is than when it left.
      if (crab.isTracking) { crab.trackTill = Date.now() + AFTER; send({ way: crab.way }) }
    }
  })

  const kids: RenderElement[] = []
  if (crab.x >= 0 && !crab.isGone) {
    const { look, at, dots } = picture(crab)
    const parts: RenderElement[] = []
    for (const [x, y, w, tall, color] of dots) {
      parts.push(Box({ position: 'absolute', left: x * DOT, top: y * DOT * ROW, width: w * DOT, height: tall * DOT * ROW, backgroundColor: color }))
    }
    // All in one box, so that a crab that only moves is one change for the app and its parts keep their places.
    kids.push(Box({ position: 'absolute', left: at.x, top: at.y * ROW, width: W, height: TALL * ROW, children: parts }))
    const words = look.face === 'asleep' ? 'z'.repeat(look.slow + 1) : crab.words
    const place = words ? crab.speech(words.length, at) : null
    if (place) {
      kids.push(Box({ position: 'absolute', left: place.x, top: place.y * ROW, children: Text({ color: words === '\u2665' ? HOT : SHELL, bold: true, children: words }) }))
    }
  }
  if (crab.isBackNow) { crab.isBackNow = false; send({ seen: true }) }
  return Box({ width: '100%', height: '100%', children: kids })
}

export default CrabLayer
