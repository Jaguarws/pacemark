import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Day, Device } from '../types'
import { DAY_MS, localDay, localTime } from './day'
import { liveKey } from './revive'
import { mend } from './mend'

const PANE = 'usage-grid'
const EVERY_MS = 30 * 60_000
const CHECK_MS = 5 * 60_000
const WEEKS = 26
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LEVELS = ['#2f54a8', '#4169c8', '#5287e6', '#7ba7ec', '#a9c7f5']
// The calendar's measures, in the app's own text cells: across, then down.
const LEFT = 4
const STEP = { least: 1.6, chat: 2.4, most: 2.8 }

const devices = atom({ plugin: 'pacemark', key: 'devices' } as const, [])
/** Every token of this chat, counted from its logs. */
const chatTokens = atom({ plugin: 'pacemark', key: 'chatTokens' } as const, null)
const note = atom({ plugin: 'pacemark', key: 'note' } as const, '')
const sel = atom({ plugin: 'pacemark', key: 'sel' } as const, '')
const pick = atom({ plugin: 'pacemark', key: 'pick' } as const, 'all')

const sum = (d: Day | undefined) => (d ? d[0] + d[1] + d[2] + d[3] : 0)
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const back = (day: string, n: number) => iso(Date.parse(day) - n * DAY_MS)
const short = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}B`
  : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M`
  : n >= 1e3 ? `${Math.round(n / 1e3)}k`
  : `${n}`
const nice = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const full = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const isDay = (s: string) => s.length === 10
const inRange = (day: string, range: string, end: string) =>
  range === '7d' ? day > back(end, 7)
  : range === '30d' ? day > back(end, 30)
  : day.startsWith(range)
const titleOf = (range: string) =>
  range === '' ? 'All time'
  : range === '7d' ? 'Last 7 days'
  : range === '30d' ? 'Last 30 days'
  : isDay(range) ? full(range)
  : new Date(`${range}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const modelName = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id)
  return m ? `${(m[1] as string)[0]?.toUpperCase()}${(m[1] as string).slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}
const money = (n: number) => (n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)
// The period just before the one picked, to compare with. Empty where there is none.
const before = (range: string, days: Record<string, number>, end: string): [string, string] => {
  const between = (from: string, to: string) => Object.entries(days).reduce((t, [d, n]) => (d > from && d <= to ? t + n : t), 0)
  if (isDay(range)) return ['Day before', short(days[back(range, 1)] ?? 0)]
  if (range === '7d' || range === '30d') {
    const n = range === '7d' ? 7 : 30
    const was = between(back(end, 2 * n), back(end, n))
    const change = Math.round((between(back(end, n), end) / Math.max(1, was) - 1) * 100)
    return [`Than the ${n} days before`, was === 0 ? '–' : change >= 1000 ? 'over 10 times' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`]
  }
  const months: Record<string, number> = {}
  for (const [d, n] of Object.entries(days)) months[d.slice(0, 7)] = (months[d.slice(0, 7)] ?? 0) + n
  if (range !== '') return ['Month before', short(months[back(`${range}-01`, 1).slice(0, 7)] ?? 0)]
  const top = Object.entries(months).sort((a, b) => b[1] - a[1])[0]
  return ['Most active month', top ? `${MONTHS[Number(top[0].slice(5)) - 1]} · ${short(top[1])}` : '–']
}
// A chat counts on every day from its first to its last.
const isOpenIn = (key: string, range: string, end: string) => {
  const [from = '', to = ''] = key.split('/')
  return range === '' ? true
    : range === '7d' ? to > back(end, 7)
    : range === '30d' ? to > back(end, 30)
    : from.slice(0, range.length) <= range && to.slice(0, range.length) >= range
}
const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`
}
const labelOf = (platform: string) => (platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'Laptop' : 'Linux')
const reason = (err: unknown) => String((err as Error)?.message ?? err).slice(0, 140)

// A day never shrinks: chat logs get cleaned up, but what they once added up to is kept.
const merge = (a: Record<string, Day>, b: Record<string, Day>) => {
  const out = { ...a }
  for (const [day, n] of Object.entries(b)) if (sum(n) >= sum(out[day])) out[day] = n
  return out
}

// Two copies of one computer's counts: the newer one leads. A computer still on an older version
// sends no models and sessions, so then the last known ones stay.
const join = (a: Device, b: Device): Device => {
  const [older, newer] = a.updatedAt > b.updatedAt ? [b, a] : [a, b]
  return {
    ...newer,
    days: merge(older.days, newer.days),
    models: newer.models ?? older.models,
    sessions: newer.sessions ?? older.sessions,
    spend: newer.spend ?? older.spend,
  }
}

// The files come from a shared folder, so take only what has the right shape.
const isDayName = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const entries = (o: unknown) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o as Record<string, unknown>) : [])

const parse = (text: string): Device | null => {
  try {
    const d = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)?.[1] ?? '') as Record<string, unknown>
    if (typeof d.host !== 'string' || typeof d.label !== 'string' || !isCount(d.updatedAt)) return null
    const days = entries(d.days).filter(([day, n]) => isDayName(day) && Array.isArray(n) && n.length === 4 && n.every(isCount))
    const models = entries(d.models)
      .filter(([day]) => isDayName(day))
      .map(([day, of]) => [day, Object.fromEntries(entries(of).filter(([, n]) => isCount(n)))])
    const sessions = entries(d.sessions).filter(([key, n]) => key.split('/').length === 2 && key.split('/').every(isDayName) && isCount(n))
    const spend = entries(d.spend)
      .filter(([day]) => isDayName(day))
      .map(([day, of]) => [day, Object.fromEntries(entries(of).filter(([, n]) => Array.isArray(n) && n.length >= 1 && n.length <= 3 && n.every(isCount)))])
    return {
      host: d.host.slice(0, 80),
      label: d.label.slice(0, 20),
      updatedAt: d.updatedAt,
      days: Object.fromEntries(days) as Record<string, Day>,
      ...(d.models ? { models: Object.fromEntries(models) } : {}),
      ...(d.spend ? { spend: Object.fromEntries(spend) } : {}),
      ...(d.sessions ? { sessions: Object.fromEntries(sessions) as Record<string, number> } : {}),
    }
  } catch {
    return null
  }
}

