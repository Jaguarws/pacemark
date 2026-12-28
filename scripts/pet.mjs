// The crab outside Claude (Windows and Mac): the same crab as in the chat, on the whole screen. The mod talks to it over a pipe,
// and it ends when the pipe closes. It uses no network.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const code = stripTypeScriptTypes(fs.readFileSync(path.join(here, '..', 'hooks', 'crab.ts'), 'utf8'))
const { bounds, Crab, evenness, mat, Pace, ROW, TALL, W, paint } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const DOT = W / 14

const say = o => process.stdout.write(`${JSON.stringify(o)}\n`)

/** On a Mac the window is built from its source once, with Apple's own tools, and kept in ~/.claude/pacemark. */
function macWindow() {
  // Without those tools, asking for them would open an install dialog: leave the crab in the chat instead.
  if (spawnSync('/usr/bin/xcode-select', ['-p']).status !== 0) throw new Error('Apple\'s command line tools are not installed')
  const source = path.join(here, 'pet-window.swift')
  const dir = path.join(os.homedir(), '.claude', 'pacemark')
  const built = path.join(dir, `crab-window-${createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 12)}`)
  if (!fs.existsSync(built)) {
    fs.mkdirSync(dir, { recursive: true })
    const part = `${built}.${process.pid}`
    const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-swift-version', '5', '-o', part, source], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`could not build the window: ${r.stderr?.slice(0, 400)}`)
    fs.renameSync(part, built)
  }
  return [built, []]
}

function command() {
  if (process.platform === 'darwin') return macWindow()
  if (process.platform === 'win32') return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'pet-window.ps1')]]
  throw new Error('only on Windows and Mac')
}

let program
try { program = command() } catch (e) { say({ error: e.message }); process.exit(1) }
if (process.argv.includes('--build')) process.exit(0)
const window = spawn(program[0], program[1], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
window.on('error', e => { say({ error: e.message }); process.exit(1) })
window.on('exit', () => process.exit(0))
window.stdin.on('error', () => {})
const tell = s => window.stdin.write(`${s}\n`)

const LATE = 1500 // ms a question from the chat may be under way
const LOOSE_FOR = Number(process.env.PACEMARK_LOOSE_MS ?? 25_000) / 1000 // how long it plays outside before going home
let col = 7.2 // pixels per column
let from = { x: 0, y: 0 } // the top left of all screens
let screens = []
let windows = []
let mouse = { x: 0, y: 0, isDown: false }
let ask = null // what the chat said when it let go of it, until the window has answered
let trip = 0 // the number the chat gave this trip
let isDrawn = false // the window shows it
let hiding = null
let home = null // where on the screen its place on the bar is, relative to Claude's window
let homeWindow = null
let crab = null
let isOut = false
let outFor = 0
let lastFrame = ''
let pace = new Pace()
let state = { isWorking: false, used: 0 }

const ux = px => (px - from.x) / col
const uy = px => (px - from.y) / col

/** Parts of a window's top edge that nothing covers. */
function ledges() {
  const out = []
  windows.forEach(([l, t, r], i) => {
    let parts = [[l, r]]
    for (const [a, b, c, d] of windows.slice(0, i)) if (b < t && d > t) parts = parts.flatMap(([p, q]) => [[p, Math.min(q, a)], [Math.max(p, c), q]].filter(([p, q]) => q - p > 1))
    for (const [p, q] of parts) if (q - p > W * col) out.push([p, t, q])
  })
  return out
}

function sync() {
  if (!crab || screens.length === 0) return
  from = { x: Math.min(...screens.map(s => s.x)), y: Math.min(...screens.map(s => s.y)) }
  const right = Math.max(...screens.map(s => s.x + s.w))
  const bottom = Math.max(...screens.map(s => s.y + s.tall))
  const rect = (l, t, r, b, kind) => ({ x: ux(l), y: uy(t) * ROW, columns: (r - l) / col, rows: ((b - t) / col) * ROW, kind })
  const beneath = [rect(from.x - 999, bottom, right + 999, bottom + 999, 'interface')]
  // Where no screen is, is solid.
  const xs = [...new Set(screens.flatMap(s => [s.x, s.x + s.w]))].sort((a, b) => a - b)
  const ys = [...new Set(screens.flatMap(s => [s.y, s.y + s.tall]))].sort((a, b) => a - b)
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
    const [x, y] = [(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2]
    if (!screens.some(s => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.tall)) beneath.push(rect(xs[i], ys[j], xs[i + 1], ys[j + 1], 'interface'))
  }
  for (const s of screens) if (s.floor < s.y + s.tall) beneath.push(rect(s.x, s.floor, s.x + s.w, s.floor + 1, 'conversation'))
  for (const [l, t, r] of ledges()) beneath.push(rect(l, t, r, t + 1, 'conversation'))
  crab.sync({ ...state, chat: 0, gutter: 0, below: 0, canLeave: false, isAway: false }, (right - from.x) / col, ((bottom - from.y) / col) * ROW, beneath)
}

const isOverHome = () => {
  if (!homeWindow || !crab) return false
  const w = windows.find(([l, t]) => Math.abs(l - homeWindow.x) < 24 && Math.abs(t - homeWindow.y) < 24)
  const [x, y] = [from.x + (crab.x + W / 2) * col, from.y + (crab.y + TALL / 2) * col]
  return Boolean(w && x > w[0] && x < w[2] && y > w[1] && y < w[3])
}

/** Where the mouse was lately, and when: the chat tells where it saw it, and from both follows where the chat is on the screen. */
let track = []
/** Pixels from the corner of Claude's window to that of the chat's layer, and per column across and down. */
let map = null
// What the trips told about where the chat is, for each size of Claude's window and of the chat in it: kept, so that every trip makes the next ones surer.
const book = path.join(os.homedir(), '.claude', 'pacemark', 'chat-place.json')
let places = { zoom: 1, at: {} }
// A cell of the chat at 100 %: 16 high, and as wide as a letter of the app's 13 px font: Consolas on Windows, Menlo on a Mac.
const WIDE_CELL = (process.platform === 'win32' ? 7.1475 : 7.8267) / 7.2
const TALL_CELL = (16 * ROW) / 7.2
const cell = () => ({ kx: WIDE_CELL * places.zoom, ky: TALL_CELL * places.zoom })
function readPlaces() {
  try { const p = JSON.parse(fs.readFileSync(book, 'utf8')); if (p.at) places = { ...places, ...p } } catch {}
}
readPlaces()
function keepPlaces() {
  const all = Object.entries(places.at).sort((a, b) => b[1].when - a[1].when).slice(0, 8)
  places = { ...places, at: Object.fromEntries(all) }
  fs.promises.mkdir(path.dirname(book), { recursive: true }).then(() => fs.promises.writeFile(book, JSON.stringify(places))).catch(() => {})
}
let usual = 7.2
let better = 0 // the size of a column as it turned out later: it gets there little by little

/** The same crab in the same place, with another size of a column. */
function resize(to) {
  const k = col / to
  col = to
  for (const p of [crab, crab.before, crab.slip, crab.aim, crab.grab, crab.start, crab.pad, dock, crab.flight?.to, ...crab.trail]) if (p) { p.x *= k; p.y *= k }
  crab.vx *= k
  crab.vy *= k
  if (crab.flight) for (const n of ['x0', 'y0', 'x1', 'y1', 'dx', 'dy', 'up']) crab.flight[n] *= k
  sync()
}

/** Where something was at a time, from what was noted whenever it moved; null where nobody looked. With nothing noted for a moment it kept still. */
function whereAt(notes, t, blind) {
  let [i, j] = [0, notes.length - 1]
  while (i < j) { const m = (i + j + 1) >> 1; if (notes[m].t > t) j = m - 1; else i = m }
  const [a, b] = [notes[i], notes[i + 1]]
  // How fast it came here counts too: right at a note it is not still.
  const z = notes[i - 1]
  const before = z && t - a.t < 24 ? Math.hypot(a.x - z.x, a.y - z.y) / Math.min(24, Math.max(1, a.t - z.t)) : 0
  if (!b) return t - a.t > 160 ? null : { x: a.x, y: a.y, speed: before }
  if (b.t - a.t > blind) return null
  const from = b.t - a.t <= 40 ? a.t : b.t - 24
  if (t < from) return { x: a.x, y: a.y, speed: before }
  const n = (t - from) / Math.max(1, b.t - from)
  return { x: a.x + (b.x - a.x) * n, y: a.y + (b.y - a.y) * n, speed: Math.max(n === 0 ? before : 0, Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, b.t - from)) }
}

