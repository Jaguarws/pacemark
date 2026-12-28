import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, TurnUsage } from 'claude-code'

import type { Device, Glance, Limit, Tally } from '../types'
import { openCalendar } from './calendar'
import { DAY_MS, localDay } from './day'

const ZERO: Tally = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 }

const glance = atom({ plugin: 'pacemark', key: 'glance' } as const, null)
const session = atom({ plugin: 'pacemark', key: 'session' } as const, ZERO)
// Filled by the calendar's counting; declared here too, as a value cannot be shared between files.
const devices = atom({ plugin: 'pacemark', key: 'devices' } as const, [])
const chatTokens = atom({ plugin: 'pacemark', key: 'chatTokens' } as const, null)
const warned = atom({ plugin: 'pacemark', key: 'warned' } as const, [])

const REFRESH_MS = 60_000
const WARN_AT = [95, 80]
const KEEP_DAYS = 14
const BAR = { least: 18, most: 96 } // px
const COL_PX = 6.9 // one column of the band

const NAMES: Record<string, string> = { five_hour: '5h', seven_day: 'Week', spend_limit: 'Spend' }
const name = (kind: string) => {
  const model = /^seven_day_(\w)(\w*)$/.exec(kind)
  return NAMES[kind] ?? (model ? `Week ${model[1]?.toUpperCase()}${model[2]?.replace(/_/g, ' ')}` : kind.replace(/_/g, ' '))
}
const windowOf = (kind: string) => (kind === 'five_hour' ? 5 * 3_600_000 : kind.startsWith('seven_day') ? 7 * DAY_MS : 0)

/** How much of a limit's time has gone, 0 to 1. */
const goneOf = (l: Limit, now: number): number | null => {
  const whole = windowOf(l.kind)
  const left = l.resetsAt ? Date.parse(l.resetsAt) - now : NaN
  return whole && left > 0 && left <= whole ? 1 - left / whole : null
}

const tone = (p: number) => (p >= 95 ? 'error' : p >= 80 ? 'warning' : undefined)

const dayKey = (now: number) => `day:${localDay(now)}`
const total = (t: Tally) => t.input + t.output + t.cacheRead + t.cacheWrite

const short = (n: number) =>
  n >= 1e9 ? `${+(n / 1e9).toFixed(2)}B`
  : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M`
  : n >= 1e3 ? `${Math.round(n / 1e3)}k`
  : `${n}`

const until = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000))
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}

// A thin rounded track; drawn as an image, so the track is translucent to read on light and dark.
const bar = (percent: number, gone: number | null, BAR_PX: number) => {
  // Colour follows usage: green when low, yellow at about half, then orange and red.
  const p = Math.min(Math.max(percent, 0), 100) / 100
  const fill = `hsl(${Math.round((135 * (1 - p + (1 - p) ** 1.5)) / 2)}, 70%, ${Math.round(48 + 4 * Math.sin(Math.PI * p))}%)`
  const w = Math.round((Math.min(percent, 100) / 100) * BAR_PX)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BAR_PX}" height="10" viewBox="0 0 ${BAR_PX} 10">` +
    `<rect y="2" width="${BAR_PX}" height="6" rx="3" fill="#888" fill-opacity="0.25"/>` +
    (w > 0 ? `<rect y="2" width="${Math.max(w, 6)}" height="6" rx="3" fill="${fill}"/>` : '') +
    // The mark is where the time has got to: colour past it means faster than the limit allows.
    (gone === null ? '' : `<rect x="${(gone * (BAR_PX - 2)).toFixed(1)}" width="2" height="10" rx="1" fill="#b5b5b5"/>`) +
    `</svg>`
  )
}

const asTally = (v: unknown): Tally => {
  const t = v as Partial<Tally> | undefined
  return {
    input: Number(t?.input ?? 0),
    output: Number(t?.output ?? 0),
    cacheRead: Number(t?.cacheRead ?? 0),
    cacheWrite: Number(t?.cacheWrite ?? 0),
    turns: Number(t?.turns ?? 0),
  }
}