const render = (d: Device) => {
  const total = Object.values(d.days).reduce((t, n) => t + sum(n), 0)
  return (
    `# Claude Code usage: ${d.label} (${d.host})\n\n` +
    `Written by the pacemark mod; it overwrites this file. ` +
    `${short(total)} tokens over ${Object.keys(d.days).length} active days, updated ${localTime(d.updatedAt)}.\n\n` +
    `Each day: [fresh input, output, cache read, cache write].\n\n` +
    '```json\n' + JSON.stringify(d) + '\n```\n'
  )
}

// Where computers share their totals. Nothing is shared until the person chooses a place.
type Place = { folder: string; server: string | null }
type Settings = { syncFolder: string; syncServer: string }
let settings: Settings = { syncFolder: '', syncServer: '' }

async function findPlace($: EngineInterface): Promise<Place | null> {
  const typed = await $.store.get('syncFolder').catch(() => undefined) // set with /usage-sync
  if (typed === '') return null
  const wanted = (typeof typed === 'string' ? typed : settings.syncFolder).trim()
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
  const folder = wanted.replace(/^~(?=$|[\\/])/, home).replace(/[\\/]+$/, '')
  if (folder && (await $.fs.exists(folder))) return { folder, server: null }
  // Advanced: a folder in an Obsidian vault on another computer, as "server:folder".
  const [, server, path] = /^([^:]+):(.+)$/.exec(settings.syncServer) ?? []
  if (server && path && typeof typed !== 'string') return { folder: path.replace(/\/+$/, ''), server }
  if (wanted) throw new Error(`the folder ${wanted} was not found`)
  return null
}

async function ask($: EngineInterface, server: string, tool: string, args: Record<string, unknown>) {
  const r = await $.mcp.call(server, tool, args)
  const text = r.content.map(b => ('text' in b && typeof b.text === 'string' ? b.text : '')).join('')
  if (r.isError) throw new Error(text || `${tool} failed`)
  return text
}

// An MCP server connects a little after a session starts, so give it time.
async function waitForServer($: EngineInterface, server: string) {
  for (let tries = 0; ; tries++) {
    try {
      await ask($, server, 'vault_list', {})
      return
    } catch (err) {
      if (tries >= 8) throw err
      await $.clock.sleep(5000)
    }
  }
}