/** The middle one, by weight: a few that are far off do not move it. */
function middle(all) {
  const sorted = all.filter(p => p[1] > 0).sort((a, b) => a[0] - b[0])
  let left = sorted.reduce((q, p) => q + p[1], 0) / 2
  for (const [v, w] of sorted) if ((left -= w) <= 0) return v
  return 0
}

/** The line through the points [in the chat, on the screen, weight], held to a slope as far as that is known. */
function line(pts, slope, sure) {
  let w = pts.map(p => p[2]), s = slope, a = 0, spread = 0
  for (let i = 0; i < 6; i++) {
    const all = w.reduce((q, v) => q + v, 0)
    const mx = pts.reduce((q, p, k) => q + p[0] * w[k], 0) / all, mp = pts.reduce((q, p, k) => q + p[1] * w[k], 0) / all
    spread = pts.reduce((q, p, k) => q + (p[0] - mx) ** 2 * w[k], 0)
    const both = pts.reduce((q, p, k) => q + (p[0] - mx) * (p[1] - mp) * w[k], 0)
    // a point is good to about 2 pixels
    const hold = 4 / (slope * sure) ** 2
    s = (both + slope * hold) / (spread + hold)
    a = mp - s * mx
    // what lies far off the line counts for less
    w = pts.map(p => p[2] * Math.min(1, 3 / Math.max(0.01, Math.abs(p[1] - a - s * p[0]))))
  }
  return { a, s, blur: 2 / Math.sqrt(spread + 0.01) / s } // how far off the slope may be by itself
}