const plus = (t: Tally, u: TurnUsage, isMainTurn: boolean): Tally => ({
  input: t.input + u.input_tokens,
  output: t.output + u.output_tokens,
  cacheRead: t.cacheRead + u.cache_read_input_tokens,
  cacheWrite: t.cacheWrite + u.cache_creation_input_tokens,
  turns: t.turns + (isMainTurn ? 1 : 0),
})

// Several sessions write the same day at once, so add with compare-and-set.
async function addToDay($: EngineInterface, key: string, u: TurnUsage, isMainTurn: boolean) {
  for (let i = 0; i < 6; i++) {
    const held = await $.store.get(key, { isVersioned: true })
    const { isSet } = await $.store.set(key, plus(asTally(held.value), u, isMainTurn), { ifVersion: held.version })
    if (isSet) return
  }
}

async function prune($: EngineInterface, now: number) {
  const oldest = dayKey(now - KEEP_DAYS * DAY_MS)
  for (const key of await $.store.keys()) {
    if (key.startsWith('day:') && key < oldest) await $.store.delete(key)
    if (key.startsWith('diag:') && Number(((await $.store.get(key)) as { at?: number } | undefined)?.at ?? 0) < now - 2 * DAY_MS) await $.store.delete(key)
  }
}

async function warn($: EngineInterface, limits: Limit[], now: number) {
  const seen = await read($, warned)
  const fresh: string[] = []
  for (const l of limits) {
    const at = WARN_AT.find(t => l.percent >= t)
    const key = `${l.kind}@${at}@${l.resetsAt}`
    if (at === undefined || seen.includes(key)) continue
    fresh.push(key)
    const resets = l.resetsAt ? ` · resets in ${until(l.resetsAt, now)}` : ''
    $.ui.toast(`${name(l.kind)} limit at ${l.percent}%${resets}`, { timeoutMs: 8000 })
  }
  if (fresh.length > 0) await update($, warned, s => [...s, ...fresh].slice(-50))
}

// One small record per session, so a band that does not show can be diagnosed from the store.
async function note($: EngineInterface, patch: Record<string, unknown>) {
  try {
    const key = `diag:${await $.session.id()}`
    const held = ((await $.store.get(key)) ?? {}) as Record<string, unknown>
    if (Object.keys(patch).every(k => JSON.stringify(held[k]) === JSON.stringify(patch[k]))) return
    await $.store.set(key, { ...held, ...patch, at: await $.clock.now() })
  } catch {}
}

const problem = (where: string, err: unknown) => ({ error: `${where}: ${String((err as Error)?.message ?? err).slice(0, 300)}` })

// Reads only, so it is safe while drawing (writing $.state there is refused).
async function snapshot($: EngineInterface): Promise<Glance> {
  const [usage, now] = await Promise.all([$.session.usage(), $.clock.now()])
  return {
    at: now,
    startedAt: usage.startedAt,
    limits: usage.rateLimits.map(r => ({ kind: r.kind, percent: r.percentUsed, resetsAt: r.resetsAt ?? null })),
    contextPercent: usage.context.percent ?? null,
    costUsd: usage.cost?.usd ?? null,
    today: asTally(await $.store.get(dayKey(now)).catch(() => undefined)),
  }
}

async function refresh($: EngineInterface) {
  try {
    const g = await snapshot($)
    await update($, glance, () => g)
    await warn($, g.limits, g.at)
  } catch (err) {
    await note($, problem('refresh', err))
  }
}

const breakdown = (label: string, t: Tally) =>
  `${label}: ${short(total(t))} tokens` +
  ` (output ${short(t.output)}, fresh input ${short(t.input)}, cache write ${short(t.cacheWrite)}, cache read ${short(t.cacheRead)})` +
  (t.turns ? ` over ${t.turns} turn${t.turns === 1 ? '' : 's'}` : '')