async function listFiles($: EngineInterface, at: Place): Promise<string[]> {
  if (!at.server) return (await $.fs.list(at.folder)).map(f => f.name)
  const cut = at.folder.lastIndexOf('/')
  const above = JSON.parse(await ask($, at.server, 'vault_list', cut < 0 ? {} : { path: at.folder.slice(0, cut) })) as { files: string[] }
  if (!above.files.includes(`${at.folder.slice(cut + 1)}/`)) return []
  return (JSON.parse(await ask($, at.server, 'vault_list', { path: at.folder })) as { files: string[] }).files
}

async function readFile($: EngineInterface, at: Place, name: string) {
  return at.server
    ? (JSON.parse(await ask($, at.server, 'vault_read', { path: `${at.folder}/${name}` })) as { content: string }).content
    : await $.fs.read(`${at.folder}/${name}`)
}

async function writeFile($: EngineInterface, at: Place, name: string, text: string) {
  if (at.server) await ask($, at.server, 'vault_write', { path: `${at.folder}/${name}`, content: text })
  else await $.fs.write(`${at.folder}/${name}`, text)
}

// Desktop apps on a Mac often start without Homebrew on their path, so look there too.
async function count($: EngineInterface): Promise<Device | null> {
  const id = String(await $.session.id())
  for (const node of ['node', '/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    try {
      const r = await $.process.run([node, `${$.plugin.root}/scripts/scan.mjs`, `--chat=${id}`], { timeoutMs: 300_000 })
      if (r.exitCode !== 0) continue
      const s = JSON.parse(r.stdout) as { host: string; platform: string; days: Record<string, Day>; models: Device['models']; sessions: Device['sessions']; spend: Device['spend']; chat?: number }
      if (s.chat) await update($, chatTokens, () => s.chat as number)
      return { host: s.host, label: labelOf(s.platform), updatedAt: await $.clock.now(), days: s.days, models: s.models, sessions: s.sessions, spend: s.spend }
    } catch {}
  }
  return null
}

async function show($: EngineInterface, list: Device[], text: string) {
  await update($, devices, () => list)
  await update($, note, () => text)
}

async function sync($: EngineInterface) {
  const problems: string[] = []
  let canKeep = true
  const saved = ((await $.store.get('devices').catch(() => { canKeep = false; return undefined })) as Device[] | undefined) ?? await read($, devices)
  const byHost = new Map(saved.map(d => [d.host, d]))

  const mine = await count($)
  if (mine) byHost.set(mine.host, { ...mine, days: merge(byHost.get(mine.host)?.days ?? {}, mine.days) })
  else problems.push('This computer was not counted: the calendar needs Node.js.')

  const sorted = () => [...byHost.values()].sort((a, b) => a.label.localeCompare(b.label) || a.host.localeCompare(b.host))
  await show($, sorted(), problems.join(' '))

  let isSynced = false
  try {
    const at = await findPlace($)
    if (at) {
      if (at.server) await waitForServer($, at.server)
      for (const name of (await listFiles($, at)).filter(f => f.endsWith('.md'))) {
        const d = parse(await readFile($, at, name))
        if (!d) continue
        const had = byHost.get(d.host)
        byHost.set(d.host, had ? join(had, d) : d)
      }
      // Nothing kept could be read, so neither whether sharing was switched off: then only look.
      if (mine && canKeep) {
        const full = byHost.get(mine.host) as Device
        await writeFile($, at, `Claude usage - ${full.label} - ${full.host.replace(/[^\w-]+/g, '-')}.md`, render(full))
      }
    } else if (mine) {
      // Not sharing: other computers seen before are not part of the picture any more.
      for (const host of [...byHost.keys()]) if (host !== mine.host) byHost.delete(host)
    }
    isSynced = true
  } catch (err) {
    problems.push(`Other computers not updated: ${reason(err)}`)
  }

  const list = sorted()
  await $.store.set('devices', list).catch(() => {})
  await show($, list, problems.join(' '))
  return isSynced
}

