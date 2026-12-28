import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import { liveKey, nameOfKey } from './revive'

// The bar keeps this up to date; declared here too, as a value cannot be shared between files.
const glance = atom({ plugin: 'pacemark', key: 'glance' } as const, null)
const isCrabOut = atom({ plugin: 'pacemark', key: 'isCrabOut' } as const, true)
/** It has left the chat and is somewhere else on the screen. */
const isAway = atom({ plugin: 'pacemark', key: 'isAway' } as const, false)
/** The last trip that ended or came to nothing: the crab in the chat that asked for it shows again. */
const back = atom({ plugin: 'pacemark', key: 'back' } as const, 0)
/** where on its layer the one outside stood when it got home */
const stood = atom({ plugin: 'pacemark', key: 'stood' } as const, null)
/** where the crab in the chat stands: kept here too, as a reload of the mod starts everything else over */
const stoodLast = atom({ plugin: 'pacemark', key: 'stands' } as const, null)
const canLeave = atom({ plugin: 'pacemark', key: 'canLeave' } as const, false)
/** false once the helper could not be started: then the crab stays in the chat */
const mayLeave = atom({ plugin: 'pacemark', key: 'mayLeave' } as const, true)
/** how long the helper took to start here the last time */
const startMs = atom({ plugin: 'pacemark', key: 'startMs' } as const, 500)

/** Rows below the top of the bar that the crab's layer covers, so it can go down beside the message box. */
const BELOW = 24

let isSetUp = false
export async function wakeMascot($: EngineInterface) {
  if (isSetUp) return
  isSetUp = true
  const saved = await $.store.get('isCrabOut').catch(() => undefined)
  await update($, isCrabOut, () => saved !== false)
  await update($, isAway, () => false)
  await update($, canLeave, () => false)
  await update($, mayLeave, () => true)
  const starts = await $.store.get('helperStarts').catch(() => undefined)
  if (Array.isArray(starts) && starts.length > 0) await update($, startMs, () => Math.min(...(starts as number[])))
  await $.command.register({ name: 'crab', description: 'Call the crab, or send it home' })
}

// The helper that carries it over the rest of the screen: started when someone first picks the crab up. Windows and Mac.
type Child = Awaited<ReturnType<EngineInterface['process']['open']>>['token']
let helper: Child | null = null
let isStarting = false
let startedAt = 0
let hasFailed = false
let failedAt = 0
let asked = 0
let toldState = ''
/** picked up before the helper was there */
let isWanted = false
/** Where the crab stood last: when the app draws it anew, it goes on from there. */
let stands: { x: number; y: number } | null = null
let hasLooked = false

/** A question to go out that came before the helper was there. */
let waiting: { n?: number; at?: number } | null = null

async function fail($: EngineInterface) {
  hasFailed = true
  failedAt = Date.now()
  waiting = null
  await update($, mayLeave, () => false)
  await update($, back, () => asked)
}

/** Many chats are open at once: only one of them starts its helper early at a time. */
async function mayWarm($: EngineInterface) {
  const held = await $.store.get('warmAt', { isVersioned: true })
  const now = await $.clock.now()
  if (now - Number(held.value ?? 0) < 1500) return false
  return (await $.store.set('warmAt', now, { ifVersion: held.version })).isSet
}