/** Where the chat is, by points { x, y in the chat; px, py on the screen; w }. The size of a cell is known, so the hand only tells the place. */
function solve(pts) {
  const { kx, ky } = cell()
  const m = { sx: kx * usual, sy: ky * usual }
  m.x = middle(pts.map(p => [p.px - m.sx * p.x, p.w]))
  m.y = middle(pts.map(p => [p.py - m.sy * p.y, p.w]))
  // then the mean of those that agree; a quick one may be off by a few milliseconds of its way (w is 1 / (1 + (4 speed)²))
  const near = pts.filter(p => isNear(p, m, 10 + Math.min(15, Math.sqrt(1 / Math.max(p.w, 0.0005) - 1)))), all = near.reduce((q, p) => q + p.w, 0)
  if (all > 0) {
    m.x = near.reduce((q, p) => q + (p.px - m.sx * p.x) * p.w, 0) / all
    m.y = near.reduce((q, p) => q + (p.py - m.sy * p.y) * p.w, 0) / all
  }
  m.agree = all / (pts.reduce((q, p) => q + p.w, 0) || 1)
  return m
}

/** The same moments as the chat and as the screen saw them. The chat hears of the mouse a little later: the delay is tried out too. */
function pair(way, isRough = false) {
  if (way.length < 3 || track.length < 2) return null
  const seen = way.map(([t, x, y]) => ({ t, x, y }))
  const every = [...track, ...seen].map(p => p.t).filter(t => t >= Math.max(track[0].t, seen[0].t) && t <= seen[seen.length - 1].t).sort((a, b) => a - b)
  const times = every.filter((_, i) => i % Math.ceil(every.length / (isRough ? 60 : 160)) === 0)
  // The chat hears nothing when the hand keeps still, and also when it is elsewhere: only the first tells where it is.
  const isStill = (from, to) => {
    let last = null
    for (const p of track) {
      if (p.t < from) { last = p; continue }
      if (p.t > to) break
      if (last && (p.t - last.t > 160 || Math.hypot(p.x - last.x, p.y - last.y) > 2)) return false
      last ??= p
    }
    return last !== null && to - last.t <= 160
  }
  const at = late => {
    const out = []
    const quiet = seen.slice(1).flatMap((b, i) => (b.t - seen[i].t > 100 && !isStill(seen[i].t - late, b.t - late - 24) ? [[seen[i].t, b.t]] : []))
    for (const t of times) {
      if (quiet.some(([a, b]) => t + late > a && t + late < b)) continue
      const [p, q] = [whereAt(track, t, 160), whereAt(seen, t + late, 1000)]
      if (!p || !q) continue
      const last = out[out.length - 1]
      if (last && Math.hypot(p.x - last.px, p.y - last.py) < 1 && p.speed < 0.05) continue // keeping still says nothing new
      out.push({ x: q.x, y: q.y, px: p.x, py: p.y, w: 1 / (1 + (p.speed * 4) ** 2), speed: p.speed })
    }
    return out
  }
  let best = null
  for (let late = 0; late <= (isRough ? 32 : 44); late += isRough ? 4 : 2) {
    const pts = at(late)
    if (pts.length < 3) continue
    const even = pts.map(p => ({ ...p, w: 1 }))
    const m = solve(even)
    const off = Math.sqrt(even.reduce((q, p) => q + Math.min(900, (m.x + m.sx * p.x - p.px) ** 2 + (m.y + m.sy * p.y - p.py) ** 2), 0) / even.length)
    const cost = off + Math.abs(late - 14) * 0.08
    if (!best || cost < best.cost) best = { off, late, pts, cost }
  }
  return best
}

const isNear = (p, m, by) => Math.hypot(m.x + m.sx * p.x - p.px, m.y + m.sy * p.y - p.py) < by

/** The steps in which an app is zoomed: those of a browser, and the ones Electron has (each half a step of 1.2). */
const ZOOMS = [0.5, 0.58, 0.67, 0.694, 0.75, 0.761, 0.8, 0.833, 0.9, 0.913, 1, 1.095, 1.1, 1.2, 1.25, 1.315, 1.4, 1.44, 1.5, 1.577, 1.6, 1.728, 1.75, 1.9, 2]

/** How far the points are from where they should be, in pixels, for how quick the hand was: under 1 when it fits. A few that are far off count as 5 each. */
function misfit(pts) {
  const m = solve(pts)
  return Math.sqrt(pts.reduce((q, p) => q + Math.min(25, ((m.x + m.sx * p.x - p.px) ** 2 + (m.y + m.sy * p.y - p.py) ** 2) * p.w), 0) / pts.length)
}

/** The zoom that this hand tells, or 0 if it does not: one step has to be well ahead of all that are not right next to it. */
function findZoom(way) {
  const was = places.zoom, all = []
  for (const z of ZOOMS) {
    places.zoom = z
    const got = pair(way, true)
    if (got && got.pts.length >= 10) all.push({ z, off: misfit(got.pts), agree: solve(got.pts).agree })
  }
  places.zoom = was
  if (all.length < ZOOMS.length) return 0
  const best = all.reduce((a, b) => (b.off < a.off ? b : a))
  const next = Math.min(...all.filter(a => Math.abs(a.z / best.z - 1) > 0.06).map(a => a.off))
  return best.off < 2 && best.agree > 0.9 && next > best.off * 1.4 && next - best.off > 0.7 ? best.z : 0
}