// Counts this computer again after a reply, so the bar and the calendar always agree. Shares nothing: that is sync's job.
let recountedAt = 0
export async function recount($: EngineInterface, minAge: number) {
  const now = await $.clock.now()
  if (now - recountedAt < minAge) return
  recountedAt = now
  const mine = await count($)
  if (!mine) return
  for (let i = 0; i < 4; i++) {
    const held = await $.store.get('devices', { isVersioned: true }).catch(() => null)
    if (!held) {
      // Nothing can be kept just now: at least what is on the screen is right.
      await update($, devices, all => [...all.filter(d => d.host !== mine.host), { ...mine, days: merge(all.find(d => d.host === mine.host)?.days ?? {}, mine.days) }]
        .sort((a, b) => a.label.localeCompare(b.label) || a.host.localeCompare(b.host)))
      return
    }
    const list = (held.value as Device[] | undefined) ?? []
    const had = list.find(d => d.host === mine.host)
    const next = [...list.filter(d => d.host !== mine.host), { ...mine, days: merge(had?.days ?? {}, mine.days) }]
      .sort((a, b) => a.label.localeCompare(b.label) || a.host.localeCompare(b.host))
    if (!(await $.store.set('devices', next, { ifVersion: held.version })).isSet) continue
    await update($, devices, () => next)
    return
  }
}

async function load($: EngineInterface) {
  const saved = (await $.store.get('devices')) as Device[] | undefined
  if (saved) await update($, devices, () => saved)
}

// Many chats run at once; whichever claims the turn first syncs, the others read its result.
let countedAt = -Infinity
async function syncIfDue($: EngineInterface, minAge: number) {
  const now = await $.clock.now()
  let isMine = false
  try {
    const held = await $.store.get('claimedAt', { isVersioned: true })
    const isDue = now - Number(held.value ?? 0) >= minAge
    isMine = isDue && (await $.store.set('claimedAt', now, { ifVersion: held.version })).isSet
  } catch {
    // Nothing can be kept: then this chat counts for itself.
    if (now - countedAt < Math.max(minAge, 60_000)) return
    countedAt = now
    isMine = true
  }
  if (isMine) {
    try {
      // After a miss, let the next check try again instead of waiting out the half hour.
      if (!(await sync($))) await $.store.set('claimedAt', now - EVERY_MS + CHECK_MS).catch(() => {})
    } catch (err) {
      await update($, note, () => `Could not update: ${reason(err)}`)
    }
    return
  }
  await load($).catch(() => {})
  // Another chat may be counting right now: look again once it should be done.
  $.clock.after(20_000, () => void load($).catch(() => {}))
}

// How strong each day's blue is: five even groups of the days that were used, as /stats does.
const shades = (days: Record<string, number>) => {
  const used = Object.values(days).filter(n => n > 0).sort((a, b) => a - b)
  return (n: number) => LEVELS[Math.min(4, Math.floor((used.filter(u => u < n).length / Math.max(1, used.length)) * 5))] as string
}

const tile = (x: number, y: number, n: number, color: string, isPicked: boolean) =>
  `<rect x="${x}" y="${y}" width="17" height="17" rx="4.5" ${n > 0 ? `fill="${color}"` : 'fill="#808080" fill-opacity=".16"'}${isPicked ? ' stroke="#f0a93b" stroke-width="2.2"' : ''}/>`