// A tiny calendar grid, in the same blues as the calendar it opens.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="14" viewBox="0 0 16 14">${['#2f62bd', '#7fb0f5', '#3f82ea', '#c3dbfc', '#3f82ea', '#2f62bd']
  .map((c, i) => `<rect x="${(i % 3) * 5.5}" y="${1 + Math.floor(i / 3) * 6.5}" width="4.5" height="5.5" rx="1.2" fill="${c}"/>`)
  .join('')}</svg>`

// From the logs, like the calendar: every chat, on every computer added up. The bar's own count only knows the
// replies it saw, so it is used just where the logs cannot be read.
const onDay = (d: Device, day: string) => (d.days[day] ?? [0, 0, 0, 0]).reduce((a, n) => a + n, 0)
const allOn = (list: Device[], day: string) => list.reduce((t, d) => t + onDay(d, day), 0)

async function draw($: EngineInterface, e: any, hasCalendar: boolean) {
  // Never wait for a refresh to have run: a session can be drawn before one has.
  const g: Glance =
    (await read($, glance)) ??
    (await snapshot($).catch(() => ({ at: 0, startedAt: 0, limits: [], contextPercent: null, costUsd: null, today: ZERO })))
  const seen = total(await read($, session))
  const list = hasCalendar ? await read($, devices) : []
  const inChat = Math.max(seen, (hasCalendar && (await read($, chatTokens))) || 0)
  const { Box, Button, Svg, Text } = $.ui.resolve(e)

  // One line that always fits: take the fullest version whose words leave room for the bars, then let the
  // bars take up what is left. The least important words go first as the box gets narrower.
  const cols = Number(e.props?.bodyColumns ?? 80)
  const today = `${short(list.length > 0 && g.at ? allOn(list, dayKey(g.at).slice(4)) : total(g.today))} today`
  const versions = [
    { tokens: `${short(inChat)} chat · ${today}`, hasResets: true },
    { tokens: today, hasResets: true },
    { tokens: '', hasResets: true },
    { tokens: '', hasResets: false },
  ]
  const resetOf = (l: Limit) => (l.resetsAt ? ` · ${until(l.resetsAt, g.at)}` : '')
  const spare = (v: (typeof versions)[number]) => {
    const words = g.limits.reduce((t, l) => t + `${name(l.kind)}  ${Math.round(l.percent)}%${v.hasResets ? resetOf(l) : ''}`.length, 0) + v.tokens.length
    return (cols - words * 1.06 - g.limits.length * 2.5 - (v.tokens ? 2 : 0) - (hasCalendar ? 4 : 0)) * COL_PX
  }
  const count = Math.max(1, g.limits.length)
  const { tokens, hasResets } = versions.find(v => spare(v) >= count * (v.tokens ? 34 : BAR.least)) ?? versions[3]!
  const barPx = Math.round(Math.max(BAR.least, Math.min(BAR.most, spare({ tokens, hasResets }) / count)))

  const meter = (l: Limit) => {
    const gone = goneOf(l, g.at)
    return (
    <Box flexDirection="row" alignItems="center" flexShrink={0}>
      <Text dimColor wrap="truncate">{`${name(l.kind)} `}</Text>
      {Svg ? (
        <Svg source={bar(l.percent, gone, barPx)} alt={`${name(l.kind)} ${l.percent}% used${gone === null ? '' : `, ${Math.round(gone * 100)}% of the time gone`}`} width={barPx} height={10} />
      ) : (
        <Text color={tone(l.percent)}>{'█'.repeat(Math.round(l.percent / 10)) + '░'.repeat(10 - Math.round(Math.min(l.percent, 100) / 10))}</Text>
      )}
      <Text color={tone(l.percent)} wrap="truncate">{` ${Math.round(l.percent)}%`}</Text>
      {hasResets && l.resetsAt && <Text dimColor wrap="truncate">{resetOf(l)}</Text>}
    </Box>
    )
  }

  return (
    <Box flexDirection="row" alignItems="center" width="100%">
      {g.limits.length === 0 ? (
        <Text dimColor wrap="truncate">limits show after the first reply</Text>
      ) : (
        g.limits.map((l, i) => (
          <Box flexDirection="row" flexShrink={0} marginLeft={i === 0 ? 0 : 2}>
            {meter(l)}
          </Box>
        ))
      )}
      <Box flexGrow={1} />
      {tokens !== '' && (
        <Box flexShrink={0} marginLeft={2}>
          <Text dimColor wrap="truncate">{tokens}</Text>
        </Box>
      )}
      {hasCalendar && (
        <Box flexShrink={0} marginLeft={1}>
          <Button key="calendar" plain label="Open the usage calendar" onPress={() => openCalendar($)}>
            <Box>{Svg ? <Svg source={ICON} alt="Usage calendar" width={16} height={14} /> : <Text>Calendar</Text>}</Box>
          </Button>
        </Box>
      )}
    </Box>
  )
}

async function setUp($: EngineInterface) {
  await $.command.register({ name: 'tokens', description: 'Token usage: this chat, today and the last 7 days' })
  void prune($, await $.clock.now()).catch(() => {})
  $.clock.every(REFRESH_MS, () => void refresh($))
}

let isSetUp = false
export async function wakeBar($: EngineInterface) {
  if (!isSetUp) {
    isSetUp = true
    await setUp($)
  }
  await refresh($)
}

export async function addTurn($: EngineInterface, usage: TurnUsage, isMainTurn: boolean) {
  await update($, session, t => plus(t, usage, isMainTurn))
  await addToDay($, dayKey(await $.clock.now()), usage, isMainTurn).catch(() => {}) // the calendar counts from the logs anyway
}

export const addBar = (on: On, hasCalendar: boolean) => {
  on('command.run', { command: 'tokens' }, async $ => {
    const now = await $.clock.now()
    const chat = await read($, session)
    const list = hasCalendar ? await read($, devices) : []
    if (list.length > 0) {
      const last = Array.from({ length: 7 }, (_, i) => dayKey(now - i * DAY_MS).slice(4))
      const each = list.length > 1 ? ` (${list.map(d => `${d.label} ${short(onDay(d, last[0]!))}`).join(', ')})` : ''
      return {
        text: [
          `This chat: ${short(Math.max(total(chat), (await read($, chatTokens)) ?? 0))} tokens`,
          `Today: ${short(allOn(list, last[0]!))} tokens${each}`,
          `Last 7 days: ${short(last.reduce((t, d) => t + allOn(list, d), 0))} tokens`,
          ...last.map(d => `  ${d}  ${short(allOn(list, d))}`),
        ].join('\n'),
      }
    }
    const lines = [breakdown('This chat', chat), breakdown('Today', asTally(await $.store.get(dayKey(now))))]
    let week = ZERO
    const days: string[] = []
    for (let i = 0; i < 7; i++) {
      const key = dayKey(now - i * DAY_MS)
      const t = asTally(await $.store.get(key))
      week = { input: week.input + t.input, output: week.output + t.output, cacheRead: week.cacheRead + t.cacheRead, cacheWrite: week.cacheWrite + t.cacheWrite, turns: week.turns + t.turns }
      days.push(`  ${key.slice(4)}  ${short(total(t))}`)
    }
    lines.push(breakdown('Last 7 days', week), ...days)
    lines.push('Counted since pacemark was installed, from every session on this computer. Cache reads are re-sent context, so long chats grow fast.')
    return { text: lines.join('\n') }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Draw everywhere but the terminal (which has its own status line).
    if (e.surface === 'terminal' || e.props?.hasSurvey) return next(e)
    void note($, { surface: e.surface, isCollapsed: Boolean(e.props?.isCollapsed) })
    try {
      return await draw($, e, hasCalendar)
    } catch (err) {
      await note($, problem(`render on ${String(e.surface)}`, err))
      return next(e)
    }
  })
}