/** Works out where the chat is on the screen, from this trip and from the ones before in the same place. Null: this hand does not tell. */
function findChat(way, corner, key, isHasty = false) {
  // What this trip said a moment ago is said again, and better, by all of it.
  places.zoom = places.at[key]?.zoom ?? places.zoom
  const zoom = places.zoom
  // Zoomed, the chat has room for another number of letters: in one of a size known from before it is as it was.
  const wasFirm = places.at[key]?.isFirm === true
  let isFirm = wasFirm
  if (!isFirm && !isHasty) { const z = findZoom(way); if (z) { places.zoom = z; isFirm = true } }
  const before = places.at[key]?.pts.filter(p => p.trip !== trip) ?? []
  let old = before.length > 0 ? { ...solve(before), off: -1, n: before.length } : null
  let got = pair(way)
  if (!got) return old
  // It does not fit after all: what was known may be wrong, so the zoom is looked for again.
  if (wasFirm && !isHasty && misfit(got.pts) >= 2) {
    const z = findZoom(way)
    if (z && Math.abs(z / places.zoom - 1) > 0.02) { places.zoom = z; got = pair(way) ?? got }
  }
  if (places.zoom !== zoom) old = null
  const pts = got.pts.map(p => ({ x: r2(p.x), y: r2(p.y), px: r1(p.px - corner.x), py: r1(p.py - corner.y), w: Math.round(p.w * 1000) / 1000, trip })).sort((a, b) => b.w - a.w).slice(0, 60)
  const now = solve(pts)
  const weight = pts.reduce((q, p) => q + p.w, 0)
  const isTight = now.agree > 0.6 && misfit(got.pts) < 2
  const isSure = isTight && weight > 2.5
  const apart = old ? Math.round(Math.hypot(old.x - now.x, old.y - now.y)) : 0
  const told = m => ({ ...m, off: got.off, late: got.late, slow: pts.filter(p => p.w > 0.4).length, agree: r2(m.agree), apart })
  // A mess, or too quick to be sure of: what is known counts, and nothing of this is kept.
  // Just flicked away: where it was grabbed the hand was slow, and that one place tells more than all the quick ones.
  const isGrabSeen = now.agree > 0.6 && pts.some(p => p.w > 0.3)
  const isRough = places.at[key]?.isRough === true && old !== null
  if (!isSure && (!old || isRough)) {
    if (!isTight && !isGrabSeen) return old
    if (!isGrabSeen) return old ?? told({ ...now, n: pts.length })
    // Better than nothing: kept as a rough place, until a trip that is sure takes over.
    const some = [...before.filter(() => isRough), ...pts.filter(p => p.w > 0.3)].slice(-40)
    const m = solve(some)
    places.at[key] = { when: Date.now(), zoom: places.zoom, isFirm, isRough: true, map: { x: m.x, y: m.y, sx: m.sx, sy: m.sy }, pts: some }
    keepPlaces()
    return told({ ...m, n: some.length })
  }
  if (!isSure) return { ...old, apart }
  const all = [...(old && !isRough && apart <= 12 ? before : []), ...pts].slice(-240)
  const m = solve(all)
  places.at[key] = { when: Date.now(), zoom: places.zoom, isFirm, map: { x: m.x, y: m.y, sx: m.sx, sy: m.sy }, pts: all }
  keepPlaces()
  return told({ ...m, n: all.length })
}