// One weekday's row. The size asked for is far too big on purpose: it then shrinks to exactly the room it gets.
const strip = (first: string, weekday: number, weeks: number, end: string, days: Record<string, number>, range: string) => {
  const shade = shades(days)
  let body = ''
  for (let w = 0; w < weeks; w++) {
    const day = back(first, -(w * 7 + weekday))
    if (day > end) break
    const n = days[day] ?? 0
    body += tile(w * 20 + 1.5, 1.5, n, shade(n), range !== '' && inRange(day, range, end))
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${weeks * 160}" height="160" viewBox="0 0 ${weeks * 20} 20">${body}</svg>`
}

const legend = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="13" viewBox="0 0 120 17.4">${['', ...LEVELS]
    .map((c, i) => tile(i * 20 + 1.5, 0.2, i, c, false))
    .join('')}</svg>`

// The whole calendar as one still picture, for apps that cannot draw the live one.
const still = (first: string, weeks: number, end: string, days: Record<string, number>, range: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${weeks * 15}" height="105" viewBox="0 0 ${weeks * 20} 140">${[0, 1, 2, 3, 4, 5, 6]
    .map(d => `<g transform="translate(0 ${d * 20})">${strip(first, d, weeks, end, days, range).replace(/<\/?svg[^>]*>/g, '')}</g>`)
    .join('')}</svg>`

const monthNames = (first: string, weeks: number) => {
  const out: { week: number; month: string }[] = []
  for (let w = 0; w < weeks; w++) {
    const month = back(first, -w * 7).slice(0, 7)
    if (month === out[out.length - 1]?.month) continue
    // A month that ends within two columns has no room for its name.
    if (w === 0 && back(first, -14).slice(0, 7) !== month) continue
    out.push({ week: w, month })
  }
  return out
}

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`
const streaks = (days: Record<string, number>, end: string) => {
  const used = Object.keys(days).filter(d => (days[d] ?? 0) > 0).sort()
  let longest = 0
  let run = 0
  let last = ''
  for (const day of used) {
    run = last !== '' && back(day, 1) === last ? run + 1 : 1
    longest = Math.max(longest, run)
    last = day
  }
  return { longest, current: last >= back(end, 1) ? run : 0 }
}

async function setUp($: EngineInterface) {
  await $.command.register({ name: 'usage-grid', description: 'Calendar of the tokens you used per day' })
  await $.command.register({ name: 'usage-sync', description: 'Add up several computers through a shared folder: /usage-sync <folder>, or off' })
  void syncIfDue($, EVERY_MS).catch(() => {})
  $.clock.every(CHECK_MS, () => void syncIfDue($, EVERY_MS).catch(() => {}))
}

let isSetUp = false
export async function wakeCalendar($: EngineInterface) {
  if (isSetUp) return
  isSetUp = true
  await setUp($)
}

async function view($: EngineInterface, e: any) {
  const elements = $.ui.resolve(e) as any
  const { Box, Button, Text } = elements
  const Client = e.surface === 'desktop' ? elements.Client : null
  const Svg = elements.Svg ?? null
  const all = await read($, devices)
  const problem = await read($, note)
  const chosen = await read($, pick)
  const range = await read($, sel)
  const now = await $.clock.now()
  if (all.length === 0) return <Text dimColor>{problem || 'Counting your tokens. The first time takes about a minute.'}</Text>

  const nameOf = (d: Device) => (all.filter(o => o.label === d.label).length > 1 ? `${d.label} (${d.host})` : d.label)
  const active = all.some(d => d.host === chosen) ? chosen : 'all'
  const shown = active === 'all' ? all : all.filter(d => d.host === active)
  const days: Record<string, number> = {}
  for (const d of shown) for (const [day, n] of Object.entries(d.days)) days[day] = (days[day] ?? 0) + sum(n)

  const end = localDay(now)
  const parts: Day = [0, 0, 0, 0]
  const perDevice = shown.map(d => {
    let t = 0
    for (const [day, n] of Object.entries(d.days)) {
      if (!inRange(day, range, end)) continue
      t += sum(n)
      n.forEach((v, i) => { parts[i] = (parts[i] ?? 0) + v })
    }
    return { name: nameOf(d), total: t, updatedAt: d.updatedAt }
  })
  const picked = sum(parts)
  const inside = Object.entries(days).filter(([day, n]) => n > 0 && inRange(day, range, end))
  const busiest = [...inside].sort((a, b) => b[1] - a[1])[0]
  const top = Object.entries(days).sort((a, b) => b[1] - a[1])[0]
  const firstUsed = Object.keys(days).sort()[0] ?? end
  const span =
    range === '7d' ? 7
    : range === '30d' ? 30
    : range === '' ? Math.round((Date.parse(end) - Date.parse(firstUsed)) / DAY_MS) + 1
    : inside.length
  const run = streaks(days, end)
  const models: Record<string, number> = {}
  let chats = 0
  for (const d of shown) {
    for (const [day, of] of Object.entries(d.models ?? {})) {
      if (inRange(day, range, end)) for (const [m, n] of Object.entries(of)) models[m] = (models[m] ?? 0) + n
    }
    for (const [key, n] of Object.entries(d.sessions ?? {})) if (isOpenIn(key, range, end)) chats += n
  }
  const favorite = Object.entries(models).sort((a, b) => b[1] - a[1])[0]?.[0]
  const spent: Record<string, { tokens: number; dollars: number }> = {}
  let dollars = 0
  let isUnpriced = shown.some(d => !d.spend) // some of it has no price: then the cost is "at least"
  for (const d of shown) {
    for (const [day, of] of Object.entries(d.spend ?? {})) {
      if (!inRange(day, range, end)) continue
      for (const [id, [tokens, cost, isLeast]] of Object.entries(of)) {
        const m = (spent[modelName(id)] ??= { tokens: 0, dollars: 0 })
        m.tokens += tokens
        m.dollars += cost ?? 0
        dollars += cost ?? 0
        if (cost === undefined || isLeast) isUnpriced = true
      }
    }
  }
  const byModel = Object.entries(spent).sort((a, b) => b[1].tokens - a[1].tokens)
  const modelTokens = byModel.reduce((t, [, m]) => t + m.tokens, 0)
  const rest = byModel.slice(3).reduce((t, [, m]) => ({ tokens: t.tokens + m.tokens, dollars: t.dollars + m.dollars }), { tokens: 0, dollars: 0 })
  const listed = rest.tokens > 0 ? [...byModel.slice(0, 3), ['Others', rest] as (typeof byModel)[number]] : byModel
  const [beforeName, beforeValue] = before(range, days, end)
  // A computer still on an older version has not counted its chats yet.
  const isPartial = shown.some(d => !d.sessions)

  const cols = Number(e.props?.bodyColumns ?? 0)
  // The side panel says how wide it is, so there the calendar grows and shrinks to fill it.
  const fit = cols > 0 ? (cols * 0.95 - LEFT) / WEEKS : STEP.chat
  const stepX = Math.round(Math.max(STEP.least, Math.min(STEP.most, fit)) * 100) / 100
  const isNarrow = stepX < 2.4
  const stepY = stepX * 0.41
  const weeks = Math.max(10, Math.min(WEEKS, cols > 0 ? Math.floor((cols * 0.95 - LEFT) / stepX + 0.05) : WEEKS))
  const first = back(end, new Date(end).getUTCDay() + (weeks - 1) * 7)
  const boardKey = await liveKey($, 'board')
  const perDay: Record<string, number[]> = {}
  for (const day of Object.keys(days)) if (day >= first) perDay[day] = shown.map(d => sum(d.days[day]))
  const width = LEFT + weeks * stepX
  const height = 7 * stepY + 1.3
  const go = (to: string) => update($, sel, was => (was === to ? '' : to))

  const line = <Box height={0.05} width="100%" backgroundColor="#80808050" />
  const row = (left: string, right: string, isStrong = true) => (
    <Box flexDirection="column" width="100%">
      <Box flexDirection="row" justifyContent="space-between" width="100%" paddingY={0.08}>
        <Text dimColor>{left}</Text>
        <Text dimColor={!isStrong} tabular>{right}</Text>
      </Box>
      {line}
    </Box>
  )
  // The same with the line under it filled up to its share of the whole.
  const shareRow = (left: string, right: string, part: number, whole: number) => {
    const share = whole > 0 ? Math.round((part / whole) * 100) : 0
    return (
      <Box flexDirection="column" width="100%">
        <Box flexDirection="row" justifyContent="space-between" width="100%" paddingY={0.08}>
          <Text dimColor>{left}</Text>
          <Text tabular>{right}</Text>
        </Box>
        <Box flexDirection="row" height={0.16} width="100%" backgroundColor="#80808038">
          {share > 0 && <Box height={0.16} width={`${share}%`} backgroundColor={LEVELS[2]} />}
        </Box>
      </Box>
    )
  }
  const choice = (key: string, name: string, isOn: boolean, onPress: () => unknown) => (
    <Button key={key} label={isOn ? `\u25cf ${name}` : name} onPress={onPress} />
  )

  // One block, exactly as wide as its widest part. That is the calendar, whose size is fixed, so nothing
  // stretches with the window. Keep every other line narrower than the calendar.
  return (
    <Box flexDirection="row" width="100%">
    <Box flexDirection="column" rowGap={0.6}>
      <Box flexDirection={isNarrow ? 'column' : 'row'} justifyContent="space-between" rowGap={0.5} columnGap={2} width="100%">
        <Box flexDirection="row" columnGap={0.7}>
          {(all.length > 1 ? [{ host: 'all', name: 'All' }, ...all.map(d => ({ host: d.host, name: nameOf(d) }))] : []).map(o =>
            choice(`pick-${o.host}`, o.name, active === o.host, () => update($, pick, () => o.host)),
          )}
        </Box>
        <Box flexDirection="row" columnGap={0.7}>
          {choice('go-all', 'All time', range === '', () => update($, sel, () => ''))}
          {choice('go-30', '30d', range === '30d', () => go('30d'))}
          {choice('go-7', '7d', range === '7d', () => go('7d'))}
          {choice('go-today', 'Today', range === end, () => go(end))}
          {top && top[0] !== end && choice('go-top', 'Busiest', range === top[0], () => go(top[0]))}
        </Box>
      </Box>
      {Client && Svg ? (
        <Box mono width={width} height={height}>
          {[['Mon', 1], ['Wed', 3], ['Fri', 5]].map(([name, d]) => (
            <Box position="absolute" left={0} top={Number(d) * stepY - 0.06}><Text dimColor>{String(name)}</Text></Box>
          ))}
          {[0, 1, 2, 3, 4, 5, 6].map(d => (
            <Box position="absolute" left={LEFT} top={d * stepY} width={weeks * stepX} alignItems="flex-start">
              <Svg source={strip(first, d, weeks, end, days, range)} alt={d === 0 ? `Tokens per day for the last ${weeks} weeks` : ''} />
            </Box>
          ))}
          {monthNames(first, weeks).map(m => (
            <Box position="absolute" left={LEFT + m.week * stepX} top={7 * stepY + 0.2}>
              <Text dimColor={range !== m.month}>{MONTHS[Number(m.month.slice(5)) - 1]}</Text>
            </Box>
          ))}
          <Box position="absolute" left={0} top={0} width={width} height={height}>
            {boardKey && <Client
              key={boardKey} module="./board.tsx" width={width} height={height}
              props={{ first, end, weeks, left: LEFT, stepX, stepY, names: shown.map(nameOf), days: perDay, sel: range }}
            />}
          </Box>
        </Box>
      ) : Svg ? (
        <Svg source={still(first, weeks, end, days, range)} alt={`Tokens per day for the last ${weeks} weeks`} />
      ) : null}
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" width="100%">
        <Text weight="semibold">{titleOf(range)}</Text>
        {!isDay(range) && Svg && (
          <Box flexDirection="row" alignItems="center" columnGap={1}>
            <Text dimColor>0</Text>
            <Svg source={legend()} alt="Less to more" width={90} height={13} />
            <Text dimColor>{short(top?.[1] ?? 0)}</Text>
          </Box>
        )}
        {isDay(range) && (
          <Box flexDirection="row" columnGap={0.7}>
            <Button key="prev-day" label={'\u2039'} onPress={() => update($, sel, () => back(range, 1))} />
            {range < end && <Button key="next-day" label={'\u203a'} onPress={() => update($, sel, () => back(range, -1))} />}
          </Box>
        )}
      </Box>
      <Box flexDirection={isNarrow ? 'column' : 'row'} columnGap={4} width="100%">
        <Box flexDirection="column" flexGrow={1} width={isNarrow ? '100%' : '45%'}>
          {row('Total tokens', short(picked))}
          {row('Cost at API prices', dollars > 0 ? `${money(dollars)}${isUnpriced ? '+' : ''}` : '–')}
          {row('Favorite model', favorite ? modelName(favorite) : '–')}
          {row('Sessions', chats ? `${chats}${isPartial ? '+' : ''}` : '–')}
        </Box>
        <Box flexDirection="column" flexGrow={1} width={isNarrow ? '100%' : '45%'}>
          {isDay(range)
            ? row('Share of all time', `${((picked / Math.max(1, Object.values(days).reduce((a, b) => a + b, 0))) * 100).toFixed(1)}%`)
            : row('Active days', `${inside.length}/${span}`)}
          {!isDay(range) && row('Most active day', busiest ? `${nice(busiest[0])} · ${short(busiest[1])}` : 'None')}
          {row('Streak now · longest', `${run.current} · ${plural(run.longest)}`)}
          {row(beforeName, beforeValue)}
        </Box>
      </Box>

      <Box flexDirection={isNarrow ? 'column' : 'row'} rowGap={0.6} columnGap={4} width="100%">
        <Box flexDirection="column" flexGrow={1} width={isNarrow ? '100%' : '45%'}>
          {perDevice.map(d => shareRow(`${d.name} · ${ago(now - d.updatedAt)}`, short(d.total), d.total, picked))}
          {row('Input · output', `${short(parts[0])} · ${short(parts[1])}`)}
          {row('Cache (chat re-read)', short(parts[2] + parts[3]))}
        </Box>
        <Box flexDirection="column" flexGrow={1} width={isNarrow ? '100%' : '45%'}>
          {listed.map(([name, m]) => shareRow(name, `${m.dollars > 0 ? `${money(m.dollars)} · ` : ''}${short(m.tokens)}`, m.tokens, modelTokens))}
        </Box>
      </Box>
      {problem !== '' && <Text color="warning" wrap="truncate-end">{problem.slice(0, 70)}</Text>}
    </Box>
    </Box>
  )
}

// Declared as a function so the bar's button, in another file, may call it.
export async function openCalendar($: EngineInterface) {
  // First it opens: whatever is wrong with the numbers, the button does something.
  await $.ui.open({ id: PANE, title: 'Token usage' })
  await mend($)
  await load($).catch(() => {})
  void syncIfDue($, 60_000).catch(() => {})
}

// /usage-sync <folder> | off | nothing, to see what is set
async function setSync($: EngineInterface, args: string) {
  const to = args.trim().replace(/^(["'])(.*)\1$/, '$2')
  if (to === '') {
    const at = await findPlace($).catch(err => reason(err))
    if (typeof at === 'string') return `Sharing is on, but ${at}.`
    return at ? `Sharing totals through ${at.server ? `${at.server}: ` : ''}${at.folder}` : 'Counting this computer only. To add others, type /usage-sync and a folder they all share.'
  }
  if (/^off$/i.test(to)) {
    await $.store.set('syncFolder', '')
    void syncIfDue($, 0)
    return 'Now counting this computer only. Files already in the shared folder were left there.'
  }
  const before = await $.store.get('syncFolder')
  await $.store.set('syncFolder', to)
  try {
    await findPlace($)
  } catch (err) {
    if (before === undefined) await $.store.delete('syncFolder')
    else await $.store.set('syncFolder', before)
    return `Not changed: ${reason(err)}. Make the folder first, then try again.`
  }
  void syncIfDue($, 0)
  return `Sharing totals through ${to}. Do the same on your other computers.`
}

export const addCalendar = (on: On, chosen: Settings) => {
  settings = chosen
  on('command.run', { command: 'usage-grid' }, async $ => {
    await mend($)
    await load($).catch(() => {})
    void syncIfDue($, 60_000).catch(() => {})
    const all = await read($, devices)
    const total = all.reduce((t, d) => t + Object.values(d.days).reduce((a, n) => a + sum(n), 0), 0)
    // Shown as plain text where the calendar itself cannot be drawn; never sent to Claude.
    return { text: `Claude Code usage: ${short(total)} tokens on ${all.map(d => d.label).join(' and ') || 'this computer'}.`, isTextDisplayOnly: true }
  })

  on('command.run', { command: 'usage-sync' }, async ($, e) => ({ text: await setSync($, e.args ?? ''), isTextDisplayOnly: true }))

  // A chat older than the mod has no such command, so there the line would go to Claude and cost tokens.
  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.text.trim() !== '/usage-grid') return next(e)
    await openCalendar($)
    await wakeCalendar($)
    return { drop: 'Opened the usage calendar.' }
  })

  on('ui.message', { element: /^board(#|$)/ }, async ($, e) => {
    const next = (e.data as { sel?: unknown } | null)?.sel
    if (typeof next === 'string') await update($, sel, () => next)
    return {}
  })

  // In the chat, where /stats shows; the side panel draws the same thing.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) =>
    e.props.command !== 'usage-grid' || e.surface === 'terminal' || e.props.isErrored ? next(e) : view($, e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => view($, e))
}