async function startHelper($: EngineInterface) {
  if (helper || isStarting || (hasFailed && Date.now() - failedAt < 20_000)) return
  isStarting = true
  startedAt = Date.now()
  try {
    // Desktop apps on a Mac often start without Homebrew on their path, so look there too.
    let node = ''
    for (const name of ['node', '/opt/homebrew/bin/node', '/usr/local/bin/node']) {
      const isThere = await $.process.run([name, '-v']).then(r => r.exitCode === 0, () => false)
      if (isThere) { node = name; break }
    }
    if (!node) { await fail($); return }
    const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/scripts/pet.mjs`] })
    helper = token
    toldState = ''
    void listen($, token).catch(() => {})
    if (waiting) { const out = waiting; waiting = null; await tell($, { out }) }
  } catch {
    await fail($) // no Node.js: the crab stays in the chat
  } finally {
    isStarting = false
  }
}

async function listen($: EngineInterface, token: Child) {
  let rest = ''
  let wasReady = false
  try {
    for (;;) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) break
      if (piece.stream !== 'stdout' || !('text' in piece)) continue
      const lines = (rest + piece.text).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (line.includes('"ready"')) { wasReady = true; if (isWanted) void tell($, { near: true, held: true }); hasFailed = false; await update($, canLeave, () => true); await update($, mayLeave, () => true); void keepStart($, Date.now() - startedAt - Number(/"spent":(\d+)/.exec(line)?.[1] ?? 0)).catch(() => {}) }
        if (line.includes('"drag"')) { const { drag, where } = JSON.parse(line) as { drag?: unknown; where?: string }; void keepDrag($, where ?? 'desktop', drag).catch(() => {}) }
        if (line.includes('"shown"')) {
          await update($, isAway, () => true)
          const { took } = JSON.parse(line) as { took?: unknown }
          if (took) void keepLast($, 'crabHandovers', took, 40).catch(() => {})
        }
        if (line.includes('"home"')) {
          const { at } = JSON.parse(line) as { at?: { x: number; y: number } }
          await update($, stood, () => at ?? null)
          await update($, back, () => Number(/"n":(\d+)/.exec(line)?.[1] ?? 0))
          await update($, isAway, () => false)
        }
      }
    }
  } catch {}
  helper = null
  if (!wasReady) await fail($)
  await update($, canLeave, () => false)
  await update($, back, () => asked)
  await update($, isAway, () => false)
}

async function keepStart($: EngineInterface, ms: number) {
  // The quickest of the last few: a start while the computer was busy says little about the next one.
  const old = await $.store.get('helperStarts').catch(() => undefined)
  const last = [...(Array.isArray(old) ? (old as number[]) : []), Math.round(Math.min(3000, ms))].slice(-4)
  await update($, startMs, () => Math.min(...last))
  await $.store.set('helperStarts', last)
}

/** The last few of something, on this computer only. */
async function keepLast($: EngineInterface, key: string, what: unknown, most: number) {
  const old = await $.store.get(key)
  await $.store.set(key, [...(Array.isArray(old) ? old : []), { at: await $.clock.now(), ...(what as object) }].slice(-most))
}

let lastLayout = ''
let lastWait = ''
/** How long the last questions to go out waited for an answer, on this computer only: a crab that was not to be seen shows here. */
async function keepWait($: EngineInterface, waited: unknown) {
  const text = JSON.stringify(waited)
  if (text === lastWait) return
  lastWait = text
  const old = await $.store.get('crabWaits')
  await $.store.set('crabWaits', [...(Array.isArray(old) ? old : []), { at: await $.clock.now(), ...(waited as object) }].slice(-40))
}

/** What the last few looks of the chat were, as the app tells them. */
async function keepLayout($: EngineInterface, layout: unknown) {
  const text = JSON.stringify(layout)
  if (text === lastLayout) return // a message may come twice
  lastLayout = text
  const old = await $.store.get('crabLayouts')
  await $.store.set('crabLayouts', [...(Array.isArray(old) ? old : []), { at: await $.clock.now(), ...(layout as object) }].slice(-8))
}

let lastDrag = ''
/** How smooth the last drags were, on this computer only: to see what a real screen makes of it. */
async function keepDrag($: EngineInterface, where: string, drag: unknown) {
  const text = JSON.stringify(drag)
  if (!drag || text === lastDrag) return // a message may come twice
  lastDrag = text
  const old = await $.store.get('crabDrags')
  await $.store.set('crabDrags', [...(Array.isArray(old) ? old : []), { at: await $.clock.now(), where, ...(drag as object) }].slice(-30))
}

async function tell($: EngineInterface, message: object) {
  if (!helper) return false
  return $.process.send({ token: helper, text: `${JSON.stringify(message)}\n` }).then(() => true, () => false)
}

export function addMascot(on: On) {
  on('command.run', { command: 'crab' }, async $ => {
    const next = (await $.store.get('isCrabOut')) === false
    await $.store.set('isCrabOut', next)
    await update($, isCrabOut, () => next)
    if (!next) await tell($, { quit: true })
    return { text: next ? 'The crab is out.' : 'The crab went home. Type /crab to call it back.', isTextDisplayOnly: true }
  })

  on('ui.message', async ($, e, next) => {
    if (nameOfKey(e.element) !== 'crab') return next(e)
    const data = e.data as { near?: boolean; out?: boolean; n?: number; drag?: unknown; held?: boolean; spot?: unknown; size?: unknown; way?: unknown; layout?: unknown; waited?: unknown; warm?: string; at?: number; stands?: { x: number; y: number }; seen?: boolean }
    if (!data.out && data.spot) void tell($, { spot: data.spot, size: data.size })
    if (!data.out && data.way) void tell($, { way: data.way })
    if (data.layout) void keepLayout($, data.layout).catch(() => {})
    if (data.waited) void keepWait($, data.waited).catch(() => {})
    if (data.stands) { const now = data.stands; stands = now; void update($, stoodLast, () => now).catch(() => {}) }
    if (data.seen) void tell($, { seen: true })
    if (data.drag) void keepDrag($, 'chat', data.drag).catch(() => {})
    if (data.warm) { if (helper) void tell($, { warm: true }); else if (data.warm === 'first') void mayWarm($).then(isMine => (isMine ? startHelper($) : undefined)).catch(() => {}) }
    if (data.near) { if (data.held) isWanted = true; if (helper) void tell($, { near: true, held: data.held === true }); else void startHelper($).catch(() => {}) }
    if (data.out) {
      asked = data.n ?? 0
      if (await tell($, { out: data })) return next(e)
      // Not there yet: it takes the question along as soon as it is.
      waiting = data
      await startHelper($)
      if (waiting && !isStarting) { waiting = null; await update($, back, () => asked) }
    }
    return next(e)
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (e.surface !== 'desktop' || !(await read($, isCrabOut))) return next(e)
    const key = await liveKey($, 'crab')
    if (!key) return next(e)
    const { Box, Client } = $.ui.resolve(e)
    const used = Math.round((await read($, glance))?.limits.find(l => l.kind === 'five_hour')?.percent ?? 0)
    const { floatRows, floatColumns, maxColumns, isWorking } = e.props
    // Read for the first picture only: it changes with every step, and none of those needs a new drawing.
    if (!hasLooked) { hasLooked = true; stands ??= await read($, stoodLast) }
    const away = await read($, isAway)
    const winter = new Date(await $.clock.now()).getMonth() === 11 // a Santa hat in December
    const now = { state: { isWorking, used, isWinter: winter } }
    const state = JSON.stringify(now)
    if (helper && state !== toldState) { toldState = state; void tell($, now) }
    // The layer covers the chat and more on every side; the app cuts what is out of reach and tells the crab where.
    const width = floatColumns + maxColumns
    return (
      <Box width={0} height={0}>
        <Box position="absolute" anchor="above" bottom={-BELOW} right={-maxColumns} width={width} height={floatRows + BELOW}>
          <Client key={key} module="./crab.ts" width={width} height={floatRows + BELOW} props={{ isWorking, used, isWinter: winter, chat: floatColumns, gutter: maxColumns, below: BELOW, canLeave: await read($, canLeave), mayLeave: await read($, mayLeave), startMs: await read($, startMs), isAway: away, back: await read($, back), stood: await read($, stood), stands }} />
        </Box>
      </Box>
    )
  }).catch((_, e, next) => next(e))
}