/** The last few trips as they were heard, on this computer only: to play them again when one went wrong. */
function keepTrip(way, corner) {
  try {
    const file = path.join(path.dirname(book), 'crab-trips.json')
    let all = []
    try { all = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
    all = [...all.filter(t => t.trip !== trip), { trip, when: Date.now(), usual, layout, corner, zoom: places.zoom, way, track }].slice(-3)
    fs.writeFileSync(file, JSON.stringify(all))
  } catch {}
}

let layout = '' // the size of Claude's window and of the chat in it
let lastHome = null // where it landed the last time, to see by the next trip how far off that was
// With no bottom to count from, the rows of the layer matter too.
const layoutOf = (size, w, tall) => `${Math.round(w)}x${Math.round(tall)} ${r1(size?.[0] ?? 0)}${size?.[2] ? '' : ` top ${r1(size?.[1] ?? 0)}`}`
const r1 = n => Math.round(n * 10) / 10
const r2 = n => Math.round(n * 100) / 100

function letOut(x, y, winX, winY, dpi, winW = 0, winTall = 0) {
  usual = 7.2 * (dpi / 96)
  better = 0
  isRetrying = false
  readPlaces()
  const way = ask.way ?? []
  seenWay = way.length
  layout = layoutOf(ask.size, winW, winTall)
  // It has to show at once. The zoom takes longer to find, and is looked for when the hand has let go.
  const found = findChat(way, { x: winX, y: winY }, layout, true)
  setTimeout(keepTrip, 300, way, { x: winX, y: winY }) // not while the hand moves it
  const last = way[way.length - 1]
  col = found ? found.sx : usual * cell().kx
  // Without anything to go by: from where the mouse was when the chat let go of it.
  const at = (!found && last && track.length ? whereAt(track, last[0] - 14, 160) : null) ?? { x, y }
  map = found ? { x: found.x, y: found.y, sx: found.sx, sy: found.sy }
    : last ? { x: at.x - last[1] * col - winX, y: at.y - last[2] * cell().ky * usual - winY, sx: col, sy: cell().ky * usual } : null
  // Up and down a throw is quickest, and there the window tells more than the hand.
  if (!found && map && ask.size?.[2] && winTall) map.y = winTall - belowChat()
  how = describe(found)
  if (found && lastHome?.layout === layout) { const now = placeOf(lastHome.spot); how.lastOff = Math.round(Math.hypot(now.x - lastHome.x, now.y - lastHome.y)) }
  lastHome = null
  home = map && ask.spot ? placeOf(ask.spot) : { x: x + ask.homeX * col - winX, y: y + ask.homeY * col - winY }
  homeWindow = { x: winX, y: winY }
  homeWindow0 = homeWindow
  homeSize = [winW, winTall]
  ask0 = { spot: ask.spot, hasFoot: ask.size?.[2] === true }
  if (found) learnBelow()
  dock = null
  isLeaving = false
  crab = new Crab()
  crab.x = 0
  sync()
  crab.x = ux(x) - ask.grabX
  crab.y = uy(y) - ask.grabY
  crab.isHeld = crab.isDragged = true
  crab.grab = { x: ask.grabX, y: ask.grabY }
  crab.aim = { x: crab.x, y: crab.y }
  Object.assign(crab, ask.pose)
  // It shows where the one in the chat was held back, and glides to the hand from there.
  const held = map && ask.from ? placeOf(ask.from) : null
  if (held) crab.slip = { x: ux(winX + held.x) - crab.x, y: uy(winY + held.y) - crab.y, turn: 0 }
  // Thrown out of the chat and already let go: it keeps the speed of the hand.
  crab.trail = [0, 1].map(i => ({ x: crab.x + (ask.speedX ?? 0) * 0.004 * i, y: crab.y + (ask.speedY ?? 0) * 0.004 * i }))
  crab.canRide = false
  pace = new Pace()
  clearTimeout(hiding)
  isOut = true
  idleSince = Date.now()
  outFor = 0
  lastFrame = ''
  takeTurn()
  frame() // at once: the hand does not wait for the next picture
  if (isDrawn) sayShown() // the window only says so when it was hidden
}

/** The bottom of the chat is always as far above that of the window: 8 points, and on Windows the border nobody sees. As learned from the trips that were sure. */
const belowChat = () => (places.below ?? (process.platform === 'win32' ? 14.5 : 8) / 7.2) * usual
function learnBelow() {
  const at = places.at[layout]
  if (!at || at.isRough || !ask0.hasFoot || !homeSize[1]) return
  const below = (homeSize[1] - at.map.y) / usual
  if (below > 0 && below < 8) places.below = Math.round(below * 1000) / 1000 // more: a panel is open under it
}

/** How long it took from the question to the picture. The chat cannot tell: it hears nothing while the button is down. */
let took = null
function sayShown() {
  const now = Date.now()
  say({ shown: true, ...(took ? { took: { n: took.n, heard: took.heard - took.since, shown: now - took.since } } : {}) })
  took = null
}

let seenWay = 0
/** More of the way of the hand came: where the chat is, better than before. */
function lookAgain(way) {
  seenWay = way.length
  const found = findChat(way, homeWindow0, layout)
  setTimeout(keepTrip, 300, way, homeWindow0)
  if (!found) return
  map = { x: found.x, y: found.y, sx: found.sx, sy: found.sy }
  if (ask0.spot) home = placeOf(ask0.spot)
  better = found.sx
  learnBelow()
  how = { ...describe(found), ...(how.lastOff === undefined ? {} : { lastOff: how.lastOff }), isLater: true }
}

const placeOf = spot => ({ x: map.x + spot.x * map.sx, y: map.y + spot.y * map.sy })
let how = { off: -1 }
let ask0 = {}
let homeSize = [0, 0]
const describe = found => found ? { off: r1(found.off), late: found.late, col: Math.round(found.sx * 100) / 100, colDown: Math.round(found.sy * 100) / 100, usual: r1(usual), n: found.n, slow: found.slow, agree: found.agree, apart: found.apart, zoom: r2(places.zoom), corner: [Math.round(found.x), Math.round(found.y)], layout, rows: r1(ask?.size?.[1] ?? 0) } : { off: -1, n: 0, layout }
let homeWindow0 = null // where Claude's window was when the crab left
/** It stands on its place at home, puts its gear away, and then the one in the chat takes over. */
let dock = null
let isLeaving = false
let flown = []

/** Its place at home, on the screen; null while Claude's window is put away or something else covers it. */
function target() {
  if (!homeWindow || !home) return null
  const [x, y] = [homeWindow.x + home.x, homeWindow.y + home.y]
  const [mx, my] = [x + (W / 2) * col, y + (TALL / 2) * col]
  const top = windows.find(([l, t, r, b]) => mx > l && mx < r && my > t && my < b)
  if (!top || Math.abs(top[0] - homeWindow.x) > 24 || Math.abs(top[1] - homeWindow.y) > 24) return null
  return crab.nearest(ux(x), uy(y))
}

function goHome() {
  const to = target()
  if (!to) return false
  const style = crab.isOnGround ? ['tramp', 'rocket', 'jet', 'tramp', 'rocket'][Math.floor(Math.random() * 5)] : 'jet'
  flown = []
  crab.flyTo(to.x, to.y, style, () => landed(style))
  return true
}

/** Another one came out: this one is on its way at once. With no home to be seen, off the top of the screen. */
function callHome() {
  if (crab.flight || dock) return
  if (crab.isHeld) crab.release()
  if (goHome()) return
  isLeaving = true
  crab.flyTo(crab.x, uy(from.y) - 30, 'rocket', arrive)
}

function landed(style) {
  const drag = evenness(flown)
  const to = target()
  const miss = to ? Math.hypot(to.x - crab.x, to.y - crab.y) : 999
  say({ where: `home by ${style}`, drag: { ...drag, miss: Math.round(miss * col), ...how } })
  // Missed, as the window is gone or running away: on down from there, and another try.
  if (miss > 1) { crab.goOn(style); outFor = -1; isRetrying = true; return }
  crab.isDocked = crab.isOnGround = true
  crab.vx = crab.vy = 0
  crab.squash = style === 'tramp' ? 0.18 : 0 // the others come down softly
  crab.feel('cheer', 1.1, ["i'm back!", 'home!', 'phew'][Math.floor(Math.random() * 3)])
  dock = { t: 0, still: 0, x: crab.x, y: crab.y, isBouncy: style === 'tramp', bounces: 0 }
}
let isRetrying = false

/** At home, for as long as it takes to put everything away. */
function rest() {
  dock.t += 0.004
  const to = target()
  if (!to || Math.hypot(to.x - dock.x, to.y - dock.y) > 12) { crab.isDocked = false; dock = null; crab.goOn(''); return } // home is gone
  // Claude's window is being moved: where it is comes in every 0.3 s, so it waits until that has kept still.
  dock.still = Math.hypot(to.x - dock.x, to.y - dock.y) > 0.1 ? 0 : dock.still + 0.004
  dock.x += (to.x - dock.x) * 0.04
  dock.y += (to.y - dock.y) * 0.04
  crab.tick()
  // off the trampoline: two small bounces more
  const [first, second] = [0.34, 0.22]
  const hop = !dock.isBouncy || dock.t >= first + second ? 0 : dock.t < first ? 2.2 * 4 * (dock.t / first) * (1 - dock.t / first) : 0.8 * 4 * ((dock.t - first) / second) * (1 - (dock.t - first) / second)
  if (dock.isBouncy && dock.bounces < 2 && dock.t >= (dock.bounces ? first + second : first)) { dock.bounces++; crab.squash = 0.18 }
  crab.x = dock.x
  crab.y = dock.y - hop
  crab.isOnGround = hop === 0
  const isCalm = !crab.mood && !crab.words && crab.open === 0 && crab.squash === 0 && Math.max(crab.arms, crab.lift, Math.abs(crab.gaze)) < 0.02
  // With the limits nearly used up it never gets calm: then as it is.
  if (dock.t > 1 && dock.still > 0.65 && crab.open === 0 && !crab.pad && (isCalm || dock.t > 2.5)) arrive()
}

function arrive() {
  isOut = false
  if (home && map && ask0.spot && !isLeaving) lastHome = { layout, spot: ask0.spot, x: home.x, y: home.y }
  crab = null
  dock = null
  idleSince = Date.now()
  say({ home: true, n: trip, ...(ask0.spot && !isLeaving ? { at: ask0.spot } : {}) })
  // It stands there until the one in the chat is seen, so it never blinks; a chat that is not on the screen does not say.
  hiding = setTimeout(hide, 700)
}

function hide() {
  isDrawn = false
  tell('H')
}

// Every open chat has a crab, but only one is out at a time: the last one out sends the one before it home.
const turn = path.join(os.homedir(), '.claude', 'pacemark', 'crab-out.txt')
let hasTurn = false
/** Not waited for: it happens in the middle of a move. */
function takeTurn() {
  hasTurn = false
  fs.promises.mkdir(path.dirname(turn), { recursive: true }).then(() => fs.promises.writeFile(turn, String(process.pid))).then(() => { hasTurn = true }, () => {})
}
setInterval(() => {
  if (!isOut || !hasTurn) return
  try { if (fs.readFileSync(turn, 'utf8') !== String(process.pid)) { hasTurn = false; callHome() } } catch {}
}, 300)

/** Let go: also when that happened before this window took over. */
function letGo() {
  const wasDragged = crab.isDragged
  const drag = evenness(crab.film)
  if (drag) say({ drag: { ...drag, ...how } })
  crab.release()
  // Let go over the chat, above the message box say: it hangs there on its jetpack before it goes on down.
  if (wasDragged && !crab.wasThrown && isOverHome()) { crab.plan = 'jet'; crab.gearIn = 0; crab.vy = 7; crab.hover = 2.6 }
}

function step() {
  if (crab.isHeld && !mouse.isDown) letGo()
  if (dock && !crab.isDocked) dock = null // picked up again
  if (crab.isHeld) isRetrying = false
  if (dock) { rest(); return Boolean(crab) }
  const wasInAir = !crab.isOnGround
  crab.tick()
  if (!crab) return false // it just got home
  if (crab.isHeld || crab.flight) outFor = 0
  else if (crab.isOnGround && !crab.mood) {
    outFor += 0.004
    // On top of the chat it would be in the way: it goes back soon. Elsewhere it plays for a while.
    if (outFor > (isRetrying ? 0.6 : isOverHome() ? Math.min(2, LOOSE_FOR) : LOOSE_FOR)) {
      isRetrying = false
      if (!goHome()) outFor -= 1 // no home to be seen: it plays on
      if (!crab) return false
    }
  } else if (wasInAir && crab.isOnGround) outFor = 0
}

function draw() {
  const look = { ...crab.look(), turn: 0 }
  const { turn } = crab.view()
  const dots = paint(look)
  // At the edge of the screen it is drawn a little aside, so that all of it shows. The trampoline stays where it stands.
  const reach = bounds(dots, turn)
  const at4 = isLeaving ? crab.view() : crab.fit(reach)
  const pad = mat(crab, at4)
  const angle = ((turn * 90) % 360).toFixed(1)
  const s = DOT * col
  // On whole points of the screen: its parts then keep their places while it moves, instead of trembling.
  const grid = screens.find(q => q.x <= from.x + at4.x * col && from.x + at4.x * col < q.x + q.w)?.scale || 1
  const px = Math.round((from.x + at4.x * col) * grid) / grid
  const py = Math.round((from.y + at4.y * col) * grid) / grid
  const words = look.face === 'asleep' ? 'z'.repeat(look.slow + 1) : crab.words
  // The window is as large as what is in it: anything past its edge would be cut off.
  const place = words ? crab.speech(words.length * 1.15 + 1, at4) : null
  const all = bounds(pad)
  const l = Math.min(reach.left, all.left, -1) * s, t = Math.min(reach.top, all.top, -1) * s
  const r = Math.max(reach.right, all.right, 15) * s, b = Math.max(reach.bottom, all.bottom, 10) * s
  const wx = place ? (place.x - at4.x) * col : 0, wy = place ? (place.y - at4.y) * col : 0
  const long = words.length * 8.5 * (col / 7.2) + 12
  const x = Math.floor(px + Math.min(l, place ? wx - 6 : 0)) - 3, y = Math.floor(py + Math.min(t, place ? wy : 0)) - 3
  const w = Math.ceil(px + Math.max(r, place ? wx + long : 0)) + 3 - x, tall = Math.ceil(py + Math.max(b, place ? wy + 20 * (col / 7.2) : 0)) + 3 - y
  const at = (a, b, c, d, color) => `${(px - x + a * s).toFixed(2)},${(py - y + b * s).toFixed(2)},${(c * s).toFixed(2)},${(d * s).toFixed(2)},${color}`
  const parts = [at(-1, -1, 16, 11, '#pad'), ...pad.map(d => at(...d)), `@${angle},${(px - x + 7 * s).toFixed(1)},${(py - y + 4.5 * s).toFixed(1)}`, ...dots.map(d => at(...d)), '@0,0,0']
  if (place) parts.push(`${(px - x + (place.isLeft ? wx + (words.length * 1.15 + 1) * col : wx)).toFixed(1)},${(py - y + wy).toFixed(1)},${place.isLeft ? 1 : 0},${(12 * col / 7.2).toFixed(1)},#D97757,${Buffer.from(words).toString('base64')}`)
  const frame = `F ${x} ${y} ${w} ${tall}|${parts.join('|')}`
  if (frame === lastFrame) return
  lastFrame = frame
  crab.shoot(performance.now())
  if (crab.flight && crab.flight.t > crab.flight.wait) flown.push({ t: performance.now(), moved: performance.now() })
  tell(frame)
}

createInterface({ input: window.stdout }).on('line', line => {
  const [kind, ...v] = line.trim().split(' ')
  if (kind === 'r') { const t = Date.now(); if (!ask) warmUp(); say({ ready: true, spent: Date.now() - t }) }
  else if (kind === 'shown') { isDrawn = true; if (isOut) sayShown() }
  else if (kind === 'e') say({ error: v.join(' ') })
  else if (kind === 's') { screens = v.map(s => s.split(',').map(Number)).map(([x, y, w, tall, floor, scale]) => ({ x, y, w, tall, floor, scale })); sync() }
  else if (kind === 'w') { windows = v.map(s => s.split(',').map(Number)); sync() }
  else if (kind === 'h') homeWindow = v.length ? { x: +v[0], y: +v[1] } : null
  else if (kind === 'o' && ask) { letOut(...v.map(Number)); ask = null }
  else if (kind === 'd' && crab) { mouse.isDown = true; crab.flight = null; crab.press(ux(mouse.x), uy(mouse.y)) }
  else if (kind === 'm' && crab && !crab.isHeld) crab.move(ux(mouse.x), uy(mouse.y))
  else if (kind === 'c') {
    mouse = { x: +v[0], y: +v[1], isDown: v[2] === '1' }
    track.push({ t: Date.now(), x: mouse.x, y: mouse.y })
    if (track.length > 1500) track = track.slice(-1000)
    if (crab?.isHeld && mouse.isDown) { crab.move(ux(mouse.x), uy(mouse.y)); crab.stir(performance.now()) }
  } else if (kind === 't' && crab) frame()
})

createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line)
  if (m.state) { state = m.state; sync() }
  if (m.near || m.warm) { idleSince = Date.now(); if (m.near) nearSince = idleSince; claimWarm() }
  if (m.near && !isOut && !ask) tell('watch') // where the mouse goes, while it is over the crab in the chat or holds it
  if (m.way && isOut && homeWindow0) lookAgain(m.way)
  if (m.spot && isOut) {
    ask0.spot = m.spot
    // The chat has another size now: where it is then may be known from before.
    const other = places.at[layoutOf(m.size, ...homeSize)]
    if (other) { map = other.map; better = map.sx; places.zoom = other.zoom ?? places.zoom }
    if (map) home = placeOf(m.spot)
  }
  if (m.seen && !isOut && !ask && isDrawn) { clearTimeout(hiding); hiding = setTimeout(hide, 50) }
  if (m.out && Number.isFinite(m.out.grabX) && Number.isFinite(m.out.grabY)) {
    const n = m.out.n ?? 0
    // Chats from before 1.6.2 ask again at every move of the mouse: once is enough.
    if (!n && (isOut || ask)) return
    // Asked again, as it heard nothing: what it missed is said once more.
    if (n && n === trip) {
      // It may bring more of the way of the hand than the first time.
      const isMore = (m.out.way?.length ?? 0) > seenWay
      // In the hand the chat hears nothing, so it asks on and on; where the chat is it is told again when the hand lets go.
      if (isOut) { if (isDrawn) say({ shown: true }); if (isMore && homeWindow0 && !crab?.isHeld) lookAgain(m.out.way) } else if (ask) { if (isMore) Object.assign(ask, { way: m.out.way, speedX: m.out.speedX, speedY: m.out.speedY }); tell('home') }
      else say({ home: true, n })
      return
    }
    // An old question: by now the hand is somewhere else, so it stays in the chat.
    if (n && Date.now() - m.out.at > LATE) return say({ home: true, n })
    clearTimeout(hiding)
    trip = n
    seenWay = m.out.way?.length ?? 0
    took = { n, since: m.out.since ?? m.out.at, heard: Date.now() }
    const isAsking = ask !== null
    ask = m.out
    if (!isAsking) tell('home')
  }
  if (m.quit) process.exit(0)
}).on('close', () => process.exit(0))
process.on('exit', () => window.kill())

/** Everything runs slower the first time: that is done before it is needed. */
function warmUp() {
  // where the chat is, from a made-up hand
  const [was, z] = [track, places.zoom]
  track = Array.from({ length: 90 }, (_, i) => ({ t: i * 16, x: 900 + i * i * 0.1, y: 900 - i * 7 }))
  const way = track.map(p => [p.t + 14, p.x / 14.3, p.y / 13.1])
  for (let i = 0; i < 6; i++) { const got = pair(way); if (got) misfit(got.pts) }
  findZoom(way)
  track = was
  places.zoom = z
  const c = new Crab()
  c.sync({ isWorking: false, used: 0, isWinter: true, chat: 0, gutter: 0, below: 0, canLeave: false, isAway: false }, 200, 60, [{ x: 0, y: 58, columns: 200, rows: 2, kind: 'interface' }])
  for (let i = 0; i < 200; i++) { c.advance(16); c.fit(bounds(paint(c.look()), i % 3)); c.speech(4, c.view()); mat(c, c.view()) }
}

// The window asks for a picture each time the screen is about to show a new one.
function frame() {
  if (crab.flight && !isLeaving) crab.flight.to = target() ?? crab.flight.to
  crab.advance(pace.step(performance.now()), step)
  if (crab && better && Math.abs(better - col) > 0.004) resize(col + (better - col) * 0.06)
  // Nowhere at all it could not be drawn: back to the chat with it, rather than not to be seen.
  if (crab && !Number.isFinite(crab.x + crab.y)) return arrive()
  if (crab) draw()
}

let idleSince = Date.now()
let nearSince = 0
// Only the chat looked at last keeps a helper that nobody has used: each one takes some memory.
const warm = path.join(os.homedir(), '.claude', 'pacemark', 'crab-warm.txt')
let claimedAt = 0
function claimWarm() {
  if (Date.now() - claimedAt < 2000) return
  claimedAt = Date.now()
  fs.promises.mkdir(path.dirname(warm), { recursive: true }).then(() => fs.promises.writeFile(warm, String(process.pid))).catch(() => {})
}
setInterval(() => {
  if (isOut || ask || crab || Date.now() - nearSince < 30_000 || Date.now() - claimedAt < 4000) return
  fs.promises.readFile(warm, 'utf8').then(id => { if (id && id !== String(process.pid) && !isOut && !ask) process.exit(0) }, () => {})
}, 5000)
setInterval(() => { if (!isOut && Date.now() - idleSince > 300_000) process.exit(0) }, 30_000) // not played with: the next time starts it again
